"""Phase 3: Merge routes, coordinates, regions, and stop ETAs into output/shuttle_master.json."""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

from rapidfuzz import fuzz, process

from src.calibration import haversine_m, median_latlng
from src.verified_stop_points import POINTS_PATH, find_verified_point, point_provenance, read_verified_points

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = ROOT / "output"
SERVICE_DAY_NOTICES_PATH = ROOT / "config" / "service_day_notices.json"

PAIRING_RADIUS_M = 300.0
LOCAL_REGIONS = {"천안", "아산"}
LONG_DISTANCE_KEYWORDS = (
    "장거리", "수원", "서울", "성남", "분당", "용인", "수지", "오산",
    "청주", "대전", "강남", "강동", "죽전", "가락", "벽적골", "효자촌",
    "구로", "동대문", "이수", "광교", "센트럴파크", "평택", "안성",
)
SHIFT_KEYWORDS = ("교대", "SHIFT", "전근", "후근", "야근", "맞교대", "주전")


def classify_work_type(
    route_name: str,
    departure: str,
    direction: str,
    region: str = "",
) -> str:
    """Classify route into one of: '교대조', '일반_시내', '일반_장거리'."""
    name_upper = route_name.upper()
    is_long = (
        (region and region not in LOCAL_REGIONS)
        or any(kw in route_name for kw in LONG_DISTANCE_KEYWORDS)
    )
    # Shift detection: explicit keywords OR shift-pattern departure hours
    # (출근: 05:20~06:20 시내, 13:00~14:30, 21:00~22:30 / 퇴근: 07:20~07:45, 15:15~15:45, 23:00~23:45)
    has_shift_kw = any(kw in route_name or kw in name_upper for kw in SHIFT_KEYWORDS)
    hhmm = _parse_minutes(departure)
    is_shift_hour = False
    if hhmm is not None:
        if direction == "출근":
            is_shift_hour = (
                (not is_long and 320 <= hhmm <= 375)  # 05:20~06:15 local early shift
                or (780 <= hhmm <= 870)  # 13:00~14:30 afternoon shift
                or (1260 <= hhmm <= 1350)  # 21:00~22:30 night shift
            )
        else:
            is_shift_hour = (
                (435 <= hhmm <= 465)  # 07:15~07:45 night-shift off work
                or (910 <= hhmm <= 945)  # 15:10~15:45 day-shift off work
                or (1380 <= hhmm <= 1430)  # 23:00~23:50 swing-shift off work
            )

    if has_shift_kw or is_shift_hour:
        return "교대조"
    if is_long:
        return "일반_장거리"
    return "일반_시내"


def _parse_minutes(hhmm: str) -> int | None:
    m = re.match(r"^(\d{1,2}):(\d{2})$", (hhmm or "").strip())
    if not m:
        return None
    return int(m.group(1)) * 60 + int(m.group(2))


def _normalize_name(name: str) -> str:
    return re.sub(r"\s+", "", (name or "").lstrip("*").strip())


def _match_station_coords(
    stop_name: str,
    raw_stations: dict[str, dict],
    fuzzy_threshold: float = 88.0,
) -> tuple[str | None, float | None, float | None, str]:
    """Match a route stop name to collected station coordinates (exact first, then fuzzy)."""
    def match(name: str, mode: str):
        station = raw_stations[name]
        if station.get("ambiguous_platform"):
            return (None, None, None, "ambiguous_platform")
        return (name, float(station["lat"]), float(station["lng"]), mode)

    if stop_name in raw_stations:
        return match(stop_name, "exact")

    norm_map = {_normalize_name(k): k for k in raw_stations}
    norm_q = _normalize_name(stop_name)
    if norm_q in norm_map:
        return match(norm_map[norm_q], "normalized")

    if not raw_stations:
        return (None, None, None, "unmatched")

    best = process.extractOne(norm_q, list(norm_map.keys()), scorer=fuzz.ratio)
    if best and best[1] >= fuzzy_threshold:
        return match(norm_map[best[0]], f"fuzzy:{best[1]:.0f}")
    return (None, None, None, "unmatched")


def _build_region_lookup(regions_data: dict | None) -> dict[tuple[str, str, str], str]:
    lookup: dict[tuple[str, str, str], str] = {}
    if not regions_data:
        return lookup
    for direction, rows in regions_data.get("routes", {}).items():
        for r in rows:
            key = (direction, r["departure"], _normalize_name(r["route_name"]))
            lookup[key] = r.get("region", "")
    return lookup


def _workplace(value: str) -> str:
    return re.sub(r"^삼성SDI\((.+)\)$", r"\1", value)


def _trip_key(workplace: str, direction: str, route: dict) -> tuple[str, str, str, str]:
    return (_workplace(workplace), direction, route["departure"], _normalize_name(route["route_name"]))


def _stop_eta_key(stop: dict) -> tuple[int, str]:
    # The route list displays embedded commas as spaces, unlike the stop popup.
    return stop["order"], _normalize_name(stop["name"].replace(",", " "))


def _build_eta_lookup(etas_data: dict | None, trips: list, workplace: str) -> tuple[dict, dict]:
    source = etas_data or {}
    records = defaultdict(list)
    for trip in source.get("routes", {}).values():
        key = _trip_key(trip.get("workplace") or source.get("workplace") or workplace, trip["direction"], trip)
        records[key].append(trip)
    targets = defaultdict(list)
    for direction, trip in trips:
        targets[_trip_key(trip.get("workplace") or workplace, direction, trip)].append(trip)

    lookup = {}
    counts = Counter()
    excluded = Counter()
    for key, group in records.items():
        matching = targets[key]
        for record in group:
            rows = record.get("stops", [])
            counts["source"] += len(rows)
            if not matching or len(matching) != 1 or len(group) != 1:
                excluded["ambiguous_trip" if matching else "unmatched_trip"] += len(rows)
                continue
            if record.get("popup_departure") not in (None, "", key[2]):
                excluded["popup_departure_mismatch"] += len(rows)
                continue
            target_stops = matching[0].get("stops", [])
            target_names = dict(map(_stop_eta_key, target_stops))
            target_orders = Counter(s["order"] for s in target_stops)
            source_orders = Counter(s["order"] for s in rows)
            times = lookup.setdefault(key, {})
            for row in rows:
                order, name = _stop_eta_key(row)
                eta = row.get("eta") or ""
                if source_orders[order] > 1 or target_orders[order] > 1:
                    excluded["ambiguous_stop"] += 1
                elif not name or target_names.get(order) != name:
                    excluded["unmatched_stop"] += 1
                elif not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", eta):
                    excluded["invalid_or_missing_time"] += 1
                else:
                    times[order] = eta
                    counts["applied"] += 1
    return lookup, {"source": counts["source"], "applied": counts["applied"], "excluded": dict(excluded)}


def build_shuttle_master(
    go_routes: list[dict],
    off_routes: list[dict],
    raw_go_stations: dict[str, dict],
    raw_off_stations: dict[str, dict],
    regions_data: dict | None = None,
    etas_data: dict | None = None,
    pairing_radius_m: float = PAIRING_RADIUS_M,
    workplace: str = "천안",
    verified_points: dict | None = None,
) -> dict[str, Any]:
    """Combine crawled routes + map coordinates + regions + ETAs into master JSON schema."""
    region_lookup = _build_region_lookup(regions_data)
    trips = [("출근", r) for r in go_routes] + [("퇴근", r) for r in off_routes]
    eta_lookup, eta_coverage = _build_eta_lookup(etas_data, trips, workplace)

    # Deduplicate raw station observations by median if needed
    def clean_raw(raw: dict[str, dict]) -> dict[str, dict]:
        cleaned = {}
        for name, info in raw.items():
            obs = info.get("observations")
            if info.get("platforms") or (not obs and "lat" not in info):
                # The route list gives only the name. A separate source must identify the platform.
                cleaned[name] = {"ambiguous_platform": True}
                continue
            if obs:
                lat, lng = median_latlng([tuple(p) for p in obs])
            else:
                lat, lng = float(info["lat"]), float(info["lng"])
            cleaned[name] = {
                "name": name,
                "lat": round(lat, 6),
                "lng": round(lng, 6),
                "obs_count": len(obs) if obs else info.get("obs_count", 1),
            }
        return cleaned

    go_coords = clean_raw(raw_go_stations)
    off_coords = clean_raw(raw_off_stations)

    # Station-centric records for each direction
    station_buckets: dict[tuple, dict[str, Any]] = {}
    raw_station_count = 0
    verified_points = verified_points or {}
    enriched_routes: list[dict[str, Any]] = []

    for direction, routes, coords_map in [
        ("출근", go_routes, go_coords),
        ("퇴근", off_routes, off_coords),
    ]:
        for idx, r in enumerate(routes, 1):
            rname = r["route_name"]
            dep = r["departure"]
            norm_rname = _normalize_name(rname)
            region = r.get("region") or region_lookup.get((direction, dep, norm_rname), "")
            work_type = classify_work_type(rname, dep, direction, region=region)
            route_workplace = _workplace(r.get("workplace") or workplace)
            route_eta_map = eta_lookup.get(_trip_key(route_workplace, direction, r), {})
            route_id = f"{direction}_{idx:03d}"

            enriched_stops = []
            for st in r.get("stops", []):
                sname = st["name"]
                matched_name, lat, lng, match_mode = _match_station_coords(sname, coords_map)
                known_to_raw = matched_name is not None
                reviewed = find_verified_point(verified_points, route_workplace, direction, rname, dep, st)
                provenance = {}
                if reviewed:
                    matched_name = matched_name if match_mode in ("exact", "normalized") else sname
                    lat, lng = reviewed["lat"], reviewed["lng"]
                    match_mode = "route_map_estimate" if reviewed.get("approximate") else "verified"
                    provenance = point_provenance(reviewed, "route_map_estimate")
                eta = route_eta_map.get(st["order"], "")
                enriched_stops.append(
                    {
                        "order": st["order"],
                        "name": sname,
                        "eta": eta,
                        "lat": lat,
                        "lng": lng,
                        "coord_match": match_mode,
                        **provenance,
                    }
                )

                if lat is not None and lng is not None:
                    bkey = (route_workplace, direction, matched_name or sname)
                    if reviewed and reviewed.get("route"):
                        bkey = (*bkey, rname, str(st["order"]), str(lat), str(lng))
                    if bkey not in station_buckets:
                        if reviewed and (not known_to_raw or reviewed.get("route")):
                            station_id = "|".join(("verified", *bkey))
                        else:
                            raw_station_count += 1
                            station_id = f"{'GO' if direction == '출근' else 'OFF'}_{raw_station_count:04d}"
                        station_buckets[bkey] = {
                            "id": station_id,
                            "name": matched_name or sname,
                            "direction": direction,
                            "workplace": route_workplace,
                            "lat": lat,
                            "lng": lng,
                            "routes": [],
                            "work_types": set(),
                            "regions": set(),
                        }
                    bucket = station_buckets[bkey]
                    if reviewed:
                        bucket["lat"], bucket["lng"] = lat, lng
                        if reviewed.get("destination"):
                            bucket["is_destination"] = True
                            enriched_stops[-1]["is_destination"] = True
                    enriched_stops[-1]["station_id"] = bucket["id"]
                    bucket["routes"].append(
                        {
                            "route_id": route_id,
                            "route_name": rname,
                            "departure": dep,
                            "arrival": r.get("arrival", ""),
                            "stop_eta": eta,
                            "stop_order": st["order"],
                            "work_type": work_type,
                            "region": region,
                            "operator": r.get("operator", ""),
                        }
                    )
                    bucket["work_types"].add(work_type)
                    if region:
                        bucket["regions"].add(region)

            enriched_routes.append(
                {
                    "route_id": route_id,
                    "direction": direction,
                    "workplace": route_workplace,
                    "route_name": rname,
                    "region": region,
                    "work_type": work_type,
                    "departure": dep,
                    "arrival": r.get("arrival", ""),
                    "operator": r.get("operator", ""),
                    "phone": r.get("phone", ""),
                    "same_time_bus_count": r.get("same_time_bus_count", 1),
                    "stops": enriched_stops,
                }
            )

    final_go, final_off = pair_stations(list(station_buckets.values()), pairing_radius_m)
    all_stations = final_go + final_off

    matched_stop_slots = sum(
        1 for r in enriched_routes for s in r["stops"] if s["lat"] is not None
    )
    total_stop_slots = sum(len(r["stops"]) for r in enriched_routes)

    return {
        "meta": {
            "workplace": workplace,
            "stop_eta_coverage": eta_coverage,
            "generated_at": datetime.now().isoformat(timespec="seconds"),
            "pairing_radius_m": pairing_radius_m,
            "route_count": {
                "출근": len(go_routes),
                "퇴근": len(off_routes),
                "total": len(enriched_routes),
            },
            "station_count": {
                "출근": len(final_go),
                "퇴근": len(final_off),
                "total": len(all_stations),
                "출근_paired_300m": sum(1 for s in final_go if s["has_roundtrip_pair"]),
                "퇴근_paired_300m": sum(1 for s in final_off if s["has_roundtrip_pair"]),
            },
            "stop_slot_coord_coverage": {
                "matched": matched_stop_slots,
                "total": total_stop_slots,
                "ratio": round(matched_stop_slots / max(1, total_stop_slots), 4),
            },
        },
        "stations": all_stations,
        "routes": enriched_routes,
    }


def pair_stations(stations: list[dict], pairing_radius_m: float = PAIRING_RADIUS_M) -> tuple[list, list]:
    """Index opposite-direction stops within the same workplace by measured distance."""
    # Convert station buckets to list and perform 300m coordinate-based 출근 <-> 퇴근 pairing
    go_list = [b for b in stations if b["direction"] == "출근"]
    off_list = [b for b in stations if b["direction"] == "퇴근"]

    def attach_pairs_and_risks(
        src_list: list[dict],
        opp_list: list[dict],
    ) -> list[dict]:
        out = []
        for st in src_list:
            pairs = []
            for opp in opp_list:
                if st["workplace"] != opp["workplace"] or st.get("is_destination") or opp.get("is_destination"):
                    continue
                dist = haversine_m(st["lat"], st["lng"], opp["lat"], opp["lng"])
                if dist <= pairing_radius_m:
                    pairs.append(
                        {
                            "station_id": opp["id"],
                            "name": opp["name"],
                            "direction": opp["direction"],
                            "distance_m": round(dist, 1),
                            "lat": opp["lat"],
                            "lng": opp["lng"],
                            "route_count": len(opp["routes"]),
                            "work_types": sorted(opp["work_types"]),
                        }
                    )
            pairs.sort(key=lambda p: p["distance_m"])

            work_types = sorted(st["work_types"])
            risks: list[str] = []
            if not pairs:
                risks.append(
                    "퇴근정류장없음(300m)" if st["direction"] == "출근" else "출근정류장없음(300m)"
                )
            if work_types == ["교대조"]:
                risks.append("교대조전용")
            if len(st["routes"]) <= 1:
                risks.append("단일배차")

            st_routes = sorted(st["routes"], key=lambda x: x["stop_eta"] or x["departure"])
            out.append(
                {
                    "id": st["id"],
                    "name": st["name"],
                    "direction": st["direction"],
                    "workplace": st["workplace"],
                    "lat": st["lat"],
                    "lng": st["lng"],
                    "work_types": work_types,
                    "regions": sorted(st["regions"]),
                    "route_count": len(st_routes),
                    "routes": st_routes,
                    "paired_opposite_stations": pairs,
                    "has_roundtrip_pair": len(pairs) > 0,
                    "risks": risks,
                    **({"is_destination": True} if st.get("is_destination") else {}),
                }
            )
        return out

    final_go = attach_pairs_and_risks(go_list, off_list)
    final_off = attach_pairs_and_risks(off_list, go_list)
    return final_go, final_off


def main() -> None:
    parser = argparse.ArgumentParser(description="Build output/shuttle_master.json")
    parser.add_argument("--go-routes", default=str(OUTPUT_DIR / "shuttle_천안_출근_평일.json"))
    parser.add_argument("--off-routes", default=str(OUTPUT_DIR / "shuttle_천안_퇴근_평일.json"))
    parser.add_argument("--go-coords", default=str(OUTPUT_DIR / "stations_raw_출근.json"))
    parser.add_argument("--off-coords", default=str(OUTPUT_DIR / "stations_raw_퇴근.json"))
    parser.add_argument("--regions", default=str(OUTPUT_DIR / "regions_timetable.json"))
    parser.add_argument("--etas", default=str(OUTPUT_DIR / "stop_etas.json"))
    parser.add_argument("--verified-points", type=Path, default=POINTS_PATH)
    parser.add_argument("--out", default=str(OUTPUT_DIR / "shuttle_master.json"))
    args = parser.parse_args()

    go_routes = json.loads(Path(args.go_routes).read_text(encoding="utf-8"))
    off_routes = json.loads(Path(args.off_routes).read_text(encoding="utf-8"))
    go_raw = json.loads(Path(args.go_coords).read_text(encoding="utf-8")).get("stations", {})
    off_raw = json.loads(Path(args.off_coords).read_text(encoding="utf-8")).get("stations", {})
    regions = json.loads(Path(args.regions).read_text(encoding="utf-8")) if Path(args.regions).exists() else None
    etas = json.loads(Path(args.etas).read_text(encoding="utf-8")) if Path(args.etas).exists() else None

    points = read_verified_points(args.verified_points) if args.verified_points.is_file() else {}
    master = build_shuttle_master(go_routes, off_routes, go_raw, off_raw, regions, etas, verified_points=points)
    if SERVICE_DAY_NOTICES_PATH.is_file():
        master["service_day_notices"] = json.loads(SERVICE_DAY_NOTICES_PATH.read_text(encoding="utf-8"))
    payload = json.dumps(master, ensure_ascii=False, indent=2)
    out_path = Path(args.out)
    out_path.write_text(payload, encoding="utf-8")
    ext_data = ROOT / "chrome_extension" / "data" / "shuttle_master.json"
    ext_data.parent.mkdir(parents=True, exist_ok=True)
    ext_data.write_text(payload, encoding="utf-8")
    from src.export_map import export_local_map, package_extension_zip

    export_local_map(out_path, OUTPUT_DIR / "shuttle_map.html")
    package_extension_zip(ROOT / "chrome_extension", OUTPUT_DIR / "samsung_shuttle_extension.zip")
    print(f"Generated {out_path} & {ext_data} -> meta: {json.dumps(master['meta'], ensure_ascii=False)}")


if __name__ == "__main__":
    main()
