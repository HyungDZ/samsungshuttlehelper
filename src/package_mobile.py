"""Build an unpacked extension and ZIP from local timetable and pin records."""

import argparse
import json
import math
import re
import shutil
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

from src.merger import _build_eta_lookup, _trip_key, classify_work_type
from src.verified_stop_points import (
    POINTS_PATH, apply_mobile_points, normalized_stop, point_provenance, read_verified_points,
)

ROOT = Path(__file__).resolve().parents[1]
WORKPLACES = ("천안", "기흥")
TIME = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")
VERIFIED_TRIPS_PATH = ROOT / "config" / "verified_mobile_trips.json"
GIHEUNG_CARDS_PATH = ROOT / "output" / "giheung_weekday_route_inventory.json"
GIHEUNG_STOP_LISTS_PATH = ROOT / "output" / "uvis_giheung_weekday_stop_lists.json"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def valid_time(value):
    return value if isinstance(value, str) and TIME.fullmatch(value) else ""


def minutes_after(time, departure):
    hour, minute = map(int, time.split(":"))
    start_hour, start_minute = map(int, departure.split(":"))
    return ((hour - start_hour) * 60 + minute - start_minute) % (24 * 60)


def stop_key(workplace, direction, name):
    return (workplace, direction, normalized_stop(name))


def build_mobile_data(schedule_dir, pin_rows=()):
    pins = {}
    for row in pin_rows:
        key = stop_key(row["workplace"], row["direction"], row["name"])
        lat, lng = row["lat"], row["lng"]
        if (
            key[0] not in WORKPLACES or key[1] not in ("출근", "퇴근")
            or not str(row.get("verified_from") or "").strip()
            or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (lat, lng))
            or not (33 <= lat <= 39 and 124 <= lng <= 132)
            or key in pins
        ):
            raise ValueError(f"Invalid or duplicate verified pin: {key}")
        pins[key] = row

    routes = []
    matched_pins = set()
    for workplace in WORKPLACES:
        data = read(schedule_dir / f"stop_etas_{workplace}.json")
        if data["workplace"] != f"삼성SDI({workplace})" or data["service_day"] != "평일":
            raise ValueError(f"Unexpected timetable source for {workplace}")
        for route_id, route in data["routes"].items():
            direction = route["direction"]
            departure = valid_time(route["departure"])
            if not departure or direction not in ("출근", "퇴근"):
                raise ValueError(f"Unexpected timetable trip: {route_id}")
            stops = []
            popup = route.get("popup_departure")
            reported_times = {valid_time(s.get("eta")) for s in route["stops"]}
            trusted = (not popup or popup == departure) and len(reported_times - {""}) > 1
            for stop in route["stops"]:
                name = stop["name"]
                key = stop_key(workplace, direction, name)
                pin = pins.get(key)
                if pin:
                    matched_pins.add(key)
                stops.append({
                    "id": "|".join(key),
                    "name": name,
                    "order": stop["order"],
                    "eta": valid_time(stop.get("eta")) if trusted else "",
                    "app_eta": stop.get("app_eta") or stop.get("eta") or "",
                    "point": {k: pin[k] for k in ("lat", "lng")} if pin else None,
                    **(point_provenance(pin) if pin else {}),
                })
            routes.append({
                "id": f"{workplace}|{route_id}",
                "workplace": workplace,
                "direction": direction,
                "departure": departure,
                "name": route["route_name"],
                "region": route.get("region", ""),
                "work_type": classify_work_type(route["route_name"], departure, direction, route.get("region", "")),
                "stops": sorted(stops, key=lambda s: s["order"]),
            })
    if set(pins) != matched_pins:
        raise ValueError(f"Verified pins missing from timetable: {set(pins) - matched_pins}")
    return {"service_day": "평일", "routes": routes}


def merge_mobile_etas(schedule, source):
    """Apply confirmed stop numbers and fill missing times from the weekday stop popup."""
    if source.get("service_day") not in (None, "평일"):
        raise ValueError("Expected weekday stop observations")
    targets = [
        (trip["direction"], {**trip, "route_name": trip["name"]})
        for trip in schedule["routes"]
    ]
    workplace = source.get("workplace") or "천안"
    observations = defaultdict(list)
    for row in source.get("routes", {}).values():
        observations[_trip_key(row.get("workplace") or workplace, row["direction"], row)].append(row)
    target_keys = [_trip_key(target["workplace"], direction, target) for direction, target in targets]
    target_counts = Counter(target_keys)

    def stop_names(stops):
        return [normalized_stop(stop["name"].strip().lstrip("*")) for stop in stops]

    for (_, target), key in zip(targets, target_keys):
        records = observations[key]
        if len(records) != 1 or target_counts[key] != 1 or not records[0].get("stop_order_verified"):
            continue
        source_stops = records[0]["stops"]
        target_stops = target["stops"]
        # Reuse existing stop records only when both lists show the same names in sequence.
        orders = [s["order"] for s in source_stops]
        if stop_names(source_stops) != stop_names(target_stops) or not all(type(n) is int and n > 0 for n in orders):
            continue
        if orders != sorted(set(orders)):
            continue
        for stop, order in zip(target_stops, orders):
            stop["order"] = order
    lookup, _ = _build_eta_lookup(source, targets, "천안")
    applied = 0
    for trip, key in zip(schedule["routes"], target_keys):
        times = lookup.get(key, {})
        # The popup can repeat a departure in every row or show a different trip's timetable.
        if len(set(times.values())) < 2 or times.get(1) != trip["departure"]:
            continue
        for stop in trip["stops"]:
            eta = times.get(stop["order"])
            if eta and not stop.get("eta"):
                stop["eta"] = stop["app_eta"] = eta
                applied += 1
    return applied


def merge_verified_trips(schedule, source):
    """Apply route cards and numbered stops from the same UVIS weekday trip."""
    if source["service_day"] != schedule["service_day"]:
        raise ValueError("Verified trips and timetable must use the same service day")
    routes = schedule["routes"]
    indexed = {(r["workplace"], r["direction"], r["departure"], r["name"]): r for r in routes}
    seen = set()
    for row in source["routes"]:
        workplace, direction, departure, name = key = (
            row["workplace"], row["direction"], row["departure"], row["name"]
        )
        stops = row["stops"]
        boarding = row.get("boarding_time")
        ending = row.get("route_end_time")
        if (key in seen or workplace not in WORKPLACES or direction not in ("출근", "퇴근")
                or not name.strip() or not valid_time(departure) or not row["verified_from"]
                or not stops or [s["order"] for s in stops] != list(range(1, len(stops) + 1))
                or not all(normalized_stop(s["name"]) for s in stops)
                or (boarding is not None and boarding != departure)
                or (ending is not None and not valid_time(ending))):
            raise ValueError(f"Invalid verified timetable observation: {key}")
        seen.add(key)

        trip = indexed.get(key)
        if trip is None:
            region = row.get("region", "")
            trip = dict(id="|".join((*key, "UVIS")), workplace=workplace, direction=direction,
                        departure=departure, name=name, region=region,
                        work_type=classify_work_type(name, departure, direction, region), stops=[
                            dict(id="|".join(stop_key(workplace, direction, s["name"])),
                                 name=s["name"], order=s["order"], eta="", point=None) for s in stops
                        ])
            routes.append(trip)
        if [(s["order"], s["name"]) for s in trip["stops"]] != [(s["order"], s["name"]) for s in stops]:
            raise ValueError(f"Verified timetable stop sequence differs: {key}")
        if boarding:
            trip["stops"][0]["boarding_time"] = boarding
        if ending:
            trip["route_end_time"] = ending
        for dest, observation in zip(trip["stops"], stops):
            if eta := valid_time(observation.get("eta")):
                if dest.get("eta") and eta != dest["eta"]:
                    raise ValueError(f"Verified timetable stop time differs: {key}, {dest['order']}")
                dest["eta"] = eta


def merge_giheung_route_cards(schedule, inventory, observations):
    """Retain each UVIS card and attach numbered stops only after a matching UI read."""
    if inventory["service_day"] != schedule["service_day"] or inventory["workplace"] != "삼성SDI(기흥)":
        raise ValueError("Expected Samsung SDI Giheung cards for the same service day")
    indexed = {(r["direction"], r["departure"], r["name"]): r
               for r in schedule["routes"] if r["workplace"] == "기흥"}
    templates = defaultdict(dict)
    for observation_key, observation in observations.items():
        if observation["summary_match"]:
            direction = observation_key.split("|", 1)[0]
            sequence = tuple((s["order"], s["name"]) for s in observation["stops"])
            templates[(direction, observation["route"], observation["stop_names"])][sequence] = observation
    seen = set()
    for direction, section in inventory["sections"].items():
        if direction not in ("출근", "퇴근", "셔틀"):
            raise ValueError(f"Unexpected Giheung menu: {direction}")
        for card in section["routes"]:
            departure, name = card["departure"], card["route"]
            key = (direction, departure, name)
            if (key in seen or not valid_time(departure) or not valid_time(card["arrival"])
                    or not name.strip() or not card["stop_names"].strip()):
                raise ValueError(f"Invalid Giheung route card: {key}")
            seen.add(key)
            trip = indexed.get(key)
            if trip is None:
                trip = dict(id="|".join(("기흥", *key, "UVIS")), workplace="기흥", direction=direction,
                            departure=departure, name=name, region="", stops=[],
                            work_type=classify_work_type(name, departure, direction, ""))
                schedule["routes"].append(trip)
            trip["uvis_card"] = {**trip.get("uvis_card", {}),
                                 "stop_summary": card["stop_names"], "end_time": card["arrival"]}

            observation = observations.get("|".join(key))
            same_departure = bool(observation and observation["summary_match"])
            if same_departure:
                if any(observation[field] != card[field] for field in ("route", "departure", "arrival", "stop_names")):
                    raise ValueError(f"Stop list was opened from a different route card: {key}")
            elif observation is None:
                # An identical route card list can confirm ordering. Its times belong to its own trip.
                candidates = templates[(direction, name, card["stop_names"])]
                if len(candidates) == 1:
                    observation = next(iter(candidates.values()))
            if not observation or not observation["summary_match"]:
                continue
            stops = observation["stops"]
            orders = [s["order"] for s in stops]
            if (not orders or orders != sorted(set(orders)) or orders[0] < 1
                    or not all(normalized_stop(s["name"]) for s in stops)):
                raise ValueError(f"Invalid Giheung stop list: {key}")
            if not trip["stops"]:
                trip["stops"] = [
                    dict(id="|".join(stop_key("기흥", direction, s["name"])), name=s["name"],
                         order=s["order"], eta="", point=None)
                    for s in stops
                ]
                if orders[0] == 1 and (direction != "셔틀" or not name.startswith("임시주차장")):
                    trip["stops"][0]["boarding_time"] = departure
                if (direction == "출근"
                        and normalized_stop(stops[-1]["name"]).lower() in {"기흥sdi", "삼성sdi기흥"}):
                    trip["stops"][-1]["is_destination"] = True
            if (direction == "출근"
                    and trip["stops"]
                    and normalized_stop(trip["stops"][-1]["name"]).lower() in {"기흥sdi", "삼성sdi기흥"}):
                trip["stops"][-1]["is_destination"] = True
            if [(s["order"], s["name"]) for s in trip["stops"]] != [(s["order"], s["name"]) for s in stops]:
                continue
            if same_departure or "stop_list_departure" not in trip["uvis_card"]:
                trip["uvis_card"]["stop_list_departure"] = observation["departure"]
            times = [valid_time(s.get("eta")) for s in stops]
            offsets = [minutes_after(time, departure) for time in times if time]
            selected_departure = observation.get("eta_recheck", {}).get("selected_departure")
            if (same_departure and orders[0] == 1 and times[0] == departure
                    and (len(stops) == 1 or len(set(offsets)) > 1) and offsets == sorted(offsets)
                    and (selected_departure == departure or offsets[-1] <= minutes_after(card["arrival"], departure))):
                for stop, eta in zip(trip["stops"], times):
                    if eta and not stop["eta"]:
                        stop["eta"] = stop["app_eta"] = eta


def label_inherited_points(schedule, collector_points):
    """Keep inherited coordinates and reconcile their source against saved UI observations."""
    for trip in schedule["routes"]:
        known = collector_points.get((trip["workplace"], trip["direction"]), set())
        for stop in trip["stops"]:
            stop.pop("point_evidence", None)
            point = stop.get("point")
            if not point:
                stop.pop("point_accuracy", None)
                continue
            is_map_pin = (point["lat"], point["lng"]) in known or stop.get("point_accuracy") == "route_map_estimate"
            stop["point_accuracy"] = "route_map_estimate" if is_map_pin else "source_unknown"


def load_collector_points(output_dir):
    points = {}
    for direction in ("출근", "퇴근"):
        path = output_dir / f"stations_raw_{direction}.json"
        if path.is_file():
            points["천안", direction] = {
                (row["lat"], row["lng"]) for row in read(path)["stations"].values()
                if "lat" in row and "lng" in row
            }
    return points


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source_data = parser.add_mutually_exclusive_group(required=True)
    source_data.add_argument("--schedule-dir", type=Path)
    source_data.add_argument("--from-release", type=Path, help="Previous ZIP whose mobile timetable will be reused")
    parser.add_argument("--pins", type=Path, help="JSON array of verified workplace/direction/name/lat/lng/verified_from records")
    parser.add_argument("--verified-points", type=Path, help="Override observations for --from-release")
    parser.add_argument("--etas", type=Path, help="Local stop time and order observations for --from-release")
    parser.add_argument("--verified-trips", type=Path, default=VERIFIED_TRIPS_PATH,
                        help="Local verified route and timetable observations")
    parser.add_argument("--giheung-cards", type=Path, default=GIHEUNG_CARDS_PATH,
                        help="Local UVIS weekday route card inventory")
    parser.add_argument("--giheung-stop-lists", type=Path, default=GIHEUNG_STOP_LISTS_PATH,
                        help="Local numbered stop lists captured from UVIS")
    parser.add_argument("--out", required=True, type=Path, help="New directory for the local extension package")
    args = parser.parse_args()
    if args.from_release:
        if args.pins:
            parser.error("--pins is used with --schedule-dir")
        with ZipFile(args.from_release) as previous:
            data = json.loads(previous.read("data/shuttle_master.json"))["mobile_commute"]
        label_inherited_points(data, load_collector_points(ROOT / "output"))
        if args.verified_trips.is_file():
            merge_verified_trips(data, read(args.verified_trips))
    else:
        if args.verified_points or args.etas:
            parser.error("--verified-points and --etas are used with --from-release")
        data = build_mobile_data(args.schedule_dir, read(args.pins) if args.pins else [])
        if args.verified_trips.is_file():
            merge_verified_trips(data, read(args.verified_trips))
    if args.giheung_cards.is_file() and data["service_day"] == "평일":
        observations = read(args.giheung_stop_lists) if args.giheung_stop_lists.is_file() else {}
        merge_giheung_route_cards(data, read(args.giheung_cards), observations)
    if args.from_release:
        if args.etas:
            print(f"Added verified stop ETAs: {merge_mobile_etas(data, read(args.etas))}")
        path = args.verified_points or POINTS_PATH
        if path.is_file():
            data = apply_mobile_points(data, read_verified_points(path))
    source = ROOT / "chrome_extension"
    master = read(source / "data" / "shuttle_master.json")
    master["mobile_commute"] = data
    args.out.mkdir(parents=True, exist_ok=False)
    unpacked = args.out / "chrome_extension"
    shutil.copytree(source, unpacked)
    path = unpacked / "data" / "shuttle_master.json"
    path.write_text(json.dumps(master, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(shutil.make_archive(str(args.out / "samsung_shuttle_mobile"), "zip", unpacked))
    print(f"Mobile timetable: {len(data['routes'])} trips, {sum(len(r['stops']) for r in data['routes'])} stop records")


if __name__ == "__main__":
    main()
