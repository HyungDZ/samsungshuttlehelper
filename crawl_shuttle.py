import argparse
import csv
import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
TIME_RE = re.compile(r"^\d{1,2}:\d{2}$")
DAY_TABS = {"월요일", "평  일", "평일", "토요일", "휴  일", "휴일", "디데이"}


@dataclass(frozen=True)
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
    def cx(self) -> float:
        return (self.x1 + self.x2) / 2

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


def parse_stops(stops_raw: str) -> list[dict]:
    stops = []
    if not stops_raw:
        return stops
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
    return stops


def detect_mode(nodes: list[Node]) -> str:
    texts = {n.text for n in nodes}
    if {"출발시간", "권역", "노선명"}.issubset(texts):
        return "INTEGRATED"
    if "노선보기" in texts or "버스구분" in texts:
        return "UVIS"
    return "UNKNOWN"


# ---------- Mode 1: 통합 통근버스 화면 (출발시간 / 권역 / 노선명 / 지도보기) ----------
def parse_integrated_cards(nodes: list[Node], screen_w: int) -> tuple[list[dict], int]:
    headers = {n.text: n for n in nodes if n.text in {"출발시간", "권역", "노선명", "경유지"}}
    header_bottom = max(h.y2 for h in headers.values())

    dep_h = headers["출발시간"]
    reg_h = headers["권역"]
    name_h = headers["노선명"]

    content = [n for n in nodes if n.y1 >= header_bottom]

    # 출발시간 열에 있는 HH:MM 노드를 카드 시작 앵커로 사용
    anchors = [
        n for n in content
        if TIME_RE.match(n.text)
        and (dep_h.x1 - 20) <= n.cx <= (dep_h.x2 + 20)
    ]
    anchors.sort(key=lambda n: n.y1)

    cards = []
    for idx, dep in enumerate(anchors):
        band_top = dep.y1 - 120
        band_bottom = dep.y2 + 120
        next_anchor_top = anchors[idx + 1].y1 - 120 if idx + 1 < len(anchors) else 10**9

        reg_candidates = [
            n for n in content
            if (reg_h.x1 - 20) <= n.cx <= (reg_h.x2 + 20)
            and band_top <= n.cy <= band_bottom
        ]
        name_candidates = [
            n for n in content
            if (name_h.x1 - 20) <= n.cx <= (name_h.x2 + 20)
            and band_top <= n.cy <= band_bottom
        ]

        region = min(reg_candidates, key=lambda n: abs(n.cy - dep.cy)).text if reg_candidates else ""
        route_node = min(name_candidates, key=lambda n: abs(n.cy - dep.cy)) if name_candidates else None
        route_name = route_node.text if route_node else ""

        row_bottom = max(dep.y2, route_node.y2 if route_node else dep.y2)

        # 정류장 목록: 행 아래 ~ 다음 카드(또는 지도보기 버튼) 사이의 넓은 텍스트
        stop_candidates = [
            n for n in content
            if row_bottom <= n.y1 < next_anchor_top
            and n.text != "지도보기"
            and n.width >= screen_w * 0.70
        ]
        stops_raw = max(stop_candidates, key=lambda n: len(n.text)).text if stop_candidates else ""

        cards.append({
            "source_app": "INTEGRATED",
            "region": region,
            "route_name": route_name,
            "departure": dep.text,
            "arrival": "",
            "operator": "",
            "phone": "",
            "stops_raw": stops_raw,
            "stops": parse_stops(stops_raw),
        })

    return cards, header_bottom


# ---------- Mode 2: UVIS BUS 화면 (노선보기 버튼 기준) ----------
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


def parse_uvis_cards(nodes: list[Node], screen_w: int) -> tuple[list[dict], int]:
    tab_bottom = max((n.y2 for n in nodes if n.text in DAY_TABS), default=620)
    content = [n for n in nodes if n.y1 > tab_bottom]
    anchors = sorted((n for n in content if n.text == "노선보기"), key=lambda n: n.y1)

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
        used = {btn, title_node}
        for n in card_nodes:
            if n.text in fields:
                fields[n.text] = find_right_value(card_nodes, n)
                used.add(n)

        stop_candidates = [
            n for n in card_nodes
            if n not in used
            and n.cls == "TextView"
            and n.y1 > btn.y2 + 80
            and n.width >= screen_w * 0.75
        ]
        stops_raw = max(stop_candidates, key=lambda n: len(n.text)).text if stop_candidates else ""

        cards.append({
            "source_app": "UVIS",
            "region": "",
            "route_name": title_node.text,
            "departure": fields["출발"],
            "arrival": fields["도착"],
            "operator": fields["운행사"],
            "phone": fields["연락처"],
            "stops_raw": stops_raw,
            "stops": parse_stops(stops_raw),
        })

    return cards, tab_bottom


def route_key(card: dict) -> str:
    return f"{card['departure']}__{card['region']}__{card['route_name']}"


def merge_cards(store: dict, cards: list[dict], tag: str) -> None:
    screen_counts = Counter(
        route_key(c) for c in cards if c["route_name"] and c["departure"]
    )
    for c in cards:
        if not c["route_name"] or not c["departure"]:
            continue
        key = route_key(c)
        if key not in store:
            store[key] = {
                "tag": tag,
                "same_time_bus_count": screen_counts[key],
                **c,
            }
            continue

        existing = store[key]
        existing["same_time_bus_count"] = max(
            existing["same_time_bus_count"], screen_counts[key]
        )
        for field in ("region", "arrival", "operator", "phone"):
            if not existing[field] and c[field]:
                existing[field] = c[field]
        if len(c["stops_raw"]) > len(existing["stops_raw"]):
            existing["stops_raw"] = c["stops_raw"]
            existing["stops"] = c["stops"]


def crawl(tag: str, max_scrolls: int, delay: float) -> None:
    out_dir = Path("output")
    out_dir.mkdir(exist_ok=True)
    tmp_xml = out_dir / "_tmp_ui_dump.xml"

    routes: dict[str, dict] = {}
    prev_sig = None
    stale_count = 0

    for step in range(1, max_scrolls + 1):
        nodes, sw, sh = dump_nodes(tmp_xml)
        mode = detect_mode(nodes)

        if mode == "INTEGRATED":
            cards, list_top = parse_integrated_cards(nodes, sw)
        elif mode == "UVIS":
            cards, list_top = parse_uvis_cards(nodes, sw)
        else:
            print(f"[{step:03d}] 지원하지 않는 화면입니다. 목록 화면이 맞는지 확인하세요.")
            break

        merge_cards(routes, cards, tag)
        sig = tuple((c["departure"], c["region"], c["route_name"], len(c["stops_raw"])) for c in cards)
        sample = cards[0]["route_name"] if cards else "-"
        print(f"[{step:03d}] ({mode}) 화면 {len(cards)}개 / 누적 {len(routes)}개 | 첫 카드: {sample}")

        if sig == prev_sig:
            stale_count += 1
            if stale_count >= 2:
                print("목록 최하단 도달로 수집을 종료합니다.")
                break
        else:
            stale_count = 0
            prev_sig = sig

        # 목록 영역 내부에서만 천천히(800ms) 스크롤해 관성 튐 방지
        x = sw // 2
        y_start = int(sh * 0.82)
        y_end = max(list_top + 80, int(sh * 0.48))
        run_adb(["shell", "input", "swipe", str(x), str(y_start), str(x), str(y_end), "800"])
        time.sleep(delay)

    result_list = list(routes.values())
    json_path = out_dir / f"shuttle_{tag}.json"
    csv_path = out_dir / f"shuttle_{tag}.csv"

    json_path.write_text(json.dumps(result_list, ensure_ascii=False, indent=2), encoding="utf-8")

    with csv_path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow([
            "tag", "source_app", "region", "departure", "arrival",
            "route_name", "same_time_bus_count", "stop_count", "stops_raw",
        ])
        for r in result_list:
            writer.writerow([
                r["tag"], r["source_app"], r["region"], r["departure"], r["arrival"],
                r["route_name"], r["same_time_bus_count"], len(r["stops"]), r["stops_raw"],
            ])

    print(f"\n완료! 총 {len(result_list)}개 노선 저장:")
    print(f" - JSON: {json_path.resolve()}")
    print(f" - CSV : {csv_path.resolve()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="통근버스 노선 목록 통합 자동 수집기")
    parser.add_argument("--tag", default="천안_출근_평일", help="저장 파일 구분 태그")
    parser.add_argument("--max-scrolls", type=int, default=200, help="최대 스크롤 횟수")
    parser.add_argument("--delay", type=float, default=1.0, help="스크롤 후 대기 시간(초)")
    args = parser.parse_args()
    crawl(args.tag, args.max_scrolls, args.delay)