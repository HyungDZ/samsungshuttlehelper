"""Apply reviewed UVIS map observations without merging names across directions."""

import json
import math
import re
from pathlib import Path

POINTS_PATH = Path(__file__).resolve().parents[1] / "config" / "verified_stop_points.json"


def normalized_stop(name):
    return re.sub(r"\s+", "", name).rstrip(".")


def read_verified_points(path=POINTS_PATH):
    rows = json.loads(path.read_text(encoding="utf-8"))
    points = {}
    for row in rows:
        lat, lng = row["lat"], row["lng"]
        if (row["direction"] not in ("출근", "퇴근", "셔틀")
                or (row["direction"] == "셔틀" and not row.get("route"))
                or not row["workplace"] or not normalized_stop(row["name"])
                or not row["verified_from"].strip()
                or not all(isinstance(v, (float, int)) and math.isfinite(v) for v in (lat, lng))
                or not (33 <= lat <= 39 and 124 <= lng <= 132)):
            raise ValueError(f"Invalid verified stop observation: {row}")
        route = row.get("route", "")
        order = row.get("order", 0)
        departures = row.get("departures", [""])
        if route and (order < 1 or not departures or not all(departures)):
            raise ValueError(f"Route observations require a stop order and departure: {row}")
        if not route and (order or departures != [""]):
            raise ValueError(f"Unexpected scope for a station observation: {row}")
        name_key = (row["workplace"], row["direction"], normalized_stop(row["name"]))
        for departure in departures:
            key = (*name_key, route, departure, order)
            if key in points:
                raise ValueError(f"Duplicate verified stop observation: {key}")
            points[key] = row
    return points


def find_verified_point(points, workplace, direction, route, departure, stop):
    key = (workplace, direction, normalized_stop(stop["name"]))
    return points.get((*key, route, departure, stop["order"])) or points.get((*key, "", "", 0))


def point_provenance(row, default_accuracy="source_unknown"):
    """The UVIS observation log confirms map pins. Roadside evidence is a separate field."""
    evidence = row.get("roadside_evidence")
    if isinstance(evidence, str) and evidence.strip() and not row.get("approximate"):
        return {"point_accuracy": "roadside_verified", "point_evidence": evidence.strip()}
    if row.get("approximate"):
        return {"point_accuracy": "route_map_estimate"}
    return {"point_accuracy": default_accuracy}


def apply_mobile_points(schedule, points):
    for trip in schedule["routes"]:
        for stop in trip["stops"]:
            row = find_verified_point(points, trip["workplace"], trip["direction"], trip["name"], trip["departure"], stop)
            if row:
                stop["point"] = {k: row[k] for k in ("lat", "lng")}
                stop.pop("point_evidence", None)
                stop.update(point_provenance(row, "route_map_estimate"))
                if row.get("destination"):
                    stop["is_destination"] = True
                if row.get("route"):
                    stop["id"] = "|".join((
                        trip["workplace"], trip["direction"], trip["name"], str(stop["order"]), stop["name"],
                        str(row["lat"]), str(row["lng"]),
                    ))
    return schedule
