// Touch-screen pins leave hit testing to the map. Select a pin only after
// a short, stationary single-finger tap, without interrupting map gestures.
function trackShuttlePinTaps(layer, pinSelector, anchorSelector = pinSelector) {
  const capture = { capture: true, passive: true };
  const mapSurface = ".mapboxgl-map,.maplibregl-map,[class*='_mapBase_'],#map,.map_area,.map_wrap,[class*='MapContainer']";
  const mapControl = "button,a,input,select,textarea,[role=button],[role=dialog]";
  const tapRadius = 24;
  const tapSlop = 10;
  let touchTap = null;
  let pointerTap = null;
  let handledTouch = null;

  function pinAt(target, x, y) {
    const map = target.closest?.(mapSurface);
    if (!map || !layer.getClientRects().length) return null;
    const control = target.closest(mapControl);
    const overMapControl = map.contains(control);
    if (overMapControl && !control.closest('[data-nlog-area="map_marker.complex"]')) return null;
    const box = layer.getBoundingClientRect();
    if (!box.width || !box.height || x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
    let nearest = null;
    let best = tapRadius;
    for (const pin of layer.querySelectorAll(pinSelector)) {
      const anchor = anchorSelector === pinSelector ? pin : pin.querySelector(anchorSelector);
      if (!anchor?.getClientRects().length) continue;
      const rect = anchor.getBoundingClientRect();
      // Give a visible shuttle dot priority over an overlapping property marker.
      // Leave the rest of the property marker available to its own click handler.
      if (overMapControl && (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom)) continue;
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      if (centerX < box.left || centerX > box.right || centerY < box.top || centerY > box.bottom) continue;
      const distance = Math.hypot(centerX - x, centerY - y);
      if (distance < best) {
        best = distance;
        nearest = pin;
      }
    }
    return nearest;
  }

  function begin(target, point) {
    const { clientX: x, clientY: y } = point;
    const pin = pinAt(target, x, y);
    return pin ? { pin, x, y, started: performance.now() } : null;
  }

  function isNear(tap, point) {
    return Math.hypot(point.clientX - tap.x, point.clientY - tap.y) <= tapSlop;
  }

  function isTap(tap, target, point) {
    return tap && isNear(tap, point) && performance.now() - tap.started <= 500
      && pinAt(target, point.clientX, point.clientY) === tap.pin;
  }

  window.addEventListener("touchstart", (event) => {
    touchTap = null;
    if (event.touches.length !== 1 || event.changedTouches.length !== 1) return;
    handledTouch = null;
    touchTap = begin(event.target, event.touches[0]);
  }, capture);
  window.addEventListener("touchmove", (event) => {
    if (touchTap && (event.touches.length !== 1 || !isNear(touchTap, event.touches[0]))) touchTap = null;
  }, capture);
  window.addEventListener("touchcancel", () => { touchTap = null; }, capture);
  window.addEventListener("touchend", (event) => {
    const tap = touchTap;
    touchTap = null;
    if (!tap || event.touches.length || event.changedTouches.length !== 1) return;
    const point = event.changedTouches[0];
    if (!isTap(tap, event.target, point)) return;
    handledTouch = { x: point.clientX, y: point.clientY, started: performance.now() };
    // Let the map finish its touchend handler before opening the shuttle sheet.
    setTimeout(() => { if (tap.pin.isConnected) tap.pin.click(); }, 0);
  }, capture);

  // Hybrid devices can use a mouse while their pin overlays pass touches through.
  window.addEventListener("pointerdown", (event) => {
    pointerTap = event.pointerType !== "touch" && event.button === 0 ? begin(event.target, event) : null;
  }, capture);
  window.addEventListener("pointermove", (event) => {
    if (pointerTap && !isNear(pointerTap, event)) pointerTap = null;
  }, capture);
  window.addEventListener("pointercancel", () => { pointerTap = null; }, capture);
  window.addEventListener("click", (event) => {
    // Keyboard/programmatic button activation has no corresponding pointer input.
    if (!event.detail) return;
    const fromTouch = event.pointerType === "touch" || event.sourceCapabilities?.firesTouchEvents;
    const touchClick = fromTouch && handledTouch && isNear(handledTouch, event)
      && performance.now() - handledTouch.started < 650;
    const tap = pointerTap;
    pointerTap = null;
    if (!touchClick && (fromTouch || !isTap(tap, event.target, event))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (touchClick) handledTouch = null;
    else tap.pin.click();
  }, true);
}

// Track map motion between committed URL camera updates. Coordinates are CSS
// pixels relative to the same clipped map rectangle used for projection.
function trackShuttleMapMotion(layer, refreshCamera, hasLiveCamera) {
  const stage = layer.firstElementChild;
  const options = { capture: true, passive: true };
  let pose = { x: 0, y: 0, scale: 1 };
  let start = null;
  let current = null;
  let baseline = pose;
  let frame = 0;
  let deadline = 0;
  let tile = null;
  let tileStart = null;
  let tileBase = pose;
  let url = location.href;

  function overMap(e) {
    if (hasLiveCamera() || !layer.offsetWidth || e.target.closest?.('#samsung-shuttle-helper-panel,#samsung-shuttle-mobile-pill,button.ssh-map-pin')) return false;
    const r = layer.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }
  function sample(points) {
    const a = points[0], b = points[1] || a;
    const r = layer.getBoundingClientRect();
    return { x: (a.clientX + b.clientX) / 2 - r.left, y: (a.clientY + b.clientY) / 2 - r.top,
      span: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) };
  }
  function paint(next) {
    pose = next;
    stage.style.transform = `matrix(${next.scale},0,0,${next.scale},${next.x},${next.y})`;
    stage.style.setProperty('--ssh-pin-scale', String(1 / next.scale));
  }
  function applyGesture() {
    if (!start || !current) return;
    const k = start.span > 0 && current.span > 0 ? current.span / start.span : 1;
    paint({ scale: baseline.scale * k, x: current.x + (baseline.x - start.x) * k,
      y: current.y + (baseline.y - start.y) * k });
  }
  let anchors = [];
  function markerPoint(el, box) {
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2 - box.left, y: rect.bottom - box.top };
  }
  function watchTile() {
    const r = layer.getBoundingClientRect();
    // A raster tile moves with the actual camera, including animated button
    // zoom and kinetic scrolling. Ignore icons, controls and replaced tiles.
    const hits = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    tile = hits.find(el => el.tagName === 'IMG' && el.naturalWidth >= 256 &&
      el.naturalWidth === el.naturalHeight && el.getBoundingClientRect().width >= 120);
    tileStart = tile?.getBoundingClientRect();
    tileBase = pose;
    // Some vector maps expose geographically anchored HTML markers above the canvas.
    // Compare two separated markers so a moving midpoint and a zoom factor are observable.
    const surface = hits.find(el => el.closest?.('.maplibregl-map,.mapboxgl-map'));
    const map = surface?.closest('.maplibregl-map,.mapboxgl-map');
    anchors = [];
    for (const el of map?.querySelectorAll('.maplibregl-marker,.mapboxgl-marker') || []) {
      const pt = markerPoint(el, r);
      if (pt.x < 0 || pt.x > r.width || pt.y < 0 || pt.y > r.height) continue;
      if (!anchors.length || Math.hypot(pt.x - anchors[0].pt.x, pt.y - anchors[0].pt.y) > 80) {
        anchors.push({el, pt});
        if (anchors.length === 2) break;
      }
    }
  }
  function update() {
    if (start) applyGesture();
    if (anchors.length === 2 && anchors.every(a => a.el.isConnected)) {
      const box = layer.getBoundingClientRect();
      const [a, b] = anchors;
      const u = markerPoint(a.el, box), v = markerPoint(b.el, box);
      const k = Math.hypot(u.x - v.x, u.y - v.y) / Math.hypot(a.pt.x - b.pt.x, a.pt.y - b.pt.y);
      if (k > 0 && (Math.abs(k - 1) > 0.001 || Math.hypot(u.x - a.pt.x, u.y - a.pt.y) > 0.25)) {
        paint({scale: tileBase.scale * k, x: u.x + (tileBase.x - a.pt.x) * k,
          y: u.y + (tileBase.y - a.pt.y) * k});
        return;
      }
    }
    if (tile?.isConnected && tileStart && tile.currentSrc === tileURL) {
      const r = tile.getBoundingClientRect();
      const k = r.width / tileStart.width;
      if (k > 0 && (Math.abs(k - 1) > 0.001 || Math.abs(r.left - tileStart.left) + Math.abs(r.top - tileStart.top) > 0.25)) {
        const box = layer.getBoundingClientRect();
        paint({ scale: tileBase.scale * k, x: r.left - box.left + (tileBase.x - tileStart.left + box.left) * k,
          y: r.top - box.top + (tileBase.y - tileStart.top + box.top) * k });
      }
    }
  }
  let tileURL = '';
  function tick() {
    frame = 0;
    if (hasLiveCamera()) {
      start = current = null;
      return;
    }
    if (location.href !== url) {
      url = location.href;
      refreshCamera();
    }
    update();
    if (start || performance.now() < deadline) frame = requestAnimationFrame(tick);
  }
  function watch() {
    deadline = performance.now() + 900;
    if (!frame) {
      watchTile();
      tileURL = tile?.currentSrc;
      frame = requestAnimationFrame(tick);
    }
  }
  function begin(points) {
    update();
    baseline = pose;
    start = current = sample(points);
    watch();
  }
  function end() {
    if (!start) return;
    update();
    start = current = null;
    watch();
  }
  window.addEventListener('touchstart', e => {
    if (start || overMap({target:e.target, clientX:e.touches[0].clientX, clientY:e.touches[0].clientY})) begin(e.touches);
  }, options);
  window.addEventListener('touchmove', e => { if (start) current = sample(e.touches); }, options);
  window.addEventListener('touchend', e => {
    if (!start) return;
    if (e.touches.length) begin(e.touches);
    else end();
  }, options);
  window.addEventListener('touchcancel', end, options);
  window.addEventListener('mousedown', e => { if (e.button === 0 && overMap(e)) begin([e]); }, options);
  window.addEventListener('mousemove', e => { if (start && !e.sourceCapabilities?.firesTouchEvents && e.buttons === 1) current = sample([e]); }, options);
  window.addEventListener('mouseup', end, options);
  window.addEventListener('blur', end);
  for (const name of ['wheel','dblclick','click']) {
    window.addEventListener(name, e => { if (overMap(e)) watch(); }, options);
  }
  // A committed camera replaces the temporary gesture transform. Rebase
  // remaining fingers so a mid-gesture URL update cannot apply motion twice.
  return () => {
    pose = baseline = { x: 0, y: 0, scale: 1 };
    stage.style.transform = '';
    stage.style.removeProperty('--ssh-pin-scale');
    if (start) start = current;
    tile = null;
    anchors = [];
    if (frame || start || performance.now() < deadline) {
      watchTile();
      tileURL = tile?.currentSrc;
    }
  };
}
