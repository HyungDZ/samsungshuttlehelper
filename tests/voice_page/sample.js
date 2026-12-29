/* Made-up timetable. Station names are ordinary public ones; every route and time is invented. */
window.sampleTimetable = (() => {
  const trips = [];
  const add = (workplace, direction, departure, name, stops) => trips.push({
    id: "t" + trips.length, workplace, direction, departure, name, work_type: "일반_시내",
    stops: stops.map(([label, eta, extra], i) => ({ id: label, name: label, order: i + 1, eta, point: null, ...extra })),
  });
  const work = ["회사", "", { is_destination: true }];
  const board = (time) => ["회사", "", { boarding_time: time }];
  for (const [dep, a, b, c] of [["06:35", "06:50", "06:56", "07:10"], ["06:50", "07:05", "07:11", "07:25"], ["07:05", "07:20", "07:26", "07:40"], ["08:10", "08:25", "08:31", "08:45"]])
    add("기흥", "출근", dep, "가상 1호", [["망포역 1번 출구", a], ["망포역 8번 출구", b], ["영통역 5번 출구", c], work]);
  add("기흥", "출근", "06:30", "가상 2호", [["서현역 3번 출구", "06:58"], ["수원시청역", "07:15"], work]);
  add("기흥", "출근", "23:50", "가상 심야", [["망포역 1번 출구", "23:58"], ["수원시청역", "00:20"], work]);
  for (const dep of ["17:40", "18:10", "20:00", "22:30"])
    add("기흥", "퇴근", dep, "가상 3호", [board(dep), ["영통역 5번 출구", ""], ["망포역 1번 출구", ""]]);
  for (const [dep, a, b] of [["05:50", "06:05", "06:20"], ["06:20", "06:35", "06:50"]]) for (const place of ["천안", "삼성전자 천안"])
    add(place, "출근", dep, "가상 4호", [["망포역 1번 출구", a], ["영통역 5번 출구", b], work]);
  // The two companies spell the same stop differently, as real timetables do.
  for (const dep of ["17:45", "18:15", "21:00"]) for (const [place, stop] of [["천안", "영통역 5번 출구"], ["삼성전자 천안", "영통역5번출구(천안)"]])
    add(place, "퇴근", dep, "가상 5호", [board(dep), [stop, ""], ["망포역 1번 출구", ""]]);
  const byPlace = Object.fromEntries(["천안", "기흥", "삼성전자 천안"].map((p) => [p, trips.filter((t) => t.workplace === p)]));
  return { mobile_commute: { service_day: "평일", routes: trips, service_days: { "월요일": byPlace, "토요일": byPlace, "휴일": byPlace } } };
})();
window.sampleSentences = [
  ["내일 오전 7시쯤 망포역 1번 출구에서 출근하는 셔틀 찾아줘", "사업장을 묻습니다. 삼성SDI 기흥을 고르면 3회차가 나옵니다."],
  ["내일 7시 망포역 1번 출구 출근 SDI 기흥", "오전인지 오후인지 묻습니다. “오전이요”라고 답하면 2회차가 나옵니다."],
  ["내일 오전 7시쯤 망포역 출근 SDI 기흥", "1번 출구와 8번 출구 중 어디인지 묻습니다."],
  ["내일 오후 6시쯤 영통역 퇴근 삼성전자 천안", "17:45와 18:15, 2회차가 나옵니다."],
  ["내일 오후 6시쯤 영통역 퇴근 천안", "회사를 묻지 않고 삼성SDI와 삼성전자를 함께 찾아 4회차가 나옵니다. 이어서 “전자요”라고 하면 2회차만 남습니다."],
  ["모레 새벽 0시 20분 수원시청역 출근 SDI 기흥", "내일 밤 출발한 심야편 1회차가 나옵니다."],
  ["내일 오전 7시 서현역 2번 출구 출근 SDI 기흥", "2번 출구가 없어 3번 출구를 제안합니다."],
];
