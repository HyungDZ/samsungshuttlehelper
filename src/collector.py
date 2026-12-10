"""Phase 2: Grid + Visual Odometry + Tap-to-Read station coordinate collector."""

from __future__ import annotations

import argparse
import json
import math
import time
from collections import defaultdict
from datetime import datetime
from itertools import combinations
from pathlib import Path
from typing import Literal

from src.calibration import MapCalibration, haversine_m, median_latlng
from src.detector import StopMarker, detect_stop_markers, estimate_map_shift
from src.device import UvisDevice

ROOT = Path(__file__).resolve().parents[1]
ANCHORS_PATH = ROOT / "config" / "anchors.json"
CALIBRATION_PATH = ROOT / "config" / "calibration.json"
OUTPUT_DIR = ROOT / "output"

# Maximum spread when attaching a tap to earlier observations of the same name.
REPEAT_RADIUS_M = 35.0
MIN_ODOMETRY_CONF = 0.72
REANCHOR_EVERY_N_TILES = 8


def _load_checkpoint(path: Path) -> dict:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {
        "direction": "",
        "started_at": datetime.now().isoformat(timespec="seconds"),
        "updated_at": "",
        "completed_zones": [],
        "completed_tiles": {},  # zone_id -> list of completed 1-based tile indices
        "stations": {},  # name -> observations, with platform groups when separately observed
        "stats": {"tiles_scanned": 0, "taps_performed": 0, "dedup_hits": 0, "tap_misses": 0},
    }


def _save_checkpoint(path: Path, data: dict) -> None:
    data["updated_at"] = datetime.now().isoformat(timespec="seconds")
    for st in data["stations"].values():
        for group in (st, *st.get("platforms", [])):
            obs = group["observations"]
            if obs:
                lat, lng = median_latlng(obs)
                group.update(lat=round(lat, 6), lng=round(lng, 6), obs_count=len(obs))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _separately_visible(markers: list[StopMarker]) -> bool:
    return len(markers) > 1 and not any(m.overlapped for m in markers) and all(
        math.hypot(a.cx - b.cx, a.cy - b.cy) >= a.radius + b.radius
        for a, b in combinations(markers, 2)
    )


def _repeat_group(groups: list[dict], point: list[float]) -> int | None:
    centers = [median_latlng(group["observations"]) for group in groups]
    for index, group in enumerate(groups):
        center = centers[index]
        # Leave the area between nearby platforms unresolved even with small coordinate drift.
        radius = min((haversine_m(*center, *other) / 3 for i, other in enumerate(centers) if i != index),
                     default=math.inf)
        if (haversine_m(*point, *center) < radius
                and all(haversine_m(*point, *previous) <= REPEAT_RADIUS_M for previous in group["observations"])):
            return index
    return None


def _record_marker_frame(
    dev: UvisDevice, cal: MapCalibration, ckpt: dict, direction: str,
    markers: list[StopMarker], center: tuple[float, float], frame: str,
    bounds: tuple[int, int, int, int] = (40, 1040, 440, 2080),
) -> int:
    taps = defaultdict(list)
    x_min, x_max, y_min, y_max = bounds
    stats = ckpt["stats"]
    stations = ckpt["stations"]
    before = len(stations)
    for marker in markers:
        if marker.clipped or not (x_min <= marker.cx <= x_max and y_min <= marker.cy <= y_max):
            continue
        bus_type, name = dev.tap_marker_and_read_name(marker.cx, marker.cy)
        stats["taps_performed"] += 1
        if not name:
            stats["tap_misses"] += 1
            continue
        lat, lng = cal.pixel_to_latlng(marker.pin_x, marker.pin_y, *center)
        taps[name].append((marker, [round(lat, 6), round(lng, 6)], bus_type or direction))

    for name, hits in taps.items():
        station = stations.setdefault(name, {"name": name, "direction": hits[0][2], "observations": []})
        points = [point for _, point, _ in hits]
        separate = _separately_visible([marker for marker, _, _ in hits]) and len({tuple(p) for p in points}) == len(points)
        platforms = station.get("platforms", [])
        if separate and not platforms:
            station["platforms"] = [
                {"observations": [point], "separation_frame": frame, "marker_px": [marker.cx, marker.cy]}
                for marker, point, _ in hits
            ]
            # Historical name-level observations cannot be attributed to either platform.
            continue

        if len(hits) == 1 and not platforms and not station["observations"]:
            station["observations"].append(points[0])
            continue

        groups = platforms or [station]
        matches = [
            _repeat_group(groups, point) if (len(hits) == 1 or separate) and not marker.overlapped else None
            for marker, point, _ in hits
        ]
        for point, match in zip(points, matches):
            if match is not None and matches.count(match) == 1:
                groups[match]["observations"].append(point)
                stats["dedup_hits"] += 1
            else:
                station.setdefault("unresolved_observations", []).append({"frame": frame, "point": point})
    return len(stations) - before


def _generate_zone_grid(
    bbox: dict,
    cal: MapCalibration,
    step_px_x: float = 860.0,
    step_px_y: float = 1450.0,
) -> list[tuple[float, float]]:
    """Generate serpentine (lat, lng) grid centers covering bbox with generous overlap."""
    d_lat = step_px_y * cal.k_lat
    d_lng = step_px_x * cal.k_lng

    n_rows = max(1, int(math.ceil((bbox["lat_max"] - bbox["lat_min"]) / d_lat)) + 1)
    n_cols = max(1, int(math.ceil((bbox["lng_max"] - bbox["lng_min"]) / d_lng)) + 1)

    lats = [
        bbox["lat_min"] + (bbox["lat_max"] - bbox["lat_min"]) * (r / max(1, n_rows - 1))
        if n_rows > 1
        else (bbox["lat_min"] + bbox["lat_max"]) / 2.0
        for r in range(n_rows)
    ]
    lngs = [
        bbox["lng_min"] + (bbox["lng_max"] - bbox["lng_min"]) * (c / max(1, n_cols - 1))
        if n_cols > 1
        else (bbox["lng_min"] + bbox["lng_max"]) / 2.0
        for c in range(n_cols)
    ]

    points: list[tuple[float, float]] = []
    for r, lat in enumerate(lats):
        col_iter = lngs if r % 2 == 0 else list(reversed(lngs))
        for lng in col_iter:
            points.append((lat, lng))
    return points


def _move_to_target_by_visual_odometry(
    dev: UvisDevice,
    cal: MapCalibration,
    cur_lat: float,
    cur_lng: float,
    target_lat: float,
    target_lng: float,
    prev_img,
    max_steps: int = 12,
) -> tuple[float, float, object, bool]:
    """Pan map iteratively toward (target_lat, target_lng) using Visual Odometry."""
    img = prev_img
    for _ in range(max_steps):
        need_px_x = (target_lng - cur_lng) / cal.k_lng
        need_px_y = (target_lat - cur_lat) / cal.k_lat
        if abs(need_px_x) < 180 and abs(need_px_y) < 240:
            return (cur_lat, cur_lng, img, True)

        # Keep single swipe <= 450px X / 700px Y so frames always share >55% overlap
        swipe_dx = int(max(-450, min(450, -need_px_x * 0.90)))
        swipe_dy = int(max(-700, min(700, need_px_y * 0.90)))
        dev.pan_map(swipe_dx, swipe_dy, duration=0.65)
        new_img = dev.screenshot_bgr()

        dx, dy, conf = estimate_map_shift(img, new_img, expected_shift=(swipe_dx, swipe_dy))
        if conf < MIN_ODOMETRY_CONF:
            return (cur_lat, cur_lng, new_img, False)

        cur_lat, cur_lng = cal.shift_center(cur_lat, cur_lng, dx, dy)
        img = new_img
    return (cur_lat, cur_lng, img, True)


def scan_direction(
    dev: UvisDevice,
    cal: MapCalibration,
    anchors_cfg: dict,
    direction: Literal["출근", "퇴근"],
    zone_ids: list[str] | None = None,
    reset: bool = False,
) -> Path:
    """Scan all configured Cheonan-Asan zones for a single direction (출근 or 퇴근)."""
    out_path = OUTPUT_DIR / f"stations_raw_{direction}.json"
    if reset and out_path.exists():
        out_path.unlink()
    ckpt = _load_checkpoint(out_path)
    ckpt["direction"] = direction

    zones = anchors_cfg["scan_zones"]
    if zone_ids:
        zones = [z for z in zones if z["id"] in zone_ids]

    t0 = time.time()
    print(f"\n[{direction}] 지도 수집 시작 — 대상 구역 {len(zones)}개")
    dev.open_map_search(direction)

    for z_idx, zone in enumerate(zones, 1):
        zid = zone["id"]
        if zid in ckpt["completed_zones"]:
            print(f"  - [{z_idx}/{len(zones)}] {zone['name']} 이미 완료됨 (스킵)")
            continue

        grid = _generate_zone_grid(zone["bbox"], cal)
        print(f"  - [{z_idx}/{len(zones)}] {zone['name']} 시작 (격자 타일 {len(grid)}개)")

        # Jump to zone seed anchor first
        dev.jump_to_address(zone["seed_query"], direction=direction)
        cur_lat, cur_lng = float(zone["seed_lat"]), float(zone["seed_lng"])
        cur_img = dev.screenshot_bgr()
        tiles_since_anchor = 0

        done_tiles = set(ckpt.setdefault("completed_tiles", {}).get(zid, []))
        for t_idx, (tgt_lat, tgt_lng) in enumerate(grid, 1):
            if t_idx in done_tiles:
                continue
            dev.ensure_on_map(direction)
            if tiles_since_anchor >= REANCHOR_EVERY_N_TILES:
                dev.jump_to_address(zone["seed_query"], direction=direction)
                cur_lat, cur_lng = float(zone["seed_lat"]), float(zone["seed_lng"])
                cur_img = dev.screenshot_bgr()
                tiles_since_anchor = 0

            cur_lat, cur_lng, cur_img, ok = _move_to_target_by_visual_odometry(
                dev, cal, cur_lat, cur_lng, tgt_lat, tgt_lng, cur_img
            )
            if not ok:
                # Re-anchor on low Visual Odometry confidence and retry once
                print(f"    [타일 {t_idx}/{len(grid)}] Visual Odometry 신뢰도 낮음 -> 앵커 재정렬")
                dev.jump_to_address(zone["seed_query"], direction=direction)
                cur_lat, cur_lng = float(zone["seed_lat"]), float(zone["seed_lng"])
                cur_img = dev.screenshot_bgr()
                cur_lat, cur_lng, cur_img, ok = _move_to_target_by_visual_odometry(
                    dev, cal, cur_lat, cur_lng, tgt_lat, tgt_lng, cur_img
                )
                if not ok:
                    continue

            tiles_since_anchor += 1
            dev.click_nearby_stations()
            cur_img = dev.screenshot_bgr()
            markers = detect_stop_markers(cur_img)
            ckpt["stats"]["tiles_scanned"] += 1

            new_in_tile = _record_marker_frame(
                dev, cal, ckpt, direction, markers, (cur_lat, cur_lng), f"grid:{zid}:{t_idx}"
            )

            done_tiles.add(t_idx)
            ckpt["completed_tiles"][zid] = sorted(done_tiles)
            _save_checkpoint(out_path, ckpt)
            elapsed = time.time() - t0
            print(
                f"    [타일 {t_idx:02d}/{len(grid):02d}] 마커 {len(markers)}개 / 신규 {new_in_tile}개 "
                f"/ 누적 {len(ckpt['stations'])}개 (경과 {elapsed:.0f}s)"
            )

        ckpt["completed_zones"].append(zid)
        _save_checkpoint(out_path, ckpt)

    elapsed = time.time() - t0
    print(f"[{direction}] 수집 완료! 총 {len(ckpt['stations'])}개 정류장 저장 -> {out_path} (소요 {elapsed:.1f}s)")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="UVIS BUS Cheonan-Asan station coordinate collector")
    parser.add_argument("--direction", choices=["출근", "퇴근", "both"], default="both")
    parser.add_argument("--zones", nargs="*", help="Optional subset of zone IDs from config/anchors.json")
    parser.add_argument("--reset", action="store_true", help="Ignore existing checkpoint and start fresh")
    args = parser.parse_args()

    anchors_cfg = json.loads(ANCHORS_PATH.read_text(encoding="utf-8"))
    cal = MapCalibration.load(CALIBRATION_PATH)
    dev = UvisDevice()

    directions: list[Literal["출근", "퇴근"]] = ["출근", "퇴근"] if args.direction == "both" else [args.direction]
    for d in directions:
        scan_direction(dev, cal, anchors_cfg, d, zone_ids=args.zones, reset=args.reset)


if __name__ == "__main__":
    main()
