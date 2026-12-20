"""Open the Samsung Electronics UVIS search, without signing in or collecting credentials."""

import argparse
import re
import xml.etree.ElementTree as ET

from src.cheonan_electronics import SOURCE
from src.device import UVIS_PACKAGE, UvisDevice
from src.uvis_refresh import compact

MENUS = {"출근": "rLayoutGoWorkSearch", "퇴근": "rLayoutOffWorkSearch"}


def find(root, name):
    return [n for n in root.iter("node") if n.get("package") == UVIS_PACKAGE
            and n.get("resource-id", "").split("/")[-1] == name]


def single(nodes, name):
    if len(nodes) != 1:
        raise ValueError(f"{name} 항목이 {len(nodes)}개여서 조작을 중단합니다.")
    return nodes[0]


def one(root, name):
    return single(find(root, name), name)


def label(node):
    return compact(node.get("text", ""))


def company_option(root):
    return single([n for n in find(root, "text1") if label(n) == SOURCE], SOURCE)


def company(root):
    return label(one(one(root, "spin_company"), "text1"))


def verify_form(root):
    if company(root) != SOURCE:
        raise ValueError("삼성전자(온양/천안) 선택을 확인하지 못했습니다.")
    if (one(root, "radioRouteName").get("checked") != "true" or
            label(one(root, "edt_search_keyword")) not in ("", "노선명을입력하세요.")):
        raise ValueError("노선명 전체 검색 조건을 확인하세요.")
    if (label(one(root, "tvStartTime")), label(one(root, "tvEndTime"))) != ("00:00", "23:59"):
        raise ValueError("하루 전체 조회 범위가 아닙니다.")


def bounds(node):
    box = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not box or node.get("enabled") == "false":
        raise ValueError("조작할 수 없는 항목입니다.")
    x, y, right, bottom = map(int, box.groups())
    if x >= right or y >= bottom:
        raise ValueError("화면에 표시되지 않는 항목입니다.")
    return x, y, right, bottom


def tap(dev, node):
    x, y, right, bottom = bounds(node)
    dev.click_xy((x + right) // 2, (y + bottom) // 2)
    dev.wait_action(extra=0.6)
    return ET.fromstring(dev.dump_xml())


def midnight(dev, root):
    if label(one(root, "tvStartTime")) == "00:00":
        return root
    picker = tap(dev, one(root, "tvStartTime"))
    # UVIS resets minutes to 00 on some devices. Read both wheels after every move.
    for _ in range(48):
        wheels = find(picker, "numberpicker_input")
        if len(wheels) != 2:
            raise ValueError("시간 선택 화면을 확인하지 못했습니다.")
        hour, minute = (int(label(w)) for w in wheels)
        if hour == minute == 0:
            return tap(dev, one(picker, "button1"))
        wheel, value, limit = (wheels[1], minute, 30) if minute else (wheels[0], hour, 12)
        x, y, right, bottom = bounds(wheel)
        cx, cy = (x + right) // 2, (y + bottom) // 2
        step = (bottom - y) * (1 if value <= limit else -1)
        dev.swipe_safe(cx, cy - step, cx, cy + step, duration=0.55)
        dev.wait_action(extra=0.6)
        picker = ET.fromstring(dev.dump_xml())
    raise ValueError("자정 설정을 완료하지 못했습니다.")


def search(dev, direction):
    home = ET.fromstring(dev.dump_xml())
    form = tap(dev, one(home, MENUS[direction]))
    if company(form) != SOURCE:
        options = tap(dev, one(form, "spin_company"))
        form = tap(dev, company_option(options))
    if company(form) != SOURCE:
        raise ValueError("사업장 선택 실패")
    form = midnight(dev, form)
    verify_form(form)
    result = tap(dev, one(form, "btn_search"))
    if label(one(result, "tvBusType")) != direction or label(one(result, "tvSearchType")) != "노선명":
        raise ValueError("검색 결과의 방향 또는 검색 조건이 다릅니다.")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("direction", choices=MENUS)
    args = parser.parse_args()
    if not args.serial.strip():
        parser.error("기기 일련번호를 지정하세요.")
    root = search(UvisDevice(serial=args.serial), args.direction)
    print(SOURCE, args.direction, "00:00~23:59", "첫 화면에서 확인된 노선명")
    for node in find(root, "tvRouteName"):
        print(node.get("text"))


if __name__ == "__main__":
    main()
