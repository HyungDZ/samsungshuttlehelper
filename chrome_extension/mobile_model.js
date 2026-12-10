/* Shared timetable and map helpers for both extension overlays. */
(function (global) {
  const normalize = (value) => String(value || "").toLowerCase().replace(/\s/g, "");
  const time = (value) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "";
  const hasCoordinates = (point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lng)
    && Math.abs(point.lat) < 85 && Math.abs(point.lng) <= 180;

  function locationLabel(stop, action) {
    if (!hasCoordinates(stop.point)) return `${action} 위치 미확인`;
    if (stop.point_accuracy === "roadside_verified" && typeof stop.point_evidence === "string"
        && stop.point_evidence.trim()) return "도로변 위치 확인됨";
    if (stop.point_accuracy === "route_map_estimate") return "지도 기준 추정 위치";
    return "좌표 출처 미확인";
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
    return { service_day: "평일", service_day_notices, routes };
  }

  function groupStopLocations(schedule) {
    const groups = new Map();
    const ids = new Map();
    const scope = (trip, stop) => JSON.stringify([trip.workplace, trip.direction, stop.id]);
    for (const trip of schedule.routes) {
      for (const stop of trip.stops) {
        const name = normalize(stop.name);
        if (!hasCoordinates(stop.point) || stop.is_destination || /^(회사|천안캠퍼스|천안사업장|기흥사업장|기흥sdi|삼성sdi(\((천안|기흥)\))?)$/.test(name)) continue;
        const id = scope(trip, stop);
        if (ids.has(id)) continue;
        const key = JSON.stringify([trip.workplace, trip.direction, name]);
        if (!groups.has(key)) groups.set(key, []);
        const locations = groups.get(key);
        const { lat, lng } = stop.point;
        // Route-scoped UVIS estimates can differ by a few metres for the same stop.
        const same = locations.find((other) => global.ShuttleEngine.haversineM(lat, lng, other.point.lat, other.point.lng) <= 15);
        if (!same) locations.push(stop);
        ids.set(id, (same || stop).id);
      }
    }
    return { ...schedule, routes: schedule.routes.map((trip) => ({
      ...trip, stops: trip.stops.map((stop) => {
        const id = ids.get(scope(trip, stop));
        return id && id !== stop.id ? { ...stop, id, originalId: stop.id } : stop;
      }),
    })) };
  }

  function stopsFor(routes, workplace, direction) {
    const stops = new Map();
    for (const trip of routes) {
      if (trip.workplace !== workplace || trip.direction !== direction) continue;
      for (const stop of trip.stops) {
        if (!stops.has(stop.id)) stops.set(stop.id, { ...stop, workplace, direction, trips: [] });
        const station = stops.get(stop.id);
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
    return stops.filter((stop) => !stop.is_destination && hasCoordinates(stop.point)).map((stop) => ({
      ...stop, distance: Math.round(distance(origin.lat, origin.lng, stop.point.lat, stop.point.lng)),
    })).filter((stop) => stop.distance <= 3000).sort((a, b) => a.distance - b.distance);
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
      || (stop.trips || []).some(({ trip }) => normalize(trip?.name).includes(term))) : [];
  }

  function serviceDayNotice(workplace, schedule) {
    const notice = schedule?.service_day_notices?.[workplace];
    if (typeof notice === "string" && notice.trim()) return notice;
    return "운행: 평일 기준";
  }

  function routeCatalog(routes, workplace, { range, direction: onlyDirection, workType = "ALL" } = {}) {
    const trips = routes.filter((trip) => trip.workplace === workplace && (!onlyDirection || trip.direction === onlyDirection)
      && (range ? matchesWorkType(trip, workType) && trip.stops.some((stop) => matchesStopTime(stop, range)) : trip.uvis_card));
    if (!trips.length) return null;
    trips.sort((a, b) => a.departure.localeCompare(b.departure) || a.name.localeCompare(b.name, "ko"));
    const node = (tag, label) => {
      const element = document.createElement(tag);
      if (label) element.textContent = label;
      return element;
    };
    const catalog = node("details");
    catalog.className = "shuttle-route-catalog";
    const scope = onlyDirection || "전체";
    const summary = node("summary", `${workplace} ${range ? "시간대에 맞는 노선" : `평일 ${scope} 노선`} · ${trips.length}회차`);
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
          || trip.stops.some((stop) => matchesStopTime(stop, range) && normalize(stop.name).includes(term))));
      count.textContent = `검색 결과 ${matches.length}회차`;
      list.replaceChildren(...matches.map((trip) => {
        const item = node("details");
        const end = trip.uvis_card?.end_time;
        item.append(node("summary", `${trip.departure} · ${trip.direction} · ${trip.name}`),
          node("p", `UVIS 출발 ${trip.departure}${end ? ` · 종료 ${end}` : ""}`));
        if (trip.stops.length) {
          const stops = node("ol");
          for (const stop of trip.stops.filter((stop) => matchesStopTime(stop, range))) {
            const row = node("li", `${stop.name} · ${timeLabel(trip.direction, trip, stop)}`);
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
          item.append(node("p", trip.uvis_card.stop_summary), node("p", "정류장별 예정시각 미확인"));
        }
        return item;
      }));
    };
    direction.addEventListener("change", update);
    query.addEventListener("input", update);
    catalog.addEventListener("toggle", () => {
      if (catalog.open && !count.textContent) update();
    });
    catalog.append(summary, controls, count, list);
    return catalog;
  }

  const stopTime = (stop) => time(stop.boarding_time) || time(stop.eta);

  function matchesStopTime(stop, range) {
    if (!range) return true;
    const scheduled = stopTime(stop);
    if (!scheduled) return false;
    const { start, end } = range;
    return start <= end ? scheduled >= start && scheduled <= end : scheduled >= start || scheduled <= end;
  }

  function timeRangeControl(range, apply, direction) {
    const form = document.createElement("form");
    form.className = "shuttle-time-filter";
    const fields = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "정류장 통과 시간";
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
    if (range) status.textContent = `${range.start}~${range.end} · 예정시각이 확인된 회차만 표시`;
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
    if (stop.is_destination && eta) return `${eta} 사업장 도착 예정`;
    if (direction === "셔틀" && eta) return `${eta} 정류장 도착 예정`;
    return eta ? `${eta} ${direction === "퇴근" ? "하차" : "승차"} 예정` : "정류장 도착시각 미확인";
  }

  function departureLabel(trip) {
    return `${trip.direction === "퇴근" ? "사업장" : "기점"} 출발 ${trip.departure}`;
  }

  function departureOption(trip) {
    return `${trip.departure} · ${trip.name}`;
  }

  const matchesWorkType = (trip, filter) => filter === "ALL" || trip.work_type === filter;
  const entryKey = ({ trip, stop }) => JSON.stringify([trip.id, stop.order ?? null]);

  function matchingEntries(station, filter, range) {
    return (station?.trips || []).filter(({ trip, stop }) => matchesWorkType(trip, filter) && matchesStopTime(stop, range));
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
    ctx.strokeStyle = direction === "퇴근" ? "#dc2626" : "#1d4ed8";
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

  const model = { scheduleFor, stopsFor, nearby, nearbyMessage, routeHelp, search, serviceDayNotice, timeLabel, departureLabel, departureOption, orderedEntries,
    matchesWorkType, entryKey, chooseEntry, preference, centerMap, itineraryLabel, stopTime,
    matchesStopTime, filterStops, timeRangeControl,
    routeCatalog, routeGeometry, routeConnectionMessage, drawRoute, readCamera, readPropertyOrigin, time,
    hasCoordinates, locationLabel };
  if (typeof module === "object" && module.exports) module.exports = model;
  else global.ShuttleMobileModel = model;
})(globalThis);
