/* Independent acceptance table for spoken queries. Written from the requirements, not the parser. Synthetic data only. */
const assert = require("node:assert/strict");
require("../chrome_extension/shuttle_engine.js");
const model = require("../chrome_extension/mobile_model.js");
const engine = require("../chrome_extension/voice_query.js");
const now = new Date("2026-12-29T18:00:00+09:00"); // Tuesday
const parse = (text, at = now) => engine.parse(text, { now: at });
const asks = (query) => query.questions.map(({ field }) => field).sort();
const failures = [];
const test = (name, run) => { try { run(); } catch (error) { failures.push(`${name}: ${error.message.split("\n").slice(0, 12).join(" ")}`); } };

test("example", () => {
  const q = parse("내일 오전 7시쯤 망포역 1번 출구에서 출근하는 셔틀 찾아줘.");
  assert.equal(q.date, "2026-12-30");
  assert.deepEqual([q.time.start, q.time.end, q.time.kind], ["06:30", "07:30", "approx"]);
  assert.deepEqual([q.stop, q.exit, q.direction], ["망포역", 1, "출근"]);
  assert.deepEqual(asks(q), ["workplace"]);
});
for (const [text, date] of [["오늘", "2026-12-29"], ["모레", "2026-12-31"], ["글피", "2027-01-01"], ["12월 31일", "2026-12-31"],
  ["금요일", "2027-01-01"], ["다음 주 월요일", "2027-01-04"], ["이번 주 목요일", "2026-12-31"], ["31일", "2026-12-31"]]) {
  test(`date ${text}`, () => assert.equal(parse(`${text} 오후 8시 망포역 출근 SDI 천안`).date, date));
}
for (const text of ["", "어제 ", "2월 30일 ", "화요일 ", "1월 3일 ", "내일 모레 아니 내일 ", "공휴일 "]) {
  test(`date asks ${text}`, () => assert.ok(parse(`${text}오전 7시 망포역 출근 SDI 천안`).questions.length > 0));
}
for (const [text, target] of [["오전 7시", "07:00"], ["아침 일곱 시 반", "07:30"], ["오전일곱시십오분", "07:15"], ["저녁 여섯시", "18:00"],
  ["밤 열한 시", "23:00"], ["19시 5분", "19:05"], ["07:30", "07:30"], ["오후 7:30", "19:30"], ["정오", "12:00"], ["오후 12시", "12:00"],
  ["새벽 다섯 시", "05:00"], ["새벽 1시", "01:00"], ["열일곱 시", "17:00"], ["낮 11시", "11:00"], ["오전 11시", "11:00"], ["오전 열 시", "10:00"]]) {
  test(`time ${text}`, () => {
    const q = parse(`내일 ${text} 망포역 1번 출구 출근 SDI 천안`);
    assert.equal(q.time?.target, target);
    assert.deepEqual([q.date, q.stop, q.exit, asks(q)], ["2026-12-30", "망포역", 1, []]);
  });
}
for (const text of ["7시", "7:30", "오전 13시", "25시", "오전 7시 70분", "7시 아니 오전 8시", "아침에", "오전 8시까지 도착"]) {
  test(`time asks ${text}`, () => assert.ok(asks(parse(`내일 ${text} 망포역 출근 SDI 천안`)).includes("time")));
}
test("range", () => {
  const { time } = parse("내일 오전 7시에서 8시 사이 망포역 출근 SDI 천안");
  assert.deepEqual([time.start, time.end], ["07:00", "08:00"]);
  const after = parse("내일 오후 6시 이후 망포역 퇴근 SDI 천안").time;
  assert.deepEqual([after.start, after.end], ["18:00", "20:00"]);
});
for (const text of ["내일 자정", "내일 밤 12시 반", "오늘 밤 1시"]) test(`midnight ${text}`, () => {
  const q = parse(`${text} 망포역 1번 출구 출근 SDI 천안`);
  const question = q.questions.find(({ field }) => field === "date");
  assert.equal(question?.options.length, 2);
  const done = engine.answer(q, "date", question.options[1].patch);
  assert.deepEqual(asks(done), []);
  assert.ok(done.date && done.time.target.startsWith(text.includes("1시") ? "01" : "00"));
  assert.notEqual(question.options[0].patch.date, question.options[1].patch.date);
});
for (const [text, workplace] of [["삼성전자 천안", "삼성전자 천안"], ["삼성SDI 천안", "천안"], ["에스디아이 천안", "천안"], ["기흥", "기흥"], ["천안", "천안 통합"], ["삼성SDI 천안이나 삼성전자 천안", "천안 통합"],
  ["삼성전자 화성", null], ["", null]]) {
  test(`workplace ${text}`, () => {
    const q = parse(`내일 오전 7시 망포역 1번 출구 ${text} 출근`);
    assert.equal(q.workplace, workplace);
    assert.deepEqual(asks(q), workplace ? [] : ["workplace"]);
    assert.equal(q.stop, "망포역");
  });
}
for (const [text, stop, exit] of [["천안아산역에서 출근", "천안아산역", null], ["망포역 일 번 출구에서 출근", "망포역", 1], ["망포역11번출구 출근", "망포역", 11],
  ["망포역 가는 퇴근버스", "망포역", null], ["망포역으로 퇴근", "망포역", null], ["망포역에서 타는 출근 셔틀버스 좀 알려줘", "망포역", null],
  ["서현역 앞에서 출근할 건데 버스 있어?", "서현역", null]]) {
  test(`stop ${text}`, () => { const q = parse(`내일 오전 7시 SDI 천안 ${text}`); assert.ok(q.stop?.startsWith(stop), String(q.stop)); assert.equal(q.exit, exit); });
}
test("direction", () => {
  assert.deepEqual(asks(parse("내일 오전 7시 망포역 SDI 천안 셔틀")), ["direction"]);
  const corrected = parse("내일 오전 7시 망포역 SDI 천안 출근 말고 퇴근"); // "Not A but B" is a clear choice of B.
  assert.deepEqual([corrected.direction, asks(corrected)], ["퇴근", []]);
  assert.deepEqual(asks(parse("내일 오전 7시 SDI 천안 출근")), ["stop"]);
});
for (const bad of ["", "   ", null, undefined, 7, {}, "가".repeat(5000), "((([[[***\\d+$", "\u0000\u202e"]) {
  test(`bad input ${String(bad).slice(0, 12)}`, () => assert.ok(parse(bad).questions.length > 0));
}
test("follow-up", () => {
  const q = parse("내일 7시 망포역 1번 출구 출근 SDI 천안");
  const copy = JSON.stringify(q);
  const next = engine.refine(q, "오전이요", { now });
  assert.equal(next.time?.target, "07:00");
  assert.deepEqual(asks(next), []);
  assert.equal(JSON.stringify(q), copy);
  assert.equal(engine.refine(q, "음", { now }).stop, "망포역");
});

const stop = (id, name, order, eta, extra) => ({ id, name, order, eta, point: null, ...extra });
const trip = (id, direction, departure, name, stops, workplace = "천안") => ({ id, workplace, direction, departure, name, work_type: "일반_시내", stops });
const day = [
  trip("t1", "출근", "06:50", "합성 1호", [stop("a", "가상역 1번 출구", 1, "07:05"), stop("a", "가상역 1번 출구", 4, "07:25"), stop("w", "회사", 9, "07:06", { is_destination: true })]),
  trip("t2", "출근", "06:40", "합성 1호", [stop("a", "가상역 1번 출구", 1, "06:55")]),
  trip("t3", "출근", "06:40", "합성 2호", [stop("b", "가상역 11번 출구", 1, "07:00")]),
  trip("t4", "출근", "06:40", "합성 3호", [stop("c", "가상역 1번 출구", 1, "")]),
  trip("t5", "출근", "23:40", "합성 심야", [stop("d", "심야마을", 1, "23:50"), stop("e", "별빛마을", 2, "00:20")]),
  trip("t6", "퇴근", "18:30", "합성 4호", [stop("w", "회사", 1, "", { boarding_time: "18:30" }), stop("f", "달빛역 3,4번출구", 2, "19:40")]),
  trip("t7", "출근", "06:40", "별빛마을 경유 아님", [stop("g", "햇살공원", 1, "07:00")]),
];
const schedule = model.scheduleFor({ mobile_commute: { service_day: "평일", routes: day } });
const find = (text, at = now) => engine.resolve(schedule, parse(text, at), { model, workplaces: ["천안"], now: at });
const ids = (result) => result.candidates.map((c) => `${c.trip.id}:${c.stop.order}`);
test("search", () => {
  const r = find("내일 오전 7시쯤 가상역 1번 출구에서 출근 SDI 천안");
  assert.equal(r.status, "results");
  assert.deepEqual(ids(r).sort(), ["t1:1", "t1:4", "t2:1"]);
  assert.equal(r.unknownTimeCount, 1);
  assert.ok(r.candidates.every((c) => c.reasons.length > 1 && c.serviceDate === "2026-12-30" && c.boardingDate === "2026-12-30"));
  assert.equal(ids(r).at(-1), "t1:4");
});
test("no exit match", () => { const r = find("내일 오전 7시 가상역 2번 출구 출근 SDI 천안"); assert.equal(r.status, "question"); assert.equal(r.candidates.length, 0); });
test("ambiguous stop", () => {
  const q = parse("내일 오전 7시 가상역 출근 SDI 천안");
  const r = engine.resolve(schedule, q, { model, workplaces: ["천안"], now });
  assert.equal(r.status, "question");
  assert.equal(r.questions[0].field, "stop");
  const pick = r.questions[0].options.find(({ label }) => label.includes("11번"));
  assert.deepEqual(ids(engine.resolve(schedule, engine.answer(q, "stop", pick.patch), { model, workplaces: ["천안"], now })), ["t3:1"]);
});
test("route name is not a stop", () => assert.ok(!ids(find("내일 오전 7시 별빛마을 출근 SDI 천안")).includes("t7:1")));
test("after midnight belongs to the previous service day", () => {
  const r = find("모레 새벽 0시 20분 별빛마을 출근 SDI 천안");
  assert.deepEqual(ids(r), ["t5:2"]);
  assert.deepEqual([r.candidates[0].serviceDate, r.candidates[0].boardingDate], ["2026-12-30", "2026-12-31"]);
  assert.deepEqual(ids(find("모레 오후 11시 50분 심야마을 출근 SDI 천안")), ["t5:1"]);
  const late = find("내일 오후 11시 55분쯤 별빛마을 출근 SDI 천안");
  assert.deepEqual([ids(late), late.candidates[0]?.serviceDate, late.candidates[0]?.boardingDate], [["t5:2"], "2026-12-30", "2026-12-31"]);
});
test("off work uses the workplace departure", () => {
  const r = find("내일 오후 6시 30분 달빛역 4번 출구 퇴근 SDI 천안");
  assert.deepEqual([ids(r), r.candidates[0].time], [["t6:2"], "18:30"]);
});
test("unsupported service day never falls back to weekdays", () => {
  const r = find("이번 주 토요일 오전 7시 가상역 1번 출구 출근 SDI 천안");
  assert.deepEqual([r.status, r.candidates.length], ["unavailable", 0]);
  assert.ok(r.notices.length);
});
test("past time today", () => { const r = find("오늘 오전 7시 가상역 1번 출구 출근 SDI 천안"); assert.equal(r.status, "question"); assert.equal(r.candidates.length, 0); });
test("departed runs are left out", () => {
  const at = new Date("2026-12-30T06:58:00+09:00");
  const r = find("오늘 오전 7시쯤 가상역 1번 출구 출근 SDI 천안", at);
  assert.deepEqual(ids(r), ["t1:1", "t1:4"]);
  assert.ok(r.notices.some((text) => text.includes("이미 지난 1회차")));
});
test("late-night run boarded after 01:00", () => {
  const late = model.scheduleFor({ mobile_commute: { routes: [trip("n", "출근", "23:50", "합성 심야", [stop("n", "새벽마을", 2, "01:20")])] } });
  const r = engine.resolve(late, parse("모레 새벽 1시 20분 새벽마을 출근 SDI 천안"), { model, workplaces: ["천안"], now });
  assert.deepEqual([ids(r), r.candidates[0]?.serviceDate], [["n:2"], "2026-12-30"]);
});
test("spelling variants are one stop", () => {
  const same = model.scheduleFor({ mobile_commute: { routes: ["은하역 8번 출구", "은하역8번출구", "은하역8번출구."].map((name, i) =>
    trip("v" + i, "출근", "06:50", "합성 " + i, [stop("v" + i, name, 1, "07:0" + i)])) } });
  const r = engine.resolve(same, parse("내일 오전 7시 은하역 8번 출구 출근 SDI 천안"), { model, workplaces: ["천안"], now });
  assert.equal(r.status, "results");
  assert.equal(r.candidates.length, 3);
});
test("unknown stop is asked again", () => {
  const r = find("내일 오전 7시 없는동네 출근 SDI 천안");
  assert.deepEqual([r.status, r.questions[0].field], ["question", "stop"]);
});
test("speaker words are not a stop", () => assert.equal(parse("저는 내일 오후 6시에 회사에서 망포역으로 퇴근 SDI 천안").stop, "망포역"));
test("KST day", () => assert.equal(parse("오늘 오전 7시", new Date("2026-12-31T15:30:00Z")).date, "2027-01-01"));

for (const failure of failures) console.error("FAIL " + failure);
console.log(failures.length ? `${failures.length} failed` : "voice acceptance passed");
process.exitCode = failures.length ? 1 : 0;
