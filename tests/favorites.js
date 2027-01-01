/* Favorites storage and timetable matching. Synthetic data only. */
const assert = require("node:assert/strict");
require("../chrome_extension/shuttle_engine.js");
const model = require("../chrome_extension/mobile_model.js");
const favorites = require("../chrome_extension/favorites.js");

const at = (lat, lng) => ({ lat, lng });
const trip = (id, workplace, direction, departure, name, stops) =>
  ({ id, workplace, direction, departure, name, work_type: "일반_시내", stops });
const stop = (id, name, order, eta, point = null) => ({ id, name, order, eta, point });
const home = at(37.24, 127.05);
const routes = [
  trip("a", "천안", "출근", "06:50", "1호", [stop("s1", "가역(천안)", 1, "07:00", home)]),
  trip("b", "천안", "출근", "07:20", "1호", [stop("s1", "가역(천안)", 1, "07:30", home)]),
  trip("c", "삼성전자 천안", "출근", "07:00", "2호", [stop("s9", "가역", 1, "07:10", at(37.2405, 127.05))]),
  trip("d", "천안", "출근", "08:00", "3호", [stop("far", "가역", 1, "08:10", at(37.3, 127.05))]),
  trip("e", "천안", "셔틀", "09:00", "순환", [stop("z", "정문", 1, "09:00")]),
];
const saturday = [trip("sat", "천안", "출근", "09:00", "1호", [stop("other-id", "가역", 1, "09:10", home)])];
const schedule = model.scheduleFor({ mobile_commute: { routes, service_days: { 토요일: { 천안: saturday } } } });
const day = { mode: "평일", date: "2027-01-04" };
const places = ["천안 통합", "기흥"];
const find = favorites.createLookup(schedule, day, places);
const stations = model.stopsFor(schedule.routes, "천안 통합", "출근");
const main = stations.find((station) => station.trips.length === 3);
const far = stations.find((station) => station !== main);

const saved = favorites.stopItem(main);
assert.equal(find(saved).station.id, main.id);
assert.equal(find(favorites.stopItem(far)).station.id, far.id, "an equal name far away is another stop");
assert(!favorites.same(saved, favorites.stopItem(far)));
assert.equal(find({ ...saved, workplace: "삼성전자 천안" }).station.id, main.id, "both companies share the stop");
assert.equal(find({ ...saved, workplace: "기흥" }), null);
assert.equal(find({ ...saved, name: "없는역" }), null);
const weekend = favorites.createLookup(schedule, { ...day, mode: "토요일" }, places);
assert.equal(weekend(saved).station.trips[0].trip.id, "sat", "stop ids differ between service days");

const second = favorites.routeItem(schedule.routes[1], schedule.routes[1].stops[0]);
assert.equal(find(second).entry.trip.id, "b", "the saved departure is reopened");
assert.equal(find({ ...second, departure: "05:00" }).entry.trip.id, "a", "a vanished departure falls back to the first");
assert.equal(weekend(favorites.routeItem(routes[3])), null);
const loop = find(favorites.routeItem(schedule.routes[4]));
assert.deepEqual(loop.runs.map(({ id }) => id), ["e"]);
assert.equal(loop.entry, undefined);
assert.equal(favorites.nearbyName(home, stations, "x"), "가역 인근");
assert.equal(favorites.nearbyName(at(35, 129), stations, "지도 중심"), "지도 중심");

(async () => {
  const disk = {};
  const area = { get: async () => structuredClone(disk), set: async (value) => { Object.assign(disk, structuredClone(value)); } };
  const store = favorites.createStore(area), otherTab = favorites.createStore(area);
  await store.load(); await otherTab.load();
  await store.add(saved);
  await otherTab.add(second); // This tab has not seen the first favorite.
  assert.equal(disk.shuttleFavorites.length, 2, "another tab's favorite was lost");
  await Promise.all([store.add(favorites.placeItem("  우리집  앞 ", home)), store.remove(second)]);
  assert.deepEqual(store.items.map(({ name }) => name), ["가역", "우리집 앞"]);
  await store.add(favorites.placeItem("새 이름", home));
  assert.deepEqual(store.items.map(({ name }) => name), ["가역", "새 이름"], "saving one place again renames it");
  await store.remove(saved); await store.add(saved, 0);
  assert.equal(store.items[0].name, "가역", "undo keeps the order");
  for (let i = store.items.length; i < favorites.LIMIT; i++) await store.add(favorites.placeItem("p" + i, at(36 + i / 100, 127)));
  await assert.rejects(store.add(favorites.placeItem("초과", at(35, 128))), /limit/);
  const before = JSON.stringify(disk);
  const broken = favorites.createStore({ get: () => new Promise(() => {}), set: area.set });
  await assert.rejects(broken.add(saved));
  await assert.rejects(favorites.createStore(undefined).add(saved));
  assert.equal(JSON.stringify(disk), before, "an unreadable store must not be overwritten");
  assert.deepEqual(favorites.clean([null, 3, { kind: "place", name: "x" }, { kind: "stop", name: "x" }, { kind: "?", name: "x" }]), []);
  assert.deepEqual(favorites.clean("bad"), []);
})().catch((error) => { console.error(error); process.exitCode = 1; });
