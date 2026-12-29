/* Everyday speech, replayed turn by turn the way the panel does it. The timetable is made up. */
const assert = require("node:assert/strict");
global.window = global;
const model = require("../chrome_extension/mobile_model.js");
const engine = require("../chrome_extension/voice_query.js");
require("./voice_page/sample.js");
const schedule = model.scheduleFor(global.sampleTimetable);
const workplaces = ["천안", "기흥", "삼성전자 천안"];
const base = "2026-12-29T20:00:00+09:00"; // Tuesday

function talk(text, at = base) {
  const now = new Date(at);
  let query, result;
  for (const turn of text.split(" > ")) {
    query = result?.status === "question" ? engine.refine(query, turn, { now }) : engine.followUp(query, turn, { now });
    result = engine.resolve(schedule, query, { model, workplaces, now });
    if (result.status === "question") query = { ...query, questions: result.questions };
  }
  const { date, time, stop, exit, direction, workplace } = query;
  return {
    query, result, fields: result.questions.map((q) => q.field),
    line: [date?.slice(5), time && `${time.start}~${time.end}`, stop && stop + (exit ? ` ${exit}` : ""), direction, workplace].map((v) => v || "?").join(" | "),
    labels: result.questions.flatMap((q) => q.options.map((o) => o.label)),
  };
}

const morning = "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 기흥";
const noPlace = "내일 아침 일곱 시쯤 망포역 1번 출구 출근";
const noTime = "내일 망포역 1번 출구 기흥 출근";
const noDate = "아침 일곱 시쯤 망포역 1번 출구 기흥 출근";
const noExit = "내일 아침 일곱 시쯤 망포역 기흥 출근";
const at = (range) => `12-30 | ${range} | 망포역 1 | 출근 | 기흥`;
const on = (date) => `${date} | 06:30~07:30 | 망포역 1 | 출근 | 기흥`;

// What was understood. "?" means the panel still has to ask.
const understood = [
  // whole conversations
  ["내일 출근할 건데 망포역에서 몇 시 차 있어 > 일곱 시쯤 > 오전이요 > 기흥이요 > 일번 출구", morning],
  ["어 음 그 내일 아침 일곱 시쯤에 어 망포역에서 출근하려고 하는데 기흥이요 > 1번이요", morning],
  ["회사 가야 돼 > 내일 > 아침 일곱 시쯤 > 망포역 1번 출구 > 기흥", morning],
  ["집에 갈 건데 차 있나 > 오늘 > 밤 열 시 반쯤 > 망포역 1번 출구 > 기흥에서", "12-29 | 22:00~23:00 | 망포역 1 | 퇴근 | 기흥"],
  ["내일 저녁 6시쯤 퇴근할라 그러는데 기흥에서 영통역 가는 차 있나", "12-30 | 17:30~18:30 | 영통역 | 퇴근 | 기흥"],
  ["내일오전7시쯤망포역1번출구에서출근하는거기흥", morning],
  // rejected values
  [`${noPlace} > 기흥 말고`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | ?"],
  [`${noPlace} > 기흥은 아니고`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | ?"],
  [`${noPlace} > 기흥 말고 천안 전자`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 삼성전자 천안"],
  [`${noPlace} 기흥 말고`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | ?"],
  [`${noPlace} > 출근 말고`, "12-30 | 06:30~07:30 | 망포역 1 | ? | ?"],
  [`${noDate} > 내일 말고`, "? | 06:30~07:30 | 망포역 1 | 출근 | 기흥"],
  [`${noDate} > 내일은 안 돼`, "? | 06:30~07:30 | 망포역 1 | 출근 | 기흥"],
  [`${noDate} > 내일은 아니고 모레`, on("12-31")],
  [`${noTime} > 아침 일곱 시 말고`, at("?")],
  ["내일 일곱 시쯤 망포역 1번 출구 기흥 출근 > 아침 말고 저녁", at("18:30~19:30")],
  ["내일 일곱 시쯤 망포역 1번 출구 기흥 출근 > 저녁 말고 아침", morning],
  [`${noExit} > 1번 말고`, "12-30 | 06:30~07:30 | 망포역 | 출근 | 기흥"],
  [`${noExit} > 8번 출구 말고 1번 출구`, morning],
  ["내일 아침 7시쯤 망포역 1번 출구 기흥 출근 안 해", "12-30 | 06:30~07:30 | 망포역 1 | ? | 기흥"],
  ["다음 주 월요일 말고 화요일 아침 7시쯤 망포역 1번 출구 기흥 출근", on("01-05")],
  // times
  ...["반으로 해 줘", "반인데", "반이야", "반요", "반이면 좋겠어"].map((end) => [`${noTime} > 아침 일곱 시 ${end}`, at("07:20~07:40")]),
  ["내일아침일곱시반망포역일번출구기흥출근", at("07:20~07:40")],
  ...["쯤이요", "쯤이고", "쯤은 어때", "쯤이면 돼"].map((end) => [`${noTime} > 아침 일곱 시${end}`, morning]),
  ...[" 이후면 돼", "는 넘어야 돼", " 전엔 안 돼"].map((end) => [`${noTime} > 아침 일곱 시${end}`, at("07:00~09:00")]),
  [`${noTime} > 아침 여덟 시 전까지`, at("06:00~08:00")],
  [`${noTime} > 아침 여덟 시 넘으면 안 돼`, at("06:00~08:00")],
  [`${noTime} > 아침 일곱 시 오 분 전`, at("?")],
  [`${noTime} > 아침 여덟 시까지 회사 도착`, at("?")],
  ["내일 아침 여덟 시까지 회사에 가야 돼 망포역 1번 출구 기흥 출근", at("?")],
  ["지금 기흥에서 망포역 가는 퇴근 버스 있어", "12-29 | 20:00~22:00 | 망포역 | 퇴근 | 기흥"],
  ["한 시간 뒤에 기흥에서 망포역 퇴근하는 차", "12-29 | 20:50~21:10 | 망포역 | 퇴근 | 기흥"],
  // dates
  [`${noDate} > 담주 금요일`, on("01-08")],
  [`${noDate} > 다음 주 중에 금요일`, on("01-08")],
  [`${noDate} > 다음 달 31일`, on("01-31")],
  [`${noDate} > 사흘 뒤`, on("01-01")],
  [`${noDate} > 3일 뒤`, on("01-01")],
  [`낼 ${noDate}`, morning],
  // stops and choices on screen
  [`${noExit} > 5번`, "12-30 | 06:30~07:30 | 망포역 5 | 출근 | 기흥"],
  [`${noExit} > 1번 출구입니다`, morning],
  [`${noExit} > 그거 말고`, "12-30 | 06:30~07:30 | 망포역 | 출근 | 기흥"],
  [`${noPlace} 천안`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 천안 통합"],
  ["내일 오후 6시쯤 영통역 퇴근 천안", "12-30 | 17:30~18:30 | 영통역 | 퇴근 | 천안 통합"],
  [`${noPlace} > 천안이요`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 천안 통합"],
  [`${noPlace} 천안인데 전자 말고`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 천안"],
  [`${noPlace} 천안 > 전자 말고`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 천안"],
  [`${noPlace} > 에스디아이 > 천안이요`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 천안"],
  [`${noPlace} > 전자요`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 삼성전자 천안"],
  [`${noPlace} 천안 > 기흥이요`, morning],
  [`${noPlace} 천안 > 전자요`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 삼성전자 천안"],
  [`${noPlace} 천안 > 에스디아이`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 천안"],
  [`${noPlace} 삼성 전자 천안`, "12-30 | 06:30~07:30 | 망포역 1 | 출근 | 삼성전자 천안"],
  // place names that contain the same syllables
  ["내일 아침 7시 반포역 출근 기흥", "12-30 | 06:50~07:10 | 반포역 | 출근 | 기흥"],
  ["내일 아침 7시 반월역 출근 기흥", "12-30 | 06:50~07:10 | 반월역 | 출근 | 기흥"],
  ["내일 저녁 6시 기흥 퇴근 해들마을", "12-30 | 17:50~18:10 | 해들마을 | 퇴근 | 기흥"],
  ["내일 저녁 6시 기흥 퇴근 차암동", "12-30 | 17:50~18:10 | 차암동 | 퇴근 | 기흥"],
  ["내일 아침 7시 반도아파트 출근 기흥", "12-30 | 06:50~07:10 | 반도아파트 | 출근 | 기흥"],
];

const failures = [];
const check = (name, run) => { try { run(); } catch (error) { failures.push(`${name}\n  ${error.message}`); } };
for (const [text, expected] of understood) {
  check(text, () => {
    const { line, result } = talk(text);
    assert.equal(line, expected);
    if (line.includes("?")) assert.equal(result.candidates.length, 0);
  });
}

check("an exit number never moves to another station", () => {
  const { result, labels } = talk(`${noExit} > 5번`);
  assert.equal(result.status, "question");
  assert.ok(labels.length && labels.every((label) => label.startsWith("망포역")));
});
check("minutes before the hour are offered both ways", () => {
  assert.deepEqual(talk(`${noTime} > 아침 일곱 시 오 분 전`).labels, ["06:55", "07:05 이전"]);
});
check("a corrected time is offered as choices", () => {
  assert.deepEqual(talk("내일 아침 7시 아니 8시에 망포역 1번 출구 기흥 출근").labels, ["07:00", "08:00"]);
});
check("a misheard stop is suggested, never chosen", () => {
  for (const heard of ["망보역", "망포력"]) {
    const first = talk(`내일 아침 일곱 시쯤 ${heard} 1번 출구 기흥 출근`);
    assert.deepEqual([first.result.status, first.labels], ["question", ["망포역 1번 출구"]]);
  }
  const yes = talk("내일 아침 일곱 시쯤 망보역 1번 출구 기흥 출근 > 응").result;
  assert.ok(yes.candidates.length && yes.candidates.every((c) => c.stop.name === "망포역 1번 출구"));
  assert.deepEqual(talk("내일 아침 일곱 시쯤 수원역 기흥 출근").labels, []);
});
check("any exit shows all of them", () => {
  const names = new Set(talk(`${noExit} > 아무 데나`).result.candidates.map((c) => c.stop.name));
  assert.deepEqual([...names].sort(), ["망포역 1번 출구", "망포역 8번 출구"]);
});

if (failures.length) { console.error(failures.join("\n")); console.error(`${failures.length} failed`); process.exit(1); }
console.log(`voice_colloquial: ${understood.length + 5} passed`);
