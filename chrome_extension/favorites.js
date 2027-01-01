/* Favorite stops, routes and places. Kept in this browser only, never sent anywhere. */
(function (global) {
  const KEY = "shuttleFavorites";
  const LIMIT = 30;
  const SAME_STOP_M = 500; // Farther apart, an equal stop name is another place.
  const SAME_PLACE_M = 20;
  const model = global.ShuttleMobileModel || (typeof require === "function" ? require("./mobile_model.js") : null);
  const squeeze = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const meters = (a, b) => global.ShuttleEngine.haversineM(a.lat, a.lng, b.lat, b.lng);
  const [JOINED] = model.searchWorkplaces(["천안", "삼성전자 천안"]);
  const siteOf = (workplace) => model.searchWorkplace(workplace, [JOINED]);
  const pointOf = (point) => model.hasCoordinates(point) ? { lat: point.lat, lng: point.lng } : null;

  const stopItem = (station) => ({ kind: "stop", name: station.name, direction: station.direction,
    workplace: station.trips[0].trip.workplace, point: pointOf(station.point) });
  const routeItem = (trip, stop) => ({ kind: "route", name: trip.name, direction: trip.direction,
    workplace: trip.workplace, departure: trip.departure,
    ...(stop ? { stop: { name: stop.name, point: pointOf(stop.point) } } : {}) });
  const placeItem = (name, point) => ({ kind: "place", name: squeeze(name).slice(0, 40), point: pointOf(point) });

  function clean(value) {
    return (Array.isArray(value) ? value : []).filter((item) => item && typeof item.name === "string" && item.name.trim()
      && (item.kind === "place" ? model.hasCoordinates(item.point)
        : ["stop", "route"].includes(item.kind) && typeof item.direction === "string" && typeof item.workplace === "string"))
      .slice(0, LIMIT);
  }

  const near = (a, b, limit) => !model.hasCoordinates(a) || !model.hasCoordinates(b) || meters(a, b) <= limit;
  // Stop ids change between timetables and service days, so a stop is known by its name and place.
  const sameStop = (a, b) => model.stopKey(a.name) === model.stopKey(b.name) && near(a.point, b.point, SAME_STOP_M);
  function same(a, b) {
    if (a.kind !== b.kind) return false;
    if (a.kind === "place") return meters(a.point, b.point) <= SAME_PLACE_M;
    if (a.direction !== b.direction) return false;
    return a.kind === "route" ? a.workplace === b.workplace && squeeze(a.name) === squeeze(b.name)
      : siteOf(a.workplace) === siteOf(b.workplace) && sameStop(a, b);
  }

  // Every change starts from what is stored, so another tab's favorites are never overwritten.
  function createStore(area) {
    let items = [];
    let queue = Promise.resolve();
    const listeners = [];
    async function bounded(request) {
      let timer;
      try {
        return await Promise.race([request, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), 1200);
        })]);
      } finally { clearTimeout(timer); }
    }
    async function read() {
      const stored = await bounded(area.get([KEY]));
      if (!stored) throw new Error("unavailable");
      return clean(stored[KEY]);
    }
    function accept(value) {
      items = clean(value);
      for (const listener of listeners) listener();
    }
    function change(edit) {
      const job = queue.then(async () => {
        const next = edit(await read());
        await bounded(area.set({ [KEY]: next }));
        accept(next);
      });
      queue = job.catch(() => {});
      return job;
    }
    return {
      get items() { return items; },
      has: (item) => items.some((saved) => same(saved, item)),
      load: () => read().then(accept).catch(() => {}),
      accept,
      subscribe: (listener) => { listeners.push(listener); },
      add: (item, index) => change((current) => {
        const at = current.findIndex((saved) => same(saved, item));
        if (at >= 0) return current.map((saved, i) => i === at ? item : saved);
        if (current.length >= LIMIT) throw new Error("limit");
        const next = [...current];
        next.splice(index ?? next.length, 0, item);
        return next;
      }),
      remove: (item) => change((current) => current.filter((saved) => !same(saved, item))),
    };
  }

  function webArea() {
    return {
      get: async () => ({ [KEY]: JSON.parse(localStorage.getItem(KEY) || "[]") }),
      set: async (values) => localStorage.setItem(KEY, JSON.stringify(values[KEY])),
    };
  }

  // Finds saved items in the timetable of the chosen service day.
  function createLookup(schedule, day, workplaces) {
    const views = new Map();
    function view(item) {
      const workplace = model.searchWorkplace(item.workplace, workplaces);
      if (!workplaces.includes(workplace)) return null;
      if (!views.has(workplace)) {
        views.set(workplace, { workplace, routes: model.serviceView(schedule, workplace, day).routes, stations: {} });
      }
      return views.get(workplace);
    }
    function stations(found, direction) {
      return found.stations[direction] ??= model.stopsFor(found.routes, found.workplace, direction);
    }
    function locate(found, item) {
      const gap = (station) => model.hasCoordinates(station.point) && model.hasCoordinates(item.point)
        ? meters(station.point, item.point) : Infinity;
      return stations(found, item.direction).filter((station) => sameStop(station, item))
        .sort((a, b) => (gap(a) === gap(b) ? 0 : gap(a) - gap(b)))[0];
    }
    return function find(item) {
      const found = item.kind !== "place" && view(item);
      if (!found) return null;
      const { workplace } = found;
      if (item.kind === "stop") {
        const station = locate(found, item);
        return station ? { workplace, station } : null;
      }
      const runs = found.routes.filter((trip) => trip.workplace === item.workplace && trip.direction === item.direction
        && squeeze(trip.name) === squeeze(item.name)).sort((a, b) => a.departure.localeCompare(b.departure));
      if (!runs.length) return null;
      const stationOf = (stop) => stations(found, item.direction).find(({ id }) => id === stop.id);
      const station = item.stop && locate(found, { ...item.stop, direction: item.direction });
      const entries = station ? station.trips.filter(({ trip }) => runs.includes(trip)) : [];
      const entry = entries.find(({ trip }) => trip.departure === item.departure)
        || entries.sort((a, b) => a.trip.departure.localeCompare(b.trip.departure))[0];
      return { workplace, runs, stationOf, ...(entry ? { station, entry } : {}) };
    };
  }

  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const button = (label, action, className) => {
    const element = node("button", label, className);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  };
  const statusLine = () => {
    const line = node("p", "", "shuttle-favorite-status");
    line.setAttribute("role", "status");
    return line;
  };
  const failure = (error) => error?.message === "limit"
    ? `즐겨찾기는 ${LIMIT}개까지 저장할 수 있어요. 쓰지 않는 항목을 지워 주세요.`
    : "즐겨찾기를 저장하지 못했어요. 페이지를 새로고침한 뒤 다시 눌러 주세요.";

  const starred = new WeakMap();
  function paintStar(star) {
    const { store, item, label } = starred.get(star);
    const on = store.has(item);
    star.textContent = `${on ? "★" : "☆"} ${label} ${on ? "저장됨" : "저장"}`;
    star.setAttribute("aria-pressed", String(on));
    star.setAttribute("aria-label", `${label} 즐겨찾기`);
  }
  const syncStars = (root) => root.querySelectorAll(".shuttle-favorite-star").forEach(paintStar);

  function stars(store, choices) {
    const box = node("div", null, "shuttle-favorite-actions");
    const status = statusLine();
    for (const { item, label } of choices) {
      const star = button("", async () => {
        star.disabled = true;
        status.textContent = "";
        try { await (store.has(item) ? store.remove(item) : store.add(item)); }
        catch (error) { status.textContent = failure(error); }
        star.disabled = false;
        paintStar(star);
        star.focus({ preventScroll: true });
      }, "shuttle-favorite-star");
      starred.set(star, { store, item, label });
      paintStar(star);
      box.append(star);
    }
    box.append(status);
    return box;
  }

  // Suggests "<closest stop> 인근" so a spot beside a stop needs no typing.
  function placeSaver(store, currentPoint) {
    const box = node("div", null, "shuttle-favorite-place");
    const status = statusLine();
    const start = button("☆ 이 위치 즐겨찾기", () => {
      const point = currentPoint();
      if (!model.hasCoordinates(point)) { status.textContent = "지도 위치를 확인할 수 없어요."; return; }
      status.textContent = "";
      const form = node("form");
      const input = node("input");
      input.type = "text";
      input.maxLength = 40;
      input.value = point.name || "";
      input.setAttribute("aria-label", "즐겨찾기 위치 이름");
      input.autocomplete = "off";
      const close = (message) => {
        status.textContent = message;
        form.replaceWith(start);
        start.focus({ preventScroll: true });
      };
      form.append(input, node("button", "저장"), button("취소", () => close("")));
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const item = placeItem(input.value, point);
        if (!item.name) { status.textContent = "위치 이름을 입력하세요."; input.focus(); return; }
        try { await store.add(item); close(`‘${item.name}’ 위치를 저장했어요.`); }
        catch (error) { status.textContent = failure(error); }
      });
      start.replaceWith(form);
      input.focus({ preventScroll: true });
      input.select();
    });
    box.append(start, status);
    return box;
  }

  function nearbyName(point, stations, fallback) {
    const [closest] = model.nearby(stations, point, global.ShuttleEngine.haversineM);
    return closest ? `${closest.name.slice(0, 37)} 인근` : fallback;
  }

  // onOpen({workplace, direction, station, entry}) and onPlace({name, point, workplace, direction}).
  function mount({ store, lookup, open, onOpen, onPlace }) {
    const box = node("details", null, "shuttle-favorites");
    const summary = node("summary");
    const list = node("ul");
    const status = statusLine();
    const undo = button("되돌리기", async () => {
      try {
        await store.add(removed.item, removed.index);
        removed = null;
        status.textContent = "되돌렸어요.";
      } catch (error) { status.textContent = failure(error); }
      update();
      summary.focus({ preventScroll: true });
    });
    let removed = null;
    const expanded = new Set();
    box.open = Boolean(open);
    box.append(summary, list, status, undo);

    function runList(item, found) {
      const runs = node("div", null, "shuttle-favorite-runs");
      for (const trip of found.runs) {
        const run = node("details");
        run.open = found.runs.length === 1;
        const stops = node("ol");
        for (const stop of trip.stops) {
          const row = node("li");
          row.value = stop.order;
          const station = ["출근", "퇴근"].includes(trip.direction) && found.stationOf(stop);
          if (station) row.append(button(model.itineraryLabel(stop), () =>
            onOpen({ workplace: found.workplace, direction: trip.direction, station, entry: { trip, stop } })));
          else row.textContent = model.itineraryLabel(stop);
          stops.append(row);
        }
        run.append(node("summary", model.departureOption(trip)), stops);
        runs.append(run);
      }
      return runs;
    }

    function row(item, index, find) {
      const line = node("li");
      const found = item.kind === "place" ? {} : find(item);
      const key = JSON.stringify([item.kind, item.workplace, item.direction, item.name]);
      const site = item.kind === "place" ? "" : model.workplaceLabel(item.kind === "stop" ? found?.workplace || item.workplace : item.workplace);
      const caption = item.kind === "place" ? "위치 · 가까운 정류장 보기"
        : !found ? `${item.direction} · ${site} · 선택한 운행일 시간표에 없어요.`
        : item.kind === "stop" ? `정류장 · ${item.direction} · ${site} · ${found.station.trips.length}회차`
        : found.entry ? `노선 · ${model.timeLabel(item.direction, found.entry.trip, found.entry.stop)} · ${found.station.name}`
        : `노선 · ${item.direction} · ${site} · ${found.runs.length}회차`;
      const main = button("", () => {
        if (item.kind === "place") onPlace({ name: item.name, point: item.point });
        else if (found.station) onOpen({ workplace: found.workplace, direction: item.direction, station: found.station, entry: found.entry });
        else {
          if (!expanded.delete(key)) expanded.add(key);
          update();
          list.querySelectorAll(".shuttle-favorite-open")[index]?.focus({ preventScroll: true });
        }
      }, "shuttle-favorite-open");
      main.append(node("strong", item.name), node("span", caption));
      main.disabled = !found;
      if (found && item.kind === "route" && !found.entry) main.setAttribute("aria-expanded", String(expanded.has(key)));
      line.append(main);
      const point = item.kind === "stop" && (found?.station.point || item.point);
      if (point && found) {
        const around = button("주변", () => onPlace({ name: `${item.name} 인근`, point,
          workplace: found.workplace, direction: item.direction }));
        around.setAttribute("aria-label", `${item.name} 주변 정류장 보기`);
        line.append(around);
      }
      const drop = button("삭제", async () => {
        try {
          await store.remove(item);
          removed = { item, index };
          status.textContent = `‘${item.name}’ 즐겨찾기를 지웠어요.`;
        } catch (error) { status.textContent = failure(error); }
        update();
        if (removed) undo.focus({ preventScroll: true });
      });
      drop.setAttribute("aria-label", `${item.name} 즐겨찾기 삭제`);
      line.append(drop);
      if (found?.runs && !found.entry && expanded.has(key)) line.append(runList(item, found));
      return line;
    }

    function update() {
      const { items } = store;
      if (removed && store.has(removed.item)) removed = null;
      box.hidden = !items.length && !removed;
      undo.hidden = !removed;
      summary.textContent = `★ 즐겨찾기 ${items.length}`;
      if (box.hidden || !box.open) { list.replaceChildren(); return; }
      const find = lookup();
      list.replaceChildren(...items.map((item, index) => row(item, index, find)));
    }
    box.addEventListener("toggle", update);
    update();
    return { box, update };
  }

  const favorites = { KEY, LIMIT, stopItem, routeItem, placeItem, clean, same, createStore, webArea, createLookup,
    stars, syncStars, placeSaver, nearbyName, mount };
  if (typeof module === "object" && module.exports) module.exports = favorites;
  else global.ShuttleFavorites = favorites;
})(globalThis);
