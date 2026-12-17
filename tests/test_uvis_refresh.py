"""Offline UVIS card and numbered stop-list regression tests."""


def test_uvis_panel_times_and_literal_commas():
    from src.uvis_refresh import stop_rows
    card = {"departure": "23:30", "name": "A", "summary": "회사,역 1번 출구,공원"}
    panel = {"selected_departure": "23:30", "stops": [
        {"name": "회사", "order": 1, "app_eta": "23:30"},
        {"name": "역, 1번 출구", "order": 2, "app_eta": "23:55"},
        {"name": "공원", "order": 3, "app_eta": "00:05"},
    ]}
    stops, reason = stop_rows(card, panel, "퇴근")
    assert reason == "scheduled" and stops[2]["eta"] == "00:05"
    assert stops[1]["name"] == "역, 1번 출구"
    panel["selected_departure"] = "19:30"
    assert stop_rows(card, panel, "퇴근")[1] == "different_departure"
    panel["selected_departure"] = "23:30"
    for row in panel["stops"]:
        row["app_eta"] = "23:30"
    stops, reason = stop_rows(card, panel, "퇴근")
    assert reason == "repeated"
    assert stops[0]["boarding_time"] == "23:30"
    assert not stops[2]["eta"] and stops[2]["app_eta"] == "23:30"


def test_uvis_card_multiplicity_and_service_day_isolation():
    from src.uvis_refresh import build_master
    card = {"name": "기숙사", "departure": "07:05", "arrival": "07:20", "summary": "기숙사,회사"}
    obs = {"card": card, "selected_departure": "07:05", "stops": [
        {"name": "기숙사", "order": 1, "app_eta": "07:05"},
        {"name": "회사", "order": 2, "app_eta": "07:20"},
    ]}
    another = dict(obs, card=dict(card, arrival="07:25"))
    sections = {
        ("천안", "출근", "평일"): [("1", obs), ("2", another), ("3", another)],
        ("천안", "출근", "토요일"): [("4", obs)],
        ("기흥", "퇴근", "토요일"): [],
    }
    master = build_master(sections, {"mobile_commute": {"routes": []}}, {}, {})
    timetable = master["mobile_commute"]
    first, second = timetable["routes"]
    assert first["id"] != second["id"] and second["same_time_bus_count"] == 2
    assert first["same_departure_variant"] and first["stops"][-1]["is_destination"]
    assert len(timetable["service_days"]["토요일"]["천안"]) == 1
    assert timetable["service_days"]["토요일"]["기흥"] == []
    assert master["meta"]["route_count"]["total"] == 2
