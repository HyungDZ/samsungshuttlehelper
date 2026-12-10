import argparse
import csv
import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path

BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
DAY_TABS = {"월요일", "평  일", "평일", "토요일", "휴  일", "휴일", "디데이"}


@dataclass
class Node:
    cls: str
    text: str
    x1: int
    y1: int
    x2: int
    y2: int

    @property
    def width(self) -> int:
        return self.x2 - self.x1

    @property
    def cy(self) -> float:
        return (self.y1 + self.y2) / 2


def run_adb(args: list[str]) -> str:
    res = subprocess.run(
        ["adb", *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if res.returncode != 0:
        raise RuntimeError(res.stderr.strip() or res.stdout.strip())
    return res.stdout.strip()


def dump_nodes(local_xml: Path) -> tuple[list[Node], int, int]:
    run_adb(["shell", "uiautomator", "dump", "/sdcard/ui_dump.xml"])
    run_adb(["pull", "/sdcard/ui_dump.xml", str(local_xml)])
    root = ET.parse(local_xml).getroot()

    nodes: list[Node] = []
    max_x, max_y = 1080, 2400
    for elem in root.iter("node"):
        m = BOUNDS_RE.match(elem.attrib.get("bounds", ""))
        if not m:
            continue
        x1, y1, x2, y2 = map(int, m.groups())
        max_x = max(max_x, x2)
        max_y = max(max_y, y2)
        text = (elem.attrib.get("text") or "").strip()
        if text:
            cls = elem.attrib.get("class", "").split(".")[-1]
            nodes.append(Node(cls, text, x1, y1, x2, y2))
    return nodes, max_x, max_y


def extract_header(nodes: list[Node]) -> tuple[dict, int]:
    header = {"bus_type": "", "search_type": "", "keyword": ""}
    tab_bottom = 620

    for n in nodes:
        if n.text in DAY_TABS:
            tab_bottom = max(tab_bottom, n.y2)

    label_map = {"버스구분": "bus_type", "검색구분": "search_type", "검색어": "keyword"}
    for n in nodes:
        if n.text in label_map and n.y2 < tab_bottom:
            key = label_map[n.text]
            candidates = [
                c for c in nodes
                if c is not n
                and abs(c.x1 - n.x1) < 60
                and n.y2 <= c.y1 < tab_bottom
            ]
            if candidates:
                candidates.sort(key=lambda c: c.y1)
                header[key] = candidates[0].text
    return header, tab_bottom


def find_right_value(card_nodes: list[Node], label_node: Node) -> str:
    candidates = [
        n for n in card_nodes
        if n is not label_node
        and abs(n.cy - label_node.cy) < 40
        and label_node.x2 - 10 <= n.x1 <= label_node.x2 + 160
    ]
    if not candidates:
        return ""
    candidates.sort(key=lambda n: n.x1)
    return candidates[0].text


def parse_cards(nodes: list[Node], tab_bottom: int, screen_w: int) -> list[dict]:
    content = [n for n in nodes if n.y1 > tab_bottom]
    anchors = [n for n in content if n.text == "노선보기"]
    if not anchors:
        return []

    anchors.sort(key=lambda n: n.y1)
    cards = []

    for idx, btn in enumerate(anchors):
        title_candidates = [
            n for n in content
            if n is not btn
            and n.cls == "TextView"
            and abs(n.cy - btn.cy) < 65
            and n.x2 <= btn.x1 + 10
        ]
        if not title_candidates:
            continue
        title_node = min(title_candidates, key=lambda n: abs(n.cy - btn.cy))

        card_top = min(btn.y1, title_node.y1) - 25
        card_bottom = anchors[idx + 1].y1 - 40 if idx + 1 < len(anchors) else 10**9
        card_nodes = [n for n in content if card_top <= n.y1 < card_bottom]

        fields = {"출발": "", "도착": "", "운행사": "", "연락처": ""}
        used_nodes = {btn, title_node}
        for n in card_nodes:
            if n.text in fields:
                val = find_right_value(card_nodes, n)
                fields[n.text] = val
                used_nodes.add(n)

        # 정류장 목록 노드 (하단 전체 너비 텍스트)
        stop_candidates = [
            n for n in card_nodes
            if n not in used_nodes
            and n.cls == "TextView"
            and n.y1 > btn.y2 + 80
            and n.width >= screen_w * 0.75
        ]
        stops_raw = ""
        if stop_candidates:
            stops_raw = max(stop_candidates, key=lambda n: len(n.text)).text

        stops = []
        if stops_raw:
            for order, raw in enumerate(stops_raw.split(","), 1):
                raw_clean = raw.strip()
                if not raw_clean:
                    continue
                stops.append({
                    "order": order,
                    "raw_name": raw_clean,
                    "name": raw_clean.lstrip("*").strip(),
                    "starred": raw_clean.startswith("*"),
                })

        cards.append({
            "route_name": title_node.text,
            "departure": fields["출발"],
            "arrival": fields["도착"],
            "operator": fields["운행사"],
            "phone": fields["연락처"],
            "stops_raw": stops_raw,
            "stops": stops,
        })
    return cards


def merge_route(store: dict, card: dict, meta: dict) -> None:
    if not card["route_name"] or not card["departure"]:
        return
    key = f"{card['route_name']}__{card['departure']}"
    if key not in store:
        store[key] = {**meta, **card}
        return

    existing = store[key]
    for field in ("arrival", "operator", "phone"):
        if not existing[field] and card[field]:
            existing[field] = card[field]
    if len(card["stops_raw"]) > len(existing["stops_raw"]):
        existing["stops_raw"] = card["stops_raw"]
        existing["stops"] = card["stops"]


def crawl(tag: str, max_scrolls: int, delay: float) -> None:
    out_dir = Path("output")
    out_dir.mkdir(exist_ok=True)
    tmp_xml = out_dir / "_tmp_ui_dump.xml"

    routes: dict[str, dict] = {}
    prev_sig = None
    stale_count = 0

    for step in range(1, max_scrolls + 1):
        nodes, sw, sh = dump_nodes(tmp_xml)
        header, tab_bottom = extract_header(nodes)
        cards = parse_cards(nodes, tab_bottom, sw)

        meta = {
            "tag": tag,
            "bus_type": header["bus_type"],
            "search_type": header["search_type"],
            "keyword": header["keyword"],
        }
        for c in cards:
            merge_route(routes, c, meta)

        sig = tuple((c["route_name"], c["departure"], len(c["stops_raw"])) for c in cards)
        print(f"[{step:02d}] 화면 카드 {len(cards)}개 / 누적 노선 {len(routes)}개")

        if sig == prev_sig:
            stale_count += 1
            if stale_count >= 2:
                print("목록 최하단 도달로 판단하여 수집을 종료합니다.")
                break
        else:
            stale_count = 0
            prev_sig = sig

        # 화면 하단 80% -> 상단 42%로 겹침 있게 스크롤
        x = sw // 2
        y_start = int(sh * 0.80)
        y_end = int(sh * 0.42)
        run_adb(["shell", "input", "swipe", str(x), str(y_start), str(x), str(y_end), "550"])
        time.sleep(delay)

    result_list = list(routes.values())
    json_path = out_dir / f"uvis_{tag}.json"
    csv_path = out_dir / f"uvis_{tag}.csv"

    json_path.write_text(json.dumps(result_list, ensure_ascii=False, indent=2), encoding="utf-8")

    with csv_path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(["tag", "bus_type", "route_name", "departure", "arrival", "operator", "stop_count", "stops_raw"])
        for r in result_list:
            writer.writerow([
                r["tag"], r["bus_type"], r["route_name"], r["departure"],
                r["arrival"], r["operator"], len(r["stops"]), r["stops_raw"],
            ])

    print(f"\n완료! 총 {len(result_list)}개 노선 저장:")
    print(f" - JSON: {json_path.resolve()}")
    print(f" - CSV : {csv_path.resolve()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="UVIS BUS 노선 목록 자동 수집기")
    parser.add_argument("--tag", default="shuttle_weekday", help="출력 파일 구분 태그 (예: 기흥출근_평일)")
    parser.add_argument("--max-scrolls", type=int, default=60, help="최대 스크롤 횟수")
    parser.add_argument("--delay", type=float, default=1.2, help="스크롤 후 대기 시간(초)")
    args = parser.parse_args()
    crawl(args.tag, args.max_scrolls, args.delay)