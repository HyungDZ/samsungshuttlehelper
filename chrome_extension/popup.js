document.getElementById("sharedPlaceForm").before(ShuttleUpdates.mount());
const QUICK_AREAS = [
  { label: "신불당·시청", lat: 36.815129, lng: 127.113894, zoom: 16 },
  { label: "성성·백석", lat: 36.8325, lng: 127.127, zoom: 15 },
  { label: "탕정·배방", lat: 36.7945, lng: 127.094, zoom: 15 },
  { label: "천안역·신부", lat: 36.81, lng: 127.1485, zoom: 15 },
  { label: "청수·청당", lat: 36.7811, lng: 127.1554, zoom: 15 },
  { label: "아산 음봉", lat: 36.8374, lng: 127.046, zoom: 15 },
];

const BASE62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
function encodeBase62(num) {
  let n = Math.round(num);
  if (n <= 0) return "0";
  let out = "";
  while (n > 0) {
    out = BASE62[n % 62] + out;
    n = Math.floor(n / 62);
  }
  return out;
}

const isMobilePopup = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
document.getElementById("feedback").addEventListener("click", (event) => ShuttleFeedback.open(event.currentTarget));

document.getElementById("sharedPlaceForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const status = document.getElementById("sharedPlaceStatus");
  try {
    const text = document.getElementById("sharedPlace").value.trim();
    const url = new URL(text.match(/https:\/\/[^\s<>]+/)?.[0] || "");
    const allowed = ["map.naver.com", "m.map.naver.com", "m.land.naver.com", "new.land.naver.com", "fin.land.naver.com", "naver.me"];
    if (url.protocol !== "https:" || !allowed.includes(url.hostname) || url.username || url.password || url.port) throw new Error();
    window.open(url.href, "_blank", "noopener,noreferrer");
    status.textContent = "열린 웹 화면에서 통근 버튼을 선택하세요.";
  } catch (_) {
    status.textContent = "공유 메뉴에서 복사한 네이버 지도·부동산 링크를 붙여넣으세요.";
  }
});

function buildPopupLandUrl(lat, lng, zoom) {
  if (isMobilePopup) {
    const center = `${encodeBase62(Math.round((lng + 200) * 1e7))}-${encodeBase62(Math.round((lat + 200) * 1e7))}`;
    return `https://fin.land.naver.com/map?tradeTypes=A1-B1&realEstateTypes=A01-A04-B01&center=${center}&zoom=${zoom}`;
  }
  return `https://new.land.naver.com/complexes?ms=${lat.toFixed(6)},${lng.toFixed(6)},${zoom}&a=APT:ABYG:JGC&e=RETAIL`;
}

function renderQuickAreas() {
  if (isMobilePopup) {
    document.getElementById("openLandBtn").href = buildPopupLandUrl(36.815129, 127.113894, 14);
    document.getElementById("openMapBtn").href = "https://m.map.naver.com/?lat=36.815129&lng=127.113894";
  }
  const wrap = document.getElementById("areaChips");
  wrap.innerHTML = QUICK_AREAS.map((a) => {
    const url = buildPopupLandUrl(a.lat, a.lng, a.zoom);
    return `<a class="area-chip" href="${url}" target="_blank" rel="noopener noreferrer">${a.label} ↗</a>`;
  }).join("");
}

async function renderMeta() {
  const box = document.getElementById("metaBox");
  const resetBtn = document.getElementById("resetDataBtn");
  let data = null;
  let source = "내장 data/shuttle_master.json";
  let isCustom = false;

  const stored = await chrome.storage.local.get(["customShuttleMaster"]);
  if (stored && stored.customShuttleMaster) {
    data = stored.customShuttleMaster;
    source = "사용자 수동 업로드 JSON";
    isCustom = true;
  } else {
    try {
      const res = await fetch(chrome.runtime.getURL("data/shuttle_master.json"));
      if (res.ok) data = await res.json();
    } catch (_) {}
  }

  resetBtn.style.display = isCustom ? "inline-block" : "none";

  if (!data || !data.meta) {
    box.textContent = "아직 shuttle_master.json이 준비되지 않았습니다.";
    return;
  }

  const { shuttleTimetableVersion: fresh } = await chrome.storage.local.get("shuttleTimetableVersion");
  if (!isCustom && ShuttleUpdates.newer(fresh, chrome.runtime.getManifest().version)) source += ` · 시간표는 ${fresh}로 자동 업데이트됨`;
  const m = data.meta;
  box.innerHTML = `
    <div class="meta-row"><strong>소스:</strong> ${source}</div>
    <div class="meta-row"><strong>생성시각:</strong> ${(m.generated_at || "-").replace("T", " ")}</div>
    <div class="meta-row"><strong>정류장:</strong> 출근 ${m.station_count?.출근 ?? 0} / 퇴근 ${m.station_count?.퇴근 ?? 0}</div>
    <div class="meta-row"><strong>노선:</strong> 총 ${m.route_count?.total ?? 0}개</div>
  `;
}

document.getElementById("fileInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const status = document.getElementById("status");
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed.stations || !parsed.routes) throw new Error("유효한 shuttle_master.json 형식이 아닙니다.");
    await chrome.storage.local.set({ customShuttleMaster: parsed });
    status.style.color = "#116329";
    status.textContent = `적용 완료! (${parsed.stations.length}개 정류장)`;
    renderMeta();
  } catch (err) {
    status.style.color = "#cf222e";
    status.textContent = `오류: ${err.message}`;
  }
});

document.getElementById("resetDataBtn").addEventListener("click", async () => {
  await chrome.storage.local.remove(["customShuttleMaster"]);
  const status = document.getElementById("status");
  status.style.color = "#116329";
  status.textContent = "내장 데이터로 복원했습니다.";
  renderMeta();
});

renderQuickAreas();
renderMeta();
