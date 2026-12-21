// Offline WebKit regression. Run with Playwright installed and optionally pass an unpacked ZIP.
// node tests/mobile_map_overlay.js [extension directory]
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { webkit, devices } = require("playwright");
const ext = path.resolve(process.argv[2] || "chrome_extension");

async function checkOverlay(browser, engine, width, height) {
  const page = await browser.newPage({ ...devices["iPhone 13"], viewport: { width, height } });
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: `
    <!doctype html><meta name="viewport" content="width=device-width">
    <style>
      main {position:absolute;inset:20px 0 0;overflow:hidden;background:#dfe}
      canvas {position:absolute;left:0;top:8px;width:100%;height:100%}
      header,aside {position:fixed;inset:0 0 auto;height:110px;background:white;z-index:1}
      aside {inset:122px 0 0;height:auto;background:#eee}
    </style>
    <main class="${engine}-map"><canvas class="${engine}-canvas"></canvas></main>
    <header>Filters</header><aside>Listings</aside>` }));
  await page.goto("https://fin.land.naver.com/map");
  await page.evaluate(css => {
    const attach = Element.prototype.attachShadow;
    window.roots = [];
    Element.prototype.attachShadow = function (options) {
      const root = attach.call(this, options);
      roots.push(root);
      return root;
    };
    const center = { lat: 37.2, lng: 127.05 };
    const stops = [0, 0.003, -0.003].map((offset, i) => ({
      id: String(i), order: i + 1, name: "Stop " + i, eta: "09:0" + i,
      point: { ...center, lat: center.lat + offset },
    }));
    const trip = { id: "test", name: "Test", direction: "출근", workplace: "천안",
      departure: "09:00", work_type: "일반_시내", stops };
    const master = { mobile_commute: { routes: [trip] } };
    window.browser = { runtime: { sendMessage: async () => ({ css, master }) },
      storage: { local: { get: async () => ({ customShuttleMaster: master }) } } };
    window.mount = () => {
      const map = document.querySelector("main");
      const canvas = map.querySelector("canvas");
      const renderer = {
        getCanvas: () => canvas, getCenter: () => center, getZoom: () => 15,
        getPitch: () => 0, getBearing: () => 0, project: () => ({ x: 90, y: 200 }),
        on: () => renderer, off: () => renderer, panTo: () => {}, unproject: () => center,
      };
      map.__reactFiber$fixture = { memoizedState: { memoizedState: renderer } };
      window.dispatchEvent(new Event("samsung-shuttle-camera-request"));
    };
    mount();
  }, fs.readFileSync(path.join(ext, "mobile.css"), "utf8"));
  for (const file of require(path.join(ext, "manifest.json")).content_scripts.flatMap(s => s.js)) {
    await page.addScriptTag({ path: path.join(ext, file) });
  }
  await page.waitForFunction(() => roots[0]?.querySelector(".launcher"));
  await page.evaluate(() => {
    const ui = roots[0];
    ui.querySelector(".launcher").click();
    const click = text => [...ui.querySelectorAll("button")].find(b => b.textContent === text).click();
    click("출근 · Stop 0");
    click("접기");
    window.probe = () => {
      const pins = roots.find(root => root.querySelector(".pins"));
      const line = pins.querySelector(".route-line");
      const dot = pins.querySelector(".selected .pin-dot");
      const box = dot.getBoundingClientRect();
      const top = (x, y) => document.elementFromPoint(x, y);
      const passThrough = top(90, 228) === document.querySelector("canvas");
      // Probe actual paint order without permanently intercepting map gestures.
      line.style.pointerEvents = dot.style.pointerEvents = "auto";
      const result = {
        lineAligned: !line.hidden && line.getBoundingClientRect().top === 28,
        dotAligned: Math.abs(box.top + box.height / 2 - 228) < 1,
        filterVisible: top(90, 50).tagName === "HEADER",
        routeVisible: top(90, 116) === pins.host,
        stopCovered: top(90, 228).tagName === "ASIDE",
        passThrough,
        isolated: pins.host.shadowRoot === null && pins.host.parentNode === document.querySelector("main"),
        launcherVisible: ui.querySelector(".launcher").getBoundingClientRect().width > 0,
      };
      line.style.pointerEvents = dot.style.pointerEvents = "";
      return result;
    };
  });
  const covered = {
    lineAligned: true, dotAligned: true, filterVisible: true, routeVisible: true,
    stopCovered: true, passThrough: false, isolated: true, launcherVisible: true,
  };
  assert.deepEqual(await page.evaluate(() => probe()), covered);
  await page.touchscreen.tap(90, 228);
  assert.ok(await page.evaluate(() => roots[0].querySelector(".panel").hidden));
  assert.deepEqual(await page.evaluate(() => {
    document.querySelector("aside").style.transform = "translateY(400px)";
    return probe();
  }), { ...covered, stopCovered: false, passThrough: true });
  assert.deepEqual(await page.evaluate(() => {
    document.querySelector("aside").style.transform = "";
    const old = document.querySelector("main");
    const next = old.cloneNode(false);
    next.append(old.firstElementChild.cloneNode());
    old.replaceWith(next);
    mount();
    return probe();
  }), covered);
  await page.evaluate(() => { document.querySelector("aside").style.transform = "translateY(400px)"; });
  await page.touchscreen.tap(90, 228);
  await page.waitForFunction(() => !roots[0].querySelector(".panel").hidden);
  await page.close();
}

(async () => {
  const browser = await webkit.launch();
  try {
    await checkOverlay(browser, "mapboxgl", 393, 852);
    await checkOverlay(browser, "maplibregl", 375, 667);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
