"""Tests of the standalone assets and regression cases for the shared sheet."""

from http.client import HTTPResponse
from io import BytesIO
from pathlib import Path
import shutil
import subprocess

import pytest

from src.serve_mobile import MobileHandler


ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.skipif(not shutil.which("node"), reason="Node is required")
def test_same_station_in_three_workplaces():
    subprocess.run(["node", "-e", """
        const assert = require("node:assert/strict");
        require("./chrome_extension/shuttle_engine.js");
        const model = require("./chrome_extension/mobile_model.js");
        const places = ["기흥", "천안", "삼성전자 천안"];
        assert.deepEqual(places.map(model.workplaceLabel), ["삼성SDI 기흥","삼성SDI 천안","삼성전자 천안"]);
        const routes = places.map((workplace, i) => ({
          workplace, id:String(i), name:"동일 노선명", direction:"출근", departure:"0"+(i+5)+":00",
          stops:[{id:"same",name:"천안아산역",point:{lat:36.8,lng:127.1},order:1}]
        }));
        const schedule = model.scheduleFor({mobile_commute:{routes,service_days:{"토요일":{"천안":[routes[1]]}}}});
        for (const place of places) {
          for (const mode of ["평일", "날짜 선택"]) {
            const view = model.serviceView(schedule,place,{mode,date:"2026-12-17"});
            assert.deepEqual(view.routes.map(r => r.workplace), [place]);
            const entries = model.stopsFor(view.routes,place,"출근")[0].trips;
            assert.deepEqual(entries.map(e => e.trip.id),[String(places.indexOf(place))]);
          }
        }
        assert.equal(model.serviceView(schedule,places[2],{mode:"토요일"}).infoOnly,true);
        assert.deepEqual(model.serviceView(schedule,"",{mode:"평일"}).routes,[]);
    """], cwd=ROOT, check=True)


@pytest.mark.skipif(not shutil.which("node"), reason="Node is required")
def test_service_days_and_directional_time_filters():
    subprocess.run(["node", "-e", """
        const assert = require("node:assert/strict");
        const model = require("./chrome_extension/mobile_model.js");
        const routes = [
          {workplace:"천안", name:"금요일 限 퇴근", direction:"퇴근", departure:"16:00"},
          {workplace:"천안", name:"휴일 다음날만운행", direction:"출근", departure:"09:10"},
          {workplace:"천안", name:"일반", direction:"퇴근", departure:"18:30"},
        ];
        const view = (mode, date) => model.serviceView({routes}, "천안", {mode,date});
        assert.deepEqual(view("평일").routes, [routes[0],routes[2]]);
        assert.deepEqual(view("날짜 선택","2026-12-17").routes, [routes[2]]);
        assert.deepEqual(view("날짜 선택","2026-12-18").routes, [routes[0],routes[2]]);
        for (const mode of ["월요일","토요일","휴일","패밀리데이"]) {
          assert.deepEqual(view(mode).routes, []);
          assert.equal(view(mode).infoOnly,true);
        }
        assert.match(view("패밀리데이").notice,/패밀리데이.*디데이.*미확인/);
        const range = {start:"18:00", end:"19:00"};
        assert.equal(model.matchesStopTime({},range,routes[2]), true);
        assert.equal(model.matchesStopTime({eta:"18:30"},range,routes[0]), false);
        assert.equal(model.matchesStopTime({eta:"18:30"},range,routes[1]), true);
        assert.equal(model.matchesStopTime({},range,routes[1]), false);
    """], cwd=ROOT, check=True)


@pytest.mark.skipif(not shutil.which("node"), reason="Node is required")
def test_collected_service_days_and_same_departure_variants():
    subprocess.run(["node", "-e", """
        const assert = require("node:assert/strict");
        const model = require("./chrome_extension/mobile_model.js");
        const trip = {id:"1", workplace:"천안", direction:"출근", name:"기숙사", stops:[],
          departure:"07:05", uvis_card:{end_time:"07:20"}, same_departure_variant:true};
        const other = {...trip, id:"2", uvis_card:{end_time:"07:25"}};
        const saturday = {...trip, id:"3", service_day:"토요일"};
        const holiday = {...trip, id:"4", service_day:"휴일"};
        const schedule = model.scheduleFor({mobile_commute:{routes:[trip,other],service_days:{
          "토요일":{"천안":[saturday],"기흥":[]}, "휴일":{"천안":[holiday]},
          "패밀리데이":{"천안":[{...trip,id:"5",direction:"퇴근"}]},
          "월요일":{"기흥":[{...trip,id:"6",workplace:"기흥"}]}
        }}});
        const view = (mode, date, place="천안") => model.serviceView(schedule,place,{mode,date});
        assert.deepEqual(view("평일").routes.map(r => r.id), ["1","2"]);
        assert.notEqual(model.departureOption(trip), model.departureOption(other));
        assert.match(model.departureLabel(other), /07:05.*07:25/);
        assert.deepEqual(view("토요일").routes, [saturday]);
        assert.deepEqual(view("날짜 선택","2026-12-19").routes, [saturday]);
        assert.deepEqual(view("날짜 선택","2026-12-20").routes, [holiday]);
        assert.equal(view("패밀리데이").routes[0].direction,"퇴근");
        assert.equal(view("월요일","","기흥").routes[0].id,"6");
        assert.equal(view("토요일","","기흥").infoOnly,true);
        assert.deepEqual(view("월요일").routes,[]);
    """], cwd=ROOT, check=True)


def test_mobile_server_only_serves_the_web_ui():
    class Socket:
        def __init__(self, data):
            self.data = data
            self.written = bytearray()

        def makefile(self, *_args):
            return BytesIO(self.data)

        def sendall(self, data):
            self.written.extend(data)

    def request(method, path):
        incoming = Socket(f"{method} {path} HTTP/1.0\r\n\r\n".encode("ascii"))
        MobileHandler(incoming, ("127.0.0.1", 0), server=None)
        with HTTPResponse(Socket(incoming.written), method=method) as response:
            response.begin()
            return response.status, dict(response.getheaders()), response.read()

    status, headers, body = request("GET", "/")
    assert status == 200
    assert b'viewport-fit=cover' in body
    assert b'type="file"' in body
    assert "default-src 'none'" in headers["Content-Security-Policy"]
    assert "connect-src 'self' https://formspree.io" in headers["Content-Security-Policy"]
    assert request("GET", "/assets/mobile.css")[0] == 200
    assert request("HEAD", "/timetable.js")[2] == b""
    browser_scripts = request("GET", "/timetable.js")[2]
    assert b"startShuttleMobile" in browser_scripts and b"ShuttleFeedback" in browser_scripts
    for path in ("/data/shuttle_master.json", "/output/shuttle_master.json", "/.git/config",
                 "/assets/../data/shuttle_master.json", "/assets/%2e%2e/data/shuttle_master.json"):
        assert request("GET", path)[0] == 404
    assert request("POST", "/")[0] == 501


def test_sheet_swipe_tracks_pointer_and_resets_after_cancel():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is needed for the pointer regression test")
    subprocess.run([node, str(ROOT / "tests" / "sheet_swipe.js")], check=True, timeout=10)


def test_feedback_sends_only_category_and_comment_as_report_data():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is needed for the feedback delivery test")
    script = """
const assert = require("node:assert/strict");
require(process.argv[1]);
let requests = 0;
global.fetch = async (url, options) => {
    requests++;
    assert.equal(url, "https://formspree.io/f/xkjbjvol");
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload, {
        subject: "[삼성셔틀헬퍼] 지도·노선 표시",
        category: "지도·노선 표시",
        message: "노선 이동이 늦어요.",
    });
    return { ok: true, json: async () => ({ ok: true, next: "/thanks" }) };
};
(async () => {
    const feedback = global.ShuttleFeedback;
    assert.equal(await feedback.deliver("잘못된 유형", "내용"), "invalid");
    assert.equal(await feedback.deliver("지도·노선 표시", "  "), "invalid");
    assert.equal(await feedback.deliver("지도·노선 표시", "A".repeat(1501)), "invalid");
    assert.equal(requests, 0);
    assert.equal(await feedback.deliver("지도·노선 표시", " 노선 이동이 늦어요. "), "sent");
    assert.equal(requests, 1);
    global.fetch = async () => ({ ok: false });
    assert.equal(await feedback.deliver("기타", "내용"), "failed");
    global.fetch = async () => ({ ok: true, json: async () => ({ ok: false }) });
    assert.equal(await feedback.deliver("기타", "내용"), "failed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
"""
    subprocess.run([node, "-e", script, str(ROOT / "chrome_extension" / "feedback.js")],
                   check=True, timeout=10)


@pytest.mark.skipif(not shutil.which("node"), reason="Node is required")
def test_same_named_stops_and_cheonan_companies_share_one_search():
    subprocess.run(["node", "-e", """
        const assert = require("node:assert/strict");
        require("./chrome_extension/shuttle_engine.js");
        const model = require("./chrome_extension/mobile_model.js");
        const CH = "천안 통합";
        const at = (lat) => ({lat, lng:127.1}); // 0.001 degree is about 111 m.
        const run = (id, workplace, name, point, extra) => ({id, workplace, name:"노선"+id, direction:"퇴근", departure:"18:00",
          stops:[{id:"s"+id, name, point, order:1, ...extra}]});
        const names = (routes, workplace) => model.stopsFor(model.scheduleFor({mobile_commute:{routes}}).routes, workplace, "퇴근")
          .map(s => [s.name, s.trips.length]);
        const spelled = [run("1","천안","*가상역(천안)",at(36.8)), run("2","천안","가상역.",at(36.801)), run("3","천안","가상 역",null)];
        assert.deepEqual(names(spelled,"천안"), [["가상역.",3]]);
        // An equal name far away is another place, and so are different exits or gates.
        assert.equal(names([run("1","천안","가상역",at(36.8)), run("2","천안","가상역",at(36.83))],"천안").length, 2);
        assert.equal(names([run("1","천안","가상역1번출구",at(36.8)), run("2","천안","가상역11번출구",at(36.8))],"천안").length, 2);
        assert.equal(names([run("1","천안","캠퍼스 11번홈",null), run("2","천안","캠퍼스 1-1번홈",null)],"천안").length, 2);

        const routes = [run("1","천안","가상역",at(36.8)), run("2","삼성전자 천안","가상역(천안)",at(36.801)), run("3","기흥","가상역",at(36.8)),
          run("4","천안","회사",at(36.9)), run("5","삼성전자 천안","회사",at(36.9))];
        const schedule = model.scheduleFor({mobile_commute:{routes, service_days:{"토요일":{"천안":[routes[0]],"삼성전자 천안":[routes[1]]},"휴일":{"천안":[routes[0]]}}}});
        assert.deepEqual(model.searchWorkplaces(["천안","기흥","삼성전자 천안"]), [CH,"기흥"]);
        assert.deepEqual(model.searchWorkplaces(["천안","기흥"]), ["천안","기흥"]);
        assert.equal(model.searchWorkplace("삼성전자 천안",[CH,"기흥"]), CH);
        for (const mode of ["평일","토요일"]) {
          const view = model.serviceView(schedule, CH, {mode});
          const stop = model.stopsFor(view.routes, CH, "퇴근").find(s => s.name === "가상역");
          assert.deepEqual(stop.trips.map(e => e.trip.workplace), ["천안","삼성전자 천안"]);
          assert.deepEqual(stop.trips.map(e => e.stop.name), ["가상역","가상역(천안)"]); // UVIS needs the exact spelling.
        }
        const gates = model.stopsFor(model.serviceView(schedule, CH, {mode:"평일"}).routes, CH, "퇴근").filter(s => s.name === "회사");
        assert.equal(gates.length, 2); // Each company has its own gate.
        // One company without a timetable that day must be named, not hidden.
        const holiday = model.serviceView(schedule, CH, {mode:"휴일"});
        assert.equal(holiday.infoOnly, false);
        assert.ok(holiday.notice.includes("삼성전자 천안: 휴일 시간표 미확인"), holiday.notice);
        assert.deepEqual(holiday.routes.map(r => r.workplace), ["천안"]);
        // Distance uses the closest recorded point of the merged stop.
        const near = model.nearby(model.stopsFor(schedule.routes, CH, "퇴근").filter(s => s.name === "가상역"), at(36.801), (a,b,c,d) => Math.abs(a-c)*111000);
        assert.equal(near[0].distance, 0);
    """], cwd=ROOT, check=True)
