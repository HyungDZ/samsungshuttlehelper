/* Offline browser flow for favorites in the mobile panel, then in the PC panel. Synthetic data only. */
(async () => {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
  let root;
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (options) { const made = attach.call(this, options); root ??= made; return made; };
  const home = { lat: 37.24, lng: 127.05 };
  const stop = (id, name, order, eta, point = null) => ({ id, name, order, eta, point });
  const trip = (id, workplace, direction, departure, name, stops) =>
    ({ id, workplace, direction, departure, name, work_type: "일반_시내", stops });
  const routes = [
    trip("a1", "천안", "출근", "06:50", "합성 1호", [stop("s1", "가역 1번 출구", 1, "07:05", home), stop("s5", "나마을", 2, "07:15", { lat: 37.245, lng: 127.05 })]),
    trip("a2", "천안", "출근", "07:10", "합성 1호", [stop("s1", "가역 1번 출구", 1, "07:20", home)]),
    trip("g1", "기흥", "퇴근", "18:10", "합성 9호", [stop("s2", "다공원", 1, "18:40", { lat: 37.3, lng: 127.1 })]),
    trip("l1", "천안", "셔틀", "12:00", "합성 순환", [stop("s3", "정문", 1, "12:00")]),
  ];
  const disk = {};
  let broken = false;
  let changed = () => {};
  window.fetch = async () => { throw new Error("offline"); };
  window.chrome = { storage: {
    local: {
      get: async () => { if (broken) throw new Error("broken"); return structuredClone(disk); },
      set: async (values) => {
        Object.assign(disk, structuredClone(values));
        changed(Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { newValue }])), "local");
      },
    },
    onChanged: { addListener: (listener) => { changed = listener; } },
  }, runtime: { id: "fixture", sendMessage: async (message) => message.type === "shuttle-local-assets"
    ? { css: mobileCss, desktopCss, master: { mobile_commute: { service_day: "평일", routes } } } : null } };
  const pans = [];
  window.addEventListener("samsung-shuttle-pan-map", (event) => pans.push(JSON.parse(event.detail)));
  const $ = (selector) => root.querySelector(selector);
  const $$ = (selector) => [...root.querySelectorAll(selector)];
  const star = (label) => $(`.shuttle-favorite-star[aria-label="${label} 즐겨찾기"]`);
  const row = (name) => $$(".shuttle-favorites > ul > li").find((item) => item.querySelector("strong").textContent.includes(name));
  const title = desktop ? ".ssh-selected-title" : ".body-title";
  const back = desktop ? ".ssh-clear-pin-btn" : "header button";
  const workplace = desktop ? ".ssh-workplace" : ".workplace";
  const pick = (selector, value) => { const field = $(selector); field.value = value; field.dispatchEvent(new Event("change")); };
  const find = (name) => {
    const form = $(desktop ? ".ssh-stop-search" : ".stop-search");
    form.querySelector("input").value = name;
    form.requestSubmit();
    $$(desktop ? ".ssh-sections [data-select-station]" : ".stop").find((item) => item.textContent.includes(name)).click();
  };

  if (desktop) await tick();
  else { await startShuttleMobile(); $(".launcher").click(); }
  window.dispatchEvent(new CustomEvent("samsung-shuttle-map-camera", { detail: JSON.stringify({
    ...home, zoom: 14, angle: 0, left: 0, top: 0, width: innerWidth, height: innerHeight, x: innerWidth / 2, y: innerHeight / 2 }) }));
  await tick();
  check($(".shuttle-favorites").hidden, "an empty list takes up space");

  find("가역 1번 출구");
  const detail = $(desktop ? ".ssh-station-detail" : ".body").textContent;
  check(detail.includes("노선 전체 정류장") && !/위도|경도/.test(detail), "coordinates are shown in the detail");
  star("정류장").click(); await tick();
  check(star("정류장").getAttribute("aria-pressed") === "true", "stop was not starred");
  $(desktop ? ".ssh-trip-picker select" : ".trip-picker select").value = JSON.stringify(["a2", 1]);
  $(desktop ? ".ssh-trip-picker select" : ".trip-picker select").dispatchEvent(new Event("change", { bubbles: true }));
  star("노선").click(); await tick();
  check(disk.shuttleFavorites.length === 2 && disk.shuttleFavorites[1].departure === "07:10", "route was not saved with its departure");
  if (desktop) check($(".ssh-favorites").hidden, "favorites cover the detail");
  $(back).click();
  check($(".shuttle-favorites > summary").textContent.includes("2"), "list does not show two favorites");

  const saver = $(".shuttle-favorite-place");
  saver.querySelector("button").click();
  check(saver.querySelector("input").value === "가역 1번 출구 인근", "no name suggested: " + saver.querySelector("input").value);
  saver.querySelector("input").value = "  ";
  saver.querySelector("form").requestSubmit(); await tick();
  check(disk.shuttleFavorites.length === 2, "a nameless place was saved");
  saver.querySelector("input").value = "집 앞 <b>";
  saver.querySelector("form").requestSubmit(); await tick();
  check(row("집 앞 <b>"), "place was not saved");

  // Another workplace and other filters must not stop a favorite from opening.
  pick(workplace, "기흥");
  row("합성 1호").querySelector("button").click();
  check($(title).textContent.includes("가역 1번 출구") && root.querySelector(desktop ? ".ssh-stop-time" : ".time").textContent.includes("07:20"), "route favorite opened another run");
  check($(workplace).value === "천안", "workplace was not switched");
  $(back).click();
  row("집 앞").querySelector("button").click(); await tick();
  const places = $(desktop ? ".ssh-sections" : ".nearby-results").textContent;
  check(places.includes("가역 1번 출구") && places.includes("나마을"), "stops around the place are missing");
  check($(desktop ? ".ssh-location" : ".basis").textContent.includes("집 앞"), "place is not the origin");
  const view = $(desktop ? ".ssh-body" : ".body");
  const shown = $(desktop ? ".ssh-sections" : ".nearby-results").getBoundingClientRect().top - view.getBoundingClientRect().top;
  const atEnd = view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - 1;
  check(shown >= -1 && (shown < 120 || (atEnd && shown < view.clientHeight / 2)), `results stay below the favorites: ${shown}, ${view.scrollTop}`);
  const before = pans.length;
  window.dispatchEvent(new CustomEvent("samsung-shuttle-map-camera", { detail: JSON.stringify({
    lat: 37.3, lng: 127.1, zoom: 14, angle: 0, left: 0, top: 0, width: innerWidth, height: innerHeight, x: innerWidth / 2, y: innerHeight / 2 }) }));
  [...row("가역 1번 출구").querySelectorAll("button")].find((item) => item.textContent === "주변").click(); await tick();
  check(pans.length === before + 1, "map did not move to the stop");
  check($(desktop ? ".ssh-location" : ".basis").textContent.includes("가역 1번 출구 인근"), "stop surroundings did not open");

  // A route without a commute stop lists its runs.
  const catalog = $(".shuttle-route-catalog");
  catalog.open = true; await tick();
  if (!desktop) { catalog.querySelector("select").value = "셔틀"; catalog.querySelector("select").dispatchEvent(new Event("change")); }
  const run = [...catalog.querySelectorAll("details")].find((item) => item.textContent.includes("합성 순환"));
  run.querySelector(".shuttle-favorite-star").click(); await tick();
  row("합성 순환").querySelector("button").click();
  check(row("합성 순환").querySelector(".shuttle-favorite-runs").textContent.includes("정문"), "runs are not listed");

  const order = disk.shuttleFavorites.map(({ name }) => name);
  if (!desktop) { // The list view shows one pane at a time.
    $('[data-to="saved"]').click();
    check($(".shuttle-favorites").getClientRects().length && !$(".stop-search").getClientRects().length
      && $('.panes [aria-current="page"]').textContent === "즐겨찾기", "saved pane is not shown alone");
  }
  row("가역 1번 출구").querySelector('[aria-label$="삭제"]').click(); await tick();
  check(disk.shuttleFavorites.length === 3 && root.activeElement?.textContent === "되돌리기", "delete offers no undo");
  root.activeElement.click(); await tick();
  check(JSON.stringify(disk.shuttleFavorites.map(({ name }) => name)) === JSON.stringify(order), "undo changed the order");

  pick(".shuttle-service-day select", "토요일");
  check(row("가역 1번 출구").textContent.includes("시간표에 없어요") && row("가역 1번 출구").querySelector("button").disabled, "missing timetable not disclosed");
  check(!row("집 앞").querySelector("button").disabled && disk.shuttleFavorites.length === 4, "favorites lost on another day");
  pick(".shuttle-service-day select", "평일");

  changed({ shuttleFavorites: { newValue: [disk.shuttleFavorites[0]] } }, "local");
  check($$(".shuttle-favorites > ul > li").length === 1, "change in another tab ignored");
  broken = true;
  row("가역 1번 출구").querySelector('[aria-label$="삭제"]').click(); await tick();
  check($(".shuttle-favorites .shuttle-favorite-status").textContent.includes("못했어요") && disk.shuttleFavorites.length === 4, "storage failure hidden");
  broken = false;
  const box = $(desktop ? ".ssh-body" : ".body");
  check(box.scrollWidth <= box.clientWidth, "horizontal overflow");
  document.body.dataset.flowResult = "passed";
})().catch((error) => { document.body.dataset.flowResult = String(error.message || error).slice(0, 900); });
