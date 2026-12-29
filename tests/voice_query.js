"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");

require("../chrome_extension/shuttle_engine.js");
const model = require("../chrome_extension/mobile_model.js");
const vq = require("../chrome_extension/voice_query.js");

const NOW = new Date("2026-12-29T18:00:00+09:00"); // 2026-12-29 화요일 18:00 KST

function makeStop(id, name, order, eta, extra = {}) {
  return {
    id,
    name,
    order,
    eta,
    point: extra.point ?? null,
    point_accuracy: extra.point_accuracy,
    is_destination: Boolean(extra.is_destination),
    boarding_time: extra.boarding_time || "",
  };
}

function makeTrip(id, name, workplace, direction, departure, stops, workType = "ALL") {
  return {
    id,
    name,
    workplace,
    direction,
    departure,
    work_type: workType,
    stops,
  };
}

function buildSyntheticSchedule() {
  const routes = [
    // 예문 및 출구 구분 (1번 vs 11번 vs 3,4번) 합성 노선
    makeTrip("t_ex_1", "하늘A선", "천안", "출근", "06:40", [
      makeStop("st_mangpo_1", "망포역 1번 출구", 1, "06:58", { point: { lat: 37.245, lng: 127.056 } }),
      makeStop("st_sky_1", "하늘역 1번 출구", 2, "07:03", { point: { lat: 37.250, lng: 127.060 } }),
      makeStop("st_cheonan_dest", "천안캠퍼스", 3, "08:05", { is_destination: true }),
    ]),
    makeTrip("t_ex_2", "가람B선", "천안", "출근", "06:50", [
      makeStop("st_mangpo_1", "망포역 1번 출구", 1, "07:10", { point: { lat: 37.245, lng: 127.056 } }),
      makeStop("st_sky_11", "하늘역 11번 출구", 2, "07:01", { point: { lat: 37.251, lng: 127.061 } }),
      makeStop("st_sky_34", "하늘역 3,4번출구", 3, "07:06", { point: { lat: 37.252, lng: 127.062 } }),
      makeStop("st_cheonan_dest", "천안캠퍼스", 4, "08:15", { is_destination: true }),
    ]),
    // 동일 노선명 여러 회차 (정렬 및 회차 유지 검증)
    makeTrip("t_multi_a", "은하직행", "천안", "출근", "06:35", [
      makeStop("st_sky_2", "하늘역 2번 출구", 1, "07:08", { point: { lat: 37.253, lng: 127.063 } }),
      makeStop("st_sky_1", "하늘역 1번 출구", 2, "07:12", { point: { lat: 37.250, lng: 127.060 } }),
      makeStop("st_cheonan_dest", "천안캠퍼스", 3, "08:10", { is_destination: true }),
    ]),
    makeTrip("t_multi_b", "은하직행", "천안", "출근", "06:42", [
      makeStop("st_sky_1", "하늘역 1번 출구", 1, "06:59", { point: { lat: 37.250, lng: 127.060 } }),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "07:55", { is_destination: true }),
    ]),
    // 노선명에만 '하늘' 포함, 정류장명은 '구름길' (검색 제외 검증)
    makeTrip("t_route_only", "하늘특급선", "천안", "출근", "06:45", [
      makeStop("st_cloud", "구름길", 1, "07:00"),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "07:50", { is_destination: true }),
    ]),
    // is_destination 정류장 이름에 '망포'가 들어가더라도 제외되는지 검증
    makeTrip("t_dest_filter", "종점검증선", "천안", "출근", "06:30", [
      makeStop("st_start_x", "은빛정류장", 1, "06:40"),
      makeStop("st_fake_dest", "망포역 1번 출구", 2, "07:00", { is_destination: true }),
    ]),
    // 같은 이름, 서로 다른 위치(id) 정류장 ('별빛광장' > 15m 거리)
    makeTrip("t_dup_loc_1", "별빛동선", "천안", "출근", "06:40", [
      makeStop("st_star_east", "별빛광장", 1, "07:02", { point: { lat: 37.2600, lng: 127.0700 } }),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "08:00", { is_destination: true }),
    ]),
    makeTrip("t_dup_loc_2", "별빛서선", "천안", "출근", "06:45", [
      makeStop("st_star_west", "별빛광장", 1, "07:04", { point: { lat: 37.2635, lng: 127.0740 } }),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "08:05", { is_destination: true }),
    ]),
    // 한 회차에 같은 정류장이 두 번(order 2, order 5) 나오는 경우
    makeTrip("t_loop", "달빛순환선", "천안", "출근", "06:30", [
      makeStop("st_moon", "달빛사거리", 2, "06:55"),
      makeStop("st_mid", "산들사거리", 3, "07:00"),
      makeStop("st_moon", "달빛사거리", 5, "07:07"),
      makeStop("st_cheonan_dest", "천안캠퍼스", 6, "07:50", { is_destination: true }),
    ]),
    // 승차 시각 누락 회차 + 정상 회차 (unknownTimeCount 검증)
    makeTrip("t_missing_time_1", "솔바람1선", "천안", "출근", "06:50", [
      makeStop("st_pine", "솔바람단지", 1, ""),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "07:55", { is_destination: true }),
    ]),
    makeTrip("t_missing_time_2", "솔바람2선", "천안", "출근", "06:55", [
      makeStop("st_pine", "솔바람단지", 1, "07:05"),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "08:00", { is_destination: true }),
    ]),
    // 9개 서로 다른 이름(최대 8개 + '모두 보기' 검증)
    makeTrip("t_many_stops", "노을다수선", "천안", "출근", "06:10", [
      makeStop("st_n1", "노을마을 1단지", 1, "07:00"),
      makeStop("st_n2", "노을마을 2단지", 2, "07:01"),
      makeStop("st_n3", "노을마을 3단지", 3, "07:02"),
      makeStop("st_n4", "노을마을 4단지", 4, "07:03"),
      makeStop("st_n5", "노을마을 5단지", 5, "07:04"),
      makeStop("st_n6", "노을마을 6단지", 6, "07:05"),
      makeStop("st_n7", "노을마을 7단지", 7, "07:06"),
      makeStop("st_n8", "노을마을 8단지", 8, "07:07"),
      makeStop("st_n9", "노을마을 9단지", 9, "07:08"),
      makeStop("st_cheonan_dest", "천안캠퍼스", 10, "08:00", { is_destination: true }),
    ]),
    // 자정 경계 심야 노선 (기점 23:45 출발 -> 정류장 00:15 승차, 기점 23:40 -> 정류장 23:55, 당일 00:05 -> 00:12)
    makeTrip("t_night_prev", "밤별심야선", "천안", "출근", "23:45", [
      makeStop("st_night_hub", "밤별역", 1, "00:15"),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "00:55", { is_destination: true }),
    ]),
    makeTrip("t_night_late", "밤별막차선", "천안", "출근", "23:40", [
      makeStop("st_night_hub", "밤별역", 1, "23:55"),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "00:40", { is_destination: true }),
    ]),
    makeTrip("t_dawn_early", "새벽첫차선", "천안", "출근", "00:05", [
      makeStop("st_night_hub", "밤별역", 1, "00:12"),
      makeStop("st_cheonan_dest", "천안캠퍼스", 2, "00:50", { is_destination: true }),
    ]),
    // 퇴근 노선 (기흥 / 삼성전자 천안)
    makeTrip("t_out_giheung_1", "기흥망포퇴근1", "기흥", "퇴근", "18:10", [
      makeStop("st_gh_start", "기흥사업장", 1, "18:10", { boarding_time: "18:10" }),
      makeStop("st_mangpo_out", "망포역 1번 출구", 2, "18:35"),
    ]),
    makeTrip("t_out_giheung_2", "기흥망포퇴근2", "기흥", "퇴근", "19:00", [
      makeStop("st_gh_start", "기흥사업장", 1, "19:00", { boarding_time: "19:00" }),
      makeStop("st_mangpo_out", "망포역 1번 출구", 2, "19:25"),
    ]),
    makeTrip("t_sec_in_1", "온양천안가람선", "삼성전자 천안", "출근", "06:30", [
      makeStop("st_sky_sec", "하늘역 1번 출구", 1, "07:04"),
      makeStop("st_sec_dest", "천안캠퍼스", 2, "07:50", { is_destination: true }),
    ]),
  ];

  return model.scheduleFor({
    mobile_commute: {
      service_day: "평일",
      routes,
    },
  });
}

function runNewYorkChildTests() {
  // 2027-01-01 00:30 KST == 2026-12-31 10:30 EST (America/New_York)
  const kstNewYear = new Date("2027-01-01T00:30:00+09:00");
  const qToday = vq.parse("오늘 오전 7시 하늘역 출근 기흥", { now: kstNewYear });
  assert.equal(qToday.date, "2027-01-01");

  const qTomorrow = vq.parse("내일 오후 6시 하늘역 퇴근 기흥", { now: kstNewYear });
  assert.equal(qTomorrow.date, "2027-01-02");

  const qMonthDay = vq.parse("1월 1일 오전 8시 하늘역 출근 기흥", { now: kstNewYear });
  assert.equal(qMonthDay.date, "2027-01-01");

  const qFri = vq.parse("금요일 오전 7시 하늘역 출근 기흥", { now: kstNewYear });
  assert.equal(qFri.date, null);
  assert.equal(qFri.questions[0].field, "date");
  assert.equal(qFri.questions[0].options[0].patch.date, "2027-01-01");
  assert.equal(qFri.questions[0].options[1].patch.date, "2027-01-08");

  const schedule = buildSyntheticSchedule();
  const qPast = vq.parse("오늘 오전 00:10 하늘역 출근 천안", { now: kstNewYear });
  const qPastAnswered = vq.answer(qPast, "workplace", { workplace: "천안" });
  const qFixedStop = vq.answer(qPastAnswered, "stop", { stationNames: ["하늘역 1번 출구"] });
  const pastRes = vq.resolve(schedule, qFixedStop, { model, now: kstNewYear });
  assert.equal(pastRes.status, "question");
  assert.equal(pastRes.questions[0].field, "date");
  assert.ok(pastRes.notices.some((n) => n.includes("지났")));
}

function runAllTests() {
  const schedule = buildSyntheticSchedule();

  // 1. 예문, 출구, 군말 제거, 별칭
  {
    const q = vq.parse("내일 오전 7시쯤 망포역 1번 출구에서 출근하는 셔틀 찾아줘.", { now: NOW });
    assert.equal(q.date, "2026-12-30");
    assert.deepEqual(q.time, { start: "06:30", end: "07:30", target: "07:00", kind: "approx" });
    assert.equal(q.direction, "출근");
    assert.equal(q.stop, "망포역");
    assert.equal(q.exit, 1);
    assert.equal(q.workplace, null);
    assert.equal(q.questions.length, 1);
    assert.equal(q.questions[0].field, "workplace");

    const answered = vq.answer(q, "workplace", { workplace: "천안" });
    const res = vq.resolve(schedule, answered, { model, now: NOW });
    assert.equal(res.status, "results");
    assert.equal(res.candidates.length, 2);
    assert.equal(res.candidates[0].time, "06:58");
    assert.equal(res.candidates[1].time, "07:10");
    assert.ok(res.notices.some((n) => n.includes("공휴일")));
    assert.ok(res.candidates[0].reasons.some((r) => r.includes("1번 출구 일치")));
    // 종점 검증선의 '망포역 1번 출구'(is_destination: true)는 후보에 포함되지 않아야 함
    assert.ok(!res.candidates.some((c) => c.trip.id === "t_dest_filter"));
  }

  {
    const q1 = vq.parse("망포역 가는 퇴근버스", { now: NOW });
    assert.equal(q1.stop, "망포역");
    assert.equal(q1.direction, "퇴근");

    const q2 = vq.parse("기흥에서 망포역으로 퇴근", { now: NOW });
    assert.equal(q2.workplace, "기흥");
    assert.equal(q2.stop, "망포역");
    assert.equal(q2.direction, "퇴근");

    const q3 = vq.parse("내일 오전 7시 망포역 일 번 출구 출근 기흥", { now: NOW });
    assert.equal(q3.stop, "망포역");
    assert.equal(q3.exit, 1);

    const q4 = vq.parse("내일 오전 7시 망포역1번출구 출근 기흥", { now: NOW });
    assert.equal(q4.stop, "망포역");
    assert.equal(q4.exit, 1);

    const qAlias1 = vq.parse("내일 오전 7시 고터 출근 기흥", { now: NOW });
    assert.equal(qAlias1.stop, "고속터미널");

    const qAlias2 = vq.parse("내일 오전 7시 설대입구 출근 기흥", { now: NOW });
    assert.equal(qAlias2.stop, "서울대입구");
  }

  // 2. 날짜 규칙 (연말 -> 새해 경계, NOW = 2026-12-29T18:00+09:00)
  {
    assert.equal(vq.parse("오늘 오후 7시 하늘역 출근 기흥", { now: NOW }).date, "2026-12-29");
    assert.equal(vq.parse("내일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2026-12-30");
    assert.equal(vq.parse("모레 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2026-12-31");
    assert.equal(vq.parse("내일 모레 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2026-12-31");
    assert.equal(vq.parse("글피 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2027-01-01");
    assert.equal(vq.parse("12월 30일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2026-12-30");
    assert.equal(vq.parse("30일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2026-12-30");
    assert.equal(vq.parse("수요일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2026-12-30");
    assert.equal(vq.parse("월요일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2027-01-04");
    assert.equal(vq.parse("이번 주 일요일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2027-01-03");
    assert.equal(vq.parse("다음 주 월요일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, "2027-01-04");

    // 올해 이미 지난 월일 -> 질문(내년 날짜 선택지)
    const pastMonthDay = vq.parse("1월 5일 오전 7시 하늘역 출근 기흥", { now: NOW });
    assert.equal(pastMonthDay.date, null);
    assert.equal(pastMonthDay.questions[0].field, "date");
    assert.equal(pastMonthDay.questions[0].options[0].patch.date, "2027-01-05");

    // 이번 달 이미 지난 일 -> 질문(다음 달 = 내년 1월 5일 선택지)
    const pastDayOnly = vq.parse("5일 오전 7시 하늘역 출근 기흥", { now: NOW });
    assert.equal(pastDayOnly.date, null);
    assert.equal(pastDayOnly.questions[0].field, "date");
    assert.equal(pastDayOnly.questions[0].options[0].patch.date, "2027-01-05");

    // 오늘이 화요일일 때 "화요일" -> 오늘 vs 다음 주 화요일 질문
    const todayTue = vq.parse("화요일 오후 7시 하늘역 출근 기흥", { now: NOW });
    assert.equal(todayTue.date, null);
    assert.equal(todayTue.questions[0].field, "date");
    assert.deepEqual(
      todayTue.questions[0].options.map((o) => o.patch.date),
      ["2026-12-29", "2027-01-05"]
    );

    // 월요일 시작: 화요일 기준 "이번 주 월요일"은 과거 -> 질문
    const thisMon = vq.parse("이번 주 월요일 오전 7시 하늘역 출근 기흥", { now: NOW });
    assert.equal(thisMon.date, null);
    assert.equal(thisMon.questions[0].field, "date");

    // 없는 날짜, 과거 날짜, 서로 다른 날짜 둘
    assert.equal(vq.parse("2월 30일 오전 7시 하늘역 출근 기흥", { now: NOW }).date, null);
    assert.equal(vq.parse("어제 오전 7시 하늘역 출근 기흥", { now: NOW }).date, null);
    const conflictDates = vq.parse("오늘 내일 오전 7시 하늘역 출근 기흥", { now: NOW });
    assert.equal(conflictDates.date, null);
    assert.deepEqual(
      conflictDates.questions[0].options.map((o) => o.patch.date),
      ["2026-12-29", "2026-12-30"]
    );

    // 날짜 누락 -> 오늘/내일 선택지
    const missingDate = vq.parse("오전 7시 하늘역 출근 기흥", { now: NOW });
    assert.equal(missingDate.date, null);
    assert.deepEqual(
      missingDate.questions.find((q) => q.field === "date").options.map((o) => o.patch.date),
      ["2026-12-29", "2026-12-30"]
    );

    // 공휴일/휴일/패밀리데이/명절 -> text 질문, 단 '신정역' 같은 정류장은 오인식하지 않음
    for (const kw of ["공휴일", "휴일", "패밀리데이", "명절"]) {
      const hq = vq.parse(`${kw} 오전 7시 하늘역 출근 기흥`, { now: NOW });
      assert.equal(hq.questions[0].field, "text");
      assert.ok(hq.questions[0].message.includes("수동") || hq.questions[0].message.includes("직접"));
    }
    const sinjeong = vq.parse("내일 오전 7시 신정역 출근 기흥", { now: NOW });
    assert.equal(sinjeong.stop, "신정역");
    assert.equal(sinjeong.questions.length, 0);
  }

  // 3. 시각 표기 표 & 범위 & 도착
  {
    const timeCases = [
      ["내일 7시 하늘역 출근 기흥", null, true],
      ["내일 오전 7시 하늘역 출근 기흥", "07:00", false],
      ["내일 오전 7시 반 하늘역 출근 기흥", "07:30", false],
      ["내일 오전 7시 30분 하늘역 출근 기흥", "07:30", false],
      ["내일 07:30 하늘역 출근 기흥", "07:30", false],
      ["내일 7:30 하늘역 출근 기흥", null, true],
      ["내일 일곱 시 하늘역 출근 기흥", null, true],
      ["내일 열두시 하늘역 출근 기흥", null, true],
      ["내일 열일곱 시 하늘역 출근 기흥", "17:00", false],
      ["내일 오전 7시 십오 분 하늘역 출근 기흥", "07:15", false],
      ["내일 오전일곱시 하늘역 출근 기흥", "07:00", false],
      ["내일 낮 11시 하늘역 출근 기흥", "11:00", false],
      ["내일 낮 2시 하늘역 출근 기흥", "14:00", false],
      ["내일 밤 8시 하늘역 출근 기흥", "20:00", false],
      ["내일 밤 11시 하늘역 출근 기흥", "23:00", false],
      ["내일 오전 12시 하늘역 출근 기흥", "00:00", false],
      ["내일 오후 12시 하늘역 출근 기흥", "12:00", false],
      ["내일 정오 하늘역 출근 기흥", "12:00", false],
      ["내일 0시 하늘역 출근 기흥", "00:00", false],
      ["내일 새벽 1시 하늘역 출근 기흥", "01:00", false],
      ["내일 오전 13시 하늘역 출근 기흥", null, true],
      ["내일 25시 하늘역 출근 기흥", null, true],
      ["내일 7시 70분 하늘역 출근 기흥", null, true],
    ];
    for (const [text, expectedTarget, shouldAskTime] of timeCases) {
      const q = vq.parse(text, { now: NOW });
      if (expectedTarget) {
        assert.equal(q.time?.target, expectedTarget, text);
        assert.equal(q.questions.some((x) => x.field === "time"), false, text);
      } else {
        assert.equal(q.time, null, text);
        assert.equal(q.questions.some((x) => x.field === "time"), shouldAskTime, text);
      }
    }

    // 경계 보호 (반포역, 경기대, 전철역, 후문)
    const banpo = vq.parse("내일 오전 7시 반포역 출근 기흥", { now: NOW });
    assert.equal(banpo.time?.target, "07:00");
    assert.equal(banpo.stop, "반포역");

    const kgu = vq.parse("내일 오전 7시 경기대 출근 기흥", { now: NOW });
    assert.equal(kgu.time?.kind, "exact");
    assert.equal(kgu.stop, "경기대");

    const jeoncheol = vq.parse("내일 오전 7시 전철역 출근 기흥", { now: NOW });
    assert.equal(jeoncheol.time?.kind, "exact");
    assert.equal(jeoncheol.stop, "전철역");

    const yeyak = vq.parse("내일 예약 오전 7시 하늘역 출근 기흥", { now: NOW });
    assert.equal(yeyak.time?.target, "07:00");
    assert.equal(yeyak.time?.kind, "exact");

    // 범위 수식어
    assert.deepEqual(vq.parse("내일 오전 7시쯤 하늘역 출근 기흥", { now: NOW }).time,
      { start: "06:30", end: "07:30", target: "07:00", kind: "approx" });
    assert.deepEqual(vq.parse("내일 오전 7시 무렵 하늘역 출근 기흥", { now: NOW }).time,
      { start: "06:30", end: "07:30", target: "07:00", kind: "approx" });
    assert.deepEqual(vq.parse("내일 오전 7시 전후 하늘역 출근 기흥", { now: NOW }).time,
      { start: "06:30", end: "07:30", target: "07:00", kind: "approx" });
    assert.deepEqual(vq.parse("내일 약 오전 7시 하늘역 출근 기흥", { now: NOW }).time,
      { start: "06:30", end: "07:30", target: "07:00", kind: "approx" });
    assert.deepEqual(vq.parse("내일 오전 7시 이후 하늘역 출근 기흥", { now: NOW }).time,
      { start: "07:00", end: "09:00", target: "07:00", kind: "after" });
    assert.deepEqual(vq.parse("내일 오전 7시 넘어서 하늘역 출근 기흥", { now: NOW }).time,
      { start: "07:00", end: "09:00", target: "07:00", kind: "after" });
    assert.deepEqual(vq.parse("내일 오전 7시부터 하늘역 출근 기흥", { now: NOW }).time,
      { start: "07:00", end: "09:00", target: "07:00", kind: "after" });
    assert.deepEqual(vq.parse("내일 오전 7시 이전 하늘역 출근 기흥", { now: NOW }).time,
      { start: "05:00", end: "07:00", target: "07:00", kind: "before" });
    assert.deepEqual(vq.parse("내일 오전 7시 전에 하늘역 출근 기흥", { now: NOW }).time,
      { start: "05:00", end: "07:00", target: "07:00", kind: "before" });
    assert.deepEqual(vq.parse("내일 오전 7시까지 하늘역 출근 기흥", { now: NOW }).time,
      { start: "05:00", end: "07:00", target: "07:00", kind: "before" });

    assert.deepEqual(vq.parse("내일 오전 7시에서 8시 사이 하늘역 출근 기흥", { now: NOW }).time,
      { start: "07:00", end: "08:00", target: "07:00", kind: "range" });
    assert.deepEqual(vq.parse("내일 오전 7시부터 8시까지 하늘역 출근 기흥", { now: NOW }).time,
      { start: "07:00", end: "08:00", target: "07:00", kind: "range" });

    // 끝이 시작보다 이른 범위 -> 질문
    const reverseRange = vq.parse("내일 오전 8시부터 7시까지 하늘역 출근 기흥", { now: NOW });
    assert.equal(reverseRange.time, null);
    assert.equal(reverseRange.questions[0].field, "time");

    // 시각 둘인데 범위 아님 -> 질문
    const notRange = vq.parse("내일 오전 7시 아니 8시 하늘역 출근 기흥", { now: NOW });
    assert.equal(notRange.time, null);
    assert.equal(notRange.questions[0].field, "time");
    assert.equal(notRange.stop, "하늘역");

    // 도착 시각 -> 탑승 시각 기준 안내 질문
    for (const arrText of ["내일 8시까지 도착 하늘역 출근 기흥", "내일 오전 8시에 도착 하늘역 출근 기흥"]) {
      const arr = vq.parse(arrText, { now: NOW });
      assert.equal(arr.time, null);
      assert.equal(arr.questions[0].field, "time");
      assert.ok(arr.questions[0].message.includes("탑승"));
    }
  }

  // 4. 자정 질문 및 자정 경계 resolve (전날 운행편 + before/approx/range)
  {
    const mid1 = vq.parse("자정 밤별역 출근 천안", { now: NOW });
    assert.equal(mid1.date, null);
    assert.equal(mid1.time, null);
    assert.equal(mid1.questions.some((q) => q.field === "date"), true);
    const dateOpt = mid1.questions.find((q) => q.field === "date");
    assert.equal(dateOpt.options.length, 2);
    assert.equal(dateOpt.options[0].patch.date, "2026-12-29");
    assert.equal(dateOpt.options[0].patch.time.target, "00:00");
    assert.equal(dateOpt.options[1].patch.date, "2026-12-30");
    assert.equal(dateOpt.options[1].patch.time.target, "00:00");

    const mid2 = vq.parse("오늘 밤 12시 반 밤별역 출근 천안", { now: NOW });
    assert.equal(mid2.questions.find((q) => q.field === "date").options[0].patch.time.target, "00:30");

    const mid3 = vq.parse("오늘 밤 1시 밤별역 출근 천안", { now: NOW });
    const mid3DateQ = mid3.questions.find((q) => q.field === "date");
    assert.equal(mid3DateQ.options[0].patch.date, "2026-12-29");
    assert.equal(mid3DateQ.options[0].patch.time.target, "01:00");
    assert.equal(mid3DateQ.options[1].patch.date, "2026-12-30");
    assert.equal(mid3DateQ.options[1].patch.time.target, "01:00");

    // 2026-12-30 00:15 요청 -> 전날(12-29) 23:45 출발편(00:15 승차)과 당일(12-30) 00:05 출발편(00:12 승차) 모두 검색
    const qMidnightExact = vq.answer(
      vq.parse("내일 00:15 밤별역 출근 SDI 천안", { now: NOW }),
      "date",
      { date: "2026-12-30" }
    );
    const resMid = vq.resolve(schedule, qMidnightExact, { model, now: NOW });
    assert.equal(resMid.status, "results");
    const prevTripCand = resMid.candidates.find((c) => c.trip.id === "t_night_prev");
    const earlyTripCand = resMid.candidates.find((c) => c.trip.id === "t_dawn_early");
    assert.ok(prevTripCand);
    assert.equal(prevTripCand.serviceDate, "2026-12-29");
    assert.equal(prevTripCand.boardingDate, "2026-12-30");
    assert.equal(prevTripCand.time, "00:15");
    assert.equal(prevTripCand.differenceMinutes, 0);
    assert.ok(earlyTripCand);
    assert.equal(earlyTripCand.serviceDate, "2026-12-30");
    assert.equal(earlyTripCand.boardingDate, "2026-12-30");
    assert.equal(earlyTripCand.differenceMinutes, -3);

    // 00:10 approx [23:40, 00:40] -> 자정 앞으로 넘는 범위에서 12-29 23:55 탑승편도 포함
    const qMidnightApprox = vq.parse("내일 00:10쯤 밤별역 출근 SDI 천안", { now: NOW });
    const resApprox = vq.resolve(schedule, qMidnightApprox, { model, now: NOW });
    assert.equal(resApprox.status, "results");
    const lateCand = resApprox.candidates.find((c) => c.trip.id === "t_night_late");
    assert.ok(lateCand);
    assert.equal(lateCand.serviceDate, "2026-12-29");
    assert.equal(lateCand.boardingDate, "2026-12-29");
    assert.equal(lateCand.time, "23:55");
    assert.equal(lateCand.differenceMinutes, -15);

    // 01:00 before [23:00, 01:00] -> 자정 앞으로 넘는 범위에서 전날 밤 + 새벽편 모두 포함
    const qMidnightBefore = vq.parse("내일 01:00까지 밤별역 출근 SDI 천안", { now: NOW });
    const resBefore = vq.resolve(schedule, qMidnightBefore, { model, now: NOW });
    assert.equal(resBefore.status, "results");
    assert.ok(resBefore.candidates.some((c) => c.trip.id === "t_night_late" && c.boardingDate === "2026-12-29"));
    assert.ok(resBefore.candidates.some((c) => c.trip.id === "t_night_prev" && c.boardingDate === "2026-12-30"));
    assert.ok(resBefore.candidates.some((c) => c.trip.id === "t_dawn_early" && c.boardingDate === "2026-12-30"));

    // 밤 11시부터 새벽 1시까지 (start > end 자정 넘는 범위)
    const qOvernight = vq.parse("오늘 밤 11시부터 새벽 1시까지 밤별역 출근 SDI 천안", { now: NOW });
    assert.deepEqual(qOvernight.time, { start: "23:00", end: "01:00", target: "23:00", kind: "range" });
    const resOvernight = vq.resolve(schedule, qOvernight, { model, now: NOW });
    assert.equal(resOvernight.status, "results");
    assert.ok(resOvernight.candidates.some((c) => c.trip.id === "t_night_late" && c.boardingDate === "2026-12-29"));
    assert.ok(resOvernight.candidates.some((c) => c.trip.id === "t_night_prev" && c.boardingDate === "2026-12-30"));
    assert.ok(resOvernight.candidates.some((c) => c.trip.id === "t_dawn_early" && c.boardingDate === "2026-12-30"));
  }

  // 5. 오늘 이미 지난 시각 처리 (NOW = 18:00)
  {
    const qPastToday = vq.parse("오늘 오전 7시 망포역 1번 출구 출근 SDI 천안", { now: NOW });
    const resPast = vq.resolve(schedule, qPastToday, { model, now: NOW });
    assert.equal(resPast.status, "question");
    assert.equal(resPast.candidates.length, 0);
    assert.ok(resPast.notices.some((n) => n.includes("지났")));
    assert.equal(resPast.questions[0].field, "date");
    const allowOpt = resPast.questions[0].options.find((o) => o.patch.allowPast === true);
    assert.ok(allowOpt);

    const qAllowed = vq.answer(qPastToday, "date", allowOpt.patch);
    assert.equal(qAllowed.allowPast, true);
    const resAllowed = vq.resolve(schedule, qAllowed, { model, now: NOW });
    assert.equal(resAllowed.status, "results");
    assert.ok(resAllowed.candidates.length > 0);
  }

  // 6. 방향 · 사업장 인식
  {
    assert.equal(vq.parse("내일 오전 7시 하늘역 셔틀 기흥", { now: NOW }).direction, null);
    assert.equal(vq.parse("내일 오전 7시 하늘역 출근 퇴근 기흥", { now: NOW }).direction, null);
    assert.equal(vq.parse("내일 오전 7시 하늘역 삼성전자 천안 출근", { now: NOW }).workplace, "삼성전자 천안");
    assert.equal(vq.parse("내일 오전 7시 하늘역 온양 천안 출근", { now: NOW }).workplace, "삼성전자 천안");
    assert.equal(vq.parse("내일 오전 7시 하늘역 SDI 천안 출근", { now: NOW }).workplace, "천안");
    assert.equal(vq.parse("내일 오전 7시 하늘역 삼성에스디아이 기흥 출근", { now: NOW }).workplace, "기흥");
    assert.equal(vq.parse("내일 오전 7시 하늘역 기흥 출근", { now: NOW }).workplace, "기흥");

    const cheonanAmbig = vq.parse("내일 오전 7시 하늘역 천안 출근", { now: NOW });
    assert.equal(cheonanAmbig.workplace, null);
    assert.deepEqual(
      cheonanAmbig.questions.find((q) => q.field === "workplace").options.map((o) => o.patch.workplace),
      ["천안", "삼성전자 천안"]
    );

    for (const unsupported of ["삼성전자 기흥", "삼성전자 화성", "삼성전자 평택"]) {
      const q = vq.parse(`내일 오전 7시 하늘역 ${unsupported} 출근`, { now: NOW });
      assert.equal(q.workplace, null);
      assert.equal(q.questions.some((x) => x.field === "workplace"), true);
    }

    for (const stopName of ["천안역", "천안아산역", "기흥역", "천안시청"]) {
      const q = vq.parse(`내일 오전 7시 ${stopName} 출근`, { now: NOW });
      assert.equal(q.workplace, null);
      assert.equal(q.stop, stopName);
      assert.equal(q.questions.some((x) => x.field === "workplace"), true);
    }
  }

  // 7. 후보 필터링, 출구 구분, 다수 정류장, 동명 정류장, 중복 순번, unknownTimeCount, 퇴근, infoOnly
  {
    // 노선명만 '하늘'이 포함된 '구름길' 제외 확인 + 출구 미지정 시 다수 정류장 질문
    const qSky = vq.parse("내일 오전 7시쯤 하늘 출근 SDI 천안", { now: NOW });
    const resSky = vq.resolve(schedule, qSky, { model, now: NOW });
    assert.equal(resSky.status, "question");
    assert.equal(resSky.questions[0].field, "stop");
    const stopLabels = resSky.questions[0].options.map((o) => o.label);
    assert.ok(!stopLabels.includes("구름길"));
    assert.ok(stopLabels.includes("하늘역 1번 출구"));
    assert.ok(stopLabels.includes("하늘역 11번 출구"));
    assert.ok(stopLabels.includes("모두 보기"));

    // 1번 출구는 11번 출구와 구분, 3번/4번 출구는 3,4번출구와 일치
    const qExit1 = vq.parse("내일 오전 7시쯤 하늘역 1번 출구 출근 SDI 천안", { now: NOW });
    const resExit1 = vq.resolve(schedule, qExit1, { model, now: NOW });
    assert.equal(resExit1.status, "results");
    assert.ok(resExit1.candidates.every((c) => c.stop.name === "하늘역 1번 출구"));
    // 동일 노선(은하직행)의 여러 회차(06:59, 07:12) 모두 유지 + |차이| 오름차순 정렬 확인
    assert.deepEqual(
      resExit1.candidates.map((c) => [c.trip.id, c.time, c.differenceMinutes]),
      [
        ["t_multi_b", "06:59", -1],
        ["t_ex_1", "07:03", 3],
        ["t_multi_a", "07:12", 12],
      ]
    );

    const qExit3 = vq.parse("내일 오전 7시쯤 하늘역 3번 출구 출근 SDI 천안", { now: NOW });
    const resExit3 = vq.resolve(schedule, qExit3, { model, now: NOW });
    assert.equal(resExit3.status, "results");
    assert.equal(resExit3.candidates[0].stop.name, "하늘역 3,4번출구");

    const qExit4 = vq.parse("내일 오전 7시쯤 하늘역 4번 출구 출근 SDI 천안", { now: NOW });
    const resExit4 = vq.resolve(schedule, qExit4, { model, now: NOW });
    assert.equal(resExit4.status, "results");
    assert.equal(resExit4.candidates[0].stop.name, "하늘역 3,4번출구");

    // 없는 출구(9번 출구) -> 자동 대체 금지, 비슷한 정류장 선택지 제공
    const qExit9 = vq.parse("내일 오전 7시쯤 하늘역 9번 출구 출근 SDI 천안", { now: NOW });
    const resExit9 = vq.resolve(schedule, qExit9, { model, now: NOW });
    assert.equal(resExit9.status, "question");
    assert.equal(resExit9.questions[0].field, "stop");
    assert.ok(resExit9.questions[0].options.some((o) => o.label === "하늘역 1번 출구"));

    // 9개 정류장 일치 -> 최대 8개 + "모두 보기" -> 선택 시 모두 후보로 나옴
    const qNine = vq.parse("내일 오전 7시쯤 노을마을 출근 SDI 천안", { now: NOW });
    const resNine = vq.resolve(schedule, qNine, { model, now: NOW });
    assert.equal(resNine.status, "question");
    assert.equal(resNine.questions[0].options.length, 9);
    assert.equal(resNine.questions[0].options[8].label, "모두 보기");
    const qAllNine = vq.answer(qNine, "stop", resNine.questions[0].options[8].patch);
    const resAllNine = vq.resolve(schedule, qAllNine, { model, now: NOW });
    assert.equal(resAllNine.status, "results");
    assert.equal(resAllNine.candidates.length, 9);

    // 같은 이름, 서로 다른 id ('별빛광장') -> 질문 없이 모두 표시 + 안내 notice
    const qDupLoc = vq.parse("내일 오전 7시쯤 별빛광장 출근 SDI 천안", { now: NOW });
    const resDupLoc = vq.resolve(schedule, qDupLoc, { model, now: NOW });
    assert.equal(resDupLoc.status, "results");
    assert.equal(resDupLoc.candidates.length, 2);
    assert.ok(resDupLoc.notices.some((n) => n.includes("같은 이름의 정류장이 여러 곳")));

    // 한 회차에 같은 정류장이 두 번(order 2, order 5) 나오면 각각 유지
    const qLoop = vq.parse("내일 오전 7시쯤 달빛사거리 출근 SDI 천안", { now: NOW });
    const resLoop = vq.resolve(schedule, qLoop, { model, now: NOW });
    assert.equal(resLoop.status, "results");
    assert.deepEqual(resLoop.candidates.map((c) => [c.stop.order, c.time]), [
      [2, "06:55"],
      [5, "07:07"],
    ]);

    // 승차 시각 누락 회차 -> unknownTimeCount 집계
    const qUnknown = vq.parse("내일 오전 7시쯤 솔바람단지 출근 SDI 천안", { now: NOW });
    const resUnknown = vq.resolve(schedule, qUnknown, { model, now: NOW });
    assert.equal(resUnknown.status, "results");
    assert.equal(resUnknown.unknownTimeCount, 1);
    assert.equal(resUnknown.candidates.length, 1);
    assert.equal(resUnknown.candidates[0].trip.id, "t_missing_time_2");

    // 퇴근 -> 사업장 출발 시각 기준 및 reasons에 "사업장 출발" 명시
    const qOut = vq.parse("내일 오후 6시 15분쯤 망포역 1번 출구 기흥 퇴근", { now: NOW });
    const resOut = vq.resolve(schedule, qOut, { model, now: NOW });
    assert.equal(resOut.status, "results");
    assert.equal(resOut.candidates.length, 1);
    assert.equal(resOut.candidates[0].time, "18:10");
    assert.equal(resOut.candidates[0].differenceMinutes, -5);
    assert.ok(resOut.candidates[0].reasons.some((r) => r.includes("사업장 출발")));

    // infoOnly 토요일(2027-01-02) -> unavailable + notice 전달
    const qSat = vq.parse("2027년 1월 2일 오전 7시 하늘역 1번 출구 출근 SDI 천안", { now: NOW });
    const resSat = vq.resolve(schedule, qSat, { model, now: NOW });
    assert.equal(resSat.status, "unavailable");
    assert.equal(resSat.candidates.length, 0);
    assert.ok(resSat.notices.length > 0);
  }

  // 8. 입력 검증, 정규식 특수문자, 불변성, refine
  {
    for (const bad of ["", "   \n\t ", null, 12345, "가".repeat(201), "ﬁ".repeat(101)]) {
      const q = vq.parse(bad, { now: NOW });
      assert.equal(q.questions.length, 1);
      assert.equal(q.questions[0].field, "text");
      const res = vq.resolve(schedule, q, { model, now: NOW });
      assert.equal(res.status, "question");
      assert.equal(res.candidates.length, 0);
    }

    // 제어문자 포함 200자 이하 정상 입력
    const ctrl = vq.parse("내일\u0007오전\t7시쯤\n망포역 1번 출구 출근 SDI 천안", { now: NOW });
    assert.equal(ctrl.date, "2026-12-30");
    assert.equal(ctrl.stop, "망포역");

    // 정규식 특수문자 입력이 예외나 와일드카드 일치를 일으키지 않아야 함
    const regexChars = vq.parse("내일 오전 7시 (하늘).*+?^${}[]\\ 출근 SDI 천안", { now: NOW });
    assert.equal(regexChars.questions.length, 0);
    assert.equal(regexChars.stop, "(하늘).*+?^${}[]\\");
    const resRegex = vq.resolve(schedule, regexChars, { model, now: NOW });
    assert.equal(resRegex.status, "question");
    assert.equal(resRegex.questions[0].field, "stop");
    assert.equal(resRegex.candidates.length, 0);

    // 자정 분할 후 날짜 발화로 refine 시 date + time 모두 해소
    const midRefineBase = vq.parse("자정 밤별역 출근 SDI 천안", { now: NOW });
    const midRefined = vq.refine(midRefineBase, "내일", { now: NOW });
    assert.equal(midRefined.date, "2026-12-30");
    assert.equal(midRefined.time?.target, "00:00");
    assert.equal(midRefined.questions.length, 0);

    // resolve workplaces 옵션 제한 확인
    const wpFiltered = vq.resolve(schedule, vq.parse("내일 오전 7시 망포역 1번 출구 출근", { now: NOW }), {
      model,
      workplaces: ["천안", "기흥"],
      now: NOW,
    });
    assert.equal(wpFiltered.status, "question");
    assert.deepEqual(
      wpFiltered.questions[0].options.map((o) => o.patch.workplace),
      ["천안", "기흥"]
    );

    // 원본 불변 및 answer/refine 연쇄 동작
    const base = vq.parse("내일 7시 망포역 1번 출구", { now: NOW });
    const snapshot = JSON.stringify(base);

    const r1 = vq.refine(base, "오후요", { now: NOW });
    assert.equal(JSON.stringify(base), snapshot);
    assert.equal(r1.time?.target, "19:00");
    assert.equal(r1.questions.some((q) => q.field === "time"), false);

    const r2 = vq.refine(r1, "출근", { now: NOW });
    assert.equal(r2.direction, "출근");

    const r3 = vq.refine(r2, "8시", { now: NOW });
    assert.equal(r3.time, null);
    assert.equal(r3.questions.some((q) => q.field === "time"), true);

    const rNoop = vq.refine(r1, "잘 모르겠어요", { now: NOW });
    assert.deepEqual(rNoop, r1);

    const a1 = vq.answer(base, "workplace", { workplace: "천안", direction: "출근" });
    assert.equal(JSON.stringify(base), snapshot);
    assert.equal(a1.workplace, "천안");
    assert.equal(a1.direction, "출근");
    assert.equal(a1.questions.some((q) => q.field === "workplace"), false);
    assert.equal(a1.questions.some((q) => q.field === "direction"), false);
  }
}

if (process.env.VOICE_QUERY_TZ_CHILD === "1") {
  runNewYorkChildTests();
} else {
  runAllTests();
  execFileSync(process.execPath, [__filename], {
    env: { ...process.env, TZ: "America/New_York", VOICE_QUERY_TZ_CHILD: "1" },
    stdio: "inherit",
  });
  console.log("voice_query tests passed");
}
