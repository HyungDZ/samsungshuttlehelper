"""Stage a new Samsung Electronics workplace from saved UVIS UI observations."""

import argparse
import json
import re
from pathlib import Path

from src.uvis_refresh import build_master, commute_index, inventory, read, stop_key, summary_matches, valid_time

SOURCE = "삼성전자(온양/천안)"
FILE_KEY = SOURCE.replace("/", "·")
PLACE = "삼성전자 천안"
ENDPOINT = re.compile(
    r"(?:삼성전자)?천안(?:사업장|캠퍼스|캠(?:정문|서문))"
    r"(?:\(근거리\)|\d+(?:-\d+)?번홈|[AB]\d+홈|\(퇴근\))?(?:\(천안\))?")
OTHER_SITE = re.compile(
    r"(?:온양|아산)\)?\d*(?:사업장|캠)|삼성전자\(?(?:온양|아산)|삼성SDI|삼성디스플레이"
    r"|^(?:온양|아산)$|(?:온양|아산)[/·↔→-]천안|천안[/·↔→-](?:온양|아산)(?!역)", re.I)


def card_inventory(directory):
    """Use the visible ordered stop summary when no numbered panel has been captured."""
    sections = {}
    for path in sorted(directory.glob(f"{FILE_KEY}_*_*.json")):
        batch = read(path)
        direction, day = batch["direction"], batch["service_day"]
        if (batch["workplace"] not in (SOURCE, FILE_KEY) or batch["complete"] is not True
                or path.stem != f"{FILE_KEY}_{direction}_{day}" or direction not in ("출근", "퇴근")):
            raise ValueError(f"Unexpected or incomplete screen: {path}")
        records = sections[SOURCE, direction, day] = []
        for index, card in enumerate(batch["routes"], 1):
            stem = f"{direction}-{day}-{index:04d}"
            if not card["name"].strip() or not all(valid_time(card[k]) for k in ("arrival", "departure")):
                raise ValueError(f"Invalid route card {stem}")
            detail = directory / "details" / f"{stem}.json"
            if detail.is_file():
                obs = read(detail)
                if (obs["card"] != card or obs["direction"] != direction or obs["service_day"] != day
                        or obs["workplace"] != SOURCE or obs["index"] != index):
                    raise ValueError(f"Stale stop panel {stem}")
            else:
                stops = [dict(name=name.strip(), order=i) for i, name in enumerate(card["summary"].split(","), 1)]
                obs = dict(card=card, stops=stops, source="route_card")
            records.append((stem, obs))
    if not sections:
        raise ValueError("No UVIS cards")
    return sections


def cheonan_segment(direction, obs):
    """Keep only the Cheonan commute. Never transfer a removed terminal's time."""
    card, rows = obs["card"], obs["stops"]
    if not stop_key(card["name"]).startswith("천안캠") or not summary_matches(card, rows):
        return obs
    names = [stop_key(row["name"]) for row in rows]
    omit = {i for i, name in enumerate(names) if re.match(r"^(온양|아산)캠퍼스", name)}
    if not omit or 0 in omit or len(rows) - len(omit) < 2:
        return obs
    if any(row["order"] != i + 1 for i, row in enumerate(rows)):
        return obs
    kept = [dict(row, source_order=row["order"]) for i, row in enumerate(rows) if i not in omit]
    for i, row in enumerate(kept, 1):
        row["order"] = i
    clipped = dict(card, summary=",".join(row["name"] for row in kept),
                   arrival="" if len(rows) - 1 in omit else card["arrival"])
    return dict(obs, card=clipped, stops=kept, clipped=True)


def exclusion_reason(direction, obs):
    if direction not in ("출근", "퇴근"):
        return "통근편 아님"
    rows = obs["stops"]
    card = obs["card"]
    names = [stop_key(s["name"]).rstrip(".") for s in rows]
    if len(rows) < 2 or not all(names) or not summary_matches(card, rows):
        return "노선 요약과 정류장 목록 대조 필요"
    if [s["order"] for s in rows] != list(range(1, len(rows) + 1)):
        return "정류장 번호 누락 또는 중복"
    if any(OTHER_SITE.search(s) for s in [stop_key(card["name"]), *names]):
        return "다른 사업장 포함"
    if not ENDPOINT.fullmatch(names[-1 if direction == "출근" else 0]):
        return "천안 사업장 미확인"
    if all(ENDPOINT.fullmatch(name) for name in names):
        return "사업장 내부 이동"
    return None


def select_sections(sections, *, trim=False):
    selected, skipped = {}, {}
    for (place, direction, day), records in sections.items():
        if place not in (SOURCE, FILE_KEY):
            raise ValueError(f"Expected {SOURCE}, got {place}")
        for stem, obs in records:
            if trim:
                obs = cheonan_segment(direction, obs)
            reason = exclusion_reason(direction, obs)
            if reason:
                skipped[stem] = reason
            else:
                # Multiple campus gates are destinations, never nearby boarding stops.
                gates = [row["order"] for row in obs["stops"]
                         if direction == "출근" and ENDPOINT.fullmatch(stop_key(row["name"]).rstrip("."))]
                selected.setdefault((PLACE, direction, day), []).append((stem, dict(obs, campus_gates=gates)))
    return selected, skipped


def review(sections, skipped, *, trim=False):
    """Show enough UI evidence to locate each excluded card without opening every panel."""
    for (_, direction, day), records in sections.items():
        for stem, obs in records:
            if trim and stem not in skipped:
                obs = cheonan_segment(direction, obs)
            card, stops = obs["card"], obs["stops"]
            yield dict(panel=stem, day=day, direction=direction, departure=card["departure"],
                       route=card["name"], first=stops[0]["name"] if stops else "",
                       last=stops[-1]["name"] if stops else "",
                       source=obs.get("source", "stop_panel"),
                       reason=skipped.get(stem, "천안 구간만 포함" if obs.get("clipped") else "포함"))


def append_workplace(previous, selected, points, regions):
    old = previous["mobile_commute"]
    if (PLACE in previous["meta"]["workplaces"] or any(t["workplace"] == PLACE for t in old["routes"])
            or any(PLACE in v for v in old["service_days"].values())):
        raise ValueError("Existing Samsung Electronics data requires a separate refresh")
    if any(place != PLACE for place, _, _ in selected):
        raise ValueError(f"Expected only {PLACE}")
    for direction in ("출근", "퇴근"):
        if not selected.get((PLACE, direction, "평일")):
            raise ValueError(f"Missing verified weekday {direction}")
    extra = build_master(selected, previous, points, regions)
    new = extra["mobile_commute"]
    routes = old["routes"] + new["routes"]
    days = dict(old["service_days"])
    for day, places in new["service_days"].items():
        days[day] = {**days.get(day, {}), **places}
    result = commute_index(routes)
    result["meta"]["timetable_coverage"] = {
        **previous["meta"]["timetable_coverage"], **extra["meta"]["timetable_coverage"]}
    return {**previous, **result, "mobile_commute": dict(old, routes=routes, service_days=days),
            "service_day_notices": {**previous["service_day_notices"], **extra["service_day_notices"]}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--previous", type=Path, default=Path("output/shuttle_master.json"))
    parser.add_argument("--out", type=Path, help="New candidate file. Omit to review only.")
    parser.add_argument("--cards", action="store_true", help="Allow card summaries without intermediate times")
    parser.add_argument("--trim", action="store_true", help="Remove Onyang campus stops on Cheonan services")
    args = parser.parse_args()
    sections = card_inventory(args.source) if args.cards else inventory(args.source)
    selected, skipped = select_sections(sections, trim=args.trim)
    print(json.dumps({"included": [stem for rows in selected.values() for stem, _ in rows],
                      "excluded": skipped, "cards": list(review(sections, skipped, trim=args.trim))},
                     ensure_ascii=False, indent=2))
    if args.out:
        result = append_workplace(read(args.previous), selected, read(args.source / "points.json"),
                                  read(args.source / "regions.json"))
        with args.out.open("x", encoding="utf-8") as stream:
            json.dump(result, stream, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
