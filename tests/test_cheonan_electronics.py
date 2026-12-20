import json
import sys
import xml.etree.ElementTree as ET

import pytest

from src.cheonan_electronics import FILE_KEY, PLACE, SOURCE, append_workplace, main, select_sections
from src.cheonan_search import UVIS_PACKAGE, company_option, search
from src.uvis_refresh import build_master


def panel(stem, *names):
    card = dict(name="시험", departure="07:00", arrival="07:30", summary=",".join(names))
    return stem, dict(card=card, stops=[dict(name=name, order=i) for i, name in enumerate(names, 1)])


def test_site_filter_and_merge():
    go = panel("go", "천안아산역", "삼성전자 천안사업장")
    off = panel("off", "천안캠퍼스", "천안아산역")
    selected, skipped = select_sections({
        (SOURCE, "출근", "평일"): [go, panel("other", "천안역", "온양사업장"),
            panel("mixed", "아산캠퍼스", "천안사업장"), panel("unknown", "천안역", "회사")],
        (SOURCE, "퇴근", "평일"): [off, panel("reverse", "회사", "천안사업장")],
        (SOURCE, "퇴근", "휴일"): [off],
    })
    assert set(skipped) == {"mixed", "other", "unknown", "reverse"}
    previous = build_master({("천안", "출근", "평일"): [go], ("천안", "퇴근", "휴일"): [off]},
                            {"mobile_commute": {"routes": []}}, {}, {})
    merged = append_workplace(previous, selected, {}, {})
    assert set(merged["meta"]["workplaces"]) == {"천안", PLACE}
    assert merged["routes"][0] == previous["routes"][0]
    assert merged["routes"][1]["stops"][-1]["is_destination"]
    assert set(merged["mobile_commute"]["service_days"]["휴일"]) == {"천안", PLACE}
    assert len(previous["mobile_commute"]["routes"]) == 1
    with pytest.raises(ValueError, match="Existing"):
        append_workplace(merged, selected, {}, {})
    del selected[PLACE, "퇴근", "평일"]
    with pytest.raises(ValueError, match="퇴근"):
        append_workplace(previous, selected, {}, {})


def test_reject_unrelated_source():
    with pytest.raises(ValueError, match="Expected"):
        select_sections({("삼성SDI(천안)", "출근", "평일"): []})


def test_real_gate_variants_and_shared_tail(tmp_path):
    from src.cheonan_electronics import card_inventory

    cards = [
        dict(name="천안캠[DAY]시내", departure="04:35", arrival="05:30",
             summary="아산역(천안),천안캠정문(천안),천안캠서문(천안)"),
        dict(name="천안캠[장거리]서울", departure="06:00", arrival="09:00",
             summary="서울,천안캠정문(천안),온양캠퍼스(출)(천안)"),
        dict(name="온양캠[DAY]천안역", departure="04:40", arrival="05:20",
             summary="천안역,온양캠퍼스(도착)"),
    ]
    path = tmp_path / f"{FILE_KEY}_출근_평일.json"
    path.write_text(json.dumps(dict(workplace=SOURCE, direction="출근", service_day="평일",
                                    complete=True, routes=cards)), encoding="utf-8")
    sections = card_inventory(tmp_path)
    selected, skipped = select_sections(sections, trim=True)
    assert len(skipped) == 1
    data = build_master(selected, {"mobile_commute": {"routes": []}}, {}, {})
    local, shared = data["mobile_commute"]["routes"]
    assert local["work_type"] == "교대조"
    assert all(s.get("is_destination") for s in local["stops"][1:])
    assert not any(s["eta"] or s["point"] for s in local["stops"])
    assert shared["work_type"] == "일반_장거리"
    assert shared["route_end_time"] == "" and len(shared["stops"]) == 2
    assert shared["campus_segment"] and shared["stop_source"] == "route_card"
    from src.cheonan_electronics import review
    row = list(review(sections, skipped, trim=True))[1]
    assert row["last"] == "천안캠정문(천안)" and row["reason"] == "천안 구간만 포함"
    assert "온양캠" not in json.dumps(data, ensure_ascii=False)
    assert len(select_sections(sections)[1]) == 2


@pytest.mark.parametrize("name", ["아산사업장", "온양캠퍼스", "삼성디스플레이(아산)", "천안·온양", "온양/천안"])
def test_other_site_even_with_cheonan_endpoint(name):
    selected, skipped = select_sections({
        (SOURCE, "출근", "평일"): [panel("mixed", "천안아산역", name, "천안사업장")]})
    assert not selected and skipped["mixed"] == "다른 사업장 포함"


def test_incomplete_panel_cannot_prove_workplace():
    _, off = panel("off", "천안사업장", "아산역")
    off["stops"][0]["order"] = 2
    _, go = panel("go", "아산역", "천안사업장")
    go["card"]["summary"] += ",온양사업장"
    selected, skipped = select_sections({
        (SOURCE, "출근", "평일"): [("go", go)],
        (SOURCE, "퇴근", "평일"): [("off", off)]})
    assert not selected and set(skipped) == {"off", "go"}


def test_review_and_build_from_ui_files(tmp_path, monkeypatch, capsys):
    def save(path, obj):
        path.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")

    (tmp_path / "details").mkdir()
    go = panel("go", "천안아산역", "삼성전자 천안사업장")
    off = panel("off", "천안캠퍼스", "아산역")
    for direction, items in [("출근", [go, panel("excluded", "역", "온양사업장")]), ("퇴근", [off])]:
        key = dict(workplace=SOURCE, direction=direction, service_day="평일")
        save(tmp_path / f"{FILE_KEY}_{direction}_평일.json",
             dict(**key, complete=True, routes=[obs["card"] for _, obs in items]))
        for i, (stem, obs) in enumerate(items, 1):
            save(tmp_path / "details" / f"{stem}.json", dict(**key, **obs, index=i))
    monkeypatch.setattr(sys, "argv", ["review", str(tmp_path)])
    main()
    report = json.loads(capsys.readouterr().out)
    assert set(report["included"]) == {"go", "off"}
    assert report["excluded"] == {"excluded": "다른 사업장 포함"}
    assert any(row["last"] == "온양사업장" for row in report["cards"])

    point = dict(lat=36.8, lng=127.1, evidence="fixture")
    points = {"go": {"1": dict(point, name="천안아산역")}, "off": {"2": dict(point, name="아산역")}}
    save(tmp_path / "points.json", points)
    save(tmp_path / "regions.json", {})
    old = build_master({("천안", "출근", "평일"): [go]},
                       {"mobile_commute": {"routes": []}}, points, {})
    base, candidate = tmp_path / "base.json", tmp_path / "candidate.json"
    save(base, old)
    monkeypatch.setattr(sys, "argv", ["build", str(tmp_path), "--previous", str(base), "--out", str(candidate)])
    main()
    data = json.loads(candidate.read_text(encoding="utf-8"))
    assert len(data["routes"]) == 3
    assert all(s["has_roundtrip_pair"] == (s["workplace"] == PLACE) for s in data["stations"])
    assert json.loads(base.read_text(encoding="utf-8")) == old
    with pytest.raises(FileExistsError):
        main()


def test_search_only_exact_company_and_complete_day():
    def item(name, text="", child="", y=0):
        return (f'<node package="{UVIS_PACKAGE}" resource-id="{name}" text="{text}" '
                f'checked="true" bounds="[0,{y}][100,{y+20}]">{child}</node>')

    def form(company):
        return ("<root>" + item("spin_company", child=item("text1", company))
                + item("tvStartTime", "00:00") + item("tvEndTime", "23:59")
                + item("radioRouteName") + item("edt_search_keyword") + item("btn_search") + "</root>")

    options = ("<root>" + item("text1", "삼성SDI(천안)") + item("text1", "삼성디스플레이(아산)")
               + item("text1", SOURCE, y=200) + "</root>")
    with pytest.raises(ValueError):
        company_option(ET.fromstring(options.replace(SOURCE, "삼성전자(수원)")))
    with pytest.raises(ValueError):
        company_option(ET.fromstring(options.replace("삼성SDI(천안)", SOURCE)))

    class Device:
        def __init__(self, after):
            self.screens = iter([item("rLayoutGoWorkSearch"), form("삼성SDI(천안)"), options, after,
                                 "<root>" + item("tvBusType", "출근") + item("tvSearchType", "노선명") + "</root>"])
            self.clicks = []

        def dump_xml(self):
            return next(self.screens)

        def click_xy(self, x, y):
            self.clicks.append(y)

        def wait_action(self, extra):
            assert extra >= 0

    dev = Device(form(SOURCE))
    search(dev, "출근")
    assert dev.clicks == [10, 10, 210, 10]
    for invalid in [form("삼성SDI(천안)"), form(SOURCE).replace("23:59", "12:00")]:
        dev = Device(invalid)
        with pytest.raises(ValueError):
            search(dev, "출근")
        assert len(dev.clicks) == 3
