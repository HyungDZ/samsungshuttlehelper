/* Shared timetable and map helpers for both extension overlays. */
(function (global) {
  const normalize = (value) => String(value || "").toLowerCase().replace(/\s/g, "");
  // One stop is written several ways: "망포역8번출구.", "*삿뽀로", "수내역(천안)".
  const stopKey = (value) => normalize(value).replace(/^\*+/, "").replace(/[._·,]+(?=\(천안\)$|$)/, "").replace(/\(천안\)$/, "");
  const SAME_STOP_M = 500; // Farther apart, an equal name is another place.

  // Both Cheonan companies are searched together. Every run keeps its own workplace.
  const CHEONAN = "천안 통합";
  const CHEONAN_MEMBERS = ["천안", "삼성전자 천안"];
  const workplaceMembers = (name) => name === CHEONAN ? CHEONAN_MEMBERS : [name];
  function searchWorkplaces(names) {
    const joined = CHEONAN_MEMBERS.every((name) => names.includes(name));
    return [...new Set(names.map((name) => joined && CHEONAN_MEMBERS.includes(name) ? CHEONAN : name))];
  }
  function searchWorkplace(name, available) {
    return CHEONAN_MEMBERS.includes(name) && available.includes(CHEONAN) ? CHEONAN : name;
  }

  const time = (value) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "";
  const hasCoordinates = (point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lng)
    && Math.abs(point.lat) < 85 && Math.abs(point.lng) <= 180;
  const hasRoadsideEvidence = (stop) => stop.point_accuracy === "roadside_verified"
    && typeof stop.point_evidence === "string" && Boolean(stop.point_evidence.trim());

  function locationLabel(stop, action) {
    if (!hasCoordinates(stop.point)) return `${action} 위치 미확인`;
    if (hasRoadsideEvidence(stop)) return "도로변 위치 확인됨";
    if (stop.point_accuracy === "route_map_estimate") return "지도 기준 추정 위치";
    return "좌표 출처 미확인";
  }

  function hasDifferentRepresentative(station, stop) {
    return hasCoordinates(station.point) && (station.point.lat !== stop.point?.lat
      || station.point.lng !== stop.point?.lng || station.point_accuracy !== stop.point_accuracy
      || station.point_evidence !== stop.point_evidence);
  }

  const recommendationScope = "거리 추천은 좌표가 있는 정류장만 직선거리로 비교해요. 좌표가 없는 정류장도 시간표에서 검색할 수 있어요.";
  const timetableNotice = "이 시간표는 정류장 좌표가 없어 거리 추천과 지도 핀을 제공하지 않습니다. 정류장이나 노선 이름으로 검색하세요.";
  function timetableOnly(routes) {
    const commute = routes.filter(trip => trip.direction === "출근" || trip.direction === "퇴근");
    return commute.length > 0 && !commute.some(trip =>
      trip.stops.some(stop => !stop.is_destination && hasCoordinates(stop.point)));
  }

  function scheduleFor(master) {
    const service_day_notices = master?.service_day_notices;
    if (master?.mobile_commute?.routes?.length) {
      return groupStopLocations({ ...master.mobile_commute, service_day_notices });
    }
    const indexedStops = new Map();
    for (const station of master?.stations || []) {
      for (const route of station.routes || []) {
        indexedStops.set(JSON.stringify([route.route_id, route.stop_order]), station);
      }
    }
    const routes = (master?.routes || []).map((route) => {
      const workplace = route.workplace || master.meta?.workplace || "천안";
      return {
        id: route.route_id, name: route.route_name, workplace, direction: route.direction,
        departure: route.departure, work_type: route.work_type,
        stops: (route.stops || []).map((stop) => {
          const station = indexedStops.get(JSON.stringify([route.route_id, stop.order]));
          return {
            id: stop.station_id || station?.id || JSON.stringify([workplace, route.direction, normalize(stop.name)]),
            name: station?.name || stop.name, order: stop.order, eta: time(stop.eta) || time(station?.routes?.find(
              (entry) => entry.route_id === route.route_id && entry.stop_order === stop.order
            )?.stop_eta),
            point: hasCoordinates(stop) && !/^fuzzy:|^unmatched$/.test(stop.coord_match || "")
              ? { lat: stop.lat, lng: stop.lng } : null,
            point_accuracy: ["route_map_estimate", "exact", "normalized"].includes(stop.coord_match)
              ? "route_map_estimate" : stop.point_accuracy,
            point_evidence: stop.point_evidence,
            is_destination: stop.is_destination,
          };
        }).sort((a, b) => a.order - b.order),
      };
    });
    return { service_day: "평일", routes };
  }

  function groupStopLocations(schedule) {
    const groups = new Map();
    const ids = new Map();
    const scope = (trip, stop) => JSON.stringify([trip.workplace, trip.direction, stop.id]);
    const runsById = new Map();
    for (const trip of schedule.routes) {
      for (const stop of trip.stops) {
        const id = scope(trip, stop);
        if (!runsById.has(id)) runsById.set(id, new Set());
        runsById.get(id).add(trip.id);
      }
    }
    const rows = schedule.routes.flatMap((trip) => trip.stops.map((stop) => ({ trip, stop })));
    // Located stops first, so a stop without coordinates joins the place its name already has.
    for (const located of [true, false]) {
      for (const { trip, stop } of rows) {
        if (Boolean(hasCoordinates(stop.point)) !== located) continue;
        const id = scope(trip, stop);
        if (ids.has(id)) continue;
        const name = stopKey(stop.name);
        const ownGate = stop.is_destination || /^(회사|천안캠퍼스|천안사업장|기흥사업장|기흥sdi|삼성sdi)/.test(name);
        const place = !ownGate && CHEONAN_MEMBERS.includes(trip.workplace) ? CHEONAN : trip.workplace;
        const key = JSON.stringify([place, trip.direction, name, Boolean(stop.is_destination)]);
        if (!groups.has(key)) groups.set(key, []);
        const locations = groups.get(key);
        const runs = runsById.get(id);
        // Keep the timetable display grouping while preserving distinct occurrences in one run.
        const same = locations.find(({ representative, runIds }) =>
          ![...runs].some((run) => runIds.has(run)) &&
          (!located || !hasCoordinates(representative.point) || global.ShuttleEngine.haversineM(stop.point.lat, stop.point.lng,
            representative.point.lat, representative.point.lng) <= SAME_STOP_M) &&
          !(hasDifferentRepresentative(representative, stop) &&
            (hasRoadsideEvidence(representative) || hasRoadsideEvidence(stop))));
        if (same) for (const run of runs) same.runIds.add(run);
        else locations.push({ representative: stop, runIds: new Set(runs) });
        ids.set(id, (same?.representative || stop).id);
      }
    }
    return { ...schedule, routes: schedule.routes.map((trip) => ({
      ...trip, stops: trip.stops.map((stop) => {
        if (trip.direction === "퇴근" && stop.boarding_time &&
            !/^\*?(회사|천안캠퍼스|천안사업장|기흥사업장|기흥sdi|삼성sdi기흥|디스플레이\d+번홈)/.test(normalize(stop.name))) {
          stop = { ...stop, boarding_time: "" };
        }
        const id = ids.get(scope(trip, stop));
        return id && id !== stop.id ? { ...stop, id, originalId: stop.originalId || stop.id } : stop;
      }),
    })) };
  }

  function stopsFor(routes, workplace, direction) {
    const stops = new Map();
    const members = workplaceMembers(workplace);
    for (const trip of routes) {
      if (!members.includes(trip.workplace) || trip.direction !== direction) continue;
      for (const stop of trip.stops) {
        if (!stops.has(stop.id)) stops.set(stop.id, { ...stop, workplace, direction, trips: [] });
        const station = stops.get(stop.id);
        if (stop.name.length < station.name.length) station.name = stop.name; // Shortest spelling for the list.
        station.trips.push({ trip, stop });
      }
    }
    return [...stops.values()].map(stationWithPoint);
  }

  function stationWithPoint(station) {
    const located = station.trips.find(({ stop }) => hasCoordinates(stop.point))?.stop;
    return { ...station, point: located?.point ?? null,
      point_accuracy: located?.point_accuracy, point_evidence: located?.point_evidence };
  }

  function nearby(stops, origin, distance) {
    if (!origin) return [];
    return stops.filter((stop) => !stop.is_destination && hasCoordinates(stop.point))
      .map((stop) => ({ stop, meters: Math.min(...[stop, ...(stop.trips || []).map((entry) => entry.stop)]
        .filter((place) => hasCoordinates(place?.point))
        .map(({ point }) => distance(origin.lat, origin.lng, point.lat, point.lng))) }))
      .filter(({ meters }) => meters <= 3000)
      .sort((a, b) => a.meters - b.meters)
      .map(({ stop, meters }) => ({ ...stop, distance: Math.round(meters) }));
  }

  function nearbyMessage(stops, origin) {
    if (!origin) return "지도 위치를 확인할 수 없어요.";
    if (!stops.some((stop) => !stop.is_destination && hasCoordinates(stop.point))) return "이 방향은 시간표에서 정류장을 찾을 수 있어요.";
    return "이 위치에서 3km 안에 좌표가 있는 정류장이 없어요.";
  }

  const routeHelp = "점선은 좌표가 있는 이웃 정류장을 운행 순서대로 이어요. 중간 정류장의 위치가 비어 있으면 선이 끊겨요.";

  function search(stops, query) {
    const term = normalize(query);
    return term ? stops.filter((stop) => normalize(stop.name).includes(term)
      || (stop.trips || []).some((entry) => normalize(entry.stop?.name).includes(term) || normalize(entry.trip?.name).includes(term))) : [];
  }

  function initialDay() {
    return { mode: "평일", date: new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10) };
  }

  // Calendar dates resolve weekdays only. UVIS special days require explicit selection.
  function serviceView(schedule, workplace, choice) {
    if (workplace === CHEONAN) return joinedView(schedule, choice);
    const auto = choice.mode === "날짜 선택";
    const weekday = auto ? new Date(choice.date + "T00:00:00Z").getUTCDay() : null;
    const day = auto ? ["휴일", "월요일", "평일", "평일", "평일", "평일", "토요일"][weekday] : choice.mode;
    const heading = auto ? choice.date + " · 요일 기준 참고 · " : "";
    const notice = (text) => ({ routes: [], notice: heading + text, infoOnly: true });
    const saved = schedule.service_days?.[day]?.[workplace];
    if (day !== "평일" && Array.isArray(saved)) {
      const label = day === "패밀리데이" ? "패밀리데이(디데이)" : day;
      const routes = saved.filter((route) => route.workplace === workplace);
      if (!routes.length) return notice(`${workplace} ${label} · UVIS 조회 결과가 없습니다. 평일 시간표는 자동 적용하지 않습니다.`);
      const hint = day === "월요일" ? "월요일 탭에 표시된 회차만 포함합니다."
        : day === "패밀리데이" ? "지정일은 사업장 공지를 확인하세요."
        : auto && weekday === 0 ? "일요일은 휴일 탭을 기준으로 표시합니다." : "";
      return { routes: groupStopLocations({ routes }).routes, service_day: day, infoOnly: false,
        notice: heading + `${workplace} ${label} · ${routes.length}회차 ${hint}`.trim() };
    }
    if (day === "패밀리데이") {
      return notice("패밀리데이(디데이) 시간표 미확인 · 이 사업장의 지정일과 운행편을 UVIS BUS에서 확인하세요.");
    }
    if (day === "월요일" && workplace === "기흥") {
      return notice("기흥 월요일 탭 · 출근 강변·천호 06:00 출발, 07:30 도착 1회 확인. 평일 06:10편과의 대체 여부 및 퇴근·셔틀 운행은 UVIS BUS에서 확인하세요.");
    }
    if (workplace === "기흥" && (day === "토요일" || day === "휴일")) {
      return notice("기흥 " + day + " · 저장된 UVIS 조회 결과가 없습니다. 최신 운행 여부를 UVIS BUS에서 확인하세요.");
    }
    if (day !== "평일") {
      return notice((day || "선택일") + " 시간표 미확인 · 평일 시간표는 자동 적용하지 않습니다. UVIS BUS에서 확인하세요.");
    }
    const routes = schedule.routes.filter((trip) => {
      if (trip.workplace !== workplace) return false;
      const name = normalize(trip.name);
      if (trip.direction === "출근" && name.includes("휴일다음날만운행") && trip.departure === "09:10") return false;
      if (auto && workplace === "삼성전자 천안") {
        if (name.includes("[금요일/공휴일전날]") && weekday !== 5) return false;
        if (name.includes("[월~목") && weekday === 5) return false;
      }
      return !auto || weekday === 5 || !name.includes("금요일限");
    });
    if (workplace === "삼성전자 천안") {
      return { routes, infoOnly: false, notice: auto
        ? heading + "공휴일 전날은 평일 전체표의 노선별 운행 조건을 확인하세요."
        : "평일 전체표 · 월~목, 금요일 및 공휴일 전날 조건은 노선명에서 확인하세요." };
    }
    return { routes, infoOnly: false, notice: auto
      ? heading + "공휴일·패밀리데이는 직접 선택하세요."
      : workplace === "천안" ? "평일 기본표 · 금요일 한정편 포함, 휴일 다음 날 전용편 제외" : "평일 기본표" };
  }

  function joinedView(schedule, choice) {
    const members = CHEONAN_MEMBERS.filter((name) => schedule.routes.some((trip) => trip.workplace === name));
    if (members.length < 2) return serviceView(schedule, members[0] || CHEONAN_MEMBERS[0], choice);
    const views = members.map((name) => ({ name, view: serviceView(schedule, name, choice) }));
    const heading = choice.mode === "날짜 선택" ? choice.date + " · 요일 기준 참고 · " : "";
    const service_day = views.find(({ view }) => view.service_day)?.view.service_day;
    const routes = views.flatMap(({ view }) => view.routes);
    return {
      routes: service_day ? groupStopLocations({ routes }).routes : routes, // Weekday stops are grouped already.
      ...(service_day ? { service_day } : {}),
      infoOnly: views.every(({ view }) => view.infoOnly),
      notice: heading + views.map(({ name, view }) =>
        `${workplaceLabel(name)}: ${view.notice.replace(heading, "").replace(name + " ", "")}`).join(" / "),
    };
  }

  function serviceControl(choice, view, change) {
    const box = document.createElement("div");
    box.className = "shuttle-service-day";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "운행일");
    for (const name of ["평일", "날짜 선택", "월요일", "토요일", "휴일", "패밀리데이", "휴일 다음 날 전용"]) {
      select.add(new Option(name === "패밀리데이" ? "패밀리데이(디데이)" : name, name));
    }
    select.value = choice.mode;
    select.onchange = () => change({ ...choice, mode: select.value });
    const label = document.createElement("label");
    label.append("운행일 ", select);
    box.append(label);
    if (choice.mode === "날짜 선택") {
      const date = document.createElement("input");
      date.type = "date";
      date.setAttribute("aria-label", "조회 날짜");
      date.value = choice.date;
      date.onchange = () => {
        if (date.value) change({ ...choice, date: date.value });
        else date.value = choice.date;
      };
      box.append(date);
    }
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    message.textContent = view.notice;
    box.append(message);
    if (view.infoOnly) {
      const back = document.createElement("button");
      back.type = "button";
      back.textContent = "평일 기본표 보기";
      back.onclick = () => change({ ...choice, mode: "평일" });
      box.append(back);
    }
    return box;
  }

  function serviceDayNotice(workplace, schedule) {
    const notice = schedule?.service_day_notices?.[workplace];
    if (typeof notice === "string" && notice.trim()) return notice;
    return "운행: 평일 기준";
  }

  function bindSheetSwipe(handle, panel, settle) {
    let gesture;
    let ignoreClick = false;

    handle.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      ignoreClick = false;
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
      handle.setPointerCapture(event.pointerId);
    });

    handle.addEventListener("pointermove", (event) => {
      if (gesture?.id !== event.pointerId) return;
      const dy = event.clientY - gesture.y;
      if (!gesture.dragging) {
        const dx = event.clientX - gesture.x;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        ignoreClick = true;
        if (Math.abs(dx) > Math.abs(dy)) { gesture = null; return; }
        gesture.dragging = true;
        panel.classList.add("sheet-dragging");
      }
      panel.style.setProperty("--sheet-drag-y", `${dy}px`);
    });

    function finish(event) {
      if (gesture?.id !== event.pointerId) return;
      const dy = event.clientY - gesture.y;
      const vertical = Math.abs(dy) >= Math.abs(event.clientX - gesture.x);
      const swipe = event.type === "pointerup" && (gesture.dragging || vertical) && Math.abs(dy) >= 36;
      gesture = null;
      panel.classList.remove("sheet-dragging");
      panel.style.removeProperty("--sheet-drag-y");
      if (swipe) {
        ignoreClick = true;
        settle(dy > 0 ? "down" : "up");
      }
    }

    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(type, finish);
    handle.addEventListener("click", (event) => {
      if (!ignoreClick || event.detail === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  function routeCatalog(routes, workplace, { range, direction: onlyDirection, initialDirection, workType = "ALL", favorite } = {}) {
    const members = workplaceMembers(workplace);
    const site = members.length > 1 ? workplaceLabel(workplace) : workplace;
    const trips = routes.filter((trip) => members.includes(trip.workplace) && (!onlyDirection || trip.direction === onlyDirection)
      && matchesWorkType(trip, workType)
      && (!range || (trip.direction === "출근" ? trip.stops.some((stop) => matchesStopTime(stop, range, trip))
        : matchesStopTime(null, range, trip))));
    if (!trips.length) return null;
    trips.sort((a, b) => a.departure.localeCompare(b.departure) || a.name.localeCompare(b.name, "ko"));
    const node = (tag, label) => {
      const element = document.createElement(tag);
      if (typeof label === "string" && /\d\d:\d\d/.test(label)) {
        for (const part of label.split(/(\d\d:\d\d)/)) {
          if (!/^\d\d:\d\d$/.test(part)) { element.append(part); continue; }
          const clock = document.createElement("time");
          clock.style.whiteSpace = "nowrap";
          clock.textContent = part;
          element.append(clock);
        }
      } else if (label) element.textContent = label;
      return element;
    };
    const catalog = node("details");
    catalog.className = "shuttle-route-catalog";
    const scope = onlyDirection || "전체";
    const serviceDay = trips[0].service_day || "평일";
    const summary = node("summary", `${site} ${range ? "시간대에 맞는 노선" : `${serviceDay} ${scope} 노선`} · ${trips.length}회차`);
    const controls = node("div");
    const direction = node("select");
    direction.setAttribute("aria-label", "운행 구분");
    for (const type of ["전체", "출근", "퇴근", "셔틀"]) {
      const count = type === "전체" ? trips.length : trips.filter((trip) => trip.direction === type).length;
      direction.add(new Option(`${type} · ${count}`, type));
    }
    const query = node("input");
    query.type = "search";
    query.placeholder = "노선·정류장 이름 검색";
    query.setAttribute("aria-label", query.placeholder);
    controls.append(direction, query);
    const list = node("div");
    const count = node("p");
    count.setAttribute("role", "status");
    const update = () => {
      const term = normalize(query.value);
      const matches = trips.filter((trip) => (direction.value === "전체" || trip.direction === direction.value)
        && ([trip.name, range ? "" : trip.uvis_card?.stop_summary].some((part) => normalize(part).includes(term))
          || trip.stops.some((stop) => matchesStopTime(stop, range, trip) && normalize(stop.name).includes(term))));
      count.textContent = `검색 결과 ${matches.length}회차`;
      summary.textContent = `${site} ${serviceDay} ${direction.value} · ${matches.length}회차`;
      list.replaceChildren(...matches.map((trip) => {
        const item = node("details");
        const end = trip.uvis_card?.end_time;
        item.append(node("summary", `${trip.departure}${end && trip.same_departure_variant ? " → " + end : ""} · ${trip.direction} · ${members.length > 1 ? workplaceLabel(trip.workplace) + " · " : ""}${trip.name}`),
          node("p", `UVIS 출발 ${trip.departure}${end ? ` · 종료 ${end}` : ""}`));
        if (favorite) item.append(favorite(trip));
        if (trip.campus_segment) item.append(node("p", "공동 운행편 · 천안사업장 이용 구간만 표시합니다."));
        if (trip.stops.length) {
          const stops = node("ol");
          const cheonan = trip.workplace === "삼성전자 천안";
          if (cheonan) {
            stops.className = "cheonan-line";
            stops.setAttribute("aria-label", "운행 순서");
            if (trip.time_status !== "scheduled") {
              item.append(node("p", "정류장별 시각은 UVIS BUS에서 확인하세요."));
            }
          }
          for (const stop of trip.stops.filter((stop) => matchesStopTime(stop, range, trip))) {
            const showTime = !cheonan || time(stop.boarding_time) || time(stop.eta);
            const row = node("li", showTime ? `${stop.name} · ${timeLabel(trip.direction, trip, stop)}` : stop.name);
            if (cheonan) row.dataset.order = stop.order;
            row.value = stop.order;
            if (trip.direction === "셔틀" && hasCoordinates(stop.point)) {
              const location = node("details");
              location.append(node("summary", locationLabel(stop, "정류장")),
                node("p", `위도 ${stop.point.lat.toFixed(6)} · 경도 ${stop.point.lng.toFixed(6)}`));
              row.append(location);
            }
            stops.append(row);
          }
          item.append(stops);
        } else {
          item.append(node("p", trip.uvis_card?.stop_summary || trip.name), node("p", "정류장별 예정시각 미확인"));
        }
        return item;
      }));
    };
    if (initialDirection && !onlyDirection) {
      direction.value = initialDirection;
      summary.textContent = `${site} ${serviceDay} ${initialDirection} · ${trips.filter(t => t.direction === initialDirection).length}회차`;
    }
    if (onlyDirection) direction.value = onlyDirection;
    direction.addEventListener("change", update);
    query.addEventListener("input", update);
    catalog.addEventListener("toggle", () => {
      if (catalog.open && !count.textContent) update();
    });
    catalog.append(summary, controls, count, list);
    return catalog;
  }

  const stopTime = (stop) => time(stop.boarding_time) || time(stop.eta);

  function matchesStopTime(stop, range, trip) {
    if (!range) return true;
    const scheduled = trip && trip.direction !== "출근" ? time(trip.departure)
      : stop && !stop.is_destination && stopTime(stop);
    if (!scheduled) return false;
    const { start, end } = range;
    return start <= end ? scheduled >= start && scheduled <= end : scheduled >= start || scheduled <= end;
  }

  function timeRangeControl(range, apply, direction) {
    const form = document.createElement("form");
    form.className = "shuttle-time-filter";
    const fields = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "출근은 정류장 승차 · 퇴근은 사업장 출발";
    fields.append(legend);
    const addField = (caption, input) => {
      const label = document.createElement("label");
      label.append(caption, input);
      fields.append(label);
      return input;
    };
    let directionPicker;
    if (direction !== undefined) {
      directionPicker = addField("운행 방향", document.createElement("select"));
      directionPicker.parentElement.className = "shuttle-time-direction";
      for (const [value, label] of [["", "전체"], ["출근", "출근"], ["퇴근", "퇴근"]]) {
        directionPicker.add(new Option(label, value));
      }
      directionPicker.value = direction;
    }
    const addTime = (caption, name) => {
      const group = document.createElement("div");
      group.className = "shuttle-time-boundary";
      const label = document.createElement("span");
      label.textContent = caption;
      const parts = document.createElement("div");
      parts.className = "shuttle-time-parts";
      const addPart = (unit, suffix, count) => {
        const select = document.createElement("select");
        select.name = `${name}-${unit}`;
        select.setAttribute("aria-label", `${caption} ${suffix}`);
        if (unit === "hour") select.add(new Option("시", ""));
        for (let index = 0; index < count; index++) {
          const value = String(index).padStart(2, "0");
          select.add(new Option(`${value}${suffix}`, value));
        }
        parts.append(select);
        return select;
      };
      const hour = addPart("hour", "시", 24);
      const minute = addPart("minute", "분", 60);
      [hour.value, minute.value] = range?.[name]?.split(":") ?? ["", "00"];
      group.append(label, parts);
      fields.append(group);
      return { hour, minute, value: () => hour.value && `${hour.value}:${minute.value}` };
    };
    const start = addTime("시작", "start");
    const end = addTime("종료", "end");
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "적용";
    const reset = document.createElement("button");
    reset.type = "button";
    reset.textContent = "전체 시간";
    reset.hidden = !range;
    const actions = document.createElement("div");
    actions.className = "shuttle-time-actions";
    actions.append(submit, reset);
    fields.append(actions);
    const status = document.createElement("p");
    status.className = "shuttle-time-status";
    status.setAttribute("role", "status");
    if (range) status.textContent = `${range.start}~${range.end} · 출근 승차 · 퇴근 및 셔틀 출발 기준`;
    form.append(fields, status);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const startTime = start.value(), endTime = end.value();
      const hasInput = startTime || endTime || start.minute.value !== "00" || end.minute.value !== "00";
      if (hasInput && !(startTime && endTime)) {
        status.textContent = "시작과 종료 시각을 모두 입력하세요.";
        (startTime ? end.hour : start.hour).focus();
        return;
      }
      apply(startTime && endTime ? { start: startTime, end: endTime } : null, directionPicker?.value);
    });
    reset.addEventListener("click", () => apply(null, directionPicker?.value));
    return form;
  }

  function itineraryLabel(stop) {
    const boarding = time(stop.boarding_time);
    const eta = time(stop.eta);
    if (boarding) return `${boarding} 탑승 · ${stop.name}`;
    return eta ? `${eta} · ${stop.name}` : stop.name;
  }

  function timeLabel(direction, trip, stop) {
    const boarding = time(stop.boarding_time);
    const eta = time(stop.eta);
    if (boarding) return `${boarding} ${direction === "퇴근" ? "사업장" : "기점"} 탑승 예정`;
    if (stop.is_destination && eta) return `${eta} 정류장표 도착 예정`;
    if (direction === "셔틀" && eta) return `${eta} 정류장 도착 예정`;
    if (eta) return `${eta} ${direction === "퇴근" ? "하차" : "승차"} 예정`;
    return direction === "퇴근" ? "하차 시각 미제공" : "정류장 도착시각 미확인";
  }

  function departureLabel(trip) {
    const end = time(trip.uvis_card?.end_time);
    const segment = trip.campus_segment ? " · 공동 운행편 중 천안 구간" : "";
    return `${trip.direction === "퇴근" ? "사업장" : "기점"} 출발 ${trip.departure}${end ? " · UVIS 노선표 종료 " + end : ""}${segment}`;
  }

  function departureOption(trip) {
    const end = time(trip.uvis_card?.end_time);
    return `${trip.departure}${end && trip.same_departure_variant ? " → " + end : ""} · ${trip.name}`;
  }

  const matchesWorkType = (trip, filter) => filter === "ALL" || trip.work_type === filter;
  const entryKey = ({ trip, stop }) => JSON.stringify([trip.id, stop.order ?? null]);

  function matchingEntries(station, filter, range) {
    return (station?.trips || []).filter(({ trip, stop }) => matchesWorkType(trip, filter) && matchesStopTime(stop, range, trip));
  }

  function filterStops(stations, filter, range) {
    return stations.flatMap((station) => {
      const trips = matchingEntries(station, filter, range);
      return trips.length ? [stationWithPoint({ ...station, trips })] : [];
    });
  }

  function orderedEntries(station, filter, range) {
    return matchingEntries(station, filter, range)
      .sort((a, b) => a.trip.departure.localeCompare(b.trip.departure) || a.stop.order - b.stop.order);
  }

  function chooseEntry(station, filter, recent, range) {
    const entries = orderedEntries(station, filter, range);
    return (recent && entries.find(({ trip, stop }) =>
      (recent.stopId === station.id || recent.stopId === stop.originalId)
      && trip.id === recent.tripId && (recent.stopOrder == null || stop.order === recent.stopOrder)))
      || entries[0] || null;
  }

  function preference(station, entry) {
    return { stopId: station.id, tripId: entry.trip.id, stopOrder: entry.stop.order ?? null };
  }

  function centerMap(camera, point) {
    if (!camera || !hasCoordinates(point)) return;
    const pixel = global.ShuttleEngine.cameraProjection(camera)(point);
    // Pass a pixel movement to the page, leaving timetable records in the isolated world.
    const x = Math.round(pixel.x - camera.x), y = Math.round(pixel.y - camera.y);
    if (x || y) global.dispatchEvent(new CustomEvent("samsung-shuttle-pan-map", {
      detail: JSON.stringify({ x, y }),
    }));
  }

  function routeGeometry(trip) {
    const stops = [...(trip?.stops || [])].sort((a, b) => a.order - b.order);
    const markers = new Map();
    const segments = [];
    const connectedOrders = new Set();
    for (let i = 0; i < stops.length; i++) {
      const stop = stops[i];
      if (!hasCoordinates(stop.point)) continue;
      if (!markers.has(stop.id)) markers.set(stop.id, { ...stop, orders: [] });
      if (Number.isInteger(stop.order)) markers.get(stop.id).orders.push(stop.order);
      const previous = stops[i - 1];
      if (previous && Number.isInteger(stop.order) && previous.order === stop.order - 1 && hasCoordinates(previous.point)) {
        segments.push([previous.point, stop.point]);
        connectedOrders.add(previous.order);
        connectedOrders.add(stop.order);
      }
    }
    return { markers, segments, connectedOrders };
  }

  function routeConnectionMessage(geometry, order) {
    if (!geometry.segments.length) return "이 회차는 연속된 정류장 좌표가 부족해 연결선을 표시할 수 없어요.";
    if (!geometry.connectedOrders.has(order)) return "이 정류장 주변의 좌표가 확인되지 않아 여기서 연결선이 끊겨요.";
    return "";
  }

  function drawRoute(canvas, segments, direction, project, width, height) {
    canvas.hidden = !segments.length || !project;
    if (canvas.hidden) return;
    const ratio = global.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.beginPath();
    for (const [from, to] of segments) {
      const a = project(from), b = project(to);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = direction === "퇴근" ? "#b8361b" : "#075c58";
    ctx.stroke();
  }

  function readCamera(detail) {
    try {
      const camera = JSON.parse(detail);
      const keys = ["lat", "lng", "zoom", "angle", "x", "y", "left", "top", "width", "height"];
      return camera && keys.every((key) => Number.isFinite(camera[key])) && hasCoordinates(camera)
        && camera.width > 0 && camera.height > 0 && camera.zoom >= 0 && camera.zoom <= 30 ? camera : null;
    } catch (_) {
      return null;
    }
  }

  function readPropertyOrigin(detail) {
    try {
      const point = JSON.parse(detail);
      if (!hasCoordinates(point)) return null;
      const name = typeof point.name === "string" ? point.name.trim().slice(0, 80) : "";
      return { lat: point.lat, lng: point.lng, title: name ? `${name} · 단지 기준` : "선택한 단지 기준" };
    } catch (_) {
      return null;
    }
  }

  let helperConfirmed = false; // User confirmation for this tab only.
  function uvisVerification(entry, serviceDay, manualOnly = false) {
    const { trip, stop } = entry;
    const day = trip.service_day || serviceDay || "";
    const guide = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "UVIS BUS에서 확인";
    const reference = document.createElement("p");
    reference.textContent = `${trip.workplace} · ${trip.direction} · ${day} · ${trip.name} · 기점 출발 ${time(trip.departure) || "미확인"} · ${stop.order}번 ${stop.name} · ${timeLabel(trip.direction, trip, stop)}`;
    const action = document.createElement("button");
    action.type = "button";
    action.textContent = "이 회차 대조하기";
    const device = document.createElement("select");
    device.setAttribute("aria-label", "UVIS 연결 기기");
    device.add(new Option("PC 에뮬레이터", "emulator"));
    device.add(new Option("USB 기기", "usb"));
    device.add(new Option("무선 ADB (5038)", "wifi"));
    const target = document.createElement("select");
    target.setAttribute("aria-label", "UVIS에서 열 화면");
    target.add(new Option("정류장 목록", "list"));
    target.add(new Option("정류장 지도", "map"));
    const history = document.createElement("p");
    const key = "uvis:" + JSON.stringify([day, trip.id, stop.order, stop.name, stopTime(stop)]);
    const summaryText = trip.uvis_card?.stop_summary || trip.stops.map(s => s.name).join(",");
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const manual = document.createElement("p");
    manual.textContent = "기기에서 직접 확인할 때는 UVIS BUS의 방향별 노선 검색에서 사업장·노선명으로 검색한 뒤, 기점 출발 시각이 같은 회차의 ‘노선보기 → 정류장목록’을 여세요.";
    const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (manualOnly || ios) {
      summary.textContent = "UVIS 대조 기준";
      guide.append(summary, reference, manual);
      if (ios) {
        const section = document.createElement("div");
        section.append(buttonForCopy(), guide, status);
        return section;
      }
      return guide;
    }
    const api = globalThis.chrome?.runtime ? globalThis.chrome : globalThis.browser;
    async function recentRecord(save) {
      try {
        const store = api?.storage?.local;
        if (save) {
          await store?.set?.({ [key]: history.textContent });
        } else {
          const data = await store?.get?.(key);
          if (!history.textContent) history.textContent = data?.[key] || "";
        }
      } catch (_) { /* History is optional. Keep the live comparison visible. */ }
    }
    if (!day || !time(trip.departure) || !Number.isInteger(stop.order) || stop.order < 1) {
      action.disabled = true;
      status.textContent = "이 회차의 날짜 구분, 출발 시각 또는 정류장 순번을 확인해 주세요.";
    }
    action.addEventListener("click", async (event) => {
      if (!event.isTrusted || action.disabled) return;
      action.disabled = device.disabled = target.disabled = true;
      status.textContent = "연결된 기기에서 UVIS BUS를 확인 중이에요.";
      let result;
      try {
        result = await api.runtime.sendMessage({ type: "shuttle-open-uvis", selection: {
          workplace: trip.workplace, direction: trip.direction, serviceDay: day,
          route: trip.name, departure: time(trip.departure), stop: stop.name,
          order: stop.order, summary: summaryText, segment: !!trip.campus_segment,
          device: device.value, map: target.value === "map",
        } });
      } catch (_) {
        result = { status: "bridgeUnavailable" };
      }
      status.textContent = uvisResultLabel(result, stopTime(stop), time(trip.departure));
      action.disabled = device.disabled = target.disabled = false;
      if (result?.status === "opened" && result.order) {
        history.textContent = "최근 조회 " + new Date().toLocaleString("ko-KR") + " · " + status.textContent;
        void recentRecord(true);
      }
    });
    const android = /Android/i.test(navigator.userAgent) || navigator.userAgentData?.platform === "Android"
      || (/^Linux arm/i.test(navigator.platform) && navigator.maxTouchPoints > 0);
    if (android) {
      const section = document.createElement("div");
      const launch = document.createElement("a");
      launch.href = "intent://open#Intent;scheme=samsungshuttle-uvis;package=local.samsungshuttle.uvislauncher;end";
      launch.className = "uvis-app-link";
      const company = {"삼성전자 천안":"삼성전자(온양/천안)", "천안":"삼성SDI(천안)", "기흥":"삼성SDI(기흥)"}[trip.workplace];
      section.append(buttonForCopy());
      if (company && !action.disabled && ["출근","퇴근"].includes(trip.direction)) {
        const auto = launch.cloneNode(false);
        const data = {company, direction:trip.direction, day, route:trip.name,
          departure:time(trip.departure), stop:stop.name, order:stop.order,
          segment:!!trip.campus_segment, summary:summaryText};
        auto.href = launch.href.replace("open#", "open?trip=" + encodeURIComponent(JSON.stringify(data)) + "#");
        auto.textContent = "UVIS 정류장 자동 이동";
        const tools = document.createElement("details");
        const heading = document.createElement("summary");
        heading.textContent = "UVIS 정류장 자동 이동 설정";
        const hint = document.createElement("p");
        hint.textContent = "삼성통근버스와 별도 Android 도우미가 필요합니다. 보안 경고가 나오면 설치와 사용을 중단하세요. 앱 목록에서 ‘UVIS BUS 실행 도우미’를 열어 연결 상태를 확인하세요.";
        const ready = document.createElement("button");
        ready.type = "button";
        ready.textContent = "도우미 연결됨을 확인했습니다";
        ready.onclick = () => {
          helperConfirmed = true;
          tools.open = false;
          ready.hidden = true;
          section.prepend(auto);
          auto.focus();
        };
        auto.addEventListener("click", () => {
          status.textContent = "앱이 열리지 않으면 도우미 설치 및 연결 상태를 다시 확인하세요.";
        });
        tools.append(heading, hint, ready);
        ready.hidden = helperConfirmed;
        if (helperConfirmed) section.append(auto);
        section.append(tools, status);
      } else {
        status.textContent = "이 회차는 자동 이동에 필요한 정보가 부족합니다.";
        section.append(status);
      }
      return section;
    }
    function buttonForCopy() {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = "노선명 복사";
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(trip.name);
          status.textContent = "노선명을 복사했어요. UVIS 노선 검색에 붙여넣으세요.";
        } catch (_) { status.textContent = trip.name; }
        guide.open = true;
      };
      return copy;
    }
    void recentRecord(false);
    guide.append(summary, reference, device, target, action, status, history, buttonForCopy(), manual);
    return guide;
  }

  function uvisResultLabel(result, localTime, departure) {
    if (result?.status === "opened") {
      if (!result.order) return "기존 연결 도구를 업데이트한 뒤 다시 확인하세요.";
      const shown = time(result.appTime);
      const map = result.mapOpened === false ? " · 지도 전환 미확인" :
        result.mapOpened === true ? " · 지도 전환 감지, 핀 위치는 직접 확인하세요" : "";
      const label = "노선·회차·정류장 일치 · UVIS " + result.order + "번";
      if (!shown || !localTime || !result.timeVerified || (result.order > 1 && shown === departure))
        return label + " · 시각 대조 보류" + (shown ? " (화면 표시 " + shown + ")" : "") + map;
      return label + (shown === localTime ? " · 시각 일치 " + shown :
        " · 시각 다름 (헬퍼 " + localTime + " / UVIS " + shown + ")") + map;
    }
    return ({
      routeChanged: "정류장 순서 또는 노선 정보가 달라요. UVIS에서 직접 확인하세요.",
      dayUnavailable: "운행일과 방향을 확인하지 못했어요.",
      bridgeUnavailable: "Windows Chrome 또는 Edge에 UVIS 연결 도구를 등록한 뒤 기기를 연결해 주세요. 아래 기준으로 앱에서 직접 확인할 수도 있어요.",
      noDevice: "선택한 종류의 기기 한 대를 연결하고 화면 잠금을 해제해 주세요.",
      loginRequired: "기기의 UVIS BUS에서 로그인이 필요해요. 직접 로그인한 뒤 다시 눌러 주세요.",
      routeNotFound: "선택한 노선·기점 출발 시각과 일치하는 회차를 찾지 못했어요. 기기의 검색 결과를 확인해 주세요.",
      ambiguousRoute: "같은 노선과 출발 시각의 회차가 여러 개예요. 기기에서 확인할 회차를 선택해 주세요.",
      stopNotFound: "회차의 정류장목록을 열었어요. 이름과 순번이 일치하는 행을 확인하지 못했으니 목록을 직접 대조해 주세요.",
      busy: "다른 UVIS 확인이 진행 중이에요.",
    })[result?.status] || "UVIS에서 현재 화면을 확인하고 아래 기준으로 해당 회차를 찾아 주세요.";
  }

  const workplaceLabel = name => name === CHEONAN ? "천안 (삼성SDI·삼성전자)"
    : ["기흥", "천안"].includes(name) ? `삼성SDI ${name}` : name;
  const model = { workplaceLabel, workplaceMembers, searchWorkplaces, searchWorkplace, stopKey, timetableOnly, timetableNotice, initialDay, serviceView, serviceControl, scheduleFor, stopsFor, nearby, nearbyMessage, routeHelp, search, serviceDayNotice, bindSheetSwipe,
    timeLabel, departureLabel, departureOption, orderedEntries,
    matchesWorkType, entryKey, chooseEntry, preference, centerMap, itineraryLabel, stopTime,
    matchesStopTime, filterStops, timeRangeControl,
    routeCatalog, routeGeometry, routeConnectionMessage, drawRoute, readCamera, readPropertyOrigin, time,
    hasCoordinates, locationLabel, hasDifferentRepresentative, recommendationScope, uvisVerification, uvisResultLabel };
  if (typeof module === "object" && module.exports) module.exports = model;
  else global.ShuttleMobileModel = model;
})(globalThis);
