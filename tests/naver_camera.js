const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const script = fs.readFileSync(process.argv[2], "utf8");
const cameraEvent = "samsung-shuttle-map-camera";
const propertyEvent = "samsung-shuttle-property-origin";
const cameraRequest = "samsung-shuttle-camera-request";
const panRequest = "samsung-shuttle-pan-map";
const requests = {};
const messages = [];
const properties = [];
const frames = [];
let frameId = 0;
const runFrame = () => frames.shift().cb();
const listeners = new Map();
const rect = { left: 10, top: 70, width: 360, height: 520 };
const pane = { left: -7010, top: -42920 };
const createElement = () => ({
  isConnected: true,
  dispatchEvent(event) {
    assert.equal(this, canvas || raster);
    assert.equal(event.bubbles, true);
    ctx.window.dispatchEvent(event);
  },
  clientWidth: rect.width, clientHeight: rect.height,
  getClientRects: () => [rect], getBoundingClientRect: () => rect,
});
let raster = createElement();
let canvas = null;
const container = {};
class LatLng {
  constructor(lat, lng) { this.latitude = lat; this.longitude = lng; }
  lat() { return this.latitude; }
  lng() { return this.longitude; }
}
let center = new LatLng(36.83, 127.12);
let worldSize = 512 * 2 ** 15;
const Point = class { constructor(x, y) { this.x = x; this.y = y; } };
const movements = [];
const map = {
  getElement: () => raster,
  getCenter: () => center,
  panTo: (point) => movements.push(point),
  getPanes: () => ({ overlayLayer: { getBoundingClientRect: () => pane } }),
  getProjection: () => ({
    fromCoordToOffset: (value) => ({
      x: 7200 + (value.lng() - center.lng()) * worldSize / 360,
      y: 43250,
    }),
    fromOffsetToCoord: (point) => point,
  }),
};
function attachFiber(element, instance) {
  element.__reactFiber$test = { return: { memoizedState: { memoizedState: instance } } };
}
attachFiber(raster, map);
const maps = { LatLng, Point, Event: {
  addListener: (owner, event, cb) => {
    const listener = { owner, event, cb };
    listeners.set(event, listener);
    return listener;
  },
  removeListener: ({ event }) => listeners.delete(event),
} };
let connect;
let metadata = [];
const ctx = {
  location: { hostname: "m.map.naver.com" },
  URL, URLSearchParams,
  document: { querySelectorAll: (selector) => selector.includes("application/ld+json") ? metadata
    : selector.startsWith(".mapbox") ? (canvas ? [canvas] : []) : (raster ? [raster] : []) },
  requestAnimationFrame: (cb) => {
    frames.push({ id: ++frameId, cb });
    return frameId;
  },
  cancelAnimationFrame: (id) => frames.splice(frames.findIndex((frame) => frame.id === id), 1),
  setInterval: (callback) => { connect = callback; },
  CustomEvent: class { constructor(type, options) { this.type = type; Object.assign(this, options); } },
  window: { naver: { maps }, addEventListener: (type, cb) => { requests[type] = cb; },
    dispatchEvent: (event) => {
      assert.ok([cameraEvent, propertyEvent].includes(event.type));
      (event.type === cameraEvent ? messages : properties).push(JSON.parse(event.detail));
    } },
};
const closeTo = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-6, `${value} != ${expected}`);
vm.runInNewContext(script, ctx);
ctx.location.hostname = "map.naver.com";
attachFiber(raster, { current: { map } });
requests[cameraRequest]();
const initial = messages.at(-1);
assert.equal(initial.lat, 36.83);
assert.equal(initial.lng, 127.12);
closeTo(initial.zoom, 15);
assert.equal(initial.x, 180);
assert.equal(initial.y, 260);
ctx.location.hostname = "m.map.naver.com";
requests[panRequest]({ detail: '{"x":30,"y":-15}' });
assert.deepEqual(movements, [new Point(7230, 43235)]);
requests[panRequest]({ detail: '{"x":"30","y":-15}' });
assert.equal(movements.length, 1);
center = new LatLng(36.84, 127.13);
worldSize *= 2;
pane.left += 30;
listeners.get("center_changed").cb();
listeners.get("zoom_changed").cb();
assert.equal(frames.length, 1);
runFrame();
assert.equal(messages.at(-1).lat, 36.84);
assert.equal(messages.at(-1).x, 210);
closeTo(messages.at(-1).zoom, 16);
pane.left += 18;
runFrame();
assert.equal(messages.at(-1).x, 228, "the overlay missed motion between Naver events");
const lastMotion = messages.length;
runFrame();
runFrame();
assert.equal(messages.length, lastMotion, "an unchanged camera was published again");
assert.equal(frames.length, 0, "raster sampling continued after the map settled");
listeners.get("drag").cb();
assert.equal(frames.length, 1);
raster = null;
connect();
assert.equal(listeners.size, 0);
assert.equal(frames.length, 0);
assert.equal(messages.at(-1), null);

canvas = { ...createElement(), closest: () => container };
let pitch = 0;
const renderer = {
  getCanvas: () => canvas, getPitch: () => pitch,
  getCenter: () => ({ lat: 36.9, lng: 127.15 }),
  getZoom: () => 14, getBearing: () => 90, project: () => ({ x: 150, y: 200 }),
  unproject: ([x, y]) => new Point(x, y), panTo: (point) => movements.push(point),
  on: (event, cb) => { listeners.set(event, cb); return renderer; },
  off: (event) => { listeners.delete(event); return renderer; },
};
attachFiber(container, {});
attachFiber(container, { current: renderer });
connect();
assert.equal(messages.at(-1).zoom, 14);
canvas = null;
connect();
canvas = { ...createElement(), closest: () => container };
attachFiber(container, {});
container.__reactFiber$test.return.memoizedState.next = { memoizedState: { map: { getMapbox: () => renderer } } };
connect();
assert.equal(messages.at(-1).zoom, 14);
closeTo(messages.at(-1).angle, Math.PI / 2);
requests[panRequest]({ detail: '{"x":-20,"y":40}' });
assert.deepEqual(movements.at(-1), new Point(130, 240));
canvas = null;
connect();
// map.naver.com wraps the library's own element in the React one.
canvas = { ...createElement(), closest: () => ({ parentElement: container }) };
connect();
assert.equal(messages.at(-1)?.zoom, 14, "a map inside a React wrapper was not found");
pitch = 30;
listeners.get("render")();
assert.equal(messages.at(-1).blocked, true);
canvas = null;
connect();
assert.equal(messages.at(-1), null);
canvas = { ...createElement(), closest: () => container };
connect();
assert.equal(messages.at(-1).blocked, true);
requests[panRequest]({ detail: '{"x":-20,"y":40}' });
assert.equal(movements.length, 2);

pitch = 0;
listeners.get("render")();
assert.equal(messages.at(-1).zoom, 14);
ctx.location = {
  hostname: "fin.land.naver.com", pathname: "/map", search: "?layer=selected",
  href: "https://fin.land.naver.com/map?layer=selected",
};
const anchor = { left: 113, top: 285 };
let key = "first";
const selected = {
  getAttribute: () => key,
  closest: () => ({ parentElement: { getBoundingClientRect: () => anchor } }),
};
let marker = selected;
container.querySelector = () => marker;
renderer.unproject = ([x, y]) => ({ lat: 37 + y / 10000, lng: 127 + x / 10000 });
connect();
assert.equal(properties.at(-1).lat, 37.0215);
assert.equal(properties.at(-1).lng, 127.0103);
anchor.left += 30;
connect();
assert.equal(properties.length, 1, "map movement changed the selected property");
key = "second";
connect();
assert.equal(properties.at(-1).lng, 127.0133);
marker = null;
connect();
assert.equal(properties.at(-1).lng, 127.0133, "temporarily unmounted marker lost the selected location");
ctx.location.search = "";
connect();
assert.equal(properties.at(-1), null);

ctx.location.pathname = "/complexes/8920";
ctx.location.href = "https://fin.land.naver.com/complexes/8920?tab=article";
metadata = [{ textContent: JSON.stringify({ "@graph": [
  { "@type": "ApartmentComplex", url: "https://fin.land.naver.com/complexes/987", geo: { latitude: 36, longitude: 126 } },
  { "@type": "ApartmentComplex", url: "https://fin.land.naver.com/complexes/8920", name: "단지",
    geo: { latitude: 37.264822, longitude: 127.062835 } },
] }) }];
connect();
assert.equal(properties.at(-1).lat, 37.264822);
assert.equal(properties.at(-1).lng, 127.062835);
assert.equal(properties.at(-1).name, "단지");
