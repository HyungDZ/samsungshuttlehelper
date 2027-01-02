/* Spoken timetable search panel. Text stays in this page and never opens UVIS by itself. */
(function (global) {
  const example = "내일 오전 7시쯤 망포역 1번 출구에서 출근";
  const maxShown = 10;

  function dateLabel(date) {
    const day = new Date(date + "T00:00:00Z");
    return `${day.getUTCMonth() + 1}월 ${day.getUTCDate()}일 ${"일월화수목금토"[day.getUTCDay()]}요일`;
  }

  // The saved workplace fills a missing one only. A spoken but unclear workplace is still asked about.
  function withSavedWorkplace(query, engine, saved) {
    const asked = query.questions.some(({ field }) => field === "workplace");
    if (!saved || !asked || query.workplace || /천안|기흥|온양|아산|화성|평택|수원|삼성|전자|sdi|에스디아이|사업장|캠퍼스/i.test(query.text)) return query;
    return { ...engine.answer(query, "workplace", { workplace: saved }), savedWorkplace: true };
  }

  function understood(query, model) {
    const parts = [];
    if (query.date) parts.push(dateLabel(query.date));
    if (query.time) parts.push(query.time.start === query.time.end ? query.time.start : `${query.time.start}~${query.time.end}`);
    if (query.stop) parts.push(query.stop + (query.exit ? ` ${query.exit}번 출구` : ""));
    if (query.direction) parts.push(query.direction);
    if (query.workplace) parts.push(model.workplaceLabel(query.workplace) + (query.savedWorkplace ? "(내 사업장 설정)" : ""));
    return parts.join(" · ");
  }

  function mount({ context, onSelect, onManual }) {
    const model = global.ShuttleMobileModel;
    const engine = global.ShuttleVoiceQuery;
    const node = (tag, text, className) => {
      const element = document.createElement(tag);
      if (text) element.textContent = text;
      if (className) element.className = className;
      return element;
    };
    const button = (label, action) => {
      const element = node("button", label);
      element.type = "button";
      element.addEventListener("click", action);
      return element;
    };
    const box = node("details", null, "voice-search");
    box.append(node("summary", "말로 셔틀 찾기"));
    const form = node("form");
    const input = node("input");
    input.type = "text";
    input.maxLength = 200;
    input.placeholder = example;
    input.setAttribute("aria-label", "찾을 셔틀을 말하거나 입력");
    input.autocomplete = "off";
    const submit = node("button", "찾기");
    form.append(input, submit);
    const hint = node("p", "입력칸을 누르고 키보드의 마이크로 말하세요. 날짜, 시각, 정류장, 출퇴근을 함께 말하면 됩니다.", "hint");
    const status = node("p", "", "voice-status");
    status.setAttribute("role", "status");
    const output = node("div", null, "voice-output");
    let query = null;

    function manual() {
      const previous = query;
      restart();
      box.open = false;
      onManual(previous);
    }
    const escape = button("직접 검색하기", manual);
    box.append(form, hint);

    const android = /Android/i.test(navigator.userAgent) || navigator.userAgentData?.platform === "Android"
      || (/^Linux arm/i.test(navigator.platform) && navigator.maxTouchPoints > 0);
    if (android) {
      const tools = node("details", null, "voice-helper");
      const launch = node("a", "음성 입력 앱 열기", "uvis-app-link");
      launch.href = "intent://open#Intent;scheme=samsungshuttle-voice;package=local.samsungshuttle.voice;end";
      const paste = button("인식 결과 붙여넣기", async () => {
        try {
          input.value = (await navigator.clipboard.readText()).trim().slice(0, 200);
          status.textContent = input.value ? "내용을 확인한 뒤 찾기를 누르세요." : "복사된 내용이 없습니다.";
        } catch (_) {
          status.textContent = "브라우저가 붙여넣기를 막았습니다. 입력칸을 길게 눌러 붙여넣으세요.";
        }
        input.focus();
      });
      tools.append(node("summary", "기기 안에서만 음성 인식하기"),
        node("p", "별도 ‘셔틀 음성 입력’ 앱이 필요합니다. 말한 내용을 복사하고 돌아와 붙여넣으세요. 앱이 열리지 않으면 키보드 마이크를 사용하세요.", "hint"), launch, paste);
      box.append(tools);
    }
    box.append(status, output, escape);

    function restart() {
      query = null;
      input.value = "";
      input.placeholder = example;
      status.textContent = "";
      output.replaceChildren();
    }

    function fail() {
      query = null;
      output.replaceChildren();
      status.textContent = "말한 내용을 처리하지 못했습니다. 다시 말하거나 직접 검색하세요.";
    }

    function ask(questions) {
      const [question] = questions;
      status.textContent = question.message;
      const choices = node("div", null, "voice-choices");
      for (const { label, patch } of question.options || []) {
        choices.append(button(label, () => run(() => engine.answer(query, question.field, patch), true)));
      }
      input.placeholder = "위에서 고르거나 이어서 말하세요";
      output.append(choices, button("처음부터 다시", () => { restart(); input.focus(); }));
    }

    function show(candidate) {
      const card = node("article", null, "voice-candidate");
      const label = model.timeLabel(candidate.direction, candidate.trip, candidate.stop);
      const when = candidate.direction === "퇴근" ? `${candidate.time} 사업장 출발` : `${candidate.time} 승차`;
      card.append(node("strong", `${dateLabel(candidate.boardingDate)} ${when}`),
        node("span", `${candidate.stop.name}${candidate.direction === "퇴근" ? " · " + label : ""}`),
        node("span", `${model.workplaceLabel(candidate.workplace)} · ${candidate.trip.name}`));
      const reasons = node("ul");
      reasons.setAttribute("aria-label", "일치 근거");
      for (const reason of candidate.reasons) reasons.append(node("li", reason));
      card.append(reasons, button("이 회차 선택", () => {
        try {
          if (onSelect(candidate)) return;
        } catch (_) { /* Report the same recoverable state below. */ }
        status.textContent = "이 회차를 현재 시간표에서 열지 못했습니다. 다시 찾거나 직접 검색하세요.";
      }));
      return card;
    }

    function run(next, focusResult) {
      try {
        const { schedule, workplaces, savedWorkplace } = context();
        const now = new Date();
        query = withSavedWorkplace(next(now), engine, savedWorkplace);
        const result = engine.resolve(schedule, query, { model, workplaces, now });
        output.replaceChildren();
        input.value = "";
        const summary = understood(query, model);
        if (summary) output.append(node("p", `이해한 내용 · ${summary}`, "voice-understood"));
        for (const notice of result.notices || []) output.append(node("p", notice, "hint"));
        if (result.status === "question") {
          query = { ...query, questions: result.questions }; // Follow-up speech answers what is on screen.
          ask(result.questions);
        }
        else {
          input.placeholder = example;
          const { candidates } = result;
          status.textContent = result.status === "results"
            ? `후보 ${candidates.length}회차${candidates.length > maxShown ? ` 중 가까운 시각 ${maxShown}회차` : ""}를 찾았습니다.`
            : result.status === "unavailable" ? "이 날짜의 시간표를 확인할 수 없습니다."
            : "조건에 맞는 회차가 없습니다.";
          for (const candidate of candidates.slice(0, maxShown)) output.append(show(candidate));
          if (result.unknownTimeCount) output.append(node("p", `승차 시각이 없는 ${result.unknownTimeCount}회차는 제외했습니다. 직접 검색에서 확인하세요.`, "hint"));
          output.append(button("새로 말하기", () => { restart(); input.focus(); }));
        }
        if (focusResult) output.querySelector("button")?.focus({ preventScroll: true });
      } catch (_) { fail(); }
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) { // A second tap on 찾기 must not wipe the question or result on screen.
        if (!output.childElementCount) status.textContent = "찾을 셔틀을 말하거나 입력하세요.";
        input.focus();
        return;
      }
      const waiting = query && output.querySelector(".voice-choices");
      run((now) => waiting ? engine.refine(query, text, { now }) : engine.followUp(query, text, { now }), false);
      if (global.matchMedia?.("(pointer: coarse)").matches) input.blur(); // The on-screen keyboard covers the answer.
    });
    return box;
  }

  const panel = { mount, understood, withSavedWorkplace };
  if (typeof module === "object" && module.exports) module.exports = panel;
  else global.ShuttleVoicePanel = panel;
})(globalThis);
