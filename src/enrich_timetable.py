"""Phase 2B: Enrich routes with official region (한눈에 보이는 시간표) and per-stop ETAs (정류장목록)."""

from __future__ import annotations

import argparse
import json
import time
from datetime import datetime
from pathlib import Path
from typing import Literal

from src.detector import parse_station_list_etas, parse_timetable_regions
from src.device import (
    RID_BACK,
    RID_BTN_CLOSE,
    RID_BTN_ROUTE_LIST,
    RID_BTN_SEARCH,
    RID_BTN_SHOW_ROUTE,
    RID_GO_WORK,
    RID_OFF_WORK,
    RID_RADIO_ROUTE,
    RID_WHOLE_TIMETABLE,
    UVIS_PACKAGE,
    UvisDevice,
)

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = ROOT / "output"

RID_RBTN_GO = f"{UVIS_PACKAGE}:id/rBtnGoWork"
RID_RBTN_OFF = f"{UVIS_PACKAGE}:id/rBtnOffWork"
RID_RBTN_SDI = f"{UVIS_PACKAGE}:id/rBtnSDI"
RID_RBTN_WEEKDAY = f"{UVIS_PACKAGE}:id/rBtnWeekdayCommon"
RID_EDT_KEYWORD = f"{UVIS_PACKAGE}:id/edt_search_keyword"
RID_BTN_WEEKDAY = f"{UVIS_PACKAGE}:id/btn_weekday"
RID_LV_MAIN = f"{UVIS_PACKAGE}:id/lvMain"


def collect_timetable_regions(dev: UvisDevice, max_scrolls: int = 45) -> Path:
    """Collect official region (권역: 천안/아산/수원/서울 등) from '한눈에 보이는 시간표'."""
    t0 = time.time()
    out_path = OUTPUT_DIR / "regions_timetable.json"
    result: dict[str, list[dict]] = {"출근": [], "퇴근": []}

    dev.go_home()
    if not dev.click_id(RID_WHOLE_TIMETABLE, extra_wait=1.0):
        raise RuntimeError("Could not open '한눈에 보이는 시간표'.")

    # Ensure SDI(천안) + 평일 selected
    dev.click_id(RID_RBTN_SDI, extra_wait=0.5)
    dev.click_id(RID_RBTN_WEEKDAY, extra_wait=0.5)

    for direction, tab_id in [("출근", RID_RBTN_GO), ("퇴근", RID_RBTN_OFF)]:
        dev.click_id(tab_id, extra_wait=0.8)
        seen: dict[tuple[str, str], dict] = {}
        prev_sig = None
        stale = 0

        for step in range(1, max_scrolls + 1):
            xml_str = dev.dump_xml()
            rows = parse_timetable_regions(xml_str)
            for r in rows:
                key = (r["departure"], r["route_name"])
                if key not in seen:
                    seen[key] = r
            sig = tuple((r["departure"], r["route_name"]) for r in rows)
            print(f"  [시간표-{direction} {step:02d}] 화면 {len(rows)}행 / 누적 {len(seen)}개")
            if sig == prev_sig:
                stale += 1
                if stale >= 2:
                    break
            else:
                stale = 0
                prev_sig = sig

            dev.swipe_safe(540, 2000, 540, 1080, duration=0.55)
            dev.wait_action()

        result[direction] = list(seen.values())
        # Save after each direction completes
        payload = {
            "collected_at": datetime.now().isoformat(timespec="seconds"),
            "elapsed_sec": round(time.time() - t0, 1),
            "routes": result,
        }
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        # Scroll back to top before switching tab if needed
        if direction == "출근":
            for _ in range(3):
                dev.swipe_safe(540, 1100, 540, 2100, duration=0.25)
            dev.wait_action()

    payload = {
        "collected_at": datetime.now().isoformat(timespec="seconds"),
        "elapsed_sec": round(time.time() - t0, 1),
        "routes": result,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"[시간표 권역] 저장 완료: 출근 {len(result['출근'])}개, 퇴근 {len(result['퇴근'])}개 "
        f"-> {out_path} (소요 {payload['elapsed_sec']}s)"
    )
    return out_path


def _collect_popup_etas(dev: UvisDevice, max_scrolls: int = 12) -> list[dict]:
    """Read all rows from the currently open '정류장목록' popup (scrolling if >9 stops)."""
    stops_by_order: dict[int, dict] = {}
    prev_sig = None
    stale = 0
    for _ in range(max_scrolls):
        xml_str = dev.dump_xml()
        rows = parse_station_list_etas(xml_str)
        for r in rows:
            stops_by_order[r["order"]] = r
        sig = tuple((r["order"], r["name"], r["eta"]) for r in rows)
        if not rows or len(rows) < 8 or sig == prev_sig:
            stale += 1
            if stale >= 2 or len(rows) < 8:
                break
        else:
            stale = 0
            prev_sig = sig
        dev.swipe_safe(540, 1850, 540, 1050, duration=0.45)
        dev.wait_action()
    return [stops_by_order[k] for k in sorted(stops_by_order)]


def collect_local_stop_etas(
    dev: UvisDevice,
    directions: list[Literal["출근", "퇴근"]] | None = None,
    only_local: bool = True,
) -> Path:
    """Collect per-stop expected arrival times via '노선검색 -> 노선보기 -> 정류장목록'."""
    t0 = time.time()
    out_path = OUTPUT_DIR / "stop_etas.json"
    ckpt = (
        json.loads(out_path.read_text(encoding="utf-8"))
        if out_path.exists()
        else {"updated_at": "", "routes": {}}
    )

    # Identify local routes (천안/아산) using regions_timetable.json if present, else fallback keyword filter
    regions_path = OUTPUT_DIR / "regions_timetable.json"
    region_lookup: dict[tuple[str, str, str], str] = {}
    if regions_path.exists():
        reg_data = json.loads(regions_path.read_text(encoding="utf-8"))
        for d_name, items in reg_data.get("routes", {}).items():
            for it in items:
                region_lookup[(d_name, it["departure"], it["route_name"])] = it["region"]

    def is_target_route(direction: str, dep: str, rname: str) -> bool:
        if not only_local:
            return True
        reg = region_lookup.get((direction, dep, rname))
        if reg is not None:
            return reg in {"천안", "아산"}
        long_kw = [
            "장거리", "수원", "서울", "성남", "분당", "용인", "수지", "오산",
            "청주", "대전", "강남", "강동", "죽전", "가락", "벽적골", "효자촌",
            "구로", "동대문", "이수", "광교", "센트럴파크",
        ]
        return not any(k in rname for k in long_kw)

    dirs = directions or ["출근", "퇴근"]
    for direction in dirs:
        dev.go_home()
        menu_id = RID_GO_WORK if direction == "출근" else RID_OFF_WORK
        dev.click_id(menu_id)
        dev.click_id(RID_RADIO_ROUTE)
        dev.click_id(RID_BTN_SEARCH, extra_wait=1.0)
        # Ensure 평일 tab is selected
        dev.click_id(RID_BTN_WEEKDAY, extra_wait=0.5)

        prev_sig = None
        stale = 0
        for step in range(1, 70):
            xml_str = dev.dump_xml()
            import xml.etree.ElementTree as ET
            import re

            root = ET.fromstring(xml_str)
            bounds_re = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
            cards: list[tuple[str, str, tuple[int, int]]] = []
            for item in root.iter("node"):
                if item.attrib.get("resource-id") != f"{UVIS_PACKAGE}:id/lLayout_item":
                    continue
                rname, dep, btn_xy = "", "", None
                for ch in item.iter("node"):
                    rid = ch.attrib.get("resource-id", "")
                    if rid == f"{UVIS_PACKAGE}:id/tvRouteName":
                        rname = (ch.attrib.get("text") or "").strip()
                    elif rid == f"{UVIS_PACKAGE}:id/tvStartTime":
                        dep = (ch.attrib.get("text") or "").strip()
                    elif rid == RID_BTN_SHOW_ROUTE:
                        m = bounds_re.match(ch.attrib.get("bounds", ""))
                        if m:
                            x1, y1, x2, y2 = map(int, m.groups())
                            if y1 >= 655 and y2 <= 2295:
                                btn_xy = ((x1 + x2) // 2, (y1 + y2) // 2)
                if rname and dep and btn_xy:
                    cards.append((dep, rname, btn_xy))

            sig = tuple((c[0], c[1]) for c in cards)
            for dep, rname, (bx, by) in cards:
                key = f"{direction}__{dep}__{rname}"
                if key in ckpt["routes"] or not is_target_route(direction, dep, rname):
                    continue
                print(f"  [ETA-{direction}] {dep} {rname} 수집 중...")
                dev.click_xy(bx, by)
                dev.wait_action(extra=0.8)
                if dev.click_id(RID_BTN_ROUTE_LIST, timeout=6.0, extra_wait=0.5):
                    stops = _collect_popup_etas(dev)
                    ckpt["routes"][key] = {
                        "direction": direction,
                        "departure": dep,
                        "route_name": rname,
                        "stops": stops,
                    }
                    dev.click_id(RID_BTN_CLOSE, timeout=3.0)
                    ckpt["updated_at"] = datetime.now().isoformat(timespec="seconds")
                    out_path.write_text(json.dumps(ckpt, ensure_ascii=False, indent=2), encoding="utf-8")
                    print(f"    -> {len(stops)}개 정류장 ETA 저장 (누적 {len(ckpt['routes'])}노선)")
                dev.click_id(RID_BACK, timeout=5.0, extra_wait=0.5)

            if sig == prev_sig:
                stale += 1
                if stale >= 2:
                    break
            else:
                stale = 0
                prev_sig = sig

            dev.swipe_safe(540, 1950, 540, 950, duration=0.55)
            dev.wait_action()

    elapsed = time.time() - t0
    print(f"[정류장 ETA] 수집 완료! 누적 {len(ckpt['routes'])}개 노선 -> {out_path} (소요 {elapsed:.1f}s)")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Collect official regions and per-stop ETAs from UVIS BUS")
    parser.add_argument("--regions-only", action="store_true")
    parser.add_argument("--etas-only", action="store_true")
    parser.add_argument("--all-routes", action="store_true", help="Also collect ETAs for long-distance routes")
    args = parser.parse_args()

    dev = UvisDevice()
    if not args.etas_only:
        collect_timetable_regions(dev)
    if not args.regions_only:
        collect_local_stop_etas(dev, only_local=not args.all_routes)


if __name__ == "__main__":
    main()
