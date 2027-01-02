(() => {
  const EVENT = "samsung-shuttle-map-camera";
  const PROPERTY_EVENT = "samsung-shuttle-property-origin";

  function findMap(container, matches) {
    // The map library may create its own element inside the React one.
    let fiberKey;
    for (let depth = 0; container && depth < 4; depth++, container = container.parentElement) {
      fiberKey = Object.keys(container).find((key) => key.startsWith("__reactFiber$"));
      if (fiberKey) break;
    }
    if (!fiberKey) return null;

    // The site keeps the map in a React hook. Match it to the visible map element.
    let fiber = container[fiberKey];
    for (let depth = 0; fiber && depth < 12; depth++, fiber = fiber.return) {
      let hook = fiber.memoizedState;
      for (let i = 0; hook && i < 64; i++, hook = hook.next) {
        const state = hook.memoizedState;
        for (const value of Array.isArray(state) ? state : [state]) {
          for (const map of [value, value?.current, value?.map, value?.current?.map]) {
            const match = matches(map);
            if (match) return match;
          }
        }
      }
    }
    return null;
  }

  let lastCamera;
  function send(camera) {
    const detail = JSON.stringify(camera);
    if (detail === lastCamera) return false;
    lastCamera = detail;
    // Let the mobile property overlay identify the exact canvas, even with
    // several maps mounted. Camera loss must still reach window after removal.
    const target = surface?.isConnected ? surface : window;
    target.dispatchEvent(new CustomEvent(EVENT, { detail, bubbles: true }));
    return true;
  }

  function readVector(renderer) {
    if (Math.abs(renderer.getPitch()) > 0.01) return null;
    const center = renderer.getCenter();
    const point = renderer.project(center);
    const r = renderer.getCanvas().getBoundingClientRect();
    // Publish only the public map camera. Station coordinates stay in the isolated world.
    return {
      lat: center.lat, lng: center.lng, zoom: renderer.getZoom(),
      angle: renderer.getBearing() * Math.PI / 180,
      x: point.x, y: point.y, left: r.left, top: r.top, width: r.width, height: r.height,
    };
  }

  function readRaster(map, element, LatLng) {
    const center = map.getCenter();
    const projection = map.getProjection();
    const overlay = map.getPanes()?.overlayLayer;
    if (!center || !projection || !overlay) return null;

    const lat = center.lat(), lng = center.lng();
    const point = projection.fromCoordToOffset(center);
    const delta = 0.001;
    const east = projection.fromCoordToOffset(new LatLng(lat, lng + delta));
    const worldSize = (east.x - point.x) * 360 / delta;
    if (!Number.isFinite(worldSize) || worldSize <= 0 || Math.abs(east.y - point.y) > 0.01) return null;
    const rect = element.getBoundingClientRect();
    const pane = overlay.getBoundingClientRect();
    // v3 offsets are relative to the moving overlay pane. The isolated script
    // renders in viewport pixels, so account for the pane's current translation.
    return {
      lat, lng, zoom: Math.log2(worldSize / 512), angle: 0,
      x: pane.left + point.x - rect.left, y: pane.top + point.y - rect.top,
      left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    };
  }

  const visible = (element) => element.getClientRects().length > 0
    && element.clientWidth > 0 && element.clientHeight > 0;
  let surface = null;
  let read, pan, dispose;
  let vectorMap;
  let property, propertyKey, propertyLayer, lastProperty;
  // A connected but unsupported view must suppress URL-based pins.
  const blocked = { blocked: true };
  const update = () => send(read ? read() ?? blocked : null);

  function connect() {
    const canvas = [...document.querySelectorAll(".mapboxgl-map canvas.mapboxgl-canvas, .maplibregl-map canvas.maplibregl-canvas")].find(visible);
    const maps = /^(m\.)?map\.naver\.com$/.test(location.hostname) ? window.naver?.maps : null;
    const raster = !canvas && maps?.LatLng && maps.Event
      ? [...document.querySelectorAll('[class*="_mapBase_"], #map, #mapRoot')].find(el => visible(el)
        && findRaster(el)) : null;
    function findRaster(el) {
      return findMap(el, candidate => typeof candidate?.getElement === "function"
        && typeof candidate.getProjection === "function" && candidate.getElement() === el ? candidate : null);
    }
    const element = canvas || raster;
    if (element && surface === element) {
      update();
      return;
    }
    if (surface) {
      dispose();
      surface = read = pan = dispose = vectorMap = null;
      send(null);
    }
    if (canvas) {
      const renderer = findMap(canvas.closest(".mapboxgl-map, .maplibregl-map"), (map) => {
        const candidate = typeof map?.getMapbox === "function" ? map.getMapbox() : map;
        return typeof candidate?.getCanvas === "function" && candidate.getCanvas() === canvas
          && ["getPitch", "getCenter", "project", "getZoom", "getBearing", "on", "off"]
            .every(key => typeof candidate[key] === "function") ? candidate : null;
      });
      if (!renderer) return;
      vectorMap = renderer;
      read = () => readVector(renderer);
      pan = (x, y) => {
        const center = renderer.project(renderer.getCenter());
        renderer.panTo(renderer.unproject([center.x + x, center.y + y]));
      };
      renderer.on("render", update).on("resize", update);
      dispose = () => renderer.off("render", update).off("resize", update);
    } else if (raster) {
      const map = findRaster(raster);
      if (!map) return;
      read = () => readRaster(map, raster, maps.LatLng);
      pan = (x, y) => {
        const projection = map.getProjection();
        const center = projection.fromCoordToOffset(map.getCenter());
        map.panTo(projection.fromOffsetToCoord(new maps.Point(center.x + x, center.y + y)));
      };
      let frame = 0;
      let stillFrames = 0;
      function sampleRaster() {
        frame = 0;
        stillFrames = update() ? 0 : stillFrames + 1;
        // The overlay pane can keep moving between map events during inertia.
        if (stillFrames < 2) frame = requestAnimationFrame(sampleRaster);
      }
      function onRasterMove() {
        stillFrames = 0;
        if (!frame) frame = requestAnimationFrame(sampleRaster);
      }
      const listeners = ["drag", "dragend", "center_changed", "bounds_changed", "zooming", "zoom_changed", "size_changed", "idle"]
        .map((event) => maps.Event.addListener(map, event, onRasterMove));
      dispose = () => {
        if (frame) cancelAnimationFrame(frame);
        listeners.forEach((listener) => maps.Event.removeListener(listener));
      };
    } else {
      return;
    }
    surface = element;
    update();
  }

  function readComplexPage(pathname) {
    const url = new URL(pathname, location.href).href;
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(script.textContent); } catch (_) { continue; }
      const items = Array.isArray(data?.["@graph"]) ? data["@graph"] : [data];
      const complex = items.find((item) => item?.["@type"] === "ApartmentComplex" && item.url === url);
      const lat = complex?.geo?.latitude, lng = complex?.geo?.longitude;
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng, name: complex.name };
    }
    return null;
  }

  function readPropertyMarker(layer) {
    const marker = surface?.closest(".mapboxgl-map, .maplibregl-map")
      ?.querySelector('[data-nlog-area="map_marker.complex"][aria-pressed="true"]');
    const key = marker && (marker.getAttribute("data-nlog-params") || marker);
    if (!marker && (!layer || layer !== propertyLayer)) {
      property = propertyKey = null;
    } else if (marker && vectorMap && key !== propertyKey) {
      property = propertyKey = null;
      const anchor = marker.closest(".marker-root")?.parentElement;
      if (anchor) {
        const map = surface.getBoundingClientRect();
        const point = anchor.getBoundingClientRect();
        // The translated wrapper marks the geographic anchor. The price label floats above it.
        const { lat, lng } = vectorMap.unproject([point.left - map.left, point.top - map.top]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          property = { lat, lng };
          propertyKey = key;
        }
      }
    }
    propertyLayer = layer;
  }

  function updateProperty() {
    if (location.hostname !== "fin.land.naver.com") return;
    const detailPath = location.pathname.match(/^\/complexes\/\d+/)?.[0];
    if (detailPath) {
      if (propertyKey !== detailPath) {
        property = readComplexPage(detailPath);
        propertyKey = property ? detailPath : null;
      }
      propertyLayer = null;
    } else if (/^\/map(?:\/|$)/.test(location.pathname)) {
      readPropertyMarker(new URLSearchParams(location.search).get("layer"));
    } else {
      property = propertyKey = propertyLayer = null;
    }
    const detail = JSON.stringify(property || null);
    if (detail !== lastProperty) {
      lastProperty = detail;
      window.dispatchEvent(new CustomEvent(PROPERTY_EVENT, { detail }));
    }
  }

  function connectAndReadProperty() {
    connect();
    updateProperty();
  }
  // Check for map mounts and replacements during SPA navigation and allow the
  // isolated content script to request the current camera after startup.
  setInterval(connectAndReadProperty, 500);
  window.addEventListener("samsung-shuttle-camera-request", () => {
    lastCamera = lastProperty = undefined;
    connectAndReadProperty();
  });
  window.addEventListener("samsung-shuttle-pan-map", (event) => {
    if (!pan || !surface.isConnected || !lastCamera || lastCamera === "null" || lastCamera === JSON.stringify(blocked)) return;
    let offset;
    try { offset = JSON.parse(event.detail); } catch (_) { return; }
    if (![offset?.x, offset?.y].every((value) => Number.isInteger(value) && Math.abs(value) < 2 ** 24)) return;
    pan(offset.x, offset.y);
  });
})();
