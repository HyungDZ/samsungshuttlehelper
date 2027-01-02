/* Offline browser flow: speech text -> question -> candidates -> detail -> approval link. Synthetic data only. */
(async () => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  let root;
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (options) { const made = attach.call(this, options); root ??= made; return made; };
  const RealDate = Date;
  const fixed = RealDate.parse("2026-12-29T18:00:00+09:00");
  window.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  };
  const stop = (id, name, order, eta, extra) => ({ id, name, order, eta, point: null, ...extra });
  const trip = (id, workplace, direction, departure, name, stops) =>
    ({ id, workplace, direction, departure, name, work_type: "일반_시내", stops });
  const routes = [
    trip("a1", "천안", "출근", "06:50", "합성 1호", [stop("s1", "망포역 1번 출구", 1, "07:05"), stop("w", "회사", 2, "08:10", { is_destination: true })]),
    trip("a2", "천안", "출근", "07:10", "합성 1호", [stop("s1", "망포역 1번 출구", 1, "07:20"), stop("w", "회사", 2, "08:30", { is_destination: true })]),
    trip("a3", "천안", "출근", "06:50", "합성 2호", [stop("s2", "망포역 11번 출구", 1, "07:00")]),
    trip("b1", "삼성전자 천안", "출근", "06:55", "합성 3호", [stop("s3", "망포역 1번 출구", 1, "07:02")]),
    trip("c1", "천안", "퇴근", "18:30", "합성 4호", [stop("w", "회사", 1, "", { boarding_time: "18:30" }), stop("s4", "망포역 1번 출구", 2, "19:30")]),
  ];
  const saved = {};
  let messages = 0, network = 0;
  window.fetch = async () => { network++; throw new Error("offline"); };
  window.chrome = { storage: { local: { get: async () => saved, set: async (value) => Object.assign(saved, value) } },
    runtime: { id: "fixture", sendMessage: async (message) => {
      messages++;
      return message.type === "shuttle-local-assets" ? { css: mobileCss, master: { mobile_commute: { service_day: "평일", routes } } } : null;
    } } };
  await startShuttleMobile();
  root.querySelector(".launcher").click();
  const $ = (selector) => root.querySelector(selector);
  const byText = (text) => [...root.querySelectorAll("button")].find((item) => item.textContent.includes(text));
  const say = (text) => { $(".voice-search input").value = text; $(".voice-search form").requestSubmit(); };
  const status = () => $(".voice-status").textContent;

  check($(".voice-search"), "voice panel missing");
  $(".voice-search").open = true;
  check($(".voice-helper a").href.includes("package=local.samsungshuttle.voice;"), "voice app link missing on Android");
  say("");
  check(status().includes("입력하세요"), "empty input accepted");

  say("내일 오전 7시쯤 망포역 1번 출구에서 출근하는 셔틀 찾아줘.");
  check(!$(".voice-candidate"), "candidates shown before the workplace was confirmed");
  check($(".voice-choices"), "missing workplace was not asked: " + status());
  byText("천안 (삼성SDI·삼성전자)").click();
  let cards = [...root.querySelectorAll(".voice-candidate")];
  check(cards.length === 3, `expected runs of both companies, got ${cards.length}`);
  check(cards.some((card) => card.textContent.includes("삼성전자 천안 · 합성 3호"))
    && cards.some((card) => card.textContent.includes("삼성SDI 천안 · 합성 1호")), "company missing on a run");
  cards.find((card) => card.textContent.includes("삼성전자 천안")).querySelector("button").click();
  check($(".trip-name").textContent.includes("삼성전자 천안 · 합성 3호"), "detail does not name the company");
  check([...root.querySelectorAll(".trip-picker option")].some((option) => option.textContent.includes("삼성SDI 천안"))
    , "departures of the other company missing from the shared stop");
  byText("목록으로").click();
  say("에스디아이요");
  cards = [...root.querySelectorAll(".voice-candidate")];
  check(cards.length === 2, `expected 2 runs, got ${cards.length}: ${$(".voice-search").textContent}`);
  check(cards[0].textContent.includes("07:05") && cards[1].textContent.includes("07:20"), "wrong order");
  check(cards.every((card) => card.querySelectorAll("li").length >= 2), "match reasons missing");
  check(!root.querySelector('a[href*="trip="]'), "UVIS link before selection");
  check(document.documentElement.scrollWidth <= innerWidth && $(".body").scrollWidth <= $(".body").clientWidth, "horizontal overflow");

  cards[1].querySelector("button").click();
  check($(".has-selection") && $(".time").textContent.includes("07:20"), "selected run did not open");
  check(!root.querySelector('a[href*="trip="]'), "UVIS request offered before helper confirmation");
  byText("도우미 연결됨을 확인했습니다").click();
  const link = root.querySelector('a[href*="trip="]');
  const data = JSON.parse(decodeURIComponent(link.getAttribute("href").match(/trip=([^#]+)/)[1]));
  check(data.company === "삼성SDI(천안)" && data.day === "평일" && data.direction === "출근" && data.route === "합성 1호"
    && data.departure === "07:10" && data.stop === "망포역 1번 출구" && data.order === 1, "wrong UVIS request " + JSON.stringify(data));
  check(link.getAttribute("href").includes("package=local.samsungshuttle.uvislauncher"), "package restriction lost");

  byText("목록으로").click();
  check(root.querySelectorAll(".voice-candidate").length === 2, "candidates lost on return");
  byText("새로 말하기").click();
  say("내일 7시 망포역 1번 출구 출근 삼성SDI 천안");
  check(/오전|오후/.test(status()) && !$(".voice-candidate"), "ambiguous hour guessed: " + status());
  say("오전이요");
  check($(".voice-candidate"), "follow-up speech was not merged: " + status());

  byText("새로 말하기").click();
  say("내일 오전 7시 망포역 출근 삼성SDI 천안");
  check(root.querySelectorAll(".voice-choices button").length === 3, "ambiguous stop not asked: " + status());
  say("11번 출구요");
  check($(".voice-candidate")?.textContent.includes("11번 출구"), "spoken stop answer ignored: " + status());
  byText("새로 말하기").click();
  say("(((*** \\d+ [");
  check(!$(".voice-candidate") && status(), "garbage input was not handled");
  const media = window.matchMedia;
  window.matchMedia = () => ({ matches: true });
  $(".voice-search input").focus();
  say("내일 오전 7시 망포역 출근 삼성SDI 천안");
  check(root.activeElement !== $(".voice-search input"), "on-screen keyboard still covers the answer");
  window.matchMedia = media;
  byText("직접 검색하기").click();
  check(!$(".voice-search").open && root.activeElement === $(".stop-search input"), "manual search fallback failed");

  const engine = ShuttleVoiceQuery.followUp;
  ShuttleVoiceQuery.followUp = () => { throw new Error("broken"); };
  $(".voice-search").open = true;
  say("내일");
  check(status().includes("직접 검색"), "engine failure did not stop safely");
  ShuttleVoiceQuery.followUp = engine;

  check([...root.querySelectorAll(".workplace option")].map((option) => option.value).join() === ",천안 통합", "companies are not one search choice");
  root.querySelector(".workplace").value = "천안 통합";
  root.querySelector(".workplace").dispatchEvent(new Event("change"));
  $(".voice-search").open = true;
  say("내일 오전 7시쯤 망포역 1번 출구에서 출근");
  check($(".voice-understood")?.textContent.includes("내 사업장 설정"), "saved workplace not disclosed");
  check(root.querySelectorAll(".voice-candidate").length === 3 && saved.shuttleWorkplace === "천안", "saved workplace not used");
  check(network === 0 && !JSON.stringify(saved).includes("찾아줘") && !JSON.stringify(saved).includes("7시"), "speech text left the panel");
  document.body.dataset.flowResult = "passed";
})().catch((error) => { document.body.dataset.flowResult = String(error.message || error).slice(0, 900); });
