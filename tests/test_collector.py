"""Offline regressions for station identity and Unicode anchor input."""

from unittest.mock import Mock, call

import pytest

from src.calibration import MapCalibration, haversine_m
from src.collector import _load_checkpoint, _record_marker_frame, _save_checkpoint
from src.detector import StopMarker
from src.device import RID_BTN_MOVE, RID_EDIT_SEARCH_ADDR, UvisDevice
from src.merger import build_shuttle_master


CAL = MapCalibration(k_lat=0.000002, k_lng=0.00000225)
CENTER = (37.0, 127.0)


def marker(x, *, overlapped=False):
    return StopMarker(x, 1000, x, 1039, 39, 4000, 40, overlapped, False)


def record(checkpoint, frame, markers, names):
    dev = Mock(spec=UvisDevice)
    dev.tap_marker_and_read_name.side_effect = [("출근", name) for name in names]
    _record_marker_frame(dev, CAL, checkpoint, "출근", markers, CENTER, frame)
    assert dev.tap_marker_and_read_name.call_args_list == [
        ((m.cx, m.cy), {}) for m in markers
    ]


def test_nearby_different_names_are_tapped_and_repeat_observations_merge(tmp_path):
    path = tmp_path / "checkpoint.json"
    data = _load_checkpoint(path)
    record(data, "tile:1", [marker(500)], ["A"])
    _save_checkpoint(path, data)
    data = _load_checkpoint(path)
    record(data, "tile:2", [marker(600), marker(502)], ["B", "A"])
    _save_checkpoint(path, data)
    a, b = data["stations"].values()
    assert data["stats"]["taps_performed"] == 3
    assert a["obs_count"] == 2 and b["obs_count"] == 1
    assert a["lng"] == round(CAL.pixel_to_latlng(501, 1039, *CENTER)[1], 6)
    assert haversine_m(a["lat"], a["lng"], b["lat"], b["lng"]) == pytest.approx(20, abs=0.4)


def test_coviewed_same_name_platforms_split_without_assigning_old_observations(tmp_path):
    path = tmp_path / "checkpoint.json"
    legacy = _load_checkpoint(path)
    record(legacy, "old", [marker(540)], ["A"])
    _save_checkpoint(path, legacy)
    data = _load_checkpoint(path)
    record(data, "tile:1", [marker(500), marker(600)], ["A", "A"])
    record(data, "tile:2", [marker(501), marker(598)], ["A", "A"])
    record(data, "tile:3", [marker(550)], ["A"])
    _save_checkpoint(path, data)
    actual = _load_checkpoint(path)["stations"]["A"]
    assert actual["observations"] == legacy["stations"]["A"]["observations"]
    assert [p["obs_count"] for p in actual["platforms"]] == [2, 2]
    assert {p["separation_frame"] for p in actual["platforms"]} == {"tile:1"}
    assert [p["frame"] for p in actual["unresolved_observations"]] == ["tile:3"]
    go = [{"route_name": "A", "departure": "09:00", "stops": [{"name": "A", "order": 1}]}]
    master = build_shuttle_master(go, [], {"A": actual}, {})
    stop = master["routes"][0]["stops"][0]
    assert stop["coord_match"] == "ambiguous_platform"
    assert stop["lat"] is None and stop["lng"] is None


def test_same_name_without_separation_evidence_keeps_uncertain_hits_unassigned(tmp_path):
    data = _load_checkpoint(tmp_path / "checkpoint.json")
    record(data, "tile:1", [marker(500)], ["A"])
    record(data, "tile:2", [marker(740)], ["A"])
    record(data, "tile:3", [marker(500, overlapped=True), marker(550, overlapped=True)], ["A", "A"])
    actual = data["stations"]["A"]
    assert len(actual["observations"]) == 1 and "platforms" not in actual
    assert [p["frame"] for p in actual["unresolved_observations"]] == ["tile:2", "tile:3", "tile:3"]


def test_unicode_anchor_replaces_focused_input_with_action_spacing():
    dev = object.__new__(UvisDevice)
    dev.d = Mock()
    dev.wait_action = Mock()
    trace = Mock()
    trace.attach_mock(dev.d, "device")
    trace.attach_mock(dev.wait_action, "delay")
    search = Mock()
    move = Mock()
    trace.attach_mock(search, "search")
    trace.attach_mock(move, "move")
    dev.d.side_effect = lambda *, resourceId: {RID_EDIT_SEARCH_ADDR: search, RID_BTN_MOVE: move}.get(resourceId, Mock())
    query = "합성 한글 앵커"
    dev.jump_to_address(query)
    assert trace.mock_calls[:11] == [
        call.device(resourceId=RID_EDIT_SEARCH_ADDR),
        call.search.wait(timeout=5.0),
        call.device(resourceId=RID_EDIT_SEARCH_ADDR),
        call.search.click(),
        call.delay(),
        call.device.send_keys(query, clear=True),
        call.delay(),
        call.device(resourceId=RID_BTN_MOVE),
        call.move.wait(timeout=5.0),
        call.move.click(),
        call.delay(extra=1.5),
    ]
