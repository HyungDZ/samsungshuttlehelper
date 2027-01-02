/**
 * Content script for PC & Mobile Naver Real Estate (new.land / fin.land / m.land) & Naver Map (map / m.map).
 * 100% local floating shuttle overlay + LIVE BUS STOP PIN OVERLAY projected directly onto the Naver map canvas!
 */
(function () {
  const model = window.ShuttleMobileModel;
  const engine = window.ShuttleEngine;
  const PANEL_ID = "samsung-shuttle-helper-panel";
  const PILL_ID = "samsung-shuttle-mobile-pill";
  const MAP_OVERLAY_ID = "samsung-shuttle-map-overlay";
  const POS_KEY = "ssh_panel_pos_v1";
  const PILL_POS_KEY = "ssh_pill_pos_v1";

  const QUICK_AREAS_BY_WORKPLACE = {
    "기흥": [
      { label: "기흥SDI·보라", lat: 37.2371, lng: 127.1096 },
      { label: "영통·망포", lat: 37.2464, lng: 127.0563 },
      { label: "동탄역·동탄2", lat: 37.2001, lng: 127.0977 },
      { label: "광교·수지", lat: 37.3025, lng: 127.0685 },
      { label: "분당·판교", lat: 37.3853, lng: 127.1233 },
      { label: "강남·양재", lat: 37.4970, lng: 127.0278 },
      { label: "잠실·송파", lat: 37.5133, lng: 127.1001 },
      { label: "안양·평촌", lat: 37.3895, lng: 126.9510 },
    ],
    "천안": [
      { label: "성성·SDI", lat: 36.8342, lng: 127.1275 },
      { label: "신불당", lat: 36.8151, lng: 127.1139 },
      { label: "백석·두정", lat: 36.8275, lng: 127.1295 },
      { label: "탕정·배방", lat: 36.7945, lng: 127.0940 },
      { label: "청수·청당", lat: 36.7811, lng: 127.1554 },
      { label: "천안역·신부", lat: 36.8100, lng: 127.1485 },
      { label: "아산 음봉", lat: 36.8374, lng: 127.0460 },
    ],
  };
  const quickAreasFor = (wp) => QUICK_AREAS_BY_WORKPLACE[wp] || QUICK_AREAS_BY_WORKPLACE["천안"];

  let masterData = null;
  let sourceMaster;
  let schedule, baseSchedule, dayView;
  let day = model.initialDay();
  let workplace;
  let uiRoot;
  let baseStationIndex;
  let filteredStationIndex;
  let timetableStops = new Map();
  let recentTrip;
  let selectedEntry = null;
  let geometry = model.routeGeometry();
  let searchText = "";
  let currentWorkType = "ALL";
  let timeRange = null;
  let filterDirection = "";
  let pairOnly = false;
  let showMapPins = true;
  let lastCoordKey = "";
  let lastPinKey = "";
  let collapsed = false;
  let mobileSheetState = "closed"; // closed | half | full
  let manualOrigin = null; // { lat, lng, label, source }
  let propertyOrigin = null;
  let selectedStationId = null; // when user taps a pin directly on the map
  let lastUrlHref = "";
  let risksExpanded = false;
  let resetPinMotion;
  let pinCameraKey = "";
  let liveCamera = null;
  let cameraUnavailable = false;
  let pinLayout = [];
  let pinStage = null;
  let listReturn = null;
  let mapLookupOrigin = null;
  const Favorites = window.ShuttleFavorites;
  const favorites = Favorites?.createStore(chrome.storage.local);
  let favoriteList = null;

  function drawMap(camera) {
    if (!camera || !pinStage) return;
    const project = engine.cameraProjection(camera);
    model.drawRoute(pinStage.firstElementChild, geometry.segments, selectedEntry?.trip.direction,
      project, camera.width, camera.height);
    for (const { pin, point } of pinLayout) {
      const { x, y } = project(point);
      pin.style.left = `${x}px`;
      pin.style.top = `${y}px`;
    }
  }

  function receiveLiveCamera(event) {
    const camera = model.readCamera(event.detail);
    cameraUnavailable = !camera;
    const previous = liveCamera;
    liveCamera = camera;
    if (!previous || !camera) {
      refreshView();
      return;
    }
    const layoutChanged = ["left", "top", "width", "height"]
      .some((key) => Math.abs(camera[key] - previous[key]) > 0.5);
    const labelsChanged = (camera.zoom >= 15) !== (previous.zoom >= 15);
    if ((layoutChanged || labelsChanged) && renderMapPins(null) !== -1) return;
    drawMap(camera);
  }
  const expandedStations = new Set();

  const isNaverMapHost = () => /^(m\.)?map\.naver\.com$/.test(location.hostname);
  const isMobileViewport = () => window.innerWidth <= 768 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || navigator.userAgentData?.platform === "Android"
    || (navigator.maxTouchPoints > 0 && /^Linux arm/i.test(navigator.platform));
  const getUA = () => navigator.userAgent || "";

  async function loadMasterData(assets) {
    const saved = await chrome.storage.local.get(["customShuttleMaster", "shuttleWorkplace", "shuttleTripSelection"]).catch(() => ({}));
    sourceMaster = saved.customShuttleMaster?.stations ? saved.customShuttleMaster : assets.master;
    baseSchedule = model.scheduleFor(sourceMaster);
    recentTrip = saved.shuttleTripSelection;
    const workplaces = model.searchWorkplaces([...new Set(baseSchedule.routes.map((trip) => trip.workplace))]);
    const preferred = model.searchWorkplace(saved.shuttleWorkplace, workplaces);
    workplace = workplaces.includes(preferred) ? preferred : workplaces[0];
    setWorkplace(workplace);
  }

  const companyOf = (trip) => model.workplaceMembers(workplace).length > 1 ? model.workplaceLabel(trip.workplace) : "";
  const withCompany = (trip, text) => [companyOf(trip), text].filter(Boolean).join(" · ");

  function setWorkplace(next) {
    workplace = next;
    dayView = model.serviceView(baseSchedule, workplace, day);
    schedule = { ...baseSchedule, service_day: dayView.service_day || baseSchedule.service_day, routes: dayView.routes };
    timetableStops = new Map(["출근", "퇴근"].flatMap((dir) => model.stopsFor(schedule.routes, workplace, dir))
      .map((station) => [station.id, station]));
    const stations = dayView.infoOnly ? [] : sourceMaster?.mobile_commute?.routes?.length
      ? locatedTimetableStations([...timetableStops.values()])
      : (sourceMaster?.stations || []).filter((station) =>
        model.workplaceMembers(workplace).includes(station.workplace || sourceMaster.meta?.workplace || "천안"));
    masterData = { ...sourceMaster, stations };
    dayView.timetableOnly = !stations.length && model.timetableOnly(schedule.routes);
    baseStationIndex = new Map(stations.map((station) => [station.id, station]));
    filteredStationIndex = null;
  }

  function locatedTimetableStations(timetable) {
    const stations = timetable.filter((station) => model.hasCoordinates(station.point)).map((station) => ({
      ...station, ...station.point,
      work_types: [...new Set(station.trips.map(({ trip }) => trip.work_type))],
      route_count: station.trips.length,
      routes: station.trips.map(stationRoute),
    }));
    const radius = sourceMaster.meta?.pairing_radius_m ?? 300;
    for (const station of stations) {
      station.has_roundtrip_pair = !station.is_destination && stations.some((other) => !other.is_destination
        && other.direction !== station.direction && engine.haversineM(station.lat, station.lng, other.lat, other.lng) <= radius);
    }
    return stations;
  }

  function stationIndex() {
    if (!sourceMaster?.mobile_commute?.routes?.length || (!timeRange && currentWorkType === "ALL")) {
      return baseStationIndex;
    }
    const key = JSON.stringify([currentWorkType, timeRange]);
    if (filteredStationIndex?.key !== key) {
      const stations = locatedTimetableStations(model.filterStops([...timetableStops.values()], currentWorkType, timeRange));
      filteredStationIndex = { key, byId: new Map(stations.map((station) => [station.id, station])) };
    }
    return filteredStationIndex.byId;
  }

  function stationRoute({ trip, stop }) {
    return {
      route_id: trip.id, route_name: trip.name, departure: trip.departure, stop_eta: stop.eta,
      boarding_time: stop.boarding_time, work_type: trip.work_type,
    };
  }

  function selectStation(id, entry = null, trigger = null) {
    const station = timetableStops.get(id);
    if (!selectedEntry && id) {
      const body = ensurePanel().querySelector(".ssh-body");
      listReturn = { id: trigger ? id : null, scroll: trigger ? body.scrollTop : 0 };
    }
    selectedEntry = entry || model.chooseEntry(station, currentWorkType, recentTrip, timeRange);
    selectedStationId = selectedEntry ? id : null;
    geometry = model.routeGeometry(selectedEntry?.trip);
    lastCoordKey = lastPinKey = "";
    if (selectedEntry) {
      recentTrip = model.preference(station, selectedEntry);
      chrome.storage.local.set({ shuttleTripSelection: recentTrip }).catch(() => {});
      if (collapsed) {
        collapsed = false;
        const panel = ensurePanel();
        panel.classList.remove("ssh-collapsed");
        updateCollapse(panel);
      }
    }
  }

  function updateCollapse(panel) {
    const control = panel.querySelector(".ssh-toggle");
    const station = timetableStops.get(selectedStationId);
    const text = collapsed ? "펼치기" : "접기";
    const label = collapsed && station ? `${station.name} 상세 펼치기` : text;
    if (control.textContent !== text) control.textContent = text;
    if (control.getAttribute("aria-expanded") !== String(!collapsed)) control.setAttribute("aria-expanded", String(!collapsed));
    if (control.getAttribute("aria-label") !== label) control.setAttribute("aria-label", label);
  }

  function resetList(panel, clearSearch = false) {
    const previous = listReturn;
    listReturn = null;
    if (clearSearch) {
      searchText = "";
      panel.querySelector(".ssh-stop-search").reset();
    }
    selectStation(null);
    refreshView();
    const target = !clearSearch && [...panel.querySelectorAll("button[data-select-station]")]
      .find((item) => item.dataset.selectStation === previous?.id);
    (target || panel.querySelector(".ssh-stop-search input")).focus({ preventScroll: true });
    panel.querySelector(".ssh-body").scrollTop = clearSearch ? 0 : previous?.scroll || 0;
  }

  function extractLocationTitle() {
    const selectors = [
      "#complexTitle",
      ".complex_title .title",
      ".info_title_wrap .info_title_name",
      ".detail_panel .title",
      "h1[class*='ComplexTitle']",
      ".complex_header .title",
      ".place_detail_wrapper .title",
      "span.GHAhO",
      "._title",
      ".search_title",
      ".item_tit",
      "strong[class*='title']",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim() && !el.closest(`#${PANEL_ID}`)) {
        return el.textContent.trim();
      }
    }
    try {
      const u = new URL(location.href);
      const q = u.searchParams.get("query") || u.searchParams.get("q");
      if (q && q.trim()) return q.trim();
    } catch (_) {}
    return isNaverMapHost() ? "네이버 지도 현재 위치" : "네이버 부동산 현재 위치";
  }

  function detectCurrentOrigin() {
    if (propertyOrigin) {
      return manualOrigin ? { ...manualOrigin, title: manualOrigin.label } : propertyOrigin;
    }
    const href = location.href;
    if (href !== lastUrlHref) {
      lastUrlHref = href;
      const urlCoords = window.ShuttleEngine.parseCoordsFromNaverUrl(href);
      // Moving the map to a favorite place changes the address but not the chosen place.
      const stillThere = manualOrigin?.favorite && urlCoords
        && engine.haversineM(urlCoords.lat, urlCoords.lng, manualOrigin.lat, manualOrigin.lng) <= 300;
      if (urlCoords && !stillThere) {
        manualOrigin = null;
        return { ...urlCoords, title: extractLocationTitle(), badge: "지도 자동연동", fromUrl: true };
      }
    }

    if (manualOrigin) {
      return { ...manualOrigin, title: manualOrigin.label, badge: manualOrigin.badge || "직접 선택", fromUrl: false };
    }

    const urlCoords = window.ShuttleEngine.parseCoordsFromNaverUrl(href);
    if (urlCoords) {
      return { ...urlCoords, title: extractLocationTitle(), badge: "지도 자동연동", fromUrl: true };
    }

    try {
      const links = document.querySelectorAll("a[href*='lat='], a[href*='lng='], a[href*='ey='], a[href*='dlat='], a[href*='c=']");
      for (const a of links) {
        if (a.closest(`#${PANEL_ID}`)) continue;
        const parsed = window.ShuttleEngine.parseCoordsFromNaverUrl(a.href);
        if (parsed) {
          return { ...parsed, title: extractLocationTitle(), badge: "화면 좌표연동", fromUrl: false };
        }
      }
    } catch (_) {}

    const textCandidates = [];
    try {
      const u = new URL(href);
      const q = u.searchParams.get("query") || u.searchParams.get("q");
      if (q) textCandidates.push(q);
    } catch (_) {}
    const title = extractLocationTitle();
    if (title) textCandidates.push(title);
    const searchInputs = document.querySelectorAll("input[type='search'], input[type='text']");
    for (const inp of searchInputs) {
      if (inp.closest(`#${PANEL_ID}`)) continue;
      if (inp.value && inp.value.trim()) textCandidates.push(inp.value.trim());
    }
    for (const cand of textCandidates) {
      const resolved = window.ShuttleEngine.resolveCoordsFromText(masterData, cand);
      if (resolved) {
        return {
          lat: resolved.lat,
          lng: resolved.lng,
          title: `${cand} (${resolved.label})`,
          badge: "검색어 연동",
          source: resolved.source,
          fromUrl: false,
        };
      }
    }

    if (!mapLookupOrigin && liveCamera) {
      mapLookupOrigin = { ...liveCamera, title: "지도 중심", badge: "지도 중심 기준" };
    }
    return mapLookupOrigin;
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* ---------- LIVE BUS STOP PIN OVERLAY ON NAVER MAP CANVAS ---------- */

  function findMapContainerRect() {
    let bestRect = null;
    let bestArea = 0;
    const canvases = document.querySelectorAll("canvas");
    for (const c of canvases) {
      if (c.closest(`#${PANEL_ID}`)) continue;
      const r = c.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width >= 200 && r.height >= 200 && area > bestArea) {
        bestArea = area;
        bestRect = r;
      }
    }
    if (bestRect) return bestRect;

    const fallbacks = ["#map", ".map_area", ".map_wrap", "[class*='MapContainer']"];
    for (const sel of fallbacks) {
      const el = document.querySelector(sel);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width >= 200 && r.height >= 200) return r;
      }
    }
    return null;
  }

  function ensureMapOverlay() {
    let layer = uiRoot.getElementById(MAP_OVERLAY_ID);
    if (layer) return layer;
    layer = document.createElement("div");
    layer.id = MAP_OVERLAY_ID;
    layer.innerHTML = `<div class="ssh-pin-stage"><canvas class="ssh-route-line" aria-hidden="true" hidden></canvas><div class="ssh-pin-markers"></div></div>`;
    uiRoot.appendChild(layer);

    layer.addEventListener("click", (e) => {
      const pin = e.target.closest(".ssh-map-pin");
      if (!pin) return;
      e.stopPropagation();
      e.preventDefault();
      selectStation(pin.dataset.stationId);
      refreshView();
      ensurePanel().querySelector(".ssh-selected-title")?.focus({ preventScroll: true });
    });

    resetPinMotion = trackShuttleMapMotion(layer, () => {
      renderMapPins(window.ShuttleEngine.parseCoordsFromNaverUrl(location.href));
    }, () => Boolean(liveCamera));
    trackShuttlePinTaps(layer, ".ssh-map-pin", ".ssh-pin-dot");
    return layer;
  }

  function stationMatchesFilter(st) {
    if (filterDirection && st.direction !== filterDirection) return false;
    if (pairOnly && !st.has_roundtrip_pair) return false;
    if (timeRange) return model.orderedEntries(timetableStops.get(st.id), currentWorkType, timeRange).length > 0;
    if (currentWorkType === "ALL") return true;
    const wts = st.work_types || [];
    return wts.includes(currentWorkType);
  }

  function renderMapPins(urlCoords) {
    const layer = ensureMapOverlay();
    const stage = layer.querySelector(".ssh-pin-stage");
    const markers = stage.querySelector(".ssh-pin-markers");
    const focusedPin = uiRoot.activeElement?.closest(".ssh-map-pin");

    const camera = liveCamera || (!cameraUnavailable && urlCoords);
    if (!showMapPins || !masterData || !camera || !Number.isFinite(camera.zoom)) {
      pinLayout = [];
      layer.style.display = "none";
      if (pinCameraKey) resetPinMotion();
      pinCameraKey = "";
      markers.replaceChildren();
      stage.firstElementChild.hidden = true;
      lastPinKey = "";
      if (focusedPin) ensurePanel().querySelector(".ssh-toggle").focus({ preventScroll: true });
      return 0;
    }

    const rect = liveCamera || findMapContainerRect();
    if (!rect) {
      layer.style.display = "none";
      lastPinKey = "";
      if (focusedPin) ensurePanel().querySelector(".ssh-toggle").focus({ preventScroll: true });
      return 0;
    }

    layer.style.display = "block";
    layer.style.left = `${rect.left}px`;
    layer.style.top = `${rect.top}px`;
    layer.style.width = `${rect.width}px`;
    layer.style.height = `${rect.height}px`;

    const showLabels = camera.zoom >= (liveCamera || camera.tileSize === 512 ? 15 : 16);
    const cameraKey = [
      ...(liveCamera ? ["live", showLabels] : [camera.lat, camera.lng, camera.zoom, camera.tileSize]),
      Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height),
    ].join(",");
    if (cameraKey !== pinCameraKey) {
      resetPinMotion();
      pinCameraKey = cameraKey;
    }
    const pinKey = [cameraKey, currentWorkType, pairOnly, selectedStationId].join(",");
    if (pinKey === lastPinKey) return -1;
    lastPinKey = pinKey;

    const points = [];
    const htmlParts = [];
    let count = 0;

    const index = stationIndex();
    for (const original of masterData.stations) {
      const stopOnRoute = geometry.markers.get(original.id);
      const routeStop = stopOnRoute && model.matchesStopTime(stopOnRoute, timeRange, selectedEntry?.trip) ? stopOnRoute : null;
      const filtered = index.get(original.id);
      const st = filtered || original;
      if (st.is_destination && !routeStop) continue;
      if (!routeStop && (!filtered || !stationMatchesFilter(st))) continue;
      points.push(routeStop?.point || st);
      count += 1;

      const dirCls = st.direction === "출근" ? "go" : "off";
      const dirShort = routeStop?.orders.join("·") || st.direction[0];
      const selCls = selectedStationId === st.id ? "selected" : "";
      const shortName = st.name.length > 10 ? st.name.slice(0, 10) + "…" : st.name;
      const station = timetableStops.get(st.id);
      const shownEntry = st.id === selectedStationId ? selectedEntry
        : routeStop && selectedEntry ? station?.trips.find(({ trip }) => trip === selectedEntry.trip)
        : model.orderedEntries(station, currentWorkType, timeRange)[0];
      const timeHint = shownEntry ? model.stopTime(shownEntry.stop) : "";
      const accessibleLabel = `${st.direction} · ${st.name} · ${shownEntry
        ? model.timeLabel(st.direction, shownEntry.trip, shownEntry.stop) : "정류장 도착시각 미확인"}`;
      const labelHtml = showLabels
        ? `<span class="ssh-pin-label">${escapeHtml(shortName)}${timeHint ? ` <b>${escapeHtml(timeHint)}</b>` : ""}</span>`
        : "";

      htmlParts.push(
        `<button type="button" class="ssh-map-pin ${dirCls} ${selCls}${routeStop ? " ssh-route-pin" : ""}" data-station-id="${escapeHtml(st.id)}" aria-label="${escapeHtml(accessibleLabel)}" title="${escapeHtml(accessibleLabel)}">` +
          `<span class="ssh-pin-dot"><span class="ssh-pin-dir">${dirShort}</span></span>` +
          labelHtml +
        `</button>`
      );
    }

    markers.innerHTML = htmlParts.join("");
    pinStage = stage;
    pinLayout = Array.from(markers.children, (pin, index) => ({ pin, point: points[index] }));
    drawMap(liveCamera || { ...camera, width: rect.width, height: rect.height });
    if (focusedPin) {
      const replacement = pinLayout.find(({ pin }) => pin.dataset.stationId === focusedPin.dataset.stationId);
      (replacement?.pin || ensurePanel().querySelector(".ssh-toggle")).focus({ preventScroll: true });
    }
    return count;
  }

  /* ---------- DESKTOP DRAG & MOBILE SWIPE-DOWN SHEET ---------- */

  function makeDesktopDraggable(panel, handle) {
    if (isMobileViewport()) return;
    try {
      const saved = JSON.parse(localStorage.getItem(POS_KEY) || "null");
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        const clampedLeft = Math.max(8, Math.min(window.innerWidth - 120, saved.left));
        const clampedTop = Math.max(8, Math.min(window.innerHeight - 60, saved.top));
        panel.style.left = `${clampedLeft}px`;
        panel.style.top = `${clampedTop}px`;
        panel.style.right = "auto";
      }
    } catch (_) {}

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handle.addEventListener("mousedown", (e) => {
      if (e.target.closest("button") || isMobileViewport()) return;
      dragging = true;
      const rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      panel.style.right = "auto";
      panel.style.left = `${origLeft}px`;
      panel.style.top = `${origTop}px`;
      e.preventDefault();
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const nextLeft = Math.max(8, Math.min(window.innerWidth - 120, origLeft + (e.clientX - startX)));
      const nextTop = Math.max(8, Math.min(window.innerHeight - 60, origTop + (e.clientY - startY)));
      panel.style.left = `${nextLeft}px`;
      panel.style.top = `${nextTop}px`;
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      try {
        localStorage.setItem(
          POS_KEY,
          JSON.stringify({ left: parseFloat(panel.style.left), top: parseFloat(panel.style.top) })
        );
      } catch (_) {}
    });
  }

  function setMobileSheetState(next) {
    mobileSheetState = next;
    syncMobileOverlayState();
  }

  function ensureMobilePill() {
    let pill = uiRoot.getElementById(PILL_ID);
    if (pill) return pill;

    pill = document.createElement("button");
    pill.id = PILL_ID;
    pill.type = "button";
    pill.className = "ssh-mobile-pill";
    pill.innerHTML = `<span class="ssh-pill-text">셔틀 TOP 3 보기</span>`;
    uiRoot.appendChild(pill);

    try {
      const saved = JSON.parse(localStorage.getItem(PILL_POS_KEY) || "null");
      if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
        const clampedX = Math.max(8, Math.min(window.innerWidth - 150, saved.left));
        const clampedY = Math.max(56, Math.min(window.innerHeight - 100, saved.top));
        pill.style.right = "auto";
        pill.style.bottom = "auto";
        pill.style.left = `${clampedX}px`;
        pill.style.top = `${clampedY}px`;
      }
    } catch (_) {}

    let moved = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    pill.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      const rect = pill.getBoundingClientRect();
      moved = false;
      startX = t.clientX;
      startY = t.clientY;
      origX = rect.left;
      origY = rect.top;
    }, { passive: true });

    pill.addEventListener("touchmove", (e) => {
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
        moved = true;
        const maxLeft = window.innerWidth - pill.offsetWidth - 8;
        const maxTop = window.innerHeight - pill.offsetHeight - 8;
        pill.style.right = "auto";
        pill.style.bottom = "auto";
        pill.style.left = `${Math.max(8, Math.min(maxLeft, origX + dx))}px`;
        pill.style.top = `${Math.max(52, Math.min(maxTop, origY + dy))}px`;
        e.preventDefault();
      }
    }, { passive: false });

    pill.addEventListener("touchend", () => {
      if (moved) {
        try {
          localStorage.setItem(
            PILL_POS_KEY,
            JSON.stringify({ left: parseFloat(pill.style.left), top: parseFloat(pill.style.top) })
          );
        } catch (_) {}
      }
    }, { passive: true });

    pill.addEventListener("click", () => {
      if (moved) return;
      setMobileSheetState("half");
    });

    return pill;
  }

  function syncMobileOverlayState() {
    const panel = uiRoot.getElementById(PANEL_ID);
    const pill = uiRoot.getElementById(PILL_ID);
    if (!panel || !pill) return;
    if (isMobileViewport()) {
      panel.classList.add("ssh-mobile-mode");
      panel.classList.toggle("ssh-mobile-open", mobileSheetState !== "closed");
      panel.classList.toggle("ssh-mobile-full", mobileSheetState === "full");
      pill.style.display = mobileSheetState === "closed" ? "inline-flex" : "none";
      const expandBtn = panel.querySelector(".ssh-mobile-expand");
      if (expandBtn) {
        expandBtn.textContent = mobileSheetState === "full" ? "절반 높이 ▾" : "크게 ▴";
      }
      const closeBtn = panel.querySelector(".ssh-toggle");
      if (closeBtn) {
        closeBtn.textContent = "접기 ✕";
      }
    } else {
      panel.classList.remove("ssh-mobile-mode", "ssh-mobile-open", "ssh-mobile-full");
      pill.style.display = "none";
      const closeBtn = panel.querySelector(".ssh-toggle");
      if (closeBtn) closeBtn.textContent = collapsed ? "+" : "−";
    }
  }

  function updateMobilePillSummary(goTop, offTop, risks) {
    const pill = ensureMobilePill();
    const textEl = pill.querySelector(".ssh-pill-text");
    pill.classList.remove("pill-ok", "pill-warn", "pill-high");

    const fmt = (s) => (s ? (s.distance_m >= 1000 ? `${(s.distance_m / 1000).toFixed(1)}km` : `${s.distance_m}m`) : "없음");
    if (!goTop && !offTop) {
      textEl.textContent = "셔틀 권역 선택";
      return;
    }
    if (!goTop[0] && !offTop[0]) {
      textEl.textContent = "3km 내 정류장 없음";
      pill.classList.add("pill-high");
      return;
    }
    const goRoutes = goTop[0] ? (goTop[0].filtered_routes || goTop[0].routes || []) : [];
    const nextTime = goRoutes[0]
      ? ` (${goRoutes[0].stop_eta || goRoutes[0].departure})`
      : "";
    textEl.textContent = `출근 ${fmt(goTop[0])}${nextTime} · 퇴근 ${fmt(offTop[0])}`;
    const topLevel = risks && risks[0] ? risks[0].level : "ok";
    if (topLevel === "ok") pill.classList.add("pill-ok");
    else if (topLevel === "high") pill.classList.add("pill-high");
    else pill.classList.add("pill-warn");
  }

  const GPS_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6"/><path d="M12 2.500v3.500M12 18v3.500M2.500 12H6M18 12h3.500"/></svg>';

  function ensurePanel() {
    let panel = uiRoot.getElementById(PANEL_ID);
    if (panel) return panel;

    panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.innerHTML = `
      <div class="ssh-drag-zone">
        <button type="button" class="ssh-mobile-handle" aria-label="패널 높이 조절"><span></span></button>
        <div class="ssh-header" title="드래그해서 위치를 옮기거나 아래로 내려 접을 수 있습니다">
          <span class="ssh-title">사내 통근버스</span>
          <div class="ssh-header-actions">
            <button type="button" class="ssh-icon-btn ssh-pin-toggle active" aria-pressed="true" title="지도 위 정류장 마커 표시 켜기/끄기">핀 켜짐</button>
            <button type="button" class="ssh-icon-btn ssh-gps" aria-label="내 위치로 정류장 찾기" title="내 현재 위치 기준으로 찾기">${GPS_ICON}</button>
            <button type="button" class="ssh-icon-btn ssh-mobile-expand" title="패널 크기 조절">크게 ▴</button>
            <button type="button" class="ssh-icon-btn ssh-toggle" title="접기">접기 ✕</button>
          </div>
        </div>
      </div>
      <div class="ssh-body" id="shuttle-panel-body">
        <div class="ssh-favorites"></div>
        <details class="ssh-context" open>
        <summary>조회 조건</summary>
        <select class="ssh-workplace" aria-label="내 사업장"></select>
        <div class="ssh-day-notice"></div>
        <div class="ssh-time-filter"></div>
        <div class="ssh-location-row">
          <div class="ssh-location"></div>
          <div class="ssh-cross-links"></div>
        </div>
        <div class="ssh-map-status" role="status" hidden>지도 위치를 확인할 수 없어요.</div>
        <button type="button" class="ssh-refresh-origin">이 지도 중심으로 다시 조회</button>
        <div class="ssh-favorite-place"></div>
        <div class="ssh-quick-areas"></div>
        <div class="ssh-gps-status" role="status"></div>
        <div class="ssh-filters">
          <button type="button" data-wt="ALL" class="active">전체</button>
          <button type="button" data-wt="일반_시내">시내</button>
          <button type="button" data-wt="교대조">교대조</button>
          <button type="button" data-wt="일반_장거리">장거리</button>
          <button type="button" class="ssh-pair-chip" aria-pressed="false" title="반경 300m 내 왕복 정류장만 표시">⇄왕복</button>
        </div>
        <form class="ssh-stop-search">
          <input type="search" aria-label="정류장·노선 이름 검색" placeholder="정류장·노선 이름 검색">
          <button type="submit">검색</button>
        </form>
        </details>
        <div class="ssh-risks"></div>
        <div class="ssh-sections"></div>
        <div class="ssh-route-catalog"></div>
      </div>
    `;
    uiRoot.appendChild(panel);
    ensureMobilePill();
    ensureMapOverlay();

    const workplacePicker = panel.querySelector(".ssh-workplace");
    for (const name of model.searchWorkplaces([...new Set(baseSchedule.routes.map((trip) => trip.workplace))])) {
      workplacePicker.add(new Option(model.workplaceLabel(name), name));
    }
    workplacePicker.hidden = workplacePicker.options.length < 2;
    workplacePicker.value = workplace;
    const timeControls = panel.querySelector(".ssh-time-filter");
    let timeOpen = false;
    function renderTimeControls() {
      const times = document.createElement("details");
      const summary = document.createElement("summary");
      const scope = [filterDirection, timeRange && `${timeRange.start}~${timeRange.end}`].filter(Boolean).join(" ");
      summary.textContent = `방향·시간대 · ${scope || "전체"}`;
      times.open = timeOpen || Boolean(scope);
      times.addEventListener("toggle", () => { timeOpen = times.open; });
      timeControls.replaceChildren(times);
      times.append(summary, model.timeRangeControl(timeRange, (range, direction) => {
        timeRange = range;
        filterDirection = direction;
        if (selectedStationId && (!direction || selectedEntry.trip.direction === direction)) selectStation(selectedStationId);
        else selectStation(null);
        refreshView();
        timeOpen = true;
        renderTimeControls();
        timeControls.querySelector("button[type=submit]").focus({ preventScroll: true });
      }, filterDirection));
    }
    renderTimeControls();
    const areasWrap = panel.querySelector(".ssh-quick-areas");
    const dayNotice = panel.querySelector(".ssh-day-notice");
    const news = globalThis.ShuttleUpdates?.mount();
    if (news) {
      news.classList.add("ssh-news");
      panel.querySelector(".ssh-route-catalog").after(news);
    }
    function renderWorkplaceContext() {
      news?.updateSite(companyOf({ workplace }) ? model.workplaceMembers(workplace) : workplace);
      const areas = quickAreasFor(workplace);
      areasWrap.innerHTML = areas.map(
        (a, i) => `<button type="button" class="ssh-area-chip" data-area-idx="${i}">${escapeHtml(a.label)}</button>`
      ).join("");
      dayNotice.replaceChildren(model.serviceControl(day, dayView, (next) => {
        day = next;
        setWorkplace(workplace);
        renderWorkplaceContext();
        resetList(panel, true);
        dayNotice.querySelector("input, select").focus({ preventScroll: true });
      }));
      for (const node of panel.querySelectorAll(".ssh-time-filter,.ssh-filters,.ssh-stop-search")) {
        node.style.display = dayView.infoOnly ? "none" : "";
      }
      for (const node of panel.querySelectorAll(".ssh-location-row,.ssh-refresh-origin,.ssh-favorite-place,.ssh-quick-areas,.ssh-map-status,.ssh-gps-status,.ssh-gps,.ssh-pin-toggle,.ssh-pair-chip")) {
        node.style.display = dayView.infoOnly || dayView.timetableOnly ? "none" : "";
      }
    }
    workplacePicker.addEventListener("change", () => {
      setWorkplace(workplacePicker.value);
      renderWorkplaceContext();
      chrome.storage.local.set({ shuttleWorkplace: model.workplaceMembers(workplace)[0] }).catch(() => {});
      selectStation(null);
      refreshView();
    });
    if (favorites) {
      const workplaces = [...workplacePicker.options].map(({ value }) => value);
      const switchTimetable = (nextWorkplace) => {
        timeRange = null;
        filterDirection = "";
        pairOnly = false;
        currentWorkType = "ALL";
        renderTimeControls();
        for (const filter of panel.querySelectorAll(".ssh-filters button")) {
          const on = filter.dataset.wt === "ALL";
          filter.classList.toggle("active", on);
          filter.setAttribute("aria-pressed", String(on));
        }
        if (!nextWorkplace || nextWorkplace === workplace) return;
        setWorkplace(nextWorkplace);
        workplacePicker.value = nextWorkplace;
        renderWorkplaceContext();
      };
      favoriteList = Favorites.mount({
        store: favorites,
        open: true,
        lookup: () => Favorites.createLookup(baseSchedule, day, workplaces),
        onOpen: (found) => {
          switchTimetable(found.workplace);
          selectStation(null);
          const station = timetableStops.get(found.station.id);
          selectStation(found.station.id, found.entry && station?.trips
            .find((entry) => model.entryKey(entry) === model.entryKey(found.entry)));
          model.centerMap(liveCamera, station?.point);
          refreshView();
          panel.querySelector(".ssh-selected-title")?.focus({ preventScroll: true });
        },
        onPlace: ({ name, point, workplace: site }) => {
          switchTimetable(site);
          manualOrigin = { ...point, label: name, badge: "즐겨찾기", favorite: true };
          lastUrlHref = location.href;
          lastCoordKey = "";
          resetList(panel, true);
          model.centerMap(liveCamera, point);
          const body = panel.querySelector(".ssh-body");
          body.scrollTop += panel.querySelector(".ssh-sections").getBoundingClientRect().top - body.getBoundingClientRect().top;
        },
      });
      panel.querySelector(".ssh-favorites").append(favoriteList.box);
      panel.querySelector(".ssh-favorite-place").append(Favorites.placeSaver(favorites, () => {
        const point = detectCurrentOrigin();
        return point && { lat: point.lat, lng: point.lng,
          name: Favorites.nearbyName(point, [...timetableStops.values()], point.title) };
      }));
      favorites.subscribe(() => { favoriteList.update(); Favorites.syncStars(panel); });
      chrome.storage.onChanged?.addListener((changes, area) => {
        if (area === "local" && changes[Favorites.KEY]) favorites.accept(changes[Favorites.KEY].newValue);
      });
      favorites.load();
    }
    const search = panel.querySelector(".ssh-stop-search");
    search.addEventListener("submit", (event) => {
      event.preventDefault();
      searchText = search.querySelector("input").value.trim();
      listReturn = null;
      selectStation(null);
      refreshView();
      panel.querySelector(".ssh-search-title")?.focus();
    });
    const refreshOrigin = panel.querySelector(".ssh-refresh-origin");
    refreshOrigin.addEventListener("click", () => {
      const point = liveCamera || engine.parseCoordsFromNaverUrl(location.href);
      if (!point) return;
      manualOrigin = { lat: point.lat, lng: point.lng, label: "지도 중심", badge: "지도 중심 기준" };
      resetList(panel, true);
      refreshOrigin.focus();
    });

    const grip = panel.querySelector(".ssh-mobile-handle");
    makeDesktopDraggable(panel, panel.querySelector(".ssh-header"));
    model.bindSheetSwipe(grip, panel, (direction) => {
      setMobileSheetState(direction === "up" ? "full" : mobileSheetState === "full" ? "half" : "closed");
    });
    grip.addEventListener("click", () => setMobileSheetState(mobileSheetState === "full" ? "half" : "full"));
    panel.querySelector(".ssh-body").append(ShuttleFeedback.button());

    renderWorkplaceContext();
    areasWrap.addEventListener("click", (e) => {
      const btn = e.target.closest(".ssh-area-chip");
      if (!btn) return;
      const area = quickAreasFor(workplace)[Number(btn.dataset.areaIdx)];
      if (!area) return;
      selectStation(null);
      panel.querySelector(".ssh-gps-status").textContent = "";
      manualOrigin = { lat: area.lat, lng: area.lng, label: `${area.label} 권역`, badge: "권역 선택" };
      lastCoordKey = "";
      refreshView();
    });

    const pinToggleBtn = panel.querySelector(".ssh-pin-toggle");
    pinToggleBtn.addEventListener("click", () => {
      showMapPins = !showMapPins;
      pinToggleBtn.textContent = showMapPins ? "핀 켜짐" : "핀 꺼짐";
      pinToggleBtn.setAttribute("aria-pressed", String(showMapPins));
      pinToggleBtn.classList.toggle("active", showMapPins);
      lastPinKey = "";
      refreshView();
    });

    panel.querySelector(".ssh-mobile-expand").addEventListener("click", () => {
      setMobileSheetState(mobileSheetState === "full" ? "half" : "full");
    });

    panel.querySelector(".ssh-toggle").addEventListener("click", () => {
      if (isMobileViewport()) {
        setMobileSheetState("closed");
        return;
      }
      collapsed = !collapsed;
      if (!collapsed) news?.updateSite(companyOf({ workplace }) ? model.workplaceMembers(workplace) : workplace);
      panel.classList.toggle("ssh-collapsed", collapsed);
      updateCollapse(panel);
    });
    panel.querySelector(".ssh-toggle").setAttribute("aria-controls", "shuttle-panel-body");
    updateCollapse(panel);
    panel.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || collapsed) return;
      const expanded = event.target.closest("details[open]") || panel.querySelector(".ssh-station-detail details[open]");
      if (expanded) {
        expanded.open = false;
        expanded.querySelector("summary").focus();
      } else {
        const toggle = panel.querySelector(".ssh-toggle");
        toggle.click();
        toggle.focus();
      }
      event.preventDefault();
      event.stopPropagation();
    });

    panel.querySelector(".ssh-gps").addEventListener("click", () => {
      const gpsBtn = panel.querySelector(".ssh-gps");
      const status = panel.querySelector(".ssh-gps-status");
      if (!navigator.geolocation) {
        status.textContent = "현재 위치를 사용할 수 없습니다. 위에서 권역을 선택하세요.";
        return;
      }
      gpsBtn.disabled = true;
      status.textContent = "현재 위치를 확인하고 있습니다.";
      gpsBtn.textContent = "…";
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          gpsBtn.disabled = false;
          status.textContent = "현재 위치를 기준으로 표시합니다.";
          gpsBtn.innerHTML = GPS_ICON;
          selectStation(null);
          manualOrigin = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            label: "내 현재 위치",
            badge: "GPS 위치",
          };
          lastCoordKey = "";
          refreshView();
        },
        (error) => {
          gpsBtn.disabled = false;
          status.textContent = error.code === 1
            ? "위치 권한이 꺼져 있습니다. 사이트 권한을 허용하거나 위에서 권역을 선택하세요."
            : "위치를 확인하지 못했습니다. 다시 누르거나 위에서 권역을 선택하세요.";
          gpsBtn.innerHTML = GPS_ICON;
        },
        { enableHighAccuracy: true, timeout: 7000 }
      );
    });

    panel.querySelectorAll(".ssh-filters button[data-wt]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.wt === currentWorkType));
      btn.addEventListener("click", () => {
        currentWorkType = btn.dataset.wt;
        if (selectedStationId) selectStation(selectedStationId);
        panel.querySelectorAll(".ssh-filters button[data-wt]").forEach((b) => {
          b.classList.remove("active");
          b.setAttribute("aria-pressed", String(b === btn));
        });
        btn.classList.add("active");
        lastCoordKey = "";
        lastPinKey = "";
        refreshView();
      });
    });

    const pairChip = panel.querySelector(".ssh-pair-chip");
    pairChip.addEventListener("click", () => {
      pairOnly = !pairOnly;
      if (pairOnly && selectedStationId && !stationIndex().get(selectedStationId)?.has_roundtrip_pair) selectStation(null);
      pairChip.setAttribute("aria-pressed", String(pairOnly));
      pairChip.classList.toggle("active", pairOnly);
      lastCoordKey = "";
      lastPinKey = "";
      refreshView();
    });

    panel.querySelector(".ssh-risks").addEventListener("click", (e) => {
      if (!e.target.closest(".ssh-risk-toggle")) return;
      risksExpanded = !risksExpanded;
      lastCoordKey = "";
      refreshView();
    });

    const sections = panel.querySelector(".ssh-sections");
    sections.addEventListener("change", (event) => {
      if (!event.target.matches(".ssh-trip-picker select")) return;
      const entry = model.orderedEntries(timetableStops.get(selectedStationId), currentWorkType, timeRange)
        .find((option) => model.entryKey(option) === event.target.value);
      if (!entry) return;
      const body = panel.querySelector(".ssh-body");
      const scroll = body.scrollTop;
      selectStation(selectedStationId, entry);
      refreshView();
      body.scrollTop = scroll;
      sections.querySelector(".ssh-trip-picker select")?.focus({ preventScroll: true });
    });
    sections.addEventListener("click", (e) => {
      if (e.target.closest(".ssh-clear-pin-btn")) {
        resetList(panel);
        return;
      }
      if (e.target.closest(".ssh-clear-search")) {
        resetList(panel, true);
        return;
      }
      if (e.target.closest(".ssh-edit-search")) {
        panel.querySelector(".ssh-context").open = true;
        search.querySelector("input").focus();
        return;
      }
      const stationButton = !e.target.closest(".ssh-expand-btn") && e.target.closest("[data-select-station]");
      if (stationButton) {
        const id = stationButton.dataset.selectStation;
        const key = stationButton.dataset.tripEntry;
        const entry = model.orderedEntries(timetableStops.get(id), currentWorkType, timeRange)
          .find((option) => model.entryKey(option) === key);
        if (key && !entry) return;
        selectStation(id, entry, stationButton);
        if (selectedEntry && stationButton.closest(".ssh-selectable-card")) {
          const station = timetableStops.get(id);
          const representative = model.filterStops([station], currentWorkType, timeRange)[0];
          model.centerMap(liveCamera, representative?.point);
        }
        refreshView();
        panel.querySelector(".ssh-selected-title")?.focus({ preventScroll: true });
        return;
      }
      const btn = e.target.closest(".ssh-expand-btn");
      if (!btn) return;
      const stId = btn.dataset.stationId;
      if (expandedStations.has(stId)) expandedStations.delete(stId);
      else expandedStations.add(stId);
      lastCoordKey = "";
      refreshView();
    });
    syncMobileOverlayState();
    return panel;
  }

  function renderStationCard(st, idx, originCoords) {
    const allRoutes = st.filtered_routes || st.routes || [];
    const isExpanded = expandedStations.has(st.id);
    const routes = isExpanded ? allRoutes : allRoutes.slice(0, 3);
    const first = routes[0];
    // Shown large at the left of the card, so the first row does not repeat it.
    const firstTime = first && model.timeLabel(st.direction, first,
      { eta: first.stop_eta, boarding_time: first.boarding_time }).match(/\d\d:\d\d/)?.[0];
    const routeHtml = routes
      .map((r, row) => {
        const timeStr = model.timeLabel(st.direction, r, { eta: r.stop_eta, boarding_time: r.boarding_time });
        const wtLabel = window.ShuttleEngine.formatWorkType(r.work_type);
        return `<div class="ssh-route-row">
          <span class="ssh-time">${row || !firstTime ? escapeHtml(timeStr)
            : escapeHtml(timeStr).replace(firstTime, `<span class="ssh-shown-large">${firstTime}</span>`)}</span>
          <span class="ssh-wt">${escapeHtml(wtLabel)}</span>
          <span class="ssh-rname">${escapeHtml(r.route_name)}</span>
        </div>`;
      })
      .join("");
    const moreBtn =
      allRoutes.length > 3
        ? `<button type="button" class="ssh-expand-btn" data-station-id="${escapeHtml(st.id)}">${
            isExpanded ? "노선 접기 ▴" : `+ ${allRoutes.length - 3}개 시간표 더보기 ▾`
          }</button>`
        : "";
    const pairBadge = st.has_roundtrip_pair
      ? `<span class="ssh-badge ok">왕복(300m)</span>`
      : `<span class="ssh-badge warn">왕복 미확인</span>`;

    const distLabel = originCoords && Number.isFinite(st.distance_m)
      ? `직선 ${st.distance_m >= 1000 ? `${(st.distance_m / 1000).toFixed(1)}km` : `${st.distance_m}m`} · 도보 추정 약 ${st.walk_min}분`
      : `${st.direction} 정류장`;
    const point = st.point || { lat: st.lat, lng: st.lng };
    const position = model.locationLabel({ ...st, point }, st.direction === "출근" ? "승차" : "하차");

    return `
      <div class="ssh-card ssh-selectable-card ${st.direction === "퇴근" ? "off" : "go"}${firstTime ? "" : " no-time"}" data-time="${firstTime || "시각 없음"}" data-select-station="${escapeHtml(st.id)}">
        <div class="ssh-card-top">
          <span class="ssh-rank ${st.direction === "퇴근" ? "off" : "go"}">${idx != null ? idx + 1 : (st.direction === "퇴근" ? "퇴" : "출")}</span>
          <button type="button" class="ssh-sname" data-select-station="${escapeHtml(st.id)}">${escapeHtml(st.name)}</button>
          <span class="ssh-dist">${distLabel}</span>
        </div>
        <div class="ssh-card-meta">
          ${pairBadge}
          <span class="ssh-badge neutral">${allRoutes.length}회</span>
        </div>
        <div>${escapeHtml(position)}</div>
        <div class="ssh-routes">${routeHtml}${moreBtn}</div>
      </div>
    `;
  }

  function renderSelectedStation(station) {
    const { trip, stop } = selectedEntry;
    const action = stop.is_destination ? "사업장 도착" : trip.direction === "퇴근" ? "하차" : "승차";
    const [representative] = model.filterStops([station], currentWorkType, timeRange);
    const positionDetails = (point, summary) => `<details><summary>${escapeHtml(summary)}</summary>
      <p>위도 ${point.lat.toFixed(6)} · 경도 ${point.lng.toFixed(6)}</p></details>`;
    const connection = model.routeConnectionMessage(geometry, stop.order);
    const ordered = model.orderedEntries(station, currentWorkType, timeRange);
    const options = ordered.length > 1 ? ordered.map((option) => {
      const key = model.entryKey(option);
      return `<option value="${escapeHtml(key)}"${key === model.entryKey(selectedEntry) ? " selected" : ""}>
        ${escapeHtml(withCompany(option.trip, model.departureOption(option.trip)))}</option>`;
    }).join("") : "";
    const itinerary = trip.stops.map((row) => {
      const label = escapeHtml(model.itineraryLabel(row));
      const select = model.matchesStopTime(row, timeRange, trip)
        ? `<button type="button" data-select-station="${escapeHtml(row.id)}"
        data-trip-entry="${escapeHtml(model.entryKey({ trip, stop: row }))}">${label}</button>` : label;
      return `<li value="${escapeHtml(row.order)}"${row.order === stop.order ? ' class="is-here"' : ""}>${select}</li>`;
    }).join("");
    return `<div class="ssh-sec-row">
        <h2 class="ssh-sec-title ssh-selected-title" tabindex="-1">${escapeHtml(station.name)} · ${escapeHtml(station.direction)}</h2>
        <button type="button" class="ssh-clear-pin-btn">목록으로</button>
      </div>
      <div class="ssh-card ssh-station-detail ${trip.direction === "퇴근" ? "off" : "go"}">
        <strong class="ssh-stop-time">${escapeHtml(model.timeLabel(trip.direction, trip, stop)).replace(/\d\d:\d\d/, "<time>$&</time>")}</strong>
        <div>${escapeHtml(schedule.service_day || "평일")} 시간표 기준 · ${escapeHtml(model.departureLabel(trip))}</div>
        ${options ? `<label class="ssh-trip-picker">출발시간 선택<select>${options}</select></label>` : `<div>${escapeHtml(withCompany(trip, trip.name))}</div>`}
        <div>${escapeHtml(model.locationLabel(stop, action))}</div>
        ${connection ? `<p class="ssh-route-status">${escapeHtml(connection)}</p>` : ""}
        ${geometry.segments.length ? `<details><summary>정류장 연결선</summary><p>${escapeHtml(model.routeHelp)}</p></details>` : ""}
        ${model.hasCoordinates(stop.point) ? positionDetails(stop.point, `${action} 위치`) : ""}
        ${representative && model.hasDifferentRepresentative(representative, stop)
          ? positionDetails(representative.point, `목록 기준 위치 · ${model.locationLabel(representative, action)}`) : ""}
        <details><summary>노선 전체 정류장</summary><ol class="ssh-itinerary">${itinerary}</ol></details>
      </div>`;
  }

  function refreshView() {
    const panel = ensurePanel();
    syncMobileOverlayState();
    const locEl = panel.querySelector(".ssh-location");
    const crossEl = panel.querySelector(".ssh-cross-links");
    const risksEl = panel.querySelector(".ssh-risks");
    const secEl = panel.querySelector(".ssh-sections");
    const body = panel.querySelector(".ssh-body");
    const context = panel.querySelector(".ssh-context");
    const hasSelection = Boolean(selectedEntry);
    if (panel.classList.toggle("ssh-showing-detail", hasSelection) && context.nextElementSibling) {
      body.append(context);
      context.open = false;
      body.scrollTop = 0;
    } else if (!hasSelection && !context.nextElementSibling) {
      body.querySelector(".ssh-favorites").after(context);
      context.open = true;
    }
    updateCollapse(panel);
    const catalogHost = panel.querySelector(".ssh-route-catalog");
    const catalogKey = JSON.stringify([workplace, day, filterDirection, timeRange, currentWorkType]);
    if (catalogHost.dataset.filterKey !== catalogKey) {
      const catalog = model.routeCatalog(schedule.routes, workplace, {
        range: timeRange, direction: filterDirection, workType: currentWorkType,
        favorite: favorites && ((trip) => Favorites.stars(favorites, [{ item: Favorites.routeItem(trip), label: "노선" }])),
      });
      catalogHost.replaceChildren(...(catalog ? [catalog] : []));
      catalogHost.dataset.filterKey = catalogKey;
      favoriteList?.update();
    }
    catalogHost.hidden = hasSelection || !catalogHost.firstElementChild;
    panel.querySelector(".ssh-favorites").hidden = hasSelection;

    if (dayView.infoOnly) {
      risksEl.replaceChildren();
      secEl.replaceChildren();
      renderMapPins(null);
      return;
    }
    if (!masterData || (!schedule.routes.length && !masterData.stations.length)) {
      locEl.textContent = "shuttle_master.json 데이터가 비어있습니다.";
      crossEl.innerHTML = "";
      risksEl.innerHTML = `<div class="ssh-risk warn">확장 팝업에서 로컬 shuttle_master.json을 불러오거나 빌드를 완료하세요.</div>`;
      secEl.innerHTML = "";
      updateMobilePillSummary(null, null, null);
      renderMapPins(null);
      return;
    }

    const mobile = isMobileViewport();
    const ua = getUA();
    const urlCoords = window.ShuttleEngine.parseCoordsFromNaverUrl(location.href);
    renderMapPins(urlCoords);

    const origin = detectCurrentOrigin();
    panel.querySelector(".ssh-refresh-origin").disabled = !liveCamera && !urlCoords;
    const mapStatus = panel.querySelector(".ssh-map-status");
    const mapLocationKnown = Boolean(propertyOrigin || liveCamera || (urlCoords && !cameraUnavailable));
    if (mapStatus.hidden !== mapLocationKnown) mapStatus.hidden = mapLocationKnown;

    const pickedSt = timetableStops.get(selectedStationId);
    if (pickedSt && selectedEntry) {
      const key = JSON.stringify([pickedSt.id, model.entryKey(selectedEntry), workplace, currentWorkType]);
      if (key !== lastCoordKey) {
        lastCoordKey = key;
        crossEl.replaceChildren();
        risksEl.replaceChildren();
        locEl.textContent = origin?.title || "통근버스 시간표";
        context.firstElementChild.textContent = `${companyOf(selectedEntry.trip) || workplace} · ${pickedSt.direction} · ${engine.formatWorkType(selectedEntry.trip.work_type)}`;
        secEl.innerHTML = renderSelectedStation(pickedSt);
        if (favorites) secEl.querySelector(".ssh-station-detail").append(Favorites.stars(favorites, [
          { item: Favorites.stopItem(pickedSt), label: "정류장" },
          { item: Favorites.routeItem(selectedEntry.trip, selectedEntry.stop), label: "노선" },
        ]));
        secEl.querySelector(".ssh-station-detail").append(model.uvisVerification(selectedEntry, schedule.service_day));
      }
      return;
    }
    context.firstElementChild.textContent = "조회 조건";
    if (searchText) {
      const requirePair = pairOnly && !dayView.timetableOnly;
      const searchKey = JSON.stringify(["search", searchText, workplace, currentWorkType, pairOnly, filterDirection, timeRange]);
      if (lastCoordKey === searchKey) return;
      lastCoordKey = searchKey;
      locEl.textContent = origin?.title || "통근버스 시간표";
      crossEl.replaceChildren();
      risksEl.replaceChildren();
      const index = stationIndex();
      const candidates = model.filterStops([...timetableStops.values()], currentWorkType, timeRange)
        .filter((station) => (!filterDirection || station.direction === filterDirection)
          && (!requirePair || index.get(station.id)?.has_roundtrip_pair));
      const results = model.search(candidates, searchText);
      const list = results.map((station) => {
        const action = station.direction === "출근" ? "승차" : "하차";
        return `<li><button type="button" data-select-station="${escapeHtml(station.id)}">${escapeHtml(station.name)} · ${escapeHtml(station.direction)}</button>
          <span>${escapeHtml(model.locationLabel(station, action))}</span></li>`;
      }).join("");
      const conditions = `${model.workplaceLabel(workplace)} · ${currentWorkType === "ALL" ? "전체 근무 형태" : engine.formatWorkType(currentWorkType)}${requirePair ? " · 왕복" : ""}`;
      secEl.innerHTML = `<h2 class="ssh-search-title" tabindex="-1">“${escapeHtml(searchText)}” 검색 결과 ${results.length}건</h2>
        <button type="button" class="ssh-clear-search">${dayView.timetableOnly ? "검색 지우기" : "주변 TOP 3 보기"}</button>
        ${list ? `<ul>${list}</ul>` : `<p>${escapeHtml(conditions)}</p><button type="button" class="ssh-edit-search">검색어 수정</button>`}`;
      return;
    }

    if (dayView.timetableOnly) {
      if (lastCoordKey === "timetable-only") return;
      lastCoordKey = "timetable-only";
      risksEl.replaceChildren();
      secEl.textContent = model.timetableNotice;
      updateMobilePillSummary(null, null, null);
      return;
    }
    if (!origin) {
      if (lastCoordKey === "origin-unavailable") return;
      lastCoordKey = "origin-unavailable";
      locEl.innerHTML = `<strong>조회 기준 · 위치 미확인</strong>`;
      const jumpLand = mobile
        ? window.ShuttleEngine.buildMobileNaverLandUrl(36.8151, 127.1139, 15)
        : window.ShuttleEngine.buildNaverLandUrl(36.8151, 127.1139, 16);
      crossEl.innerHTML = `<a class="ssh-cross-btn" href="${jumpLand}">천안 부동산</a>`;
      risksEl.replaceChildren();
      secEl.innerHTML = `<p>${escapeHtml(model.recommendationScope)}</p><button type="button" class="ssh-edit-search">정류장 이름 검색</button>`;
      updateMobilePillSummary(null, null, null);
      return;
    }

    const key = `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)},${currentWorkType},${pairOnly},${origin.title},${expandedStations.size},${risksExpanded},${selectedStationId || ""},${mobile}`;
    if (key === lastCoordKey) return;
    lastCoordKey = key;

    locEl.innerHTML = `<span class="ssh-src-tag">조회 기준</span> <strong>${escapeHtml(origin.title)}</strong>`;
    crossEl.replaceChildren();

    const scoped = Boolean(timeRange || filterDirection);
    const hasMobileTimetable = sourceMaster?.mobile_commute?.routes?.length;
    const matches = hasMobileTimetable && (scoped || currentWorkType !== "ALL") ? {
      ...masterData,
      stations: [...stationIndex().values()].filter((station) => !filterDirection || station.direction === filterDirection),
    } : scoped ? {
      ...masterData,
      stations: masterData.stations.filter(stationMatchesFilter).map((station) => {
        const routes = model.orderedEntries(timetableStops.get(station.id), currentWorkType, timeRange).map(stationRoute);
        return { ...station, routes };
      }),
    } : masterData;
    const { goTop, offTop, risks } = window.ShuttleEngine.queryNearestStops(
      matches,
      origin.lat,
      origin.lng,
      { topN: 3, workType: currentWorkType, maxRadiusM: 3000, pairOnly }
    );

    updateMobilePillSummary(goTop, offTop, risks);

    let extraRecovery = "";
    if (!scoped && goTop.length === 0 && offTop.length === 0) {
      const closest = window.ShuttleEngine.findClosestAnyStation(masterData, origin.lat, origin.lng);
      if (closest) {
        const dKm = closest.distance_m >= 1000 ? `${(closest.distance_m / 1000).toFixed(1)}km` : `${closest.distance_m}m`;
        extraRecovery = `<div class="ssh-risk info">가장 가까운 수집 정류장 <strong>${escapeHtml(closest.name)}</strong> · 직선 ${dKm}</div>`;
      }
    }

    let risksHtml = "";
    if (mobile && risks.length > 1 && !risksExpanded) {
      risksHtml = `<div class="ssh-risk ${escapeHtml(risks[0].level)} ssh-risk-toggle"><span>${escapeHtml(risks[0].text)}</span><span class="ssh-risk-more">+${risks.length - 1}건 ▾</span></div>`;
    } else if (mobile && risks.length > 1 && risksExpanded) {
      risksHtml = risks
        .map((r, idx) =>
          idx === 0
            ? `<div class="ssh-risk ${escapeHtml(r.level)} ssh-risk-toggle"><span>${escapeHtml(r.text)}</span><span class="ssh-risk-more">접기 ▴</span></div>`
            : `<div class="ssh-risk ${escapeHtml(r.level)}">${escapeHtml(r.text)}</div>`
        )
        .join("");
    } else {
      risksHtml = risks.map((r) => `<div class="ssh-risk ${escapeHtml(r.level)}">${escapeHtml(r.text)}</div>`).join("");
    }
    risksEl.innerHTML = scoped ? "" : risksHtml + extraRecovery;

    const goHtml =
      goTop.length > 0
        ? goTop.map((s, i) => renderStationCard(s, i, origin)).join("")
        : renderEmptyDirection("출근", origin);
    const offHtml =
      offTop.length > 0
        ? offTop.map((s, i) => renderStationCard(s, i, origin)).join("")
        : renderEmptyDirection("퇴근", origin);

    const goSection = `
      <div class="ssh-sec-title go">출근 정류장 TOP 3</div>
      ${goHtml}`;
    const offSection = `
      <div class="ssh-sec-title off">퇴근 정류장 TOP 3</div>
      ${offHtml}`;
    secEl.innerHTML = `<p>${escapeHtml(model.recommendationScope)}</p>${filterDirection === "퇴근" ? "" : goSection}${filterDirection === "출근" ? "" : offSection}`;
  }

  function renderEmptyDirection(direction, origin) {
    const index = stationIndex();
    const candidates = [...timetableStops.values()].filter((station) => station.direction === direction
      && model.orderedEntries(station, currentWorkType).length
      && (!pairOnly || index.get(station.id)?.has_roundtrip_pair));
    const message = timeRange ? "선택한 시간대에 맞는 정류장이 3km 안에 없어요."
      : model.nearbyMessage(candidates, origin);
    return `<div class="ssh-empty">${escapeHtml(message)}
      <button type="button" class="ssh-edit-search">정류장 이름 검색</button></div>`;
  }

  async function init() {
    if (isMobileViewport()) {
      await window.startShuttleMobile();
      return;
    }
    const host = document.createElement("div");
    uiRoot = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = ".ssh-load-status{position:fixed;top:72px;right:16px;z-index:2147483000;background:white;color:#1f2328;padding:12px;border:1px solid #aabcc0}";
    const notice = document.createElement("section");
    notice.className = "ssh-load-status";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "다시 불러오기";
    notice.append(status, retry);
    uiRoot.append(style, notice);
    document.body.append(host);
    retry.addEventListener("click", load);
    await load();

    async function load() {
      retry.hidden = true;
      status.textContent = "시간표를 불러오는 중이에요.";
      const assets = await chrome.runtime.sendMessage({ type: "shuttle-local-assets" }).catch(() => null);
      try {
        if (!assets?.master) throw new Error("Missing local timetable");
        await loadMasterData(assets);
      } catch (_) {
        status.textContent = "시간표를 불러오지 못했어요.";
        retry.hidden = false;
        retry.focus();
        return;
      }
      notice.remove();
      style.textContent = assets.desktopCss;
      startDesktop();
    }
  }

  function startDesktop() {
    ensurePanel();
    window.addEventListener("samsung-shuttle-map-camera", receiveLiveCamera);
    if (!isNaverMapHost()) window.addEventListener("samsung-shuttle-property-origin", (event) => {
      const next = model.readPropertyOrigin(event.detail);
      if (next?.lat === propertyOrigin?.lat && next?.lng === propertyOrigin?.lng) return;
      propertyOrigin = next;
      manualOrigin = null;
      searchText = "";
      ensurePanel().querySelector(".ssh-stop-search").reset();
      listReturn = null;
      selectStation(null);
      refreshView();
    });
    window.dispatchEvent(new Event("samsung-shuttle-camera-request"));
    refreshView();
    setInterval(refreshView, 220);
    window.addEventListener("popstate", () => { lastCoordKey = ""; lastPinKey = ""; refreshView(); });
    window.addEventListener("hashchange", () => { lastCoordKey = ""; lastPinKey = ""; refreshView(); });
    window.addEventListener("resize", () => { lastPinKey = ""; syncMobileOverlayState(); refreshView(); });
  }

  init();
})();
