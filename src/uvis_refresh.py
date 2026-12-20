"""Build a local timetable from UVIS result cards and numbered station panels.

Inputs are saved UI observations. Importing or running this module never accesses a device.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import datetime
import hashlib
import json
import math
from pathlib import Path
import re

from src.merger import PAIRING_RADIUS_M, classify_work_type, pair_stations
from src.package_mobile import minutes_after, read, valid_time

DIRECTIONS = ("출근", "퇴근", "셔틀")
DAY_NAMES = {"디데이": "패밀리데이"}
NEXT_DAY = "휴일 다음 날 전용"


def compact(text):
    return re.sub(r"[\s\u200b\ufeff]", "", text)


def stop_key(name):
    return compact(name).lstrip("*").replace(",", "")


def summary_matches(card, rows):
    # UVIS suppresses commas within names on the card. Only the panel has stop numbers.
    names = [stop_key(row["name"]) for row in rows]
    card_names = [stop_key(s) for s in card["summary"].split(",")]
    return names == card_names


def time_status(card, panel):
    """Keep raw values even if UVIS repeats the start time or selects another trip."""
    start = card["departure"]
    selected = panel.get("selected_departure")
    if selected and selected != start:
        return "different_departure"
    rows = panel["stops"]
    times = [valid_time(row.get("app_eta")) for row in rows]
    if not any(times):
        return "blank"
    if len(rows) == 1:
        return "single_stop"
    if len(set(times) - {""}) < 2:
        return "repeated"
    if times[0] and rows[0]["order"] == 1 and times[0] != start:
        return "different_start"
    offsets = [minutes_after(stamp, start) for stamp in times if stamp]
    if sorted(offsets) != offsets or offsets[-1] > 360:
        return "time_order"
    if not selected and times[0] != start:
        return "unconfirmed_departure"
    return "scheduled"


def stop_rows(card, panel, direction):
    rows = panel["stops"]
    orders = [s["order"] for s in rows]
    if not rows or orders[0] < 1 or orders != sorted(set(orders)) or not all(stop_key(s["name"]) for s in rows):
        raise ValueError(f"Invalid station order for {card['name']} {orders}")
    if not summary_matches(card, rows):
        raise ValueError(f"Card and panel disagree for {card['departure']} {card['name']}")
    status = time_status(card, panel)
    result = []
    card_names = card["summary"].split(",")
    for index, row in enumerate(rows):
        raw = row.get("app_eta", "")
        name = row["name"].strip()
        stop = dict(order=row["order"], name=name, app_eta=raw,
                    eta=valid_time(raw) if status == "scheduled" else "", point=None)
        if name.startswith("*") or card_names[index].strip().startswith("*"):
            stop["starred"] = True
        if row["order"] == 1 and not (direction == "셔틀" and card["name"].startswith("임시주차장")):
            stop["boarding_time"] = card["departure"]
        if direction == "출근" and row["order"] in panel.get("campus_gates", ()):
            stop["is_destination"] = True
        if direction == "출근" and row is rows[-1] and stop_key(name).lower().rstrip(".") in {
            "회사", "천안캠퍼스", "천안사업장", "기흥sdi", "삼성sdi기흥", "기흥사업장",
            "삼성전자천안사업장", "삼성전자천안캠퍼스",
        }:
            stop["is_destination"] = True
        result.append(stop)
    return result, status


def inventory(directory):
    """Match every occurrence by screen position and full card, including identical buses."""
    panels = {}
    for path in (directory / "details").glob("*.json"):
        obs = read(path)
        key = (obs["workplace"], obs["direction"], obs["service_day"], obs["index"])
        if key in panels:
            raise ValueError(f"Duplicate panel at {key}")
        panels[key] = (path.stem, obs)
    sections = {}
    for f in sorted(directory.glob("*_*_*.json")):
        if f.stem.split("_")[1] not in DIRECTIONS:
            continue
        batch = read(f)
        key = batch["workplace"], batch["direction"], batch["service_day"]
        # Keep the literal company selector in JSON, even when its slash cannot be in a filename.
        filename = "_".join((key[0].replace("/", "·"), *key[1:]))
        if batch["complete"] is not True or key in sections or f.stem != filename:
            raise ValueError(f"Incomplete or duplicate UVIS section {f}")
        sections[key] = []
        for index, card in enumerate(batch["routes"], 1):
            stem, panel = panels.pop((*key, index), (None, None))
            if not panel or panel["card"] != card:
                raise ValueError(f"Missing or stale panel at {key} #{index}")
            if not valid_time(card["departure"]) or not valid_time(card["arrival"]) or not card["name"].strip():
                raise ValueError(f"Invalid route card at {key} #{index}")
            sections[key].append((stem, panel))
    if panels or not sections:
        raise ValueError(f"Unexpected panel inventory {len(panels)}")
    return sections


def identifier(*values):
    key = json.dumps(values, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]


def route_key(trip):
    return trip["workplace"], trip["direction"], trip["departure"], trip["name"]


def coverage(routes):
    stops = [s for r in routes for s in r["stops"]]
    return {
        "trips": len(routes), "cards": sum(r["same_time_bus_count"] for r in routes),
        "stops": len(stops), "points": sum(bool(s.get("point")) for s in stops),
        "eta": sum(bool(s["eta"]) for s in stops),
        "boarding_or_eta": sum(bool(s.get("boarding_time") or s["eta"]) for s in stops),
        "app_times": sum(bool(s["app_eta"]) for s in stops),
        "status": dict(Counter(r["time_status"] for r in routes)),
    }


def build_trips(sections, previous, points, regions):
    """Require explicit per-panel point evidence. Prior names alone cannot identify a platform."""
    old = {route_key(r): r for r in previous["mobile_commute"]["routes"]}
    groups = defaultdict(list)
    for (workplace, direction, original_day), records in sections.items():
        day = DAY_NAMES.get(original_day, original_day)
        trips = groups[day, workplace]
        seen = {}
        for stem, obs in records:
            card = obs["card"]
            stops, status = stop_rows(card, obs, direction)
            key = (workplace, direction, card["departure"], card["name"])
            prior = old.get(key, {})
            signature = (*key, card["arrival"], card["summary"], status, tuple(
                (s["order"], s["name"], s["app_eta"]) for s in stops
            ))
            if signature in seen:
                seen[signature]["same_time_bus_count"] += 1
                continue
            region = regions.get(stem, prior.get("region", ""))
            if workplace == "삼성전자 천안" and re.search(r"\[(?:DAY|SW|GY|G2)\]", card["name"], re.I):
                kind = "교대조"
            elif workplace == "삼성전자 천안" and "[장거리]" in card["name"]:
                kind = "일반_장거리"
            elif workplace == "삼성전자 천안" and any(tag in card["name"] for tag in ("[오피스]", "[근거리]")):
                kind = "일반_시내"
            elif direction == "셔틀":
                intersite = "기흥본사" in card["name"] or "→" in card["name"]
                kind = "일반_장거리" if intersite else "일반_시내"
            else:
                kind = prior.get("work_type") or classify_work_type(card["name"], card["departure"], direction, region)
            unique = identifier(day, *key, card["arrival"], card["summary"])
            trip = dict(
                id=unique, workplace=workplace, direction=direction, name=card["name"], region=region,
                service_day=day, departure=card["departure"], work_type=kind, time_status=status,
                route_end_time=card["arrival"], same_time_bus_count=1, stops=stops,
                uvis_card={"stop_summary": card["summary"], "end_time": card["arrival"],
                           "stop_list_departure": obs.get("selected_departure", "")},
            )
            if obs.get("clipped"):
                trip["campus_segment"] = True
            if obs.get("source") == "route_card":
                trip["stop_source"] = "route_card"
            entries = points.get(stem, {})
            for stop, raw_stop in zip(stops, obs["stops"], strict=True):
                name = stop["name"]
                location = entries.get(str(raw_stop.get("source_order", stop["order"])))
                if location:
                    lat, lng = location["lat"], location["lng"]
                    if (location["name"] != name or not location.get("evidence") or
                            not (33 < lat < 39 and 124 < lng < 132 and math.isfinite(lat + lng))):
                        raise ValueError(f"Bad point evidence {stem} {stop['order']}")
                    stop.update(point={"lat": lat, "lng": lng}, point_accuracy="route_map_estimate")
                identity = (workplace, direction, stop_key(name))
                if stop["point"]:
                    stop["id"] = identifier(*identity, lat, lng)
                elif workplace == "삼성전자 천안":
                    # Group unlocated timetable entries for search only. No geographic pairing.
                    stop["id"] = identifier(*identity, "unlocated")
                else:
                    stop["id"] = identifier(*identity, unique, stop["order"])
            seen[signature] = trip
            trips.append(trip)
        counts = Counter(map(route_key, trips))
        for trip in trips:
            current_key = route_key(trip)
            if counts[current_key] > 1:
                trip["same_departure_variant"] = True
            elif day == "평일" and current_key in old:
                trip["id"] = old[current_key]["id"]
    return groups


def commute_index(weekday):
    """The desktop index contains only weekday commute trips. The schedule includes shuttles too."""
    buckets = {}
    routes = []
    for trip in weekday:
        if trip["direction"] not in ("출근", "퇴근"):
            continue
        workplace = trip["workplace"]
        direction = trip["direction"]
        rid = trip["id"]
        common = dict(route_id=rid, route_name=trip["name"], region=trip["region"], work_type=trip["work_type"],
                      departure=trip["departure"], arrival=trip["route_end_time"])
        indexed = []
        for s in trip["stops"]:
            stop = dict(order=s["order"], name=s["name"], eta=s["eta"], lat=None, lng=None, coord_match="unmatched")
            if s.get("is_destination"):
                stop["is_destination"] = True
            indexed.append(stop)
            if not s["point"]:
                continue
            stop.update(**s["point"], station_id=s["id"], coord_match=s["point_accuracy"])
            bucket = buckets.setdefault(s["id"], dict(
                id=s["id"], name=s["name"], workplace=workplace, direction=direction, **s["point"],
                work_types=set(), regions=set(), routes=[],
            ))
            if s.get("is_destination"):
                bucket["is_destination"] = True
            bucket["work_types"].add(trip["work_type"])
            if trip["region"]:
                bucket["regions"].add(trip["region"])
            bucket["routes"].append(dict(**common, stop_order=s["order"], stop_eta=s["eta"]))
        routes.append(dict(**common, workplace=workplace, direction=direction, stops=indexed,
                           same_time_bus_count=trip["same_time_bus_count"]))
    go, off = pair_stations(list(buckets.values()))
    count = Counter(r["direction"] for r in routes)
    slots = [s for r in routes for s in r["stops"]]
    matched = sum(bool(s.get("station_id")) for s in slots)
    meta = {
        "workplaces": sorted({r["workplace"] for r in weekday}),
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "pairing_radius_m": PAIRING_RADIUS_M,
        "route_count": {**count, "total": len(routes)},
        "station_count": {
            "출근": len(go), "퇴근": len(off), "total": len(go) + len(off),
            "출근_paired_300m": sum(s["has_roundtrip_pair"] for s in go),
            "퇴근_paired_300m": sum(s["has_roundtrip_pair"] for s in off),
        },
        "stop_slot_coord_coverage": {"matched": matched, "total": len(slots), "ratio": round(matched / max(len(slots), 1), 4)},
        "stop_eta_coverage": {"source": len(slots), "applied": sum(bool(s["eta"]) for s in slots)},
    }
    return dict(stations=go + off, routes=routes, meta=meta)


def build_master(sections, previous, points, regions):
    groups = build_trips(sections, previous, points, regions)
    weekdays = []
    special = defaultdict(dict)
    notices = {}
    stats = defaultdict(dict)
    for (day, place), trips in sorted(groups.items(), key=lambda pair: (pair[0][1] != "천안", pair[0][0])):
        if day == "평일":
            weekdays.extend(trips)
            limited = [dict(r, service_day=NEXT_DAY) for r in trips if r["departure"] == "09:10"
                       and r["direction"] == "출근" and "휴일다음날만운행" in compact(r["name"])]
            if limited:
                special[NEXT_DAY][place] = limited
        else:
            special[day][place] = trips
        stats[place][day] = {direction: coverage([r for r in trips if r["direction"] == direction])
                             for direction in DIRECTIONS}
    for place, records in stats.items():
        parts = []
        for day in ("평일", "토요일", "휴일", "월요일", "패밀리데이"):
            if day not in records:
                continue
            n = sum(r["trips"] for r in records[day].values())
            parts.append(f"{day} {n}회차" if n else f"{day} 조회 결과 없음")
        notices[place] = "UVIS " + " · ".join(parts)
    for routes in groups.values():
        ids = [r["id"] for r in routes]
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate trip IDs")
    master = commute_index(weekdays)
    master["service_day_notices"] = notices
    master["mobile_commute"] = dict(service_day="평일", routes=weekdays, service_days=special)
    master["meta"]["timetable_coverage"] = stats
    return master


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory of result cards and numbered UI panels")
    parser.add_argument("--previous", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    sections = inventory(args.source)
    previous = read(args.previous)
    master = build_master(sections, previous, read(args.source / "points.json"), read(args.source / "regions.json"))
    payload = json.dumps(master, ensure_ascii=False, separators=(",", ":"))
    args.out.parent.mkdir(exist_ok=True, parents=True)
    args.out.write_text(payload, encoding="utf-8")
    print(json.dumps(master["meta"]["timetable_coverage"], ensure_ascii=False))


if __name__ == "__main__":
    main()
