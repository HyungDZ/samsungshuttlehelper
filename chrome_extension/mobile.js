/* Mobile commute view. Private schedules and pins live inside a closed shadow root. */
window.startShuttleMobile = async function ({ loadLocalAssets } = {}) {
  const engine = window.ShuttleEngine;
  const model = window.ShuttleMobileModel;
  const standalone = Boolean(loadLocalAssets);
  const bundled = standalone ? null : /* MOBILE_BUNDLE */ null;
  const api = globalThis.chrome?.runtime ? globalThis.chrome : globalThis.browser;
  const storage = standalone ? null : api?.storage;
  async function bounded(request, ms) {
    let timer;
    try {
      return await Promise.race([request, new Promise(resolve => {
        timer = setTimeout(() => resolve(null), ms);
      })]);
    } finally { clearTimeout(timer); }
  }
  async function remember(values) {
    try { await storage?.local?.set?.(values); } catch (_) { /* Session-only settings. */ }
  }
  const Favorites = globalThis.ShuttleFavorites;
  const favorites = Favorites?.createStore(standalone ? Favorites.webArea() : storage?.local);
  const favoritesLoaded = favorites?.load();
  let saved = {};
  try {
    saved = await bounded(storage?.local?.get?.([
      "shuttleWorkplace", "shuttleTripSelection", "customShuttleMaster",
    ]), 1200) || {};
  } catch (_) { /* Storage is optional for viewing the bundled timetable. */ }
  await favoritesLoaded;
  let schedule, trips = [], workplaces = [];
  let day = model.initialDay();
  let dayView;
  function updateDay() {
    dayView = model.serviceView(schedule, workplace, day);
    trips = dayView.routes;
    dayView.timetableOnly = model.timetableOnly(trips);
    stopLists.clear();
    resetSelection();
    pinTargets = [];
    allNearby = false;
  }
  let loadState = "loading";
  const isMap = /^(m\.)?map\.naver\.com$/.test(location.hostname);
  if (location.hostname === "m.map.naver.com") {
    const mapGestures = document.createElement("style");
    // Let Naver handle gestures inside its map while the rest of the page keeps its defaults.
    mapGestures.textContent = '[class*="_mapBase_"], .mapboxgl-canvas, .maplibregl-canvas { touch-action: none; }';
    document.head.append(mapGestures);
  }
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  const css = document.createElement("style");
  css.textContent = bundled?.css || `
    :host{color-scheme:light;font:16px/1.45 system-ui,sans-serif;color:#162d32}
    [hidden]{display:none!important}*{box-sizing:border-box}
    .launcher,.panel{position:fixed;z-index:2147483001;background:white}
    .launcher{right:12px;top:118px}.panel{inset:auto 0 0;border-radius:18px 18px 0 0;
      box-shadow:0 -4px 22px #162d3240;padding-bottom:env(safe-area-inset-bottom)}
    header,.sheet-actions{display:flex;align-items:center;gap:6px}
    header{justify-content:space-between;padding:6px 12px;border-bottom:1px solid #dce5e6}
    button{min-height:48px;padding:8px 12px;font:inherit;border-radius:10px;color:inherit;
      border:1px solid #aabcc0;background:white;-webkit-appearance:none}
    .sheet-grip{display:grid;place-items:center;width:100%;min-height:36px;border:0}
    .sheet-grip::before{content:"";width:38px;height:4px;background:#789094;border-radius:4px}
    .body{padding:12px}.launcher,.retry-assets{background:#075c58;color:white}
  `;
  root.append(css);
  const pins = document.createElement("div");
  pins.className = "pins";
  let mapRoot = null;
  let mapCss = null;
  const routeCanvas = element("canvas", null, "route-line");
  routeCanvas.setAttribute("aria-hidden", "true");
  const markers = element("div");
  pins.append(routeCanvas, markers);
  const launcherLabel = standalone ? "시간표 열기" : isMap ? "주변 통근버스" : "이 위치에서 통근";
  const launcher = button(standalone ? launcherLabel : "통근", open);
  if (!standalone) {
    let drag, moved = false;
    launcher.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      const box = launcher.getBoundingClientRect();
      moved = false;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, box };
      launcher.setPointerCapture(event.pointerId);
    });
    launcher.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      launcher.style.setProperty("--launcher-x", `${drag.box.left + dx}px`);
      launcher.style.setProperty("--launcher-y", `${drag.box.top + dy}px`);
    });
    launcher.addEventListener("lostpointercapture", () => { drag = null; });
    launcher.addEventListener("click", event => {
      if (moved && event.detail) event.stopImmediatePropagation();
    }, true);
  }
  launcher.className = standalone ? "launcher standalone" : "launcher";
  launcher.setAttribute("aria-label", launcherLabel);
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", "shuttle-sheet");
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.id = "shuttle-sheet";
  panel.setAttribute("aria-label", "통근버스");
  panel.hidden = true;
  const grip = button("", () => setExpanded(!panel.classList.contains("is-expanded")));
  grip.className = "sheet-grip";
  setExpanded(false);
  model.bindSheetSwipe(grip, panel, (direction) => {
    if (direction === "up") setExpanded(true);
    else if (panel.classList.contains("is-expanded")) setExpanded(false);
    else close();
  });
  root.append(pins, launcher, panel);
  document.body.append(host);

  let workplace = "";
  let chosenWorkplace = saved.shuttleWorkplace; // Set by the user, unlike the default first workplace.
  let direction = isMap || standalone ? "출근" : "";
  let workType = "ALL";
  let timeRange = null;
  let origin = null;
  let propertyOrigin = null;
  let camera = null;
  let fallbackCamera = null;
  let query = "";
  let stop = null;
  let entry = null;
  let geometry = model.routeGeometry();
  let recentTrip = saved.shuttleTripSelection;
  let allNearby = false;
  let collision = null;
  let pinTargets = [];
  let mapTargets = [];
  let listReturn = null;
  let pane = "near";
  const paneScroll = {};
  let timeOpen = false;
  const stopLists = new Map();
  const mapButtons = new Map();

  // Runs of both Cheonan companies share one list, so each run names its own.
  const companyOf = (trip) => model.workplaceMembers(workplace).length > 1 ? model.workplaceLabel(trip.workplace) : "";
  const withCompany = (trip, text) => [companyOf(trip), text].filter(Boolean).join(" · ");

  // The bundled timetable, unless the worker has stored the one from a newer release.
  async function freshTimetable() {
    try {
      const key = "shuttleTimetableVersion";
      const version = (await bounded(storage.local.get([key]), 1200))?.[key];
      if (!version || !globalThis.ShuttleUpdates?.newer(version, api.runtime.getManifest().version)) return null;
      return (await bounded(storage.local.get(["shuttleTimetable"]), 4000))?.shuttleTimetable;
    } catch (_) { return null; }
  }

  async function loadAssets() {
    if (loadState === "ready") return;
    loadState = "loading";
    if (!panel.hidden) render();
    try {
      const assets = standalone ? await loadLocalAssets()
        : bundled ? { css: bundled.css, master: await freshTimetable() || bundled.read() }
        : await bounded(api?.runtime?.sendMessage?.({ type: "shuttle-local-assets" }), 5000);
      if (assets?.css) {
        css.textContent = assets.css;
        if (mapCss) mapCss.textContent = assets.css;
      }
      schedule = null;
      if (saved.customShuttleMaster) {
        try { schedule = model.scheduleFor(saved.customShuttleMaster); }
        catch (_) { schedule = null; }
      }
      if (!schedule?.routes?.length) schedule = model.scheduleFor(assets?.master);
      if (!schedule.routes.length) throw new Error("Missing local timetable");
      trips = schedule.routes;
      workplaces = model.searchWorkplaces([...new Set(trips.map((trip) => trip.workplace))]);
      chosenWorkplace = model.searchWorkplace(chosenWorkplace, workplaces);
      const preferredWorkplace = workplace || chosenWorkplace;
      workplace = workplaces.includes(preferredWorkplace) ? preferredWorkplace
        : (isMap || standalone || workplaces.length === 1 ? workplaces[0] : "") || "";
      updateDay();
      loadState = "ready";
    } catch (_) {
      loadState = "error";
    }
    if (!panel.hidden) {
      render();
      focusBody(loadState === "error" ? ".retry-assets" : ".body-title, .workplace");
    } else paintPins();
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (typeof text === "string" && ["p", "h3", "button"].includes(tag) && /\d\d:\d\d/.test(text)) {
      for (const part of text.split(/(\d\d:\d\d)/)) {
        node.append(/^\d\d:\d\d$/.test(part) ? element("time", part, "clock") : part);
      }
    } else if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, action) {
    const node = element("button", label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  function mapOrigin() {
    const point = camera || engine.parseCoordsFromNaverUrl(location.href);
    return point && { lat: point.lat, lng: point.lng, title: "지도 중심 기준" };
  }

  let closedView;
  function viewKey() {
    return JSON.stringify([workplace, day, direction, workType, timeRange, origin, stop?.id, query]);
  }
  function open() {
    origin ??= propertyOrigin || mapOrigin();
    panel.hidden = false;
    launcher.hidden = true;
    launcher.setAttribute("aria-expanded", "true");
    render();
    focusBody(stop ? ".body-title" : loadState === "error" ? ".retry-assets" : ".shortcut button, .workplace, .body-title");
    if (closedView?.key === viewKey()) {
      setExpanded(closedView.expanded);
      panel.querySelector(".body").scrollTop = closedView.scroll;
    }
    closedView = null;
  }

  function close() {
    closedView = { key: viewKey(), scroll: panel.querySelector(".body")?.scrollTop || 0,
      expanded: panel.classList.contains("is-expanded") };
    setExpanded(false);
    panel.hidden = true;
    launcher.hidden = false;
    launcher.setAttribute("aria-expanded", "false");
    paintPins();
    launcher.focus();
  }

  function setExpanded(expanded) {
    panel.classList.toggle("is-expanded", expanded);
    grip.setAttribute("aria-label", expanded ? "패널을 절반 높이로" : "패널을 크게 보기");
  }

  function focusBody(selector) {
    const target = [...panel.querySelectorAll(selector)].find((node) => node.getClientRects().length)
      || panel.querySelector(".panes [aria-current]");
    target?.focus({ preventScroll: true });
  }

  // The list view is split into four panes. Every control stays in the page; only one pane is shown.
  const PANES = [
    ["near", "주변", '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>'],
    ["find", "찾기", '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>'],
    ["saved", "즐겨찾기", '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8Z"/>'],
    ["more", "더보기", '<path d="M4 7h16M4 12h16M4 17h10"/>'],
  ];
  const paneBar = element("nav", null, "panes");
  paneBar.setAttribute("aria-label", "화면 이동");
  for (const [id, label, icon] of PANES) {
    const item = button("", () => { showPane(id); panel.querySelector(".body").scrollTop = paneScroll[id] || 0; });
    item.dataset.to = id;
    item.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    item.append(element("span", label));
    paneBar.append(item);
  }
  function showPane(next) {
    const body = panel.querySelector(".body");
    if (body && next !== pane) paneScroll[pane] = body.scrollTop;
    pane = next;
    panel.dataset.pane = next;
    for (const item of paneBar.children) {
      if (item.dataset.to === next) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
  }
  const PANE_OF = [
    [".voice-search, .stop-search, .search-title, .search-empty, .shuttle-route-catalog, .body > .stop", "find"],
    [".shuttle-favorites, .shuttle-favorite-place, .saved-empty", "saved"],
    [".shuttle-news, .more-list", "more"],
    [".tabs, .time-options", "near find"],
  ];
  function mountPanel(header, body) {
    panel.dataset.direction = direction;
    panel.classList.toggle("has-panes", loadState === "ready" && !stop);
    panel.replaceChildren(grip, header, body, ...(loadState === "ready" && !stop ? [paneBar] : []));
    if (stop) return;
    for (const node of body.children) {
      node.dataset.pane = PANE_OF.find(([selector]) => node.matches(selector))?.[1] || "near";
      // Without map positions the near pane would be empty, so it also holds the search.
      if (dayView?.timetableOnly && node.dataset.pane === "find") node.dataset.pane = "near find";
    }
    showPane(pane);
  }

  function resetSelection() {
    stop = null;
    entry = null;
    geometry = model.routeGeometry();
    collision = null;
    listReturn = null;
  }

  function choose(next, trigger = null, nextDirection = direction, center = false) {
    if (!stop) {
      listReturn = {
        key: trigger?.dataset.listKey,
        scroll: panel.hidden || !trigger?.dataset.listKey ? 0 : panel.querySelector(".body")?.scrollTop || 0,
        direction: trigger?.dataset.listKey ? direction : nextDirection,
        collision: trigger?.dataset.listKey ? collision : null,
      };
    }
    direction = nextDirection;
    stop = next;
    entry = model.chooseEntry(stop, workType, recentTrip, timeRange);
    geometry = model.routeGeometry(entry?.trip);
    if (entry) saveEntry();
    if (center) model.centerMap(camera, stop.point);
    if (panel.hidden) { open(); return; }
    render();
    focusBody(".body-title");
  }

  function returnToList() {
    const previous = listReturn;
    resetSelection();
    if (previous) {
      direction = previous.direction;
      collision = previous.collision;
    }
    render();
    const target = [...panel.querySelectorAll("[data-list-key]")].find((item) => item.dataset.listKey === previous?.key);
    if (target) target.focus({ preventScroll: true });
    else focusBody(".body-title, input[type=search]");
    if (previous) panel.querySelector(".body").scrollTop = previous.scroll;
  }

  function applyFilters(changedWorkplace = false) {
    const filterOpen = panel.querySelector(".conditions")?.open;
    if (changedWorkplace) updateDay();
    const next = stop && getStops(direction).find((station) => station.id === stop.id);
    if (next) {
      stop = next;
      entry = model.chooseEntry(next, workType, recentTrip, timeRange);
      geometry = model.routeGeometry(entry?.trip);
    } else resetSelection();
    render();
    const conditions = panel.querySelector(".conditions");
    if (conditions && filterOpen) conditions.open = true;
  }

  function saveEntry() {
    recentTrip = model.preference(stop, entry);
    remember({ shuttleTripSelection: recentTrip });
  }

  function stopCaption(candidate, dir) {
    const action = dir === "출근" ? "승차" : "하차";
    const location = model.locationLabel(candidate, action);
    return candidate.distance === undefined ? location
      : `직선 ${candidate.distance.toLocaleString("ko-KR")}m · ${location}`;
  }

  function renderStop(list, candidate, source) {
    const item = button("", () => choose(candidate, item, direction, source === "nearby"));
    item.className = "stop";
    item.dataset.listKey = JSON.stringify([source, candidate.id]);
    item.append(element("strong", candidate.name), element("span", stopCaption(candidate, direction)));
    const companies = [...new Set(candidate.trips.map(({ trip }) => companyOf(trip)))].filter(Boolean);
    if (companies.length) item.append(element("span", companies.join(" · "), companies.length === 1 ? "one-company" : ""));
    if (source === "nearby") {
      const selected = model.chooseEntry(candidate, workType, recentTrip, timeRange);
      if (selected) {
        const text = withCompany(selected.trip, direction === "퇴근"
          ? model.departureLabel(selected.trip)
          : model.timeLabel(direction, selected.trip, selected.stop));
        const line = element("b"), time = text.match(/\d\d:\d\d/)?.[0];
        if (time) { // Shown large at the left, so the line itself does not repeat it.
          const [before, ...after] = text.split(time);
          line.append(before, element("time", time, "shown-large"), after.join(time));
        } else line.textContent = text;
        item.dataset.time = time || "시각 없음";
        item.classList.toggle("no-time", !time);
        item.append(line);
      }
    }
    if (candidate.distance !== undefined) item.dataset.walk = `도보 추정 ${engine.estimateWalkMin(candidate.distance)}분`;
    list.append(item);
  }

  function renderLocation(body, location, action, summary) {
    body.append(element("p", model.locationLabel(location, action), "hint"));
    if (model.hasCoordinates(location.point)) {
      const details = element("details");
      details.append(element("summary", summary), element("p",
        `위도 ${location.point.lat.toFixed(6)} · 경도 ${location.point.lng.toFixed(6)}`, "hint"));
      body.append(details);
    }
  }

  function renderDetail(body) {
    const title = element("h3", `${stop.name} · ${direction}`, "body-title");
    title.tabIndex = -1;
    body.append(title);
    if (entry) {
      const { trip } = entry;
      const eta = element("p", model.timeLabel(direction, trip, entry.stop), "time");
      body.append(eta, element("p", `${dayView.service_day || schedule.service_day || "평일"} 시간표 기준 · ${model.departureLabel(trip)}`, "hint"));
      const ordered = model.orderedEntries(stop, workType, timeRange);
      body.append(element("p", withCompany(trip, trip.name), "trip-name"));
      if (trip.panel_date) body.append(element("p", `UVIS 화면 수집일 ${trip.panel_date} · 실시간 운행 정보가 아닙니다.`, "hint"));
      if (direction === "출근" && trip.stops.at(-1)?.is_destination) {
        const last = trip.stops.at(-1);
        const end = trip.uvis_card?.end_time;
        if (last.eta && last.eta !== end) {
          const mins = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
          const diff = end && Math.abs((mins(last.eta) - mins(end) + 2160) % 1440 - 720);
          body.append(element("p", `정류장표 · ${last.name} 도착 예정 ${last.eta}${diff ? " · 노선표와 " + diff + "분 차이. UVIS에서 확인하세요." : ""}`, "hint"));
        }
      }
      if (favorites) body.append(Favorites.stars(favorites, [
        { item: Favorites.stopItem(stop), label: "정류장" },
        { item: Favorites.routeItem(trip, entry.stop), label: "노선" },
      ]));
      body.append(model.uvisVerification(entry, dayView.service_day || schedule.service_day, standalone));
      if (ordered.length > 1) {
        const label = element("label", "출발시간 선택", "trip-picker");
        const select = element("select");
        for (const candidate of ordered) {
          select.add(new Option(withCompany(candidate.trip, model.departureOption(candidate.trip)), model.entryKey(candidate)));
        }
        select.value = model.entryKey(entry);
        select.addEventListener("change", () => {
          const candidate = ordered.find((option) => model.entryKey(option) === select.value);
          if (!candidate || candidate === entry) return;
          const scroll = body.scrollTop;
          entry = candidate;
          geometry = model.routeGeometry(entry.trip);
          saveEntry();
          render();
          panel.querySelector(".body").scrollTop = scroll;
          focusBody(".trip-picker select");
        });
        label.append(select);
        body.append(label);
      }
      const connection = model.routeConnectionMessage(geometry, entry.stop.order);
      if (connection) body.append(element("p", connection, "hint route-status"));
      if (!standalone && geometry.segments.length) {
        const help = element("details");
        help.append(element("summary", "정류장 연결선"), element("p", model.routeHelp, "hint"));
        body.append(help);
      }
      const details = element("details");
      details.append(element("summary", "노선 전체 정류장"));
      const itinerary = element("ol", null, "itinerary");
      const stations = new Map(getStops(direction).map((station) => [station.id, station]));
      for (const row of trip.stops) {
        const item = element("li");
        item.value = row.order;
        item.dataset.order = row.order;
        item.classList.toggle("is-here", row.order === entry.stop.order);
        const station = stations.get(row.id);
        if (station && model.matchesStopTime(row, timeRange, entry?.trip)) {
          item.append(button(model.itineraryLabel(row), () => {
            recentTrip = model.preference(station, { trip, stop: row });
            choose(station);
          }));
        } else item.textContent = model.itineraryLabel(row);
        itinerary.append(item);
      }
      details.append(itinerary);
      body.append(details);
    }
    const location = entry?.stop || stop;
    if (direction === "출근" && !location.is_destination) return;
    const action = location.is_destination ? "사업장 도착" : direction === "출근" ? "승차" : "하차";
    renderLocation(body, location, action, `${action} 위치`);
    if (model.hasDifferentRepresentative(stop, location)) {
      const details = element("details");
      details.append(element("summary", `목록 기준 위치 · ${model.locationLabel(stop, action)}`),
        element("p", `위도 ${stop.point.lat.toFixed(6)} · 경도 ${stop.point.lng.toFixed(6)}`, "hint"));
      body.append(details);
    }
  }

  function getStops(dir) {
    const key = JSON.stringify([workplace, dir, workType]);
    if (!stopLists.has(key)) {
      stopLists.set(key, model.filterStops(model.stopsFor(trips, workplace, dir), workType, timeRange));
    }
    return stopLists.get(key);
  }

  // A spoken candidate opens the ordinary detail view, where the UVIS approval steps stay unchanged.
  function selectVoiceCandidate(candidate) {
    workplace = model.searchWorkplace(candidate.workplace, workplaces);
    direction = candidate.direction;
    workType = "ALL";
    timeRange = null;
    query = "";
    day = { mode: "날짜 선택", date: candidate.serviceDate };
    updateDay();
    for (const station of getStops(direction)) {
      const match = station.trips.find((item) => model.entryKey(item) === model.entryKey(candidate));
      if (!match) continue;
      recentTrip = model.preference(station, match);
      choose(station, null, direction, true);
      return true;
    }
    render();
    return false;
  }

  let voice;
  function voiceSearch() {
    voice ??= ShuttleVoicePanel.mount({
      context: () => ({ schedule, workplaces, savedWorkplace: workplaces.includes(chosenWorkplace) ? chosenWorkplace : "" }),
      onSelect: selectVoiceCandidate,
      onManual: (spoken) => {
        const spokenWorkplace = model.searchWorkplace(spoken?.workplace, workplaces);
        if (workplaces.includes(spokenWorkplace) && spokenWorkplace !== workplace) {
          workplace = spokenWorkplace;
          updateDay();
        }
        direction = spoken?.direction || direction || "출근";
        query = spoken?.stop || "";
        resetSelection();
        stopLists.clear();
        pane = "find";
        render();
        (panel.querySelector(".stop-search input") || panel.querySelector(".workplace"))?.focus();
      },
    });
    return voice;
  }

  function switchTimetable(nextWorkplace, nextDirection) {
    workType = "ALL";
    timeRange = null;
    query = "";
    if (nextWorkplace && nextWorkplace !== workplace) {
      workplace = nextWorkplace;
      updateDay();
    } else {
      stopLists.clear();
      resetSelection();
    }
    direction = nextDirection || direction;
  }

  let favoriteList;
  function favoriteSection() {
    favoriteList ??= Favorites.mount({
      store: favorites,
      open: true,
      lookup: () => Favorites.createLookup(schedule, day, workplaces),
      onOpen: (found) => {
        switchTimetable(found.workplace, found.direction);
        const station = getStops(direction).find(({ id }) => id === found.station.id);
        if (!station) { render(); return; }
        if (found.entry) recentTrip = model.preference(station, found.entry);
        choose(station, null, direction, true);
      },
      onPlace: ({ name, point, workplace: site, direction: way }) => {
        switchTimetable(site, way);
        origin = { ...point, title: name };
        allNearby = true;
        pane = "near";
        model.centerMap(camera, point);
        render();
        focusBody(".body-title, .shortcut button, .workplace");
        const body = panel.querySelector(".body"), results = body.querySelector(".shortcuts, .tabs");
        if (results) body.scrollTop += results.getBoundingClientRect().top - body.getBoundingClientRect().top;
      },
    });
    favoriteList.update();
    return favoriteList.box;
  }
  favorites?.subscribe(() => {
    favoriteList?.update();
    Favorites.syncStars(panel);
  });

  let news;
  function render() {
    const header = element("header");
    const actions = element("div", null, "sheet-actions");
    actions.append(...(stop || loadState !== "ready" ? [ShuttleFeedback.button()] : []), button(stop ? "접기" : "닫기", close));
    header.append(stop ? button("목록으로", returnToList) : element("strong", workplace ? model.workplaceLabel(workplace) : "통근버스"), actions);
    launcher.setAttribute("aria-label", stop ? `${stop.name} · ${direction} 상세 펼치기` : launcherLabel);
    const body = element("div", null, "body");
    if (loadState !== "ready") {
      const status = element("p", loadState === "loading" ? "시간표를 불러오는 중이에요." : "시간표를 불러오지 못했어요.");
      status.setAttribute("role", "status");
      body.append(status);
      if (loadState === "error") {
        body.append(element("p", "설치 ZIP을 다시 설치한 뒤 이 페이지를 새로고침해 주세요.", "hint"));
        const retry = button("다시 불러오기", loadAssets);
        retry.className = "retry-assets";
        body.append(retry);
      }
      mountPanel(header, body);
      return;
    }
    panel.classList.toggle("has-selection", Boolean(stop));
    if (!standalone && globalThis.ShuttleUpdates) {
      news ??= ShuttleUpdates.mount();
      news.classList.add("shuttle-news");
      news.updateSite(companyOf({ workplace }) ? model.workplaceMembers(workplace) : workplace);
      body.append(news);
    }
    if (stop) renderDetail(body);
    else if (globalThis.ShuttleVoicePanel && globalThis.ShuttleVoiceQuery) body.append(voiceSearch());
    const cameraStatus = element("p", "지도 위치를 확인할 수 없어요.", "camera-status hint");
    const cameraRecovery = button("정류장 이름 검색", () => {
      if (stop) returnToList();
      if (!direction && workplace) { direction = "출근"; render(); }
      showPane("find");
      (panel.querySelector(".stop-search input") || panel.querySelector(".workplace"))?.focus();
    });
    cameraRecovery.className = "camera-recovery";
    const mapStatus = element("div", null, "map-status");
    mapStatus.setAttribute("role", "status");
    mapStatus.append(cameraStatus);
    if (isMap) mapStatus.append(button("지도 다시 연결", () => {
      window.dispatchEvent(new Event("samsung-shuttle-camera-request"));
      if (!cameraReported) refreshMapFallback();
      syncCameraControls();
    }));
    if (!standalone && !dayView.timetableOnly) body.append(mapStatus, cameraRecovery);

    const conditions = stop ? element("details", null, "conditions") : body;
    if (stop) {
      conditions.append(element("summary", `${companyOf(entry.trip) || workplace} · ${direction} · ${engine.formatWorkType(entry.trip.work_type)}`));
      body.append(conditions);
    }
    const workplacePicker = element("select");
    workplacePicker.className = "workplace";
    workplacePicker.setAttribute("aria-label", "내 사업장");
    workplacePicker.add(new Option("내 사업장 선택", ""));
    for (const name of workplaces) workplacePicker.add(new Option(model.workplaceLabel(name), name));
    workplacePicker.value = workplace;
    workplacePicker.addEventListener("change", () => {
      workplace = chosenWorkplace = workplacePicker.value;
      remember({ shuttleWorkplace: model.workplaceMembers(workplace)[0] }); // Older versions read this too.
      applyFilters(true);
      focusBody(".workplace");
    });
    conditions.append(workplacePicker);
    if (workplace) {
      const service = model.serviceControl(day, dayView, (next) => {
        day = next;
        updateDay();
        render();
        focusBody(day.mode === "날짜 선택" ? ".shuttle-service-day input" : ".shuttle-service-day select");
      });
      conditions.append(service);
      if (dayView.infoOnly) {
        if (favorites) body.prepend(favoriteSection());
        mountPanel(header, body);
        if (!standalone) { mapStatus.hidden = cameraRecovery.hidden = true; }
        paintPins();
        return;
      }
      if (!stop && day.mode === "평일") {
        const summary = element("div", null, "service-summary");
        conditions.append(summary);
        summary.append(workplacePicker, service);
      }
    }
    const tab = element("div", null, "tabs");
    if (workplace && trips.length) {
      const times = element("details", null, "time-options");
      times.open = timeOpen || Boolean(timeRange);
      times.addEventListener("toggle", () => { timeOpen = times.open; });
      times.append(element("summary", `시간대 · ${timeRange ? `${timeRange.start}~${timeRange.end}` : "전체"}`),
        model.timeRangeControl(timeRange, (range) => {
          timeOpen = true;
          timeRange = range;
          stopLists.clear();
          collision = null;
          applyFilters();
          focusBody(".shuttle-time-filter button[type=submit]");
        }));
      conditions.append(tab, times);
    }
    const basis = element("div", null, "basis");
    const refreshOrigin = button("이 지도 중심으로 다시 조회", () => {
      const next = mapOrigin();
      if (!next) return;
      origin = next;
      resetSelection();
      render();
      focusBody(".refresh-origin");
    });
    refreshOrigin.className = "refresh-origin";
    const selectOrigin = button("지도에서 기준점 선택", chooseOrigin);
    selectOrigin.className = "choose-origin";
    basis.append(element("span", `조회 기준 · ${origin?.title || "위치 미확인"}`));
    if (!standalone) basis.append(refreshOrigin, selectOrigin);
    if (!dayView.timetableOnly) conditions.append(basis);
    if (favorites && !stop && !dayView.timetableOnly) conditions.append(Favorites.placeSaver(favorites, () => {
      const point = origin || mapOrigin();
      return point && { lat: point.lat, lng: point.lng, name: Favorites.nearbyName(point,
        ["출근", "퇴근"].flatMap((dir) => model.stopsFor(trips, workplace, dir)), point.title) };
    }));
    if (isMap && !standalone && !dayView.timetableOnly) conditions.append(element("p", "", "pin-count hint"));
    const sets = {};
    pinTargets = [];
    if (!workplace) conditions.append(element("p", "사업장을 선택하면 평일 출퇴근 시간표를 볼 수 있습니다.", "hint"));
    else if (!trips.length) conditions.append(element("p", "기기에 평일 시간표가 없습니다. 통근버스 설정에서 데이터를 확인하세요.", "hint"));
    else {
      const filter = element("select");
      filter.setAttribute("aria-label", "근무 형태");
      for (const value of ["ALL", "일반_시내", "교대조", "일반_장거리"]) {
        filter.add(new Option(value === "ALL" ? "전체 근무 형태" : engine.formatWorkType(value), value));
      }
      filter.value = workType;
      filter.addEventListener("change", () => {
        workType = filter.value;
        applyFilters();
        focusBody('select[aria-label="근무 형태"]');
      });
      conditions.append(filter);
      let catalog;
      if (!stop) {
        catalog = model.routeCatalog(trips, workplace, {
          range: timeRange, direction: timeRange ? direction : "", initialDirection: direction, workType,
          favorite: favorites && ((trip) => Favorites.stars(favorites, [{ item: Favorites.routeItem(trip), label: "노선" }])),
        });

      }
      for (const dir of ["출근", "퇴근"]) {
        const stops = getStops(dir);
        sets[dir] = { stops, nearby: model.nearby(stops, origin, engine.haversineM) };
        const show = button(dir, () => {
          if (direction && direction !== dir) { timeRange = null; stopLists.clear(); }
          direction = dir;
          applyFilters();
          focusBody('[aria-pressed="true"]');
        });
        show.setAttribute("aria-pressed", String(direction === dir));
        tab.append(show);
      }
      if (!direction) {
        const shortcuts = element("div", null, "shortcuts");
        body.prepend(shortcuts, tab);
        body.append(element("p", dayView.timetableOnly ? model.timetableNotice : model.recommendationScope, "hint"));
        for (const dir of ["출근", "퇴근"]) {
          const hit = sets[dir].nearby[0];
          const shortcut = button(hit ? `${dir} · ${hit.name}` : `${dir} · 정류장 시간표 검색`, () => {
            if (hit) choose(hit, shortcut, dir, true);
            else { direction = dir; pane = "find"; resetSelection(); render(); panel.querySelector(".stop-search input")?.focus(); }
          });
          shortcut.dataset.listKey = dir;
          const row = element("div", null, "shortcut");
          row.append(shortcut);
          if (hit) {
            const choice = model.chooseEntry(hit, workType, recentTrip, timeRange);
            const at = choice && (dir === "출근" ? model.stopTime(choice.stop) : choice.trip.departure);
            row.append(element("span", at ? `${dir === "출근" ? "승차" : "출발"} ${at}` : "시각 미제공"));
            row.append(element("small", stopCaption(hit, dir)));
          }
          shortcuts.append(row);
        }
        const go = sets["출근"].nearby[0], off = sets["퇴근"].nearby[0];
        if (go && off && engine.haversineM(go.point.lat, go.point.lng, off.point.lat, off.point.lng) <= 300) {
          body.append(element("p", "가까운 승차·하차 후보 간 직선 300m 이내", "hint"));
        } else if (!dayView.timetableOnly) {
          body.append(element("p", "가까운 출퇴근 위치 짝 미확인 · 검색 반경 3km", "hint"));
        }
      } else {
        const listing = sets[direction];
        pinTargets = listing.nearby.slice(0, 3);
        if (!stop && collision) {
          const choices = element("div", null, "nearby-results");
          choices.append(element("h3", "가까이 표시된 정류장"));
          for (const candidate of collision) renderStop(choices, candidate, "collision");
          choices.append(button("목록으로", () => { collision = null; render(); }));
          body.prepend(choices);
        } else if (!stop) {
          const title = element("h3", "근처 정류장", "body-title");
          title.tabIndex = -1;
          const nearby = element("div", null, "nearby-results");
          if (!dayView.timetableOnly && listing.nearby.length) body.prepend(tab, nearby);
          else if (!dayView.timetableOnly) tab.after(nearby);
          nearby.append(title);
          if (!listing.nearby.length && origin) nearby.append(element("p", timeRange
            ? "선택한 시간대에 맞는 정류장이 3km 안에 없어요."
            : model.nearbyMessage(listing.stops, origin), "hint"));
          else {
            for (const candidate of listing.nearby.slice(0, allNearby ? 3 : 1)) renderStop(nearby, candidate, "nearby");
            if (listing.nearby.length > 1) nearby.append(button(allNearby ? "다른 정류장 접기" : "가까운 정류장 더 보기", () => { allNearby = !allNearby; render(); }));
          }
          body.append(element("p", dayView.timetableOnly ? model.timetableNotice : model.recommendationScope, "hint"));
          const form = element("form");
          form.className = "stop-search";
          const input = element("input");
          input.type = "search";
          input.placeholder = "정류장 이름 검색";
          input.setAttribute("aria-label", input.placeholder);
          input.value = query;
          const submit = element("button", "검색");
          form.append(input, submit);
          form.addEventListener("submit", (event) => {
            event.preventDefault();
            query = input.value.trim();
            render();
            (panel.querySelector(".search-title") || panel.querySelector(".stop-search input"))?.focus();
          });
          body.append(form);
          if (query) {
            const matches = model.search(listing.stops, query);
            const title = element("h3", `“${query}” 검색 결과 ${matches.length}건`, "search-title");
            title.tabIndex = -1;
            body.append(title);
            if (!matches.length) {
              body.append(element("p", `${model.workplaceLabel(workplace)} · ${direction} · ${workType === "ALL" ? "전체 근무 형태" : engine.formatWorkType(workType)}`, "hint"),
                button("검색어 수정", () => { showPane("find"); input.focus(); }));
              body.lastElementChild.classList.add("search-empty");
              body.lastElementChild.previousElementSibling.classList.add("search-empty");
            } else for (const match of matches) renderStop(body, match, "search");
          }
        }
      }
      if (catalog) body.append(catalog);
    }
    if (favorites && !stop && !collision) {
      const shortcuts = body.querySelector(".shortcuts");
      if (shortcuts) tab.after(favoriteSection());
      else body.prepend(favoriteSection());
    }
    if (!stop) {
      const about = element("div", null, "more-list");
      about.append(element("p", "불편한 점이 있으면 개발자에게 알려 주세요.", "hint"), ShuttleFeedback.button());
      body.append(about);
      if (favorites) body.append(element("p", "자주 쓰는 정류장이나 노선을 열고 별표를 누르면 여기에 모입니다.", "saved-empty hint"));
    }
    if (stop && news && !news.hasAttribute("data-new")) body.append(news);
    mountPanel(header, body);
    if (!standalone) syncCameraControls();
    paintPins();
  }

  function syncCameraControls() {
    const unavailable = !camera && !propertyOrigin;
    const status = panel.querySelector(".map-status");
    if (!status || dayView?.infoOnly) return;
    if (isMap && unavailable) status.querySelector(".camera-status").textContent = fallbackCamera
      ? "지도 주소 기준 추정 위치입니다. 지도를 움직인 뒤 핀 위치가 다르면 다시 연결하세요."
      : "지도 중심과 확대율을 읽지 못했습니다. 지도를 평면으로 돌리고 다시 연결하거나 페이지를 새로고침하세요.";
    if (status.hidden !== !unavailable) status.hidden = !unavailable;
    const recovery = panel.querySelector(".camera-recovery");
    const choose = panel.querySelector(".choose-origin");
    if ((unavailable && root.activeElement === choose) || (!unavailable && root.activeElement === recovery)) {
      if (panel.querySelector(".stop-search input")) focusBody("input[type=search]");
      else focusBody(".body-title, .workplace");
    }
    recovery.hidden = !unavailable || !workplace;
    choose.hidden = !camera;
    panel.querySelector(".refresh-origin").disabled = !mapOrigin();
  }

  function chooseOrigin() {
    if (!camera) return;
    const picker = element("div", null, "point-picker");
    const hint = element("p", "지도에서 기준으로 삼을 곳을 누르세요");
    hint.setAttribute("role", "status");
    const cancel = button("기준점 선택 취소", finish);
    picker.append(hint, cancel);
    panel.hidden = true;
    root.append(picker);
    paintPins();
    cancel.focus();
    function finish() {
      picker.remove();
      panel.hidden = false;
      render();
      focusBody(".choose-origin:not([hidden]), .body-title");
    }
    function keyboard(event) {
      if (event.key === "Escape") { event.stopPropagation(); finish(); }
    }
    picker.addEventListener("keydown", keyboard);
    picker.addEventListener("click", (event) => {
      if (event.target !== picker || !camera) return;
      const dx = event.clientX - camera.left - camera.x;
      const dy = event.clientY - camera.top - camera.y;
      if (event.clientX < camera.left || event.clientX > camera.left + camera.width
          || event.clientY < camera.top || event.clientY > camera.top + camera.height) return;
      const scale = 512 * 2 ** camera.zoom;
      const center = engine.worldFraction(camera.lat, camera.lng);
      const cos = Math.cos(camera.angle), sin = Math.sin(camera.angle);
      const x = center.x + (dx * cos - dy * sin) / scale;
      const y = center.y + (dx * sin + dy * cos) / scale;
      origin = { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI,
        lng: x * 360 - 180, title: "지도에서 선택한 지점" };
      resetSelection();
      finish();
    });
  }

  function paintPins() {
    const allStops = new Map((loadState === "ready" ? getStops(direction) : [])
      .map((station) => [station.id, station]));
    const routeMarkers = timeRange ? new Map([...geometry.markers].filter(([, row]) =>
      model.matchesStopTime(row, timeRange, entry?.trip))) : geometry.markers;
    const visible = new Map((isMap ? [...allStops.values()].filter((station) => station.point && !station.is_destination) : pinTargets)
      .map((station) => [station.id, station]));
    for (const id of routeMarkers.keys()) if (allStops.has(id)) visible.set(id, allStops.get(id));
    if (stop?.point) visible.set(stop.id, stop);
    mapTargets = [...visible.values()].map((target) => ({ target, routeStop: routeMarkers.get(target.id) }))
      .sort((a, b) => Number(b.target.id === stop?.id) - Number(a.target.id === stop?.id)
        || Number(Boolean(b.routeStop)) - Number(Boolean(a.routeStop)));
    drawPins();
  }

  // URL centers are suitable for approximate pins only. Never use them for tap picking.
  let cameraReported = false;
  let fallbackKey = "";
  function refreshMapFallback() {
    if (cameraReported || document.hidden) return;
    const point = engine.parseCoordsFromNaverUrl(location.href);
    const params = new URL(location.href).searchParams;
    const c = params.get("c")?.split(",");
    const valid = point?.source?.startsWith("naver_map_") && Number(c?.[2]) === point.zoom
      && point.zoom > 0 && point.zoom <= 22 && !Number(c[3]) && !Number(c[4]);
    const rect = valid && [...document.querySelectorAll(
      "canvas.mapboxgl-canvas, canvas.maplibregl-canvas, [class*='_mapBase_'], #map"
    )].map(el => el.getBoundingClientRect()).filter(r => r.width >= 200 && r.height >= 200
      && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)
      .sort((a,b) => b.width*b.height - a.width*a.height)[0];
    const next = rect ? { ...point, angle: 0, left: rect.left, top: rect.top,
      width: rect.width, height: rect.height, x: rect.width/2, y: rect.height/2 } : null;
    const key = JSON.stringify(next);
    if (key === fallbackKey) return;
    fallbackKey = key;
    fallbackCamera = next;
    syncCameraControls();
    drawPins();
  }
  // The property map extends behind the filters and draggable listing sheet.
  // Stack the route with the map, leaving only our own controls at page level.
  function attachPropertyPins(map) {
    if (!mapRoot) {
      const layer = document.createElement("div");
      layer.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0";
      mapRoot = layer.attachShadow({ mode: "closed" });
      mapCss = css.cloneNode(true);
      pins.style.position = "absolute";
      pins.addEventListener("click", event => event.stopPropagation());
      mapRoot.append(mapCss, pins);
    }
    if (mapRoot.host.parentNode !== map) map.append(mapRoot.host);
  }

  function drawPins() {
    const view = camera || fallbackCamera;
    const count = isMap && !panel.hidden && panel.querySelector(".pin-count");
    pins.hidden = !view || Boolean(root.querySelector(".point-picker"));
    if (pins.hidden) {
      if (count) count.hidden = true;
      const focused = markers.contains((mapRoot || root).activeElement);
      if (focused) (panel.hidden ? launcher : panel.querySelector(".body-title, button"))?.focus();
      return;
    }
    const bounds = mapRoot?.host.getBoundingClientRect();
    const project = engine.cameraProjection(view);
    model.drawRoute(routeCanvas, geometry.segments, direction, project, view.width, view.height);
    const groups = [];
    for (const { target, routeStop } of mapTargets) {
      const { x, y } = project(routeStop?.point || target.point);
      if (x < 0 || y < 0 || x > view.width || y > view.height) continue;
      const group = groups.find((item) => Math.hypot(item.x - x, item.y - y)
        < (routeStop || item.onRoute ? 1 : 48));
      if (group) {
        group.targets.push(target);
        if (routeStop) group.orders.push(...routeStop.orders);
        group.onRoute ||= Boolean(routeStop);
      } else {
        groups.push({ x, y, targets: [target], orders: [...(routeStop?.orders || [])], onRoute: Boolean(routeStop) });
      }
    }
    pins.style.left = `${view.left - (bounds?.left ?? 0)}px`;
    pins.style.top = `${view.top - (bounds?.top ?? 0)}px`;
    pins.style.width = `${view.width}px`;
    pins.style.height = `${view.height}px`;
    if (count) {
      count.hidden = false;
      const message = (camera ? "지도 연결됨 · " : "주소 기준 추정 · ") + (groups.length
        ? `정류장 ${groups.reduce((n, g) => n + g.targets.length, 0)}곳 · 핀 ${groups.length}개`
        : mapTargets.length ? "이 화면에는 핀이 없습니다. 지도를 축소하거나 이동하세요."
        : "선택한 조건에 표시할 정류장 좌표가 없습니다.");
      if (count.textContent !== message) count.textContent = message;
    }
    const present = new Set();
    for (const { x, y, targets, orders } of groups) {
      const key = JSON.stringify([workplace, direction, ...targets.map(({ id }) => id)]);
      present.add(key);
      let marker = mapButtons.get(key);
      if (!marker) {
        marker = button("", () => {
          const candidates = marker.shuttleStops;
          if (candidates.length === 1) choose(candidates[0]);
          else { resetSelection(); collision = candidates; pane = "near"; if (panel.hidden) open(); else render(); }
        });
        marker.append(element("span", null, "pin-dot"));
        mapButtons.set(key, marker);
        markers.append(marker);
      }
      marker.shuttleStops = targets;
      const label = orders.length ? orders.join("·") : targets.length > 1 ? String(targets.length) : direction[0];
      if (marker.firstElementChild.textContent !== label) marker.firstElementChild.textContent = label;
      marker.classList.toggle("selected", targets.some(({ id }) => id === stop?.id));
      marker.classList.toggle("off", direction === "퇴근");
      const accessibleLabel = targets.map((candidate) => candidate.name).join(", ");
      if (marker.getAttribute("aria-label") !== accessibleLabel) marker.setAttribute("aria-label", accessibleLabel);
      if (marker.getAttribute("aria-description") !== direction) marker.setAttribute("aria-description", direction);
      marker.style.left = `${x}px`;
      marker.style.top = `${y}px`;
    }
    for (const [key, marker] of mapButtons) {
      if (present.has(key)) continue;
      if ((mapRoot || root).activeElement === marker) (panel.hidden ? launcher : panel.querySelector(".body-title, button"))?.focus();
      marker.remove();
      mapButtons.delete(key);
    }
  }

  if (!standalone) window.addEventListener("samsung-shuttle-map-camera", (event) => {
    cameraReported = event.detail !== "null";
    fallbackKey = "";
    fallbackCamera = null;
    const wasAvailable = Boolean(camera);
    camera = model.readCamera(event.detail);
    if (camera) {
      const map = event.target.closest?.(".mapboxgl-map, .maplibregl-map") || (isMap && event.target.matches?.('[class*=_mapBase_], #map, #mapRoot') ? event.target : null);
      if (map) attachPropertyPins(map);
    }
    if (Boolean(camera) !== wasAvailable || !camera) syncCameraControls();
    drawPins();
  });
  if (!standalone && !isMap) window.addEventListener("samsung-shuttle-property-origin", (event) => {
    const next = model.readPropertyOrigin(event.detail);
    if (next?.lat === propertyOrigin?.lat && next?.lng === propertyOrigin?.lng) return;
    propertyOrigin = next;
    origin = next || mapOrigin();
    query = "";
    resetSelection();
    if (!panel.hidden || direction) render();
    else paintPins();
  });
  window.addEventListener("popstate", () => { if (!panel.hidden) close(); });
  const onStorageChange = (changes, area) => {
    if (area !== "local") return;
    if (favorites && changes[Favorites.KEY]) favorites.accept(changes[Favorites.KEY].newValue);
    if (changes.shuttleTripSelection) recentTrip = changes.shuttleTripSelection.newValue;
    const changed = model.searchWorkplace(changes.shuttleWorkplace?.newValue, workplaces);
    if (changes.shuttleWorkplace) chosenWorkplace = changed;
    if (changes.shuttleWorkplace && changed !== workplace) {
      workplace = workplaces.includes(changed) ? changed : "";
      if (!panel.hidden || (!isMap && direction)) applyFilters(true);
      else { updateDay(); paintPins(); }
    }
  };
  try { storage?.onChanged?.addListener?.(onStorageChange); } catch (_) { /* No change events. */ }
  root.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || panel.hidden) return;
    const expanded = event.target.closest("details[open]") || panel.querySelector("details[open]");
    if (expanded) {
      expanded.open = false;
      expanded.querySelector("summary")?.focus();
    } else close();
    event.preventDefault();
    event.stopPropagation();
  });
  if (!standalone) {
    window.dispatchEvent(new Event("samsung-shuttle-camera-request"));
    if (isMap) {
      refreshMapFallback();
      setInterval(refreshMapFallback, 350);
    }
    trackShuttlePinTaps(pins, "button", ".pin-dot");
  }
  await loadAssets();
  if (standalone && loadState === "ready") open();
  return {
    get ready() { return loadState === "ready"; },
    setOrigin(point) {
      origin = point;
      resetSelection();
      if (panel.hidden) open();
      else render();
    },
    async reload() {
      resetSelection();
      stopLists.clear();
      loadState = "loading";
      await loadAssets();
      if (loadState === "ready" && panel.hidden) open();
      return loadState === "ready";
    },
  };
};
