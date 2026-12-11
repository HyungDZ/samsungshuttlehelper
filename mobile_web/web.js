(() => {
  const fileInput = document.getElementById("data-file");
  const dataStatus = document.getElementById("data-status");
  const originSection = document.getElementById("origin-section");
  const originInput = document.getElementById("origin");
  const originStatus = document.getElementById("origin-status");
  document.getElementById("feedback").addEventListener("click", (event) => ShuttleFeedback.open(event.currentTarget));

  let controller;
  let master;
  let css;

  function isTimetable(data) {
    const mobile = data?.mobile_commute?.routes;
    if (Array.isArray(mobile) && mobile.length) {
      return mobile.every((trip) => typeof trip?.name === "string" && typeof trip.workplace === "string"
        && typeof trip.departure === "string" && Array.isArray(trip.stops)
        && trip.stops.every((stop) => typeof stop?.name === "string" && Number.isInteger(stop.order)));
    }
    return Array.isArray(data?.stations) && Array.isArray(data?.routes) && data.routes.length > 0
      && data.routes.every((route) => typeof route?.route_name === "string" && typeof route.departure === "string"
        && Array.isArray(route.stops) && route.stops.every((stop) => typeof stop?.name === "string"));
  }

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.disabled = true;
    try {
      const selected = JSON.parse(await file.text());
      if (!isTimetable(selected)) throw new Error("Invalid shuttle timetable");
      if (!css) {
        const response = await fetch("/assets/mobile.css");
        if (!response.ok) throw new Error("Missing mobile stylesheet");
        css = await response.text();
      }
      master = selected;
      if (controller) await controller.reload();
      else controller = await startShuttleMobile({ loadLocalAssets: () => ({ master, css }) });
      if (!controller.ready) throw new Error("Timetable unavailable");
      dataStatus.textContent = "시간표를 불러왔습니다.";
      originSection.hidden = false;
    } catch (_) {
      dataStatus.textContent = "시간표를 열 수 없습니다. shuttle_master.json 파일을 확인해 주세요.";
    } finally {
      fileInput.value = "";
      fileInput.disabled = false;
    }
  });

  function parseOrigin(value) {
    const coords = value.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coords) return { lat: Number(coords[1]), lng: Number(coords[2]) };
    try {
      const url = new URL(value);
      const hosts = ["map.naver.com", "m.map.naver.com", "fin.land.naver.com", "new.land.naver.com", "m.land.naver.com"];
      if (url.protocol === "https:" && hosts.includes(url.hostname)) {
        return ShuttleEngine.parseCoordsFromNaverUrl(url.href);
      }
    } catch (_) { /* Show the same input error for invalid URLs and coordinates. */ }
    return null;
  }

  document.getElementById("origin-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const point = parseOrigin(originInput.value.trim());
    if (!ShuttleMobileModel.hasCoordinates(point)) {
      originStatus.textContent = "위도, 경도 또는 좌표가 포함된 네이버 웹 링크를 입력해 주세요.";
      originInput.focus();
      return;
    }
    if (!controller?.ready) return;
    originStatus.textContent = "가까운 정류장을 조회했습니다.";
    originInput.blur();
    controller.setOrigin({ ...point, title: "입력한 위치" });
  });
})();
