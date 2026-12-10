/**
 * Pure local shuttle proximity, coordinate conversion & commute risk engine.
 * Zero external network calls.
 */
(function (global) {
  const EARTH_RADIUS_M = 6371000;
  const MERCATOR_R = 6378137;
  const WALK_SPEED_M_PER_MIN = 67; // ~4.0 km/h urban walking pace
  const BASE62_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

  const LOCAL_LANDMARKS = [
    { keywords: ["삼성sdi", "sdi", "천안사업장", "성성", "레이크타운", "푸르지오레이크", "시티자이", "부성"], label: "성성·삼성SDI 권역", lat: 36.8342, lng: 127.1275 },
    { keywords: ["삼성디스플레이", "디스플레이", "탕정", "지웰시티", "트라팰리스"], label: "아산 탕정 권역", lat: 36.7985, lng: 127.0645 },
    { keywords: ["신불당", "불당", "천안시청", "천안종합운동장", "지웰더샵", "호반"], label: "신불당·시청 권역", lat: 36.8151, lng: 127.1139 },
    { keywords: ["백석", "두정", "차암", "천안유통단지", "한들"], label: "백석·두정 권역", lat: 36.8275, lng: 127.1295 },
    { keywords: ["배방", "천안아산역", "아산역", "장재리", "요진", "더리브"], label: "배방·천안아산역 권역", lat: 36.7945, lng: 127.1044 },
    { keywords: ["청수", "청당", "신방", "통정", "우미린"], label: "청수·청당·신방 권역", lat: 36.7811, lng: 127.1554 },
    { keywords: ["천안역", "신부", "터미널", "원성", "봉명", "용곡", "성정"], label: "천안역·신부 권역", lat: 36.8100, lng: 127.1485 },
    { keywords: ["쌍용", "월봉", "나사렛"], label: "쌍용·월봉 권역", lat: 36.7995, lng: 127.1235 },
    { keywords: ["음봉", "포스코", "더샵레이크", "삼일", "초원"], label: "아산 음봉 권역", lat: 36.8374, lng: 127.0460 },
    { keywords: ["목천", "신계리", "목천부영", "목천신도"], label: "천안 목천 권역", lat: 36.7842, lng: 127.2356 },
  ];

  function haversineM(lat1, lng1, lat2, lng2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const dPhi = toRad(lat2 - lat1);
    const dLam = toRad(lng2 - lng1);
    const phi1 = toRad(lat1);
    const phi2 = toRad(lat2);
    const a =
      Math.sin(dPhi / 2) ** 2 +
      Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLam / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  }

  function mercatorToLatLng(x, y) {
    const lng = (x / MERCATOR_R) * (180 / Math.PI);
    const lat = (2 * Math.atan(Math.exp(y / MERCATOR_R)) - Math.PI / 2) * (180 / Math.PI);
    return { lat, lng };
  }

  function latLngToMercator(lat, lng) {
    const x = ((lng * Math.PI) / 180) * MERCATOR_R;
    const y = Math.log(Math.tan(Math.PI / 4 + ((lat * Math.PI) / 180) / 2)) * MERCATOR_R;
    return { x, y };
  }

  function isKoreaLatLng(lat, lng) {
    return (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= 32 &&
      lat <= 40 &&
      lng >= 123 &&
      lng <= 133
    );
  }

  function encodeBase62(num) {
    let n = Math.round(num);
    if (n <= 0) return "0";
    let out = "";
    while (n > 0) {
      out = BASE62_ALPHABET[n % 62] + out;
      n = Math.floor(n / 62);
    }
    return out;
  }

  function decodeBase62(str) {
    if (!str) return NaN;
    let v = 0;
    for (let i = 0; i < str.length; i += 1) {
      const idx = BASE62_ALPHABET.indexOf(str[i]);
      if (idx < 0) return NaN;
      v = v * 62 + idx;
    }
    return v;
  }

  /**
   * Npay Real Estate (fin.land.naver.com/map) center format:
   * center = base62(round((lng + 200) * 1e7)) + "-" + base62(round((lat + 200) * 1e7))
   */
  function encodeFinLandCenter(lat, lng) {
    return `${encodeBase62(Math.round((Number(lng) + 200) * 1e7))}-${encodeBase62(Math.round((Number(lat) + 200) * 1e7))}`;
  }

  function decodeFinLandCenter(centerStr) {
    if (!centerStr || !centerStr.includes("-")) return null;
    const parts = centerStr.split("-");
    if (parts.length !== 2) return null;
    const lng = decodeBase62(parts[0]) / 1e7 - 200;
    const lat = decodeBase62(parts[1]) / 1e7 - 200;
    if (isKoreaLatLng(lat, lng)) {
      return { lat, lng };
    }
    return null;
  }

  function parseCoordsFromNaverUrl(href) {
    if (!href) return null;
    try {
      const u = new URL(href);
      const searchParams = u.searchParams;
      const hashQuery = u.hash && u.hash.includes("?") ? new URLSearchParams(u.hash.split("?")[1]) : null;
      const getParam = (k) => searchParams.get(k) || (hashQuery ? hashQuery.get(k) : null);

      // 0) fin.land.naver.com/map: ?center=3zhF48-2AM354&zoom=15 (Base62 encoded lng-lat, 512px GL tiles)
      const center = getParam("center");
      if (center) {
        const decoded = decodeFinLandCenter(center);
        if (decoded) {
          const z = Number(getParam("zoom"));
          return {
            lat: decoded.lat,
            lng: decoded.lng,
            zoom: Number.isFinite(z) && z > 0 ? z : 15,
            tileSize: 512,
            source: "fin_land_center",
          };
        }
      }

      // 1) new.land.naver.com: ?ms=LAT,LNG,ZOOM (256px classic Naver v3 zoom)
      const ms = getParam("ms");
      if (ms) {
        const parts = ms.split(",").map(Number);
        if (parts.length >= 2 && isKoreaLatLng(parts[0], parts[1])) {
          const z = parts.length >= 3 && Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 16;
          return { lat: parts[0], lng: parts[1], zoom: z, tileSize: 256, source: "naver_land" };
        }
      }

      // 2) map.naver.com: ?c=X,Y,ZOOM,... (EPSG:3857 Web Mercator meters or lng,lat, 512px GL tiles)
      const c = getParam("c");
      if (c) {
        const parts = c.split(",").map(Number);
        if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
          const [v0, v1] = parts;
          const z = parts.length >= 3 && Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 15;
          if (Math.abs(v0) > 1000 && Math.abs(v1) > 1000) {
            const ll = mercatorToLatLng(v0, v1);
            if (isKoreaLatLng(ll.lat, ll.lng)) {
              return { lat: ll.lat, lng: ll.lng, zoom: z, tileSize: 512, source: "naver_map_mercator" };
            }
          }
          if (isKoreaLatLng(v1, v0)) {
            return { lat: v1, lng: v0, zoom: z, tileSize: 512, source: "naver_map_lnglat" };
          }
          if (isKoreaLatLng(v0, v1)) {
            return { lat: v0, lng: v1, zoom: z, tileSize: 512, source: "naver_map_latlng" };
          }
        }
      }

      // 3) Query params lat/lng/lon or m.map.naver.com x/y/elat/elng/dlat/dlng
      const latP = Number(getParam("lat") || getParam("latitude") || getParam("y") || getParam("elat") || getParam("dlat") || getParam("ey"));
      const lngP = Number(getParam("lon") || getParam("lng") || getParam("longitude") || getParam("x") || getParam("elng") || getParam("dlng") || getParam("ex"));
      if (isKoreaLatLng(latP, lngP)) {
        const z = Number(getParam("zoom") || getParam("z"));
        return {
          lat: latP,
          lng: lngP,
          zoom: Number.isFinite(z) && z > 0 ? z : null,
          tileSize: 512,
          source: "naver_query_latlng",
        };
      }

      // 4) m.land.naver.com path: /map/36.8151:127.1139:16/... or #map/lat/lng/zoom
      const mPath = (u.pathname + " " + u.hash).match(/(?:map\/|@)(3[2-9]\.\d+)[:,/](12[3-9]\.\d+|13[0-2]\.\d+)(?:[:,/](\d+(?:\.\d+)?))?/);
      if (mPath) {
        const lat = Number(mPath[1]);
        const lng = Number(mPath[2]);
        const z = mPath[3] ? Number(mPath[3]) : 15;
        if (isKoreaLatLng(lat, lng)) {
          return { lat, lng, zoom: z, tileSize: 256, source: "naver_mobile_path" };
        }
      }
    } catch (_) {}
    return null;
  }

  /**
   * Local fallback: resolve coordinates from visible page search/place text
   * using local station names + Cheonan/Asan landmark dictionary (zero network calls).
   */
  function resolveCoordsFromText(masterData, rawText) {
    const q = String(rawText || "").toLowerCase().replace(/\s+/g, "");
    if (!q || q.length < 2) return null;

    // 1) Direct station name match first
    const stations = (masterData && masterData.stations) || [];
    for (const st of stations) {
      const sNorm = String(st.name || "").toLowerCase().replace(/\s+/g, "");
      if (sNorm && (q.includes(sNorm) || (q.length >= 3 && sNorm.includes(q)))) {
        return { lat: st.lat, lng: st.lng, label: st.name, source: "text_station" };
      }
    }

    // 2) Built-in Cheonan/Asan landmark/dong keywords
    for (const lm of LOCAL_LANDMARKS) {
      if (lm.keywords.some((kw) => q.includes(kw))) {
        return { lat: lm.lat, lng: lm.lng, label: lm.label, source: "text_landmark" };
      }
    }

    // 3) Route name match
    for (const st of stations) {
      const hit = (st.routes || []).some((r) => String(r.route_name || "").toLowerCase().replace(/\s+/g, "").includes(q));
      if (hit) {
        return { lat: st.lat, lng: st.lng, label: st.name, source: "text_route" };
      }
    }

    return null;
  }

  /**
   * Build Naver Map & Naver Real Estate links using ONLY numeric coordinates and generic labels
   * (never sends internal company route/station names in URLs).
   */
  function buildNaverMapPinUrl(lat, lng, zoom = 17) {
    const { x, y } = latLngToMercator(lat, lng);
    return `https://map.naver.com/p?c=${x.toFixed(4)},${y.toFixed(4)},${zoom},0,0,0,dh`;
  }

  function buildNaverLandUrl(lat, lng, zoom = 16) {
    return `https://new.land.naver.com/complexes?ms=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)},${zoom}&a=APT:ABYG:JGC&e=RETAIL`;
  }

  function buildMobileNaverLandUrl(lat, lng, zoom = 15) {
    const center = encodeFinLandCenter(lat, lng);
    return `https://fin.land.naver.com/map?tradeTypes=A1-B1&realEstateTypes=A01-A04-B01&center=${center}&zoom=${zoom}`;
  }

  function buildNaverWalkDirectionsUrl(fromLat, fromLng, toLat, toLng) {
    const o = latLngToMercator(fromLat, fromLng);
    const d = latLngToMercator(toLat, toLng);
    const cx = ((o.x + d.x) / 2).toFixed(4);
    const cy = ((o.y + d.y) / 2).toFixed(4);
    return `https://map.naver.com/p/directions/${o.x.toFixed(4)},${o.y.toFixed(4)},%EC%B6%9C%EB%B0%9C%EC%A7%80,,/${d.x.toFixed(4)},${d.y.toFixed(4)},%EC%A0%95%EB%A5%98%EC%9E%A5,,/-/walk?c=${cx},${cy},15,0,0,0,dh`;
  }

  function buildNaverAppPinUrl(lat, lng, ua = "") {
    const fallback = buildNaverMapPinUrl(lat, lng, 17);
    const path = `place?lat=${Number(lat).toFixed(6)}&lng=${Number(lng).toFixed(6)}&name=%EC%A0%95%EB%A5%98%EC%9E%A5&zoom=17&appname=local.shuttle`;
    if (/Android/i.test(ua)) {
      return `intent://${path}#Intent;scheme=nmap;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
    }
    if (/iPhone|iPad|iPod/i.test(ua)) {
      return `nmap://${path}`;
    }
    return fallback;
  }

  function buildNaverAppWalkUrl(fromLat, fromLng, toLat, toLng, ua = "") {
    const fallback = buildNaverWalkDirectionsUrl(fromLat, fromLng, toLat, toLng);
    const path =
      `route/walk?slat=${Number(fromLat).toFixed(6)}&slng=${Number(fromLng).toFixed(6)}&sname=%EC%B6%9C%EB%B0%9C%EC%A7%80` +
      `&dlat=${Number(toLat).toFixed(6)}&dlng=${Number(toLng).toFixed(6)}&dname=%EC%A0%95%EB%A5%98%EC%9E%A5&appname=local.shuttle`;
    if (/Android/i.test(ua)) {
      return `intent://${path}#Intent;scheme=nmap;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
    }
    if (/iPhone|iPad|iPod/i.test(ua)) {
      return `nmap://${path}`;
    }
    return fallback;
  }

  function estimateWalkMin(distanceM) {
    return Math.max(1, Math.round(distanceM / WALK_SPEED_M_PER_MIN));
  }

  function formatWorkType(wt) {
    if (wt === "일반_시내") return "일반·시내";
    if (wt === "일반_장거리") return "일반·장거리";
    return wt || "일반";
  }

  function filterStationByWorkType(station, workTypeFilter) {
    if (!workTypeFilter || workTypeFilter === "ALL") return true;
    const wts = station.work_types || [];
    if (workTypeFilter === "NORMAL") {
      return wts.includes("일반_시내") || wts.includes("일반_장거리");
    }
    return wts.includes(workTypeFilter);
  }

  function queryNearestStops(masterData, lat, lng, options = {}) {
    const { topN = 3, workType = "ALL", maxRadiusM = 3000, pairOnly = false } = options;
    const stations = (masterData && masterData.stations) || [];

    const pickTop = (direction) =>
      stations
        .filter((s) => isLocatedStation(s) && s.direction === direction && filterStationByWorkType(s, workType)
          && (!pairOnly || s.has_roundtrip_pair))
        .map((s) => ({ station: s, distance: haversineM(lat, lng, s.lat, s.lng) }))
        .filter(({ distance }) => distance <= maxRadiusM)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, topN)
        .map(({ station: s, distance }) => {
          const filteredRoutes =
            workType === "ALL"
              ? s.routes || []
              : (s.routes || []).filter((r) =>
                  workType === "NORMAL"
                    ? r.work_type === "일반_시내" || r.work_type === "일반_장거리"
                    : r.work_type === workType
                );
          return {
            ...s,
            distance_m: Math.round(distance),
            walk_min: estimateWalkMin(distance),
            filtered_routes: filteredRoutes,
          };
        });

    const goTop = pickTop("출근");
    const offTop = pickTop("퇴근");
    const risks = evaluateCommuteRisks(goTop, offTop);
    return { goTop, offTop, risks };
  }

  function isLocatedStation(station) {
    return !station.is_destination && Number.isFinite(station.lat) && Number.isFinite(station.lng)
      && Math.abs(station.lat) < 85 && Math.abs(station.lng) <= 180;
  }

  function findClosestAnyStation(masterData, lat, lng) {
    const stations = (masterData && masterData.stations) || [];
    let best = null;
    let bestDistance = Infinity;
    for (const s of stations) {
      if (!isLocatedStation(s)) continue;
      const dist = haversineM(lat, lng, s.lat, s.lng);
      if (dist < bestDistance) {
        best = s;
        bestDistance = dist;
      }
    }
    return best && { ...best, distance_m: Math.round(bestDistance), walk_min: estimateWalkMin(bestDistance) };
  }

  function evaluateCommuteRisks(goTop, offTop) {
    const risks = [];
    const bestGo = goTop[0];
    const bestOff = offTop[0];

    if (!bestGo && !bestOff) {
      risks.push({ level: "high", text: "반경 3km 내 좌표가 있는 통근버스 정류장 없음" });
      return risks;
    }
    if (!bestGo) {
      risks.push({ level: "high", text: "반경 3km 내 좌표가 있는 출근 정류장 없음" });
    } else if (bestGo.distance_m > 700) {
      risks.push({
        level: "warn",
        text: `최근접 출근 정류장 도보 추정 ${bestGo.walk_min}분 (직선 ${bestGo.distance_m}m)`,
      });
    }

    if (!bestOff) {
      risks.push({ level: "warn", text: "반경 3km 내 좌표가 있는 퇴근 정류장 없음" });
    } else if (bestOff.distance_m > 700) {
      risks.push({
        level: "warn",
        text: `최근접 퇴근 정류장 도보 추정 ${bestOff.walk_min}분 (직선 ${bestOff.distance_m}m)`,
      });
    }

    if (bestGo && bestOff) {
      const pairGap = haversineM(bestGo.lat, bestGo.lng, bestOff.lat, bestOff.lng);
      if (pairGap > 300) {
        risks.push({
          level: "warn",
          text: "출·퇴근 정류장 간 직선거리 300m 초과",
        });
      }
    }

    if (bestGo && !bestGo.has_roundtrip_pair) {
      risks.push({ level: "warn", text: "최근접 출근 정류장 반경 300m 내 퇴근 하차지 미확인" });
    }

    if (bestGo && bestGo.work_types && bestGo.work_types.length === 1 && bestGo.work_types[0] === "교대조") {
      risks.push({ level: "info", text: "최근접 출근 정류장은 교대조 노선 전용" });
    }

    if (risks.length === 0) {
      risks.push({ level: "ok", text: "출·퇴근 도보권 양호 (300m 왕복 페어링 확인)" });
    }
    return risks;
  }

  function worldFraction(lat, lng) {
    const sinLat = Math.sin(lat * Math.PI / 180);
    return {
      x: (lng + 180) / 360,
      y: 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI),
    };
  }

  /** Project a geographic point onto the map's CSS pixels. */
  function projectLatLngToPixel(lat, lng, centerLat, centerLng, zoom, tileSize, width, height) {
    const worldSize = (tileSize || 512) * 2 ** zoom;
    const point = worldFraction(lat, lng);
    const center = worldFraction(centerLat, centerLng);
    return {
      x: width / 2 + (point.x - center.x) * worldSize,
      y: height / 2 + (point.y - center.y) * worldSize,
    };
  }

  function cameraProjection(camera) {
    const center = worldFraction(camera.lat, camera.lng);
    const scale = (camera.tileSize || 512) * 2 ** camera.zoom;
    const cos = Math.cos(camera.angle || 0), sin = Math.sin(camera.angle || 0);
    const x = camera.x ?? camera.width / 2, y = camera.y ?? camera.height / 2;
    return ({ lat, lng }) => {
      const point = worldFraction(lat, lng);
      const dx = (point.x - center.x) * scale, dy = (point.y - center.y) * scale;
      return { x: x + dx * cos + dy * sin, y: y - dx * sin + dy * cos };
    };
  }

  global.ShuttleEngine = {
    haversineM,
    mercatorToLatLng,
    latLngToMercator,
    encodeFinLandCenter,
    decodeFinLandCenter,
    parseCoordsFromNaverUrl,
    resolveCoordsFromText,
    projectLatLngToPixel,
    cameraProjection,
    worldFraction,
    buildNaverMapPinUrl,
    buildNaverLandUrl,
    buildMobileNaverLandUrl,
    buildNaverWalkDirectionsUrl,
    buildNaverAppPinUrl,
    buildNaverAppWalkUrl,
    estimateWalkMin,
    formatWorkType,
    queryNearestStops,
    findClosestAnyStation,
    evaluateCommuteRisks,
  };
})(typeof window !== "undefined" ? window : globalThis);
