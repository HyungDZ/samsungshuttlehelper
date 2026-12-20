"""Generate a 100% local mobile-friendly interactive HTML map viewer (output/shuttle_map.html).

Enhanced according to Jakob Nielsen's 10 Usability Heuristics (H1-H10).
"""

from __future__ import annotations

import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = ROOT / "output"
EXTENSION_DIR = ROOT / "chrome_extension"

HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <!-- H5: Avoid user-scalable=no so accessibility zoom stays available -->
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>천안·아산 사내 통근버스 지도 (100% 로컬)</title>
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    /* H4 & H8: Unified semantic design tokens and minimalist spacing */
    :root {
      --primary: #0b57d0;
      --primary-dark: #0842a0;
      --primary-soft: #eef4ff;
      --go: #1d4ed8;
      --go-soft: #dbeafe;
      --off: #dc2626;
      --off-soft: #fee2e2;
      --ok: #116329;
      --ok-soft: #dafbe1;
      --warn: #9a6700;
      --warn-soft: #fff8c5;
      --danger: #cf222e;
      --danger-soft: #ffebe9;
      --text: #1f2328;
      --muted: #57606a;
      --border: #d8dee4;
      --bg: #ffffff;
      --surface: #f6f8fa;
      --radius: 10px;
      --shadow: 0 4px 16px rgba(15, 23, 42, 0.12);
    }

    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
      font-family: "Malgun Gothic", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: var(--text); background: var(--bg);
    }
    button:focus-visible, input:focus-visible, a:focus-visible {
      outline: 2px solid var(--primary); outline-offset: 2px;
    }

    .app { display: flex; width: 100%; height: 100%; position: relative; }

    /* Sidebar / Bottom-Sheet */
    #sidebar {
      width: 400px; height: 100%; display: flex; flex-direction: column;
      border-right: 1px solid var(--border); background: var(--bg); z-index: 1000;
      box-shadow: 2px 0 12px rgba(15, 23, 42, 0.06);
    }
    #mapWrap { flex: 1; position: relative; height: 100%; width: 100%; }
    #map { width: 100%; height: 100%; }

    /* H3: Mobile drag handle pill */
    .sheet-handle {
      display: none; width: 100%; padding: 7px 0 2px; background: var(--primary);
      border-radius: 16px 16px 0 0; cursor: pointer; text-align: center;
    }
    .sheet-handle span {
      display: inline-block; width: 38px; height: 4px; border-radius: 99px;
      background: rgba(255, 255, 255, 0.45);
    }

    /* Header (H1, H3, H10) */
    .top {
      padding: 12px 14px; background: var(--primary); color: #fff;
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
    }
    .top-left { min-width: 0; }
    .top-left h1 { margin: 0 0 2px; font-size: 15px; font-weight: 700; letter-spacing: -0.2px; }
    .top-left .sub { font-size: 11.5px; opacity: 0.93; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .top-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
    .icon-btn {
      background: rgba(255, 255, 255, 0.18); border: 1px solid rgba(255, 255, 255, 0.25);
      color: #fff; min-height: 32px; padding: 0 10px; border-radius: 8px;
      font-size: 12px; font-weight: 700; cursor: pointer; display: inline-flex;
      align-items: center; gap: 4px; white-space: nowrap; transition: background 0.15s;
    }
    .icon-btn:hover { background: rgba(255, 255, 255, 0.3); }
    .sheet-cycle { display: none; }

    /* Controls (H1, H3, H4, H7, H8) */
    .controls {
      padding: 10px 12px; border-bottom: 1px solid #eaeef2; background: var(--surface);
      display: flex; flex-direction: column; gap: 8px;
    }
    .search-row { display: flex; gap: 6px; align-items: center; }
    .search-box { position: relative; flex: 1; display: flex; align-items: center; }
    .search-box input {
      width: 100%; height: 36px; padding: 0 32px 0 10px; border: 1px solid var(--border);
      border-radius: 8px; font-size: 13px; background: #fff; color: var(--text);
    }
    .search-box input:focus { border-color: var(--primary); }
    .clear-input-btn {
      position: absolute; right: 6px; width: 24px; height: 24px; border: none;
      border-radius: 50%; background: #eaeef2; color: var(--muted); font-size: 12px;
      font-weight: 700; cursor: pointer; display: none; align-items: center; justify-content: center;
    }
    .clear-input-btn.show { display: inline-flex; }
    .clear-input-btn:hover { background: #d0d7de; color: var(--text); }

    .gps-btn {
      height: 36px; padding: 0 11px; border: none; border-radius: 8px;
      background: #15803d; color: #fff; font-size: 12px; font-weight: 700;
      cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 4px;
      transition: opacity 0.15s, background 0.15s;
    }
    .gps-btn:hover:not(:disabled) { background: #166534; }
    .gps-btn:disabled { opacity: 0.72; cursor: wait; }

    /* Filter Chips (H4, H8) */
    .toggles { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
    .chip-toggle {
      position: relative; display: inline-flex; align-items: center; gap: 4px;
      min-height: 28px; padding: 3px 9px; border-radius: 99px; font-size: 11.5px;
      font-weight: 600; background: #fff; border: 1px solid var(--border);
      color: var(--muted); cursor: pointer; user-select: none; transition: all 0.14s;
    }
    .chip-toggle input { position: absolute; opacity: 0; width: 0; height: 0; }
    .chip-toggle.active { border-color: var(--primary); background: var(--primary-soft); color: var(--primary-dark); }
    .chip-toggle.go.active { border-color: var(--go); background: var(--go-soft); color: #1e3a8a; }
    .chip-toggle.off.active { border-color: var(--off); background: var(--off-soft); color: #991b1b; }
    .chip-toggle:focus-within { outline: 2px solid var(--primary); outline-offset: 1px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .dot.go { background: var(--go); }
    .dot.off { background: var(--off); }

    /* Status & Reset Strip (H1, H3) */
    .status-strip {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      font-size: 11.5px; color: var(--muted);
    }
    .status-count strong { color: var(--text); }
    .reset-btn {
      border: 1px solid var(--border); background: #fff; color: var(--text);
      border-radius: 6px; padding: 3px 8px; font-size: 11px; font-weight: 600;
      cursor: pointer; display: none;
    }
    .reset-btn.show { display: inline-flex; align-items: center; gap: 3px; }
    .reset-btn:hover { background: #eaeef2; }

    /* Main Panel */
    #panel {
      flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch;
      padding: 12px 12px 28px; font-size: 12.5px;
    }

    /* Inline Alerts & Error Recovery (H4, H5, H9) */
    .alert-box {
      padding: 10px 11px; border-radius: var(--radius); margin-bottom: 10px;
      font-size: 12px; line-height: 1.45; border: 1px solid transparent;
    }
    .alert-box.info { background: var(--primary-soft); color: var(--primary-dark); border-color: #c7d9ff; }
    .alert-box.warn { background: var(--warn-soft); color: var(--warn); border-color: #f2d57e; }
    .alert-box.danger { background: var(--danger-soft); color: var(--danger); border-color: #f5b5b8; }
    .alert-box.ok { background: var(--ok-soft); color: var(--ok); border-color: #9de4b0; }
    .alert-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }

    /* Buttons (H4) */
    .btn-sm {
      border: 1px solid var(--border); background: #fff; color: var(--text);
      border-radius: 7px; padding: 5px 9px; font-size: 11.5px; font-weight: 600;
      cursor: pointer; display: inline-flex; align-items: center; gap: 4px;
      text-decoration: none; transition: background 0.14s, border-color 0.14s;
    }
    .btn-sm:hover { background: #f0f4f8; border-color: #b6c2cf; }
    .btn-sm.primary { background: var(--primary); border-color: var(--primary); color: #fff; }
    .btn-sm.primary:hover { background: var(--primary-dark); }
    .btn-sm.ext { background: #f0f6ff; border-color: #bfd6ff; color: var(--primary); }
    .btn-sm.ext:hover { background: #dceaff; }
    .btn-sm.land { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }
    .btn-sm.land:hover { background: #d1fae5; }
    .naver-launch-bar { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 10px; }
    .naver-launch-bar .btn-sm { justify-content: center; padding: 7px 8px; }

    /* Quick Area Chips & Recents (H6, H8) */
    .quick-grid { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 12px; }
    .quick-chip {
      border: 1px solid var(--border); background: #fff; color: var(--text);
      border-radius: 99px; padding: 6px 11px; font-size: 12px; font-weight: 600;
      cursor: pointer; transition: all 0.14s;
    }
    .quick-chip:hover { border-color: var(--primary); color: var(--primary); background: var(--primary-soft); }

    .recent-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 7px 10px; border: 1px solid #eaeef2; border-radius: 8px;
      margin-bottom: 6px; background: #fbfcfd; cursor: pointer;
    }
    .recent-item:hover { border-color: var(--primary); background: var(--primary-soft); }
    .recent-title { font-weight: 600; font-size: 12px; color: var(--text); }
    .recent-sub { font-size: 11px; color: var(--muted); }

    /* Section Header */
    .sec-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      margin: 12px 0 7px; padding-bottom: 4px; border-bottom: 1px solid #eaeef2;
    }
    .sec-title { font-weight: 700; color: var(--primary-dark); font-size: 12.5px; display: flex; align-items: center; gap: 5px; }
    .sec-sub { font-size: 11px; color: var(--muted); font-weight: 500; }

    /* Detail Navigation & Radius Bar (H3, H7) */
    .detail-toolbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 6px; margin-bottom: 8px;
    }
    .radius-group { display: inline-flex; background: #eaeef2; border-radius: 8px; padding: 2px; gap: 2px; }
    .radius-btn {
      border: none; background: transparent; color: var(--muted); font-size: 11px;
      font-weight: 700; padding: 4px 8px; border-radius: 6px; cursor: pointer;
    }
    .radius-btn.active { background: #fff; color: var(--primary); box-shadow: 0 1px 3px rgba(0,0,0,0.1); }

    /* Cards (H4, H6, H8) */
    .card {
      border: 1px solid #e2e8f0; border-radius: var(--radius); padding: 10px 11px;
      margin-bottom: 8px; background: #fff; transition: border-color 0.14s, box-shadow 0.14s;
    }
    .card.clickable { cursor: pointer; }
    .card.clickable:hover { border-color: var(--primary); box-shadow: 0 2px 10px rgba(11, 87, 208, 0.1); }
    .card.selected { border-color: var(--primary); background: #f8fbff; }
    .card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 5px; }
    .card-name { font-size: 13px; font-weight: 700; line-height: 1.3; display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .dist { color: var(--primary); font-weight: 700; font-size: 11.5px; white-space: nowrap; flex-shrink: 0; }
    .meta { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; align-items: center; }

    /* Badges (H2, H4) */
    .badge { font-size: 10.5px; padding: 2px 7px; border-radius: 99px; font-weight: 700; display: inline-flex; align-items: center; gap: 3px; }
    .badge.go { background: var(--go-soft); color: #1e40af; }
    .badge.off { background: var(--off-soft); color: #991b1b; }
    .badge.ok { background: var(--ok-soft); color: var(--ok); }
    .badge.warn { background: var(--danger-soft); color: var(--danger); }
    .badge.neutral { background: #eaeef2; color: var(--muted); }
    .badge.wt { background: #f1f5f9; color: #334155; font-weight: 600; }

    /* Route Rows (H7, H8) */
    .routes-list { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
    .route-row {
      display: flex; align-items: baseline; gap: 6px; font-size: 11.5px; color: #334155;
      line-height: 1.35; padding: 4px 6px; border-radius: 6px; cursor: pointer;
      border: 1px solid transparent; transition: background 0.12s, border-color 0.12s;
    }
    .route-row:hover { background: var(--primary-soft); border-color: #c7d9ff; }
    .route-row.active-route { background: #dbeafe; border-color: var(--go); }
    .route-time { font-variant-numeric: tabular-nums; font-weight: 700; color: var(--text); white-space: nowrap; }
    .route-name { flex: 1; min-width: 0; }
    .expand-routes-btn {
      margin-top: 6px; width: 100%; border: 1px dashed var(--border); background: var(--surface);
      color: var(--primary-dark); border-radius: 7px; padding: 5px; font-size: 11.5px;
      font-weight: 700; cursor: pointer;
    }
    .expand-routes-btn:hover { background: var(--primary-soft); border-color: var(--primary); }

    /* Search Result Item (H6) */
    .search-item {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 10px; border: 1px solid #e2e8f0; border-radius: 9px;
      margin-bottom: 6px; background: #fff; cursor: pointer; transition: all 0.12s;
    }
    .search-item:hover { border-color: var(--primary); background: var(--primary-soft); }
    .search-item-main { min-width: 0; }
    .search-item-title { font-size: 12.5px; font-weight: 700; display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .search-item-sub { font-size: 11px; color: var(--muted); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    /* Floating Map Controls: Legend & Overview Fit (H2, H3) */
    .map-float-left {
      position: absolute; left: 12px; bottom: 20px; z-index: 600;
      display: flex; flex-direction: column; gap: 6px; pointer-events: none;
    }
    .map-float-left > * { pointer-events: auto; }
    .map-legend {
      background: rgba(255, 255, 255, 0.94); backdrop-filter: blur(4px);
      border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px;
      font-size: 11.5px; box-shadow: var(--shadow); color: var(--text);
    }
    .legend-row { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; }
    .legend-row:last-child { margin-bottom: 0; }
    .ring-swatch { width: 10px; height: 10px; border-radius: 50%; border: 2px dashed #16a34a; background: rgba(22, 163, 74, 0.15); }
    .map-action-btn {
      background: #fff; border: 1px solid var(--border); border-radius: 8px;
      padding: 6px 10px; font-size: 12px; font-weight: 700; color: var(--text);
      box-shadow: var(--shadow); cursor: pointer; align-self: flex-start;
    }
    .map-action-btn:hover { background: var(--primary-soft); color: var(--primary); border-color: var(--primary); }

    /* Non-blocking Toast (H1, H4) */
    #toast {
      position: fixed; left: 50%; top: 14px; transform: translateX(-50%) translateY(-16px);
      background: rgba(15, 23, 42, 0.92); color: #fff; padding: 8px 14px;
      border-radius: 99px; font-size: 12px; font-weight: 600; z-index: 2500;
      opacity: 0; pointer-events: none; transition: opacity 0.2s, transform 0.2s;
      max-width: 90vw; text-align: center; box-shadow: 0 6px 20px rgba(0,0,0,0.25);
    }
    #toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

    /* Help Modal (H10) */
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(15, 23, 42, 0.5); z-index: 3000;
      display: none; align-items: center; justify-content: center; padding: 16px;
    }
    .modal-backdrop.open { display: flex; }
    .modal {
      background: #fff; border-radius: 14px; max-width: 480px; width: 100%;
      max-height: 85vh; display: flex; flex-direction: column; overflow: hidden;
      box-shadow: 0 16px 48px rgba(15, 23, 42, 0.28);
    }
    .modal-head {
      padding: 13px 16px; background: var(--primary); color: #fff;
      display: flex; align-items: center; justify-content: space-between;
    }
    .modal-head h2 { margin: 0; font-size: 15px; }
    .modal-close {
      background: rgba(255,255,255,0.2); border: none; color: #fff; width: 30px; height: 30px;
      border-radius: 8px; font-size: 16px; font-weight: 700; cursor: pointer;
    }
    .modal-body { padding: 14px 16px; overflow-y: auto; font-size: 12.5px; line-height: 1.55; }
    .modal-body h3 { margin: 12px 0 5px; font-size: 13px; color: var(--primary-dark); }
    .modal-body h3:first-child { margin-top: 0; }
    .modal-body ul { margin: 4px 0 8px; padding-left: 18px; }
    .modal-body li { margin-bottom: 4px; }
    kbd {
      display: inline-block; padding: 1px 6px; font-size: 11px; font-family: monospace;
      background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 4px; color: #0f172a;
    }

    /* Mobile bottom-sheet layout (H3, H4, H8) */
    @media (max-width: 768px) {
      .app { flex-direction: column-reverse; }
      #mapWrap { width: 100%; height: 100%; }
      #sidebar {
        position: fixed; left: 0; right: 0; bottom: 0; width: 100%; height: 48vh;
        border-right: none; border-top: 1px solid var(--border);
        border-radius: 16px 16px 0 0; box-shadow: 0 -6px 24px rgba(15, 23, 42, 0.22);
        transition: height 0.22s ease; overflow: hidden;
      }
      #sidebar.collapsed { height: 66px; }
      #sidebar.expanded { height: 84vh; }
      .sheet-handle { display: block; }
      .sheet-cycle { display: inline-flex; }
      .top { padding: 6px 12px 10px; }
      .top-left h1 { font-size: 14px; }
      .chip-toggle { min-height: 34px; padding: 4px 10px; font-size: 12px; }
      .btn-sm { min-height: 34px; padding: 6px 10px; }
      .map-float-left { bottom: auto; top: 76px; left: 10px; }
      .map-legend { padding: 6px 8px; font-size: 11px; }
    }
    /* Compact mode for Galaxy Pop-up View (floating overlay window) */
    @media (max-height: 520px) {
      #sidebar { height: 54vh; }
      #sidebar.collapsed { height: 52px; }
      .top { padding: 4px 10px 6px; }
      .controls { padding: 6px 8px; gap: 5px; }
      .map-legend { display: none; }
    }
  </style>
</head>
<body>
  <div class="app">
    <aside id="sidebar" aria-label="통근버스 정류장 검색 및 상세 패널">
      <!-- H3: Mobile 3-step drag/tap handle -->
      <div class="sheet-handle" id="sheetHandle" role="button" tabindex="0" aria-label="패널 높이 전환">
        <span></span>
      </div>
      <div class="top" id="sheetHeader">
        <div class="top-left">
          <h1>🚌 천안·아산 통근버스 지도</h1>
          <div class="sub" id="statsText">데이터 불러오는 중...</div>
        </div>
        <div class="top-actions">
          <button class="icon-btn" id="helpBtn" type="button" aria-label="사용 가이드 열기" title="사용 가이드 및 기호 안내">? 도움말</button>
          <button class="icon-btn sheet-cycle" id="sheetToggleBtn" type="button" aria-label="패널 크기 조절">전체 ▴</button>
        </div>
      </div>

      <div class="controls">
        <div class="search-row">
          <div class="search-box">
            <input type="text" id="searchInput" placeholder="정류장·노선 검색 또는 네이버 지도/부동산 링크 붙여넣기 (/)" aria-label="정류장, 노선 검색 또는 네이버 지도/부동산 URL 입력" autocomplete="off" />
            <button type="button" class="clear-input-btn" id="clearSearchBtn" aria-label="검색어 지우기" title="검색어 지우기">✕</button>
          </div>
          <button type="button" class="gps-btn" id="gpsBtn" title="내 현재 위치 기준으로 주변 정류장 찾기">📍 내위치</button>
        </div>

        <div class="toggles" role="group" aria-label="정류장 필터">
          <label class="chip-toggle go active"><input type="checkbox" id="chkGo" checked /><span class="dot go"></span>출근 승차</label>
          <label class="chip-toggle off active"><input type="checkbox" id="chkOff" checked /><span class="dot off"></span>퇴근 하차</label>
          <label class="chip-toggle active"><input type="checkbox" id="chkNormal" checked />일반</label>
          <label class="chip-toggle active"><input type="checkbox" id="chkShift" checked />교대조</label>
          <label class="chip-toggle"><input type="checkbox" id="chkPairOnly" />왕복 가능(300m)</label>
        </div>

        <div class="status-strip">
          <span class="status-count" id="visibleCountText">표시 중 0개</span>
          <button type="button" class="reset-btn" id="resetFiltersBtn">↺ 필터 초기화</button>
        </div>
      </div>

      <div id="panel">
        <div id="systemAlertArea"></div>
        <div id="detailArea"></div>
      </div>
    </aside>

    <main id="mapWrap" aria-label="통근버스 지도">
      <div id="map"></div>
      <!-- H2 & H3: Map legend & Fit-all control -->
      <div class="map-float-left" id="mapFloatControls">
        <button type="button" class="map-action-btn" id="fitAllBtn" title="표시된 정류장이 모두 보이도록 지도 맞추기">⌖ 전체 범위 보기</button>
        <div class="map-legend" aria-label="지도 범례">
          <div class="legend-row"><span class="dot go"></span>출근 승차 정류장</div>
          <div class="legend-row"><span class="dot off"></span>퇴근 하차 정류장</div>
          <div class="legend-row"><span class="ring-swatch"></span>도보 기준 반경 원</div>
        </div>
      </div>
    </main>
  </div>

  <!-- H1 & H4: Non-blocking toast feedback -->
  <div id="toast" role="status" aria-live="polite"></div>

  <!-- H10: Help & Documentation Modal -->
  <div class="modal-backdrop" id="helpModal" role="dialog" aria-modal="true" aria-labelledby="helpModalTitle">
    <div class="modal">
      <div class="modal-head">
        <h2 id="helpModalTitle">📘 통근버스 지도 사용 가이드</h2>
        <button type="button" class="modal-close" id="helpCloseBtn" aria-label="도움말 닫기">✕</button>
      </div>
      <div class="modal-body">
        <h3>1. 빠른 사용 방법</h3>
        <ul>
          <li><strong>관심 위치 클릭:</strong> 지도에서 아파트·매물 위치를 클릭하면 도보 반경 원과 최근접 출·퇴근 정류장 TOP 3, 통근 여건 진단과 <strong>네이버 부동산·네이버 지도 바로가기</strong>를 보여줍니다.</li>
          <li><strong>네이버 링크 바로 붙여넣기:</strong> 네이버 부동산(<code>new.land.naver.com</code>)이나 네이버 지도(<code>map.naver.com</code>) 주소를 상단 검색창에 붙여넣으면 해당 좌표로 즉시 이동해 주변 정류장을 분석합니다.</li>
          <li><strong>정류장·노선 검색 &amp; 경로 미리보기:</strong> 검색창 입력 후 목록을 클릭하거나 정류장 카드의 노선 행을 클릭해 경로를 확인할 수 있습니다.</li>
        </ul>
        <h3>2. 기호 및 통근 진단 기준</h3>
        <ul>
          <li><strong>왕복 가능(300m):</strong> 출근과 퇴근 정류장 명칭이 달라도 실제 도로변 좌표가 <strong>반경 300m(도보 약 4~5분)</strong> 이내에 마주 있으면 왕복 가능으로 판정합니다.</li>
          <li><strong>도보 시간 계산:</strong> 직선거리 기준 평균 성인 도보 속도(분당 67m, 약 4km/h)로 추산합니다.</li>
          <li><strong>편도 주의:</strong> 반경 300m 내 반대 방향 정류장이 아직 없거나 미수집 상태임을 뜻합니다.</li>
        </ul>
        <h3>3. 키보드 단축키 (PC)</h3>
        <ul>
          <li><kbd>/</kbd> 검색창으로 즉시 이동</li>
          <li><kbd>Enter</kbd> 검색 결과 첫 번째 정류장으로 이동</li>
          <li><kbd>Esc</kbd> 도움말 닫기 · 노선 경로 해제 · 선택 초기화</li>
        </ul>
        <h3>4. 로컬 동작 및 데이터 기준</h3>
        <div id="helpDataMeta" class="alert-box info" style="margin-bottom:0;"></div>
      </div>
    </div>
  </div>

  <script>
    const MASTER = __MASTER_JSON__;
    const MERCATOR_R = 6378137;
    const DEFAULT_CENTER = [36.815, 127.115];
    const DEFAULT_ZOOM = 13;
    const RECENT_STORAGE_KEY = "samsung_shuttle_recent_points_v1";

    /* H6: Recognizable Cheonan/Asan quick-jump areas */
    const QUICK_AREAS = [
      { label: "신불당·시청", lat: 36.8151, lng: 127.1139, zoom: 15 },
      { label: "성성·백석", lat: 36.8325, lng: 127.1270, zoom: 15 },
      { label: "탕정·배방", lat: 36.7945, lng: 127.0940, zoom: 14 },
      { label: "천안역·신부", lat: 36.8100, lng: 127.1485, zoom: 15 },
      { label: "청수·청당", lat: 36.7811, lng: 127.1554, zoom: 15 },
      { label: "아산 음봉", lat: 36.8374, lng: 127.0460, zoom: 14 }
    ];

    const isMobile = () => window.innerWidth <= 768 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const isAndroid = () => /Android/i.test(navigator.userAgent);
    const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent);

    /* Indexed lookup maps for fast interaction */
    const STATIONS = (MASTER.stations || []).filter((station) => !station.is_destination);
    const ROUTES = MASTER.routes || [];
    const stationById = new Map(STATIONS.map((s) => [s.id, s]));
    const routeById = new Map(ROUTES.map((r) => [r.route_id, r]));

    /* Application UI State */
    const state = {
      viewMode: "overview", // overview | search | point | station
      activePoint: null,    // { lat, lng, label }
      activeStationId: null,
      activeRouteId: null,
      radiusM: 300,         // 300 | 500 | 1000
      historyStack: [],     // H3: Back navigation stack
      expandedCards: new Set(),
      gpsLoading: false,
      tileErrorShown: false
    };

    /* Math & Formatting Helpers (H2) */
    function haversineM(lat1, lng1, lat2, lng2) {
      const rad = (d) => d * Math.PI / 180;
      const dPhi = rad(lat2 - lat1), dLam = rad(lng2 - lng1);
      const a = Math.sin(dPhi / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLam / 2) ** 2;
      return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    }
    function latLngToMercator(lat, lng) {
      return {
        x: (lng * Math.PI / 180) * MERCATOR_R,
        y: Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2)) * MERCATOR_R
      };
    }
    function mercatorToLatLng(x, y) {
      return {
        lng: (x / MERCATOR_R) * (180 / Math.PI),
        lat: (2 * Math.atan(Math.exp(y / MERCATOR_R)) - Math.PI / 2) * (180 / Math.PI)
      };
    }
    function isKoreaLatLng(lat, lng) {
      return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 32 && lat <= 40 && lng >= 123 && lng <= 133;
    }
    const BASE62 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    function encodeBase62(num) {
      let n = Math.round(num);
      if (n <= 0) return "0";
      let out = "";
      while (n > 0) { out = BASE62[n % 62] + out; n = Math.floor(n / 62); }
      return out;
    }
    function decodeBase62(str) {
      if (!str) return NaN;
      let v = 0;
      for (let i = 0; i < str.length; i += 1) {
        const idx = BASE62.indexOf(str[i]);
        if (idx < 0) return NaN;
        v = v * 62 + idx;
      }
      return v;
    }
    function encodeFinLandCenter(lat, lng) {
      return `${encodeBase62(Math.round((Number(lng) + 200) * 1e7))}-${encodeBase62(Math.round((Number(lat) + 200) * 1e7))}`;
    }
    function decodeFinLandCenter(str) {
      if (!str || !str.includes("-")) return null;
      const p = str.split("-");
      if (p.length !== 2) return null;
      const lng = decodeBase62(p[0]) / 1e7 - 200;
      const lat = decodeBase62(p[1]) / 1e7 - 200;
      return isKoreaLatLng(lat, lng) ? { lat, lng } : null;
    }
    function parseNaverUrlOrCoords(rawText) {
      const text = String(rawText || "").trim();
      if (!text) return null;
      // Direct "lat, lng" input
      const plain = text.match(/^(3[2-9]\.\d+)\s*[,/\s]\s*(12[3-9]\.\d+|13[0-2]\.\d+)$/);
      if (plain) {
        const lat = Number(plain[1]), lng = Number(plain[2]);
        if (isKoreaLatLng(lat, lng)) return { lat, lng, label: "입력 좌표 위치" };
      }
      // Naver Real Estate / Naver Map URL
      const urlMatch = text.match(/https?:\/\/[^\s]+/);
      if (!urlMatch) return null;
      try {
        const u = new URL(urlMatch[0]);
        const hashQ = u.hash && u.hash.includes("?") ? new URLSearchParams(u.hash.split("?")[1]) : null;
        const getP = (k) => u.searchParams.get(k) || (hashQ ? hashQ.get(k) : null);
        const center = getP("center");
        if (center) {
          const dec = decodeFinLandCenter(center);
          if (dec) return { lat: dec.lat, lng: dec.lng, label: "네이버 부동산 연동 위치" };
        }
        const ms = getP("ms");
        if (ms) {
          const p = ms.split(",").map(Number);
          if (p.length >= 2 && isKoreaLatLng(p[0], p[1])) return { lat: p[0], lng: p[1], label: "네이버 부동산 연동 위치" };
        }
        const c = getP("c");
        if (c) {
          const p = c.split(",").map(Number);
          if (p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
            if (Math.abs(p[0]) > 1000 && Math.abs(p[1]) > 1000) {
              const ll = mercatorToLatLng(p[0], p[1]);
              if (isKoreaLatLng(ll.lat, ll.lng)) return { lat: ll.lat, lng: ll.lng, label: "네이버 지도 연동 위치" };
            }
            if (isKoreaLatLng(p[1], p[0])) return { lat: p[1], lng: p[0], label: "네이버 지도 연동 위치" };
            if (isKoreaLatLng(p[0], p[1])) return { lat: p[0], lng: p[1], label: "네이버 지도 연동 위치" };
          }
        }
        const latP = Number(getP("lat") || getP("latitude"));
        const lngP = Number(getP("lon") || getP("lng") || getP("longitude"));
        if (isKoreaLatLng(latP, lngP)) return { lat: latP, lng: lngP, label: "네이버 링크 연동 위치" };
        const mPath = (u.pathname + " " + u.hash).match(/(?:map\/|@)(3[2-9]\.\d+)[:,/](12[3-9]\.\d+|13[0-2]\.\d+)/);
        if (mPath) {
          const lat = Number(mPath[1]), lng = Number(mPath[2]);
          if (isKoreaLatLng(lat, lng)) return { lat, lng, label: "네이버 모바일 연동 위치" };
        }
      } catch {}
      return null;
    }
    function naverPinUrl(lat, lng, zoom = 17) {
      const m = latLngToMercator(lat, lng);
      const webUrl = `https://map.naver.com/p?c=${m.x.toFixed(4)},${m.y.toFixed(4)},${zoom},0,0,0,dh`;
      const appPath = `place?lat=${Number(lat).toFixed(6)}&lng=${Number(lng).toFixed(6)}&name=%EC%A0%95%EB%A5%98%EC%9E%A5&zoom=${zoom}&appname=local.shuttle`;
      if (isAndroid()) {
        return `intent://${appPath}#Intent;scheme=nmap;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
      }
      if (isIOS()) return `nmap://${appPath}`;
      return webUrl;
    }
    function naverLandUrl(lat, lng, zoom = 16) {
      if (isMobile()) {
        return `https://fin.land.naver.com/map?tradeTypes=A1-B1&realEstateTypes=A01-A04-B01&center=${encodeFinLandCenter(lat, lng)}&zoom=${Math.min(zoom, 15)}`;
      }
      return `https://new.land.naver.com/complexes?ms=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)},${zoom}&a=APT:ABYG:JGC&e=RETAIL`;
    }
    function naverWalkUrl(lat1, lng1, lat2, lng2) {
      const o = latLngToMercator(lat1, lng1), d = latLngToMercator(lat2, lng2);
      const webUrl = `https://map.naver.com/p/directions/${o.x.toFixed(4)},${o.y.toFixed(4)},%EC%B6%9C%EB%B0%9C%EC%A7%80,,/${d.x.toFixed(4)},${d.y.toFixed(4)},%EC%A0%95%EB%A5%98%EC%9E%A5,,/-/walk?c=${((o.x + d.x) / 2).toFixed(4)},${((o.y + d.y) / 2).toFixed(4)},15,0,0,0,dh`;
      const appPath = `route/walk?slat=${Number(lat1).toFixed(6)}&slng=${Number(lng1).toFixed(6)}&sname=%EC%B6%9C%EB%B0%9C%EC%A7%80&dlat=${Number(lat2).toFixed(6)}&dlng=${Number(lng2).toFixed(6)}&dname=%EC%A0%95%EB%A5%98%EC%9E%A5&appname=local.shuttle`;
      if (isAndroid()) {
        return `intent://${appPath}#Intent;scheme=nmap;package=com.nhn.android.nmap;S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
      }
      if (isIOS()) return `nmap://${appPath}`;
      return webUrl;
    }
    function esc(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }
    function formatWorkType(wt) {
      if (wt === "일반_시내") return "일반·시내";
      if (wt === "일반_장거리") return "일반·장거리";
      return wt || "일반";
    }
    function formatDistWalk(meters) {
      const m = Math.round(meters);
      const mins = Math.max(1, Math.round(m / 67));
      const dText = m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`;
      return `${dText} · 도보 약 ${mins}분`;
    }
    function formatShortDist(meters) {
      const m = Math.round(meters);
      return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`;
    }

    /* H1: Non-blocking toast */
    let toastTimer = null;
    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
    }

    /* H6: Recent locations in localStorage (safe local-only persistence) */
    function loadRecents() {
      try {
        const raw = localStorage.getItem(RECENT_STORAGE_KEY);
        const arr = JSON.parse(raw || "[]");
        return Array.isArray(arr) ? arr.slice(0, 5) : [];
      } catch {
        return [];
      }
    }
    function saveRecent(lat, lng, label) {
      try {
        const prev = loadRecents().filter((p) => haversineM(p.lat, p.lng, lat, lng) > 40);
        prev.unshift({ lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)), label });
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(prev.slice(0, 5)));
      } catch {
        /* ignore storage restrictions */
      }
    }

    /* H3: 3-step Mobile Bottom Sheet Controller (collapsed | half | expanded) */
    const sidebar = document.getElementById("sidebar");
    const toggleBtn = document.getElementById("sheetToggleBtn");
    const sheetHandle = document.getElementById("sheetHandle");
    let sheetState = "half";

    function setSheetState(next) {
      sheetState = next;
      sidebar.classList.remove("collapsed", "expanded");
      if (next === "collapsed") {
        sidebar.classList.add("collapsed");
        toggleBtn.textContent = "펼치기 ▴";
      } else if (next === "expanded") {
        sidebar.classList.add("expanded");
        toggleBtn.textContent = "접기 ▾";
      } else {
        toggleBtn.textContent = "전체 ▴";
      }
    }
    function cycleSheetState() {
      if (sheetState === "collapsed") setSheetState("half");
      else if (sheetState === "half") setSheetState("expanded");
      else setSheetState("collapsed");
    }
    toggleBtn.addEventListener("click", (e) => { e.stopPropagation(); cycleSheetState(); });
    sheetHandle.addEventListener("click", (e) => { e.stopPropagation(); cycleSheetState(); });
    sheetHandle.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); cycleSheetState(); }
    });

    /* Header & Help Metadata (H1, H10) */
    const meta = MASTER.meta || {};
    const totalGo = meta.station_count?.출근 ?? STATIONS.filter((s) => s.direction === "출근").length;
    const totalOff = meta.station_count?.퇴근 ?? STATIONS.filter((s) => s.direction === "퇴근").length;
    const totalRoutes = meta.route_count?.total ?? ROUTES.length;
    document.getElementById("statsText").textContent =
      `출근 ${totalGo} · 퇴근 ${totalOff}개 정류장 · 노선 ${totalRoutes}개`;

    const genAt = (meta.generated_at || "").replace("T", " ");
    document.getElementById("helpDataMeta").innerHTML =
      `<strong>100% 로컬 전용 뷰어</strong> · 사내 노선 데이터는 외부 서버로 전송되지 않습니다.<br/>` +
      `현재 데이터 기준: <strong>${esc(genAt || "확인 불가")}</strong> ` +
      `(출근 ${totalGo}개 / 퇴근 ${totalOff}개 / 총 ${totalRoutes}개 노선)`;

    /* Map Initialization */
    const map = L.map("map", { zoomControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    const googleRoad = L.tileLayer("https://mt{s}.google.com/vt/lyrs=m&hl=ko&x={x}&y={y}&z={z}", {
      subdomains: ["0", "1", "2", "3"], maxZoom: 20, attribution: "&copy; Google"
    });
    const googleHybrid = L.tileLayer("https://mt{s}.google.com/vt/lyrs=y&hl=ko&x={x}&y={y}&z={z}", {
      subdomains: ["0", "1", "2", "3"], maxZoom: 20, attribution: "&copy; Google"
    });
    const esriStreet = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19, attribution: "Tiles &copy; Esri"
    });
    const osmDe = L.tileLayer("https://tile.openstreetmap.de/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "&copy; OpenStreetMap"
    });

    /* H9: Detect tile load failures (offline / blocked network) */
    let tileErrCount = 0;
    [googleRoad, googleHybrid, esriStreet, osmDe].forEach((layer) => {
      layer.on("tileerror", () => {
        tileErrCount += 1;
        if (tileErrCount >= 4 && !state.tileErrorShown) {
          state.tileErrorShown = true;
          renderSystemAlert(
            "warn",
            "배경 지도 타일을 불러오지 못했습니다 (오프라인 또는 네트워크 차단). 정류장 마커와 검색 기능은 로컬에서 정상 동작하며, 우측 상단 레이어 버튼에서 다른 지도(OSM/Esri)로 전환해 볼 수 있습니다."
          );
        }
      });
    });

    googleRoad.addTo(map);
    L.control.layers(
      {
        "한글 기본지도": googleRoad,
        "위성+한글지도": googleHybrid,
        "상세지도 (OSM)": osmDe,
        "도로지도 (Esri)": esriStreet
      },
      null,
      { position: "topright" }
    ).addTo(map);

    /* H5: Prevent map click misfires on floating UI controls */
    L.DomEvent.disableClickPropagation(document.getElementById("mapFloatControls"));

    const markerLayer = L.layerGroup().addTo(map);
    const clickLayer = L.layerGroup().addTo(map);
    const focusLayer = L.layerGroup().addTo(map);
    const routeLayer = L.layerGroup().addTo(map);

    /* Filter Elements & Helpers */
    const searchInput = document.getElementById("searchInput");
    const clearSearchBtn = document.getElementById("clearSearchBtn");
    const resetFiltersBtn = document.getElementById("resetFiltersBtn");
    const filterIds = ["chkGo", "chkOff", "chkNormal", "chkShift", "chkPairOnly"];

    function getFilterValues() {
      return {
        q: searchInput.value.trim().toLowerCase(),
        rawQ: searchInput.value.trim(),
        go: document.getElementById("chkGo").checked,
        off: document.getElementById("chkOff").checked,
        normal: document.getElementById("chkNormal").checked,
        shift: document.getElementById("chkShift").checked,
        pairOnly: document.getElementById("chkPairOnly").checked
      };
    }

    function hasActiveFilters() {
      const f = getFilterValues();
      return Boolean(f.q || !f.go || !f.off || !f.normal || !f.shift || f.pairOnly);
    }

    function syncFilterChipStyles() {
      filterIds.forEach((id) => {
        const el = document.getElementById(id);
        el.closest(".chip-toggle").classList.toggle("active", el.checked);
      });
      clearSearchBtn.classList.toggle("show", searchInput.value.length > 0);
      resetFiltersBtn.classList.toggle("show", hasActiveFilters());
    }

    function matchesQuery(st, q) {
      if (!q) return true;
      const hitName = (st.name || "").toLowerCase().includes(q);
      const hitRoute = (st.routes || []).some((r) => (r.route_name || "").toLowerCase().includes(q));
      const hitRegion = (st.regions || []).some((rg) => rg.toLowerCase().includes(q));
      return hitName || hitRoute || hitRegion;
    }

    function passesFilter(st, f = getFilterValues()) {
      if (st.direction === "출근" && !f.go) return false;
      if (st.direction === "퇴근" && !f.off) return false;
      if (f.pairOnly && !st.has_roundtrip_pair) return false;
      const wts = st.work_types || [];
      const hasNormal = wts.includes("일반_시내") || wts.includes("일반_장거리");
      const hasShift = wts.includes("교대조");
      if (!((f.normal && hasNormal) || (f.shift && hasShift))) return false;
      return matchesQuery(st, f.q);
    }

    function renderSystemAlert(kind, htmlMessage, actionsHtml = "") {
      const area = document.getElementById("systemAlertArea");
      if (!htmlMessage) { area.innerHTML = ""; return; }
      area.innerHTML = `<div class="alert-box ${kind}">${htmlMessage}${actionsHtml ? `<div class="alert-actions">${actionsHtml}</div>` : ""}</div>`;
    }

    /* H1: Highlight selected station on map */
    function highlightStationOnMap(st, panTo = false) {
      focusLayer.clearLayers();
      if (!st) return;
      const color = st.direction === "출근" ? "#1d4ed8" : "#dc2626";
      L.circleMarker([st.lat, st.lng], {
        radius: 15, color, weight: 3, fillColor: color, fillOpacity: 0.18, dashArray: "3 3"
      }).addTo(focusLayer);
      if (panTo) {
        map.flyTo([st.lat, st.lng], Math.max(map.getZoom(), 15), { duration: 0.45 });
      }
    }

    /* H7: Route Corridor Preview on Map */
    function clearRoutePreview(silent = false) {
      routeLayer.clearLayers();
      if (state.activeRouteId) {
        state.activeRouteId = null;
        if (!silent) refreshCurrentView();
      }
    }

    function previewRoute(routeId) {
      if (state.activeRouteId === routeId) {
        clearRoutePreview();
        showToast("노선 경로 표시를 해제했습니다.");
        return;
      }
      const route = routeById.get(routeId);
      if (!route) return;
      routeLayer.clearLayers();
      const stops = [...(route.stops || [])].sort((a, b) => a.order - b.order);
      const hasPoint = (s) => s.lat != null && s.lng != null && !/^fuzzy:|^unmatched$/.test(s.coord_match || "");
      const mappedStops = stops.filter(hasPoint);
      if (mappedStops.length === 0) {
        showToast("이 노선은 지도에 표시할 좌표가 아직 없습니다.");
        return;
      }
      state.activeRouteId = routeId;
      const color = route.direction === "출근" ? "#1d4ed8" : "#dc2626";
      const latlngs = mappedStops.map((s) => [s.lat, s.lng]);
      const segments = [];
      for (let i = 1; i < stops.length; i++) {
        const from = stops[i - 1], to = stops[i];
        if (to.order === from.order + 1 && hasPoint(from) && hasPoint(to)) {
          segments.push([[from.lat, from.lng], [to.lat, to.lng]]);
        }
      }
      if (segments.length) {
        L.polyline(segments, { color, weight: 4, opacity: 0.78, dashArray: "8 6" }).addTo(routeLayer);
      }
      mappedStops.forEach((s) => {
        L.circleMarker([s.lat, s.lng], {
          radius: 6, color: "#fff", weight: 2, fillColor: color, fillOpacity: 1
        })
          .bindTooltip(`${s.order}. ${s.name}${s.eta ? ` (${s.eta})` : ""}`, { direction: "top" })
          .addTo(routeLayer);
      });
      if (latlngs.length >= 2) {
        map.fitBounds(L.latLngBounds(latlngs).pad(0.22), { maxZoom: 16 });
      } else {
        map.flyTo(latlngs[0], 15, { duration: 0.4 });
      }
      showToast(`노선 경로 표시: ${route.route_name} (좌표 확인 ${mappedStops.length}/${(route.stops || []).length}개 정류장)`);
      refreshCurrentView();
    }

    /* Renderers (H2, H4, H6, H7, H8) */
    function renderRouteBanner() {
      if (!state.activeRouteId) return "";
      const r = routeById.get(state.activeRouteId);
      if (!r) return "";
      const mapped = (r.stops || []).filter((s) => s.lat != null && s.lng != null && !/^fuzzy:|^unmatched$/.test(s.coord_match || "")).length;
      return `<div class="alert-box info" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <span>🚌 <strong>${esc(r.route_name)}</strong> 경로 표시 중 (${mapped}/${(r.stops || []).length}개 정류장)</span>
        <button type="button" class="btn-sm" data-action="clear-route">경로 닫기</button>
      </div>`;
    }

    function renderStationCard(st, origin) {
      const dirCls = st.direction === "출근" ? "go" : "off";
      const dirLabel = st.direction === "출근" ? "출근" : "퇴근";
      const distHtml = origin
        ? `<span class="dist">${formatDistWalk(st._dist)}</span>`
        : `<span class="badge ${dirCls}">${dirLabel} 정류장</span>`;
      const walkBtn = origin
        ? `<a class="btn-sm ext" href="${naverWalkUrl(origin.lat, origin.lng, st.lat, st.lng)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">🚶 도보길찾기 ↗</a>`
        : "";
      const isExpanded = state.expandedCards.has(st.id);
      const allRoutes = st.routes || [];
      const visibleRoutes = isExpanded ? allRoutes : allRoutes.slice(0, 4);
      const routesHtml = visibleRoutes.map((r) => {
        const timeText = r.stop_eta
          ? `도착예정 ${r.stop_eta} (기점 ${r.departure})`
          : `기점 ${r.departure}`;
        const activeCls = state.activeRouteId === r.route_id ? "active-route" : "";
        return `<div class="route-row ${activeCls}" data-action="preview-route" data-route-id="${esc(r.route_id)}" title="클릭하면 지도에서 이 노선 경로를 확인합니다">
          <span class="route-time">${esc(timeText)}</span>
          <span class="badge wt">${esc(formatWorkType(r.work_type))}</span>
          <span class="route-name">${esc(r.route_name)}</span>
        </div>`;
      }).join("");
      const toggleRoutesBtn = allRoutes.length > 4
        ? `<button type="button" class="expand-routes-btn" data-action="toggle-routes" data-station-id="${esc(st.id)}">${
            isExpanded ? "노선 목록 접기 ▴" : `+ 나머지 ${allRoutes.length - 4}개 노선 더보기 ▾`
          }</button>`
        : "";
      const pairBadge = st.has_roundtrip_pair
        ? `<span class="badge ok">왕복 가능 · 반대편 ${st.paired_opposite_stations.length}곳</span>`
        : `<span class="badge warn">편도 주의 (300m 내 반대편 없음)</span>`;
      const selectedCls = state.activeStationId === st.id ? "selected" : "";

      return `<div class="card clickable ${selectedCls}" data-action="focus-station" data-station-id="${esc(st.id)}">
        <div class="card-top">
          <div class="card-name">
            <span class="badge ${dirCls}">${dirLabel}</span>
            <span>${esc(st.name)}</span>
          </div>
          ${distHtml}
        </div>
        <div class="meta">
          ${pairBadge}
          <span class="badge neutral">운행 ${allRoutes.length}회</span>
          <a class="btn-sm ext" href="${naverPinUrl(st.lat, st.lng)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">📍 네이버지도 ↗</a>
          ${walkBtn}
          <a class="btn-sm land" href="${naverLandUrl(st.lat, st.lng, 16)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">🏠 주변매물 ↗</a>
        </div>
        <div class="routes-list">${routesHtml}</div>
        ${toggleRoutesBtn}
      </div>`;
    }

    function renderOverviewPanel() {
      const recents = loadRecents();
      const quickHtml = QUICK_AREAS.map((a) =>
        `<button type="button" class="quick-chip" data-action="jump-area" data-lat="${a.lat}" data-lng="${a.lng}" data-zoom="${a.zoom}" data-label="${esc(a.label)}">${esc(a.label)}</button>`
      ).join("");
      const recentHtml = recents.length
        ? `<div class="sec-bar"><span class="sec-title">🕘 최근 확인한 위치</span><button type="button" class="btn-sm" data-action="clear-recents">비우기</button></div>` +
          recents.map((r) => `
            <div class="recent-item" data-action="open-recent" data-lat="${r.lat}" data-lng="${r.lng}" data-label="${esc(r.label)}">
              <div>
                <div class="recent-title">${esc(r.label)}</div>
                <div class="recent-sub">위도 ${r.lat.toFixed(4)}, 경도 ${r.lng.toFixed(4)}</div>
              </div>
              <span class="badge neutral">다시 보기</span>
            </div>
          `).join("")
        : "";

      const center = map.getCenter();
      document.getElementById("detailArea").innerHTML = `
        ${renderRouteBanner()}
        <div class="alert-box info">
          <strong>지도에서 관심 위치를 클릭</strong>하거나 상단 검색창에 <strong>네이버 부동산·지도 링크를 붙여넣으면</strong> 최근접 출·퇴근 정류장 TOP 3를 바로 분석합니다.
        </div>
        <div class="naver-launch-bar">
          <a class="btn-sm land" href="${naverLandUrl(center.lat, center.lng, 14)}" target="_blank" rel="noopener noreferrer">🏠 네이버 부동산 열기 ↗</a>
          <a class="btn-sm ext" href="${naverPinUrl(center.lat, center.lng, 14)}" target="_blank" rel="noopener noreferrer">🗺 네이버 지도 열기 ↗</a>
        </div>
        <div class="sec-bar"><span class="sec-title">📌 주요 권역 바로가기</span><span class="sec-sub">클릭해 이동</span></div>
        <div class="quick-grid">${quickHtml}</div>
        ${recentHtml}
      `;
    }

    /* H6 & H5: Live clickable search results list + hidden-match prevention */
    function renderSearchResultsPanel(filtered) {
      const f = getFilterValues();
      if (filtered.length === 0) {
        const relaxedMatches = STATIONS.filter((s) => matchesQuery(s, f.q));
        let emptyHtml = "";
        if (relaxedMatches.length > 0) {
          emptyHtml = `<div class="alert-box warn">
            <strong>"${esc(f.rawQ)}"</strong> 검색 결과가 현재 필터 설정으로 인해 숨겨져 있습니다 (전체 기준 <strong>${relaxedMatches.length}개</strong> 일치).
            <div class="alert-actions">
              <button type="button" class="btn-sm primary" data-action="reset-filters-keep-search">필터 해제하고 ${relaxedMatches.length}개 보기</button>
              <button type="button" class="btn-sm" data-action="clear-search">검색어 지우기</button>
            </div>
          </div>`;
        } else {
          emptyHtml = `<div class="alert-box warn">
            <strong>"${esc(f.rawQ)}"</strong>와 일치하는 정류장이나 노선이 없습니다.<br/>
            동·단지 이름의 일부(예: <em>불당, 탕정, 청수, 두정</em>)로 짧게 검색해 보세요.
            <div class="alert-actions">
              <button type="button" class="btn-sm" data-action="clear-search">검색어 지우기</button>
            </div>
          </div>`;
        }
        document.getElementById("detailArea").innerHTML = renderRouteBanner() + emptyHtml;
        return;
      }

      const itemsHtml = filtered.slice(0, 40).map((st) => {
        const dirCls = st.direction === "출근" ? "go" : "off";
        const wtText = (st.work_types || []).map(formatWorkType).join(" · ");
        const matchedRoute = (st.routes || []).find((r) => (r.route_name || "").toLowerCase().includes(f.q));
        const subText = matchedRoute
          ? `노선 일치: ${matchedRoute.route_name}`
          : `${wtText} · 운행 ${(st.routes || []).length}회`;
        return `<div class="search-item" data-action="select-station" data-station-id="${esc(st.id)}">
          <div class="search-item-main">
            <div class="search-item-title">
              <span class="badge ${dirCls}">${esc(st.direction)}</span>
              <span>${esc(st.name)}</span>
            </div>
            <div class="search-item-sub">${esc(subText)}</div>
          </div>
          <span class="badge ${st.has_roundtrip_pair ? "ok" : "neutral"}">${st.has_roundtrip_pair ? "왕복" : "편도"}</span>
        </div>`;
      }).join("");
      const capNote = filtered.length > 40
        ? `<div class="sec-sub" style="text-align:center;margin-top:6px;">상위 40개만 표시 중입니다. 검색어를 더 구체적으로 입력해 보세요.</div>`
        : "";

      document.getElementById("detailArea").innerHTML = `
        ${renderRouteBanner()}
        <div class="sec-bar">
          <span class="sec-title">🔎 검색 결과 ${filtered.length}개</span>
          <span class="sec-sub">클릭하면 지도로 이동</span>
        </div>
        ${itemsHtml}${capNote}
      `;
    }

    function pushHistorySnapshot() {
      if (state.viewMode === "point" && state.activePoint) {
        state.historyStack.push({ type: "point", point: { ...state.activePoint } });
      } else if (state.viewMode === "station" && state.activeStationId) {
        state.historyStack.push({ type: "station", stationId: state.activeStationId });
      }
      if (state.historyStack.length > 10) state.historyStack.shift();
    }

    function goBackHistory() {
      const prev = state.historyStack.pop();
      if (!prev) { clearSelection(); return; }
      if (prev.type === "point") {
        analyzePoint(prev.point.lat, prev.point.lng, prev.point.label, { pushHistory: false, saveToRecent: false });
      } else if (prev.type === "station") {
        openStationDetail(prev.stationId, { pushHistory: false, panTo: true });
      }
    }

    function clearSelection() {
      clickLayer.clearLayers();
      focusLayer.clearLayers();
      clearRoutePreview(true);
      state.activePoint = null;
      state.activeStationId = null;
      state.historyStack = [];
      const f = getFilterValues();
      state.viewMode = f.q ? "search" : "overview";
      refreshCurrentView();
    }

    /* Location Analysis (H1, H2, H3, H7, H9) */
    function analyzePoint(lat, lng, label, opts = {}) {
      const { pushHistory = true, saveToRecent = true } = opts;
      if (pushHistory && state.viewMode === "station") pushHistorySnapshot();

      state.viewMode = "point";
      state.activePoint = { lat, lng, label };
      state.activeStationId = null;
      focusLayer.clearLayers();
      if (saveToRecent) saveRecent(lat, lng, label);

      clickLayer.clearLayers();
      L.circleMarker([lat, lng], {
        radius: 9, color: "#15803d", fillColor: "#22c55e", fillOpacity: 0.95, weight: 2.5
      }).addTo(clickLayer);
      L.circle([lat, lng], {
        radius: state.radiusM, color: "#16a34a", fillOpacity: 0.09, weight: 1.8, dashArray: "5 5"
      }).addTo(clickLayer);

      const pool = STATIONS.filter((s) => passesFilter(s)).map((s) => ({ ...s, _dist: haversineM(lat, lng, s.lat, s.lng) }));
      const goTop = pool.filter((s) => s.direction === "출근" && s._dist <= 3000).sort((a, b) => a._dist - b._dist).slice(0, 3);
      const offTop = pool.filter((s) => s.direction === "퇴근" && s._dist <= 3000).sort((a, b) => a._dist - b._dist).slice(0, 3);

      /* H2 & H9: Human-friendly diagnosis + recovery if out of coverage */
      let riskHtml = "";
      if (!goTop[0] && !offTop[0]) {
        const nearestAll = STATIONS
          .map((s) => ({ ...s, _dist: haversineM(lat, lng, s.lat, s.lng) }))
          .sort((a, b) => a._dist - b._dist)[0];
        const recovery = nearestAll
          ? `<br/>가장 가까운 정류장은 <strong>${formatShortDist(nearestAll._dist)}</strong> 거리의 <strong>${esc(nearestAll.name)}</strong>입니다.
             <div class="alert-actions">
               <button type="button" class="btn-sm primary" data-action="select-station" data-station-id="${esc(nearestAll.id)}">가장 가까운 정류장으로 이동</button>
               <button type="button" class="btn-sm" data-action="fit-all">천안·아산 전체 보기</button>
             </div>`
          : "";
        riskHtml = `<div class="alert-box danger"><strong>반경 3km 내 표시된 통근버스 정류장이 없습니다.</strong>${recovery}</div>`;
      } else {
        if (!goTop[0]) {
          riskHtml += `<div class="alert-box danger">반경 3km 내 <strong>출근 승차</strong> 정류장이 없습니다.</div>`;
        }
        if (!offTop[0]) {
          riskHtml += `<div class="alert-box warn">반경 3km 내 <strong>퇴근 하차</strong> 정류장이 아직 확인되지 않았습니다 (일부 권역 퇴근 데이터 수집 진행 중).</div>`;
        }
        if (goTop[0] && offTop[0]) {
          const gap = haversineM(goTop[0].lat, goTop[0].lng, offTop[0].lat, offTop[0].lng);
          if (gap <= 300 && goTop[0]._dist <= 700 && offTop[0]._dist <= 700) {
            riskHtml += `<div class="alert-box ok"><strong>출·퇴근 도보권 양호</strong> · 출근 ${formatDistWalk(goTop[0]._dist)}, 퇴근 ${formatDistWalk(offTop[0]._dist)} (두 정류장 간 ${Math.round(gap)}m)</div>`;
          } else {
            riskHtml += `<div class="alert-box warn"><strong>도보 거리 확인 필요</strong> · 최근접 출근 ${formatDistWalk(goTop[0]._dist)} / 퇴근 ${formatDistWalk(offTop[0]._dist)} (출·퇴근 간 ${Math.round(gap)}m)</div>`;
          }
        }
      }

      const radiusBtns = [300, 500, 1000].map((rm) => {
        const mins = Math.round(rm / 67);
        const lbl = rm >= 1000 ? `1km·${mins}분` : `${rm}m·${mins}분`;
        return `<button type="button" class="radius-btn ${state.radiusM === rm ? "active" : ""}" data-action="set-radius" data-radius="${rm}">${lbl}</button>`;
      }).join("");

      const summaryText =
        `[${label}] (${lat.toFixed(5)}, ${lng.toFixed(5)}) | ` +
        `출근1순위: ${goTop[0] ? `${goTop[0].name} (${formatDistWalk(goTop[0]._dist)})` : "없음"} | ` +
        `퇴근1순위: ${offTop[0] ? `${offTop[0].name} (${formatDistWalk(offTop[0]._dist)})` : "없음"}`;

      document.getElementById("detailArea").innerHTML = `
        ${renderRouteBanner()}
        <div class="detail-toolbar">
          <div class="radius-group" role="group" aria-label="도보 반경 원 크기">${radiusBtns}</div>
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn-sm" data-action="copy-summary" data-summary="${esc(summaryText)}" title="이 위치의 통근 요약 복사">📋 요약 복사</button>
            <button type="button" class="btn-sm" data-action="clear-selection">✕ 닫기</button>
          </div>
        </div>
        <div class="sec-bar">
          <span class="sec-title">📍 ${esc(label)}</span>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <a class="btn-sm land" href="${naverLandUrl(lat, lng, 16)}" target="_blank" rel="noopener noreferrer">🏠 부동산 매물 ↗</a>
            <a class="btn-sm ext" href="${naverPinUrl(lat, lng)}" target="_blank" rel="noopener noreferrer">🗺 네이버지도 ↗</a>
          </div>
        </div>
        ${riskHtml}
        <div class="sec-bar"><span class="sec-title">🔵 출근 정류장 TOP 3</span><span class="sec-sub">카드 클릭 시 위치 강조</span></div>
        ${goTop.length ? goTop.map((s) => renderStationCard(s, { lat, lng })).join("") : "<div class='sec-sub'>조건에 맞는 출근 정류장이 없습니다.</div>"}
        <div class="sec-bar"><span class="sec-title">🔴 퇴근 정류장 TOP 3</span><span class="sec-sub">카드 클릭 시 위치 강조</span></div>
        ${offTop.length ? offTop.map((s) => renderStationCard(s, { lat, lng })).join("") : "<div class='sec-sub'>조건에 맞는 퇴근 정류장이 없습니다.</div>"}
      `;
      if (isMobile() && sheetState === "collapsed") setSheetState("half");
    }

    /* Station Detail View (H3, H6) */
    function openStationDetail(stationId, opts = {}) {
      const { pushHistory = true, panTo = false } = opts;
      const st = stationById.get(stationId);
      if (!st) return;
      if (pushHistory && (state.viewMode === "point" || (state.viewMode === "station" && state.activeStationId !== stationId))) {
        pushHistorySnapshot();
      }

      state.viewMode = "station";
      state.activeStationId = st.id;
      clickLayer.clearLayers();
      const color = st.direction === "출근" ? "#1d4ed8" : "#dc2626";
      L.circle([st.lat, st.lng], { radius: 300, color, fillOpacity: 0.08, weight: 1.5, dashArray: "4 4" }).addTo(clickLayer);
      highlightStationOnMap(st, panTo);

      const backBtn = state.historyStack.length > 0
        ? `<button type="button" class="btn-sm" data-action="go-back">← 이전 화면</button>`
        : "";
      let pairedHtml = "";
      if (st.paired_opposite_stations && st.paired_opposite_stations.length > 0) {
        pairedHtml = `<div class="sec-bar"><span class="sec-title">⇄ 도보 4분(300m) 내 반대편 정류장</span><span class="sec-sub">클릭해 상세 보기</span></div>` +
          st.paired_opposite_stations.map((p) => {
            const pDirCls = p.direction === "출근" ? "go" : "off";
            return `<div class="card clickable" data-action="select-station" data-station-id="${esc(p.station_id)}">
              <div class="card-top">
                <div class="card-name">
                  <span class="badge ${pDirCls}">${esc(p.direction)}</span>
                  <span>${esc(p.name)}</span>
                </div>
                <span class="dist">${formatDistWalk(p.distance_m)}</span>
              </div>
              <div class="meta">
                <span class="badge neutral">운행 ${p.route_count}회</span>
                <a class="btn-sm ext" href="${naverPinUrl(p.lat, p.lng)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">📍 네이버지도 ↗</a>
                <a class="btn-sm land" href="${naverLandUrl(p.lat, p.lng, 16)}" target="_blank" rel="noopener noreferrer" data-stop-prop="1">🏠 주변매물 ↗</a>
              </div>
            </div>`;
          }).join("");
      }

      document.getElementById("detailArea").innerHTML = `
        ${renderRouteBanner()}
        <div class="detail-toolbar">
          <div>${backBtn}</div>
          <button type="button" class="btn-sm" data-action="clear-selection">✕ 닫기</button>
        </div>
        <div class="sec-bar"><span class="sec-title">정류장 상세 정보</span><span class="sec-sub">노선 클릭 시 경로 표시</span></div>
        ${renderStationCard(st, null)}
        ${pairedHtml}
      `;
      if (isMobile() && sheetState === "collapsed") setSheetState("half");
    }

    /* Render Markers & Sync Everything (H1, H5) */
    function renderMarkers() {
      syncFilterChipStyles();
      const f = getFilterValues();
      markerLayer.clearLayers();
      const filtered = STATIONS.filter((s) => passesFilter(s, f));

      /* H1: Live visible count status */
      const visGo = filtered.filter((s) => s.direction === "출근").length;
      const visOff = filtered.filter((s) => s.direction === "퇴근").length;
      document.getElementById("visibleCountText").innerHTML =
        `표시 중 <strong>${filtered.length}</strong> / ${STATIONS.length}개 (출근 ${visGo} · 퇴근 ${visOff})`;

      /* H5: Preventive guard when mutually exclusive checkboxes leave 0 results */
      if (!f.go && !f.off) {
        renderSystemAlert(
          "warn",
          "<strong>출근</strong>과 <strong>퇴근</strong> 필터가 모두 꺼져 있어 지도에 정류장이 표시되지 않습니다.",
          `<button type="button" class="btn-sm primary" data-action="enable-directions">출·퇴근 모두 켜기</button>`
        );
      } else if (!f.normal && !f.shift) {
        renderSystemAlert(
          "warn",
          "<strong>일반</strong>과 <strong>교대조</strong> 필터가 모두 꺼져 있어 지도에 정류장이 표시되지 않습니다.",
          `<button type="button" class="btn-sm primary" data-action="enable-worktypes">일반·교대조 모두 켜기</button>`
        );
      } else if (!state.tileErrorShown) {
        renderSystemAlert("", "");
      }

      const r = isMobile() ? 9 : 7;
      for (const st of filtered) {
        const color = st.direction === "출근" ? "#1d4ed8" : "#dc2626";
        const marker = L.circleMarker([st.lat, st.lng], {
          radius: r, color: "#ffffff", weight: 2, fillColor: color, fillOpacity: 0.9
        });
        marker.bindTooltip(`[${st.direction}] ${st.name} (${st.route_count}회)`, { direction: "top" });
        marker.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          openStationDetail(st.id, { pushHistory: true, panTo: false });
        });
        marker.addTo(markerLayer);
      }

      /* H1: Keep side panel synchronized with current filter/search */
      if (f.q && state.viewMode !== "station") {
        state.viewMode = "search";
        renderSearchResultsPanel(filtered);
      } else if (!f.q && state.viewMode === "search") {
        state.viewMode = state.activePoint ? "point" : "overview";
        refreshCurrentView();
      } else if (state.viewMode === "point" && state.activePoint) {
        analyzePoint(state.activePoint.lat, state.activePoint.lng, state.activePoint.label, { pushHistory: false, saveToRecent: false });
      } else if (state.viewMode === "overview") {
        renderOverviewPanel();
      }
      return filtered;
    }

    function refreshCurrentView() {
      const f = getFilterValues();
      if (state.viewMode === "point" && state.activePoint) {
        analyzePoint(state.activePoint.lat, state.activePoint.lng, state.activePoint.label, { pushHistory: false, saveToRecent: false });
      } else if (state.viewMode === "station" && state.activeStationId) {
        openStationDetail(state.activeStationId, { pushHistory: false, panTo: false });
      } else if (state.viewMode === "search" || f.q) {
        renderSearchResultsPanel(STATIONS.filter((s) => passesFilter(s, f)));
      } else {
        renderOverviewPanel();
      }
    }

    function fitAllVisibleStations() {
      const filtered = STATIONS.filter((s) => passesFilter(s));
      if (filtered.length > 0) {
        const bounds = L.latLngBounds(filtered.map((s) => [s.lat, s.lng]));
        map.fitBounds(bounds.pad(0.08), { maxZoom: 14 });
        showToast(`표시 중인 ${filtered.length}개 정류장 전체 범위로 맞췄습니다.`);
      } else {
        map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
        showToast("천안·아산 기본 중심으로 이동했습니다.");
      }
    }

    function resetAllFilters(keepSearch = false) {
      if (!keepSearch) searchInput.value = "";
      document.getElementById("chkGo").checked = true;
      document.getElementById("chkOff").checked = true;
      document.getElementById("chkNormal").checked = true;
      document.getElementById("chkShift").checked = true;
      document.getElementById("chkPairOnly").checked = false;
      renderMarkers();
      showToast(keepSearch ? "체크박스 필터를 해제했습니다." : "모든 검색어와 필터를 초기화했습니다.");
    }

    /* H1 & H9: GPS Location with Loading Feedback & Actionable Recovery */
    function requestMyLocation() {
      const btn = document.getElementById("gpsBtn");
      if (!navigator.geolocation) {
        renderSystemAlert(
          "danger",
          "이 브라우저는 GPS 위치 기능을 지원하지 않습니다. 지도에서 원하는 위치를 직접 클릭해 확인해 주세요."
        );
        return;
      }
      if (state.gpsLoading) return;
      state.gpsLoading = true;
      btn.disabled = true;
      btn.textContent = "⏳ 확인 중...";
      showToast("현재 위치를 확인하고 있습니다...");

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.gpsLoading = false;
          btn.disabled = false;
          btn.textContent = "📍 내위치";
          renderSystemAlert("", "");
          const { latitude, longitude } = pos.coords;
          map.flyTo([latitude, longitude], 15, { duration: 0.6 });
          analyzePoint(latitude, longitude, "내 현재 위치");
          showToast("현재 위치 기준으로 주변 정류장을 찾았습니다.");
        },
        (err) => {
          state.gpsLoading = false;
          btn.disabled = false;
          btn.textContent = "📍 내위치";
          let reason = "현재 위치를 가져오지 못했습니다.";
          if (err.code === 1) {
            reason = "브라우저의 위치 권한이 거부되었습니다. 주소창 왼쪽 권한 설정에서 위치 접근을 허용해 주세요.";
          } else if (err.code === 2) {
            reason = "GPS/네트워크 위치 신호를 수신하지 못했습니다. 실외나 Wi-Fi 연결 상태에서 다시 시도해 주세요.";
          } else if (err.code === 3) {
            reason = "위치 확인 시간이 초과되었습니다. 잠시 후 다시 시도하거나 지도에서 직접 위치를 클릭해 주세요.";
          }
          if (location.protocol === "file:") {
            reason += " (로컬 HTML 파일 환경에서는 일부 모바일 브라우저가 GPS를 제한할 수 있습니다.)";
          }
          renderSystemAlert(
            "danger",
            `<strong>위치 확인 실패</strong> · ${esc(reason)}`,
            `<button type="button" class="btn-sm primary" data-action="retry-gps">다시 시도</button>
             <button type="button" class="btn-sm" data-action="fit-all">천안·아산 중심으로 이동</button>`
          );
          if (isMobile() && sheetState === "collapsed") setSheetState("half");
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }

    /* Delegated Panel Event Handler (Safe against special characters in names) */
    document.getElementById("panel").addEventListener("click", (e) => {
      if (e.target.closest("[data-stop-prop='1']")) return;
      const target = e.target.closest("[data-action]");
      if (!target) return;
      const action = target.dataset.action;

      if (action === "enable-directions") {
        document.getElementById("chkGo").checked = true;
        document.getElementById("chkOff").checked = true;
        renderMarkers();
      } else if (action === "enable-worktypes") {
        document.getElementById("chkNormal").checked = true;
        document.getElementById("chkShift").checked = true;
        renderMarkers();
      } else if (action === "reset-filters-keep-search") {
        resetAllFilters(true);
      } else if (action === "clear-search") {
        searchInput.value = "";
        renderMarkers();
        searchInput.focus();
      } else if (action === "retry-gps") {
        requestMyLocation();
      } else if (action === "fit-all") {
        fitAllVisibleStations();
      } else if (action === "clear-route") {
        clearRoutePreview();
      } else if (action === "clear-selection") {
        clearSelection();
      } else if (action === "go-back") {
        goBackHistory();
      } else if (action === "clear-recents") {
        try { localStorage.removeItem(RECENT_STORAGE_KEY); } catch {}
        renderOverviewPanel();
        showToast("최근 확인 위치 기록을 비웠습니다.");
      } else if (action === "jump-area") {
        const lat = Number(target.dataset.lat), lng = Number(target.dataset.lng), zoom = Number(target.dataset.zoom || 15);
        map.flyTo([lat, lng], zoom, { duration: 0.5 });
        showToast(`${target.dataset.label} 권역으로 이동했습니다.`);
      } else if (action === "open-recent") {
        const lat = Number(target.dataset.lat), lng = Number(target.dataset.lng);
        map.flyTo([lat, lng], 15, { duration: 0.5 });
        analyzePoint(lat, lng, target.dataset.label, { saveToRecent: false });
      } else if (action === "set-radius") {
        state.radiusM = Number(target.dataset.radius);
        if (state.activePoint) {
          analyzePoint(state.activePoint.lat, state.activePoint.lng, state.activePoint.label, { pushHistory: false, saveToRecent: false });
        }
      } else if (action === "copy-summary") {
        const text = target.dataset.summary || "";
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text)
            .then(() => showToast("통근 요약 정보를 클립보드에 복사했습니다."))
            .catch(() => showToast("복사에 실패했습니다. 수동으로 확인해 주세요."));
        } else {
          showToast("이 환경에서는 자동 복사가 제한됩니다.");
        }
      } else if (action === "toggle-routes") {
        e.stopPropagation();
        const stId = target.dataset.stationId;
        if (state.expandedCards.has(stId)) state.expandedCards.delete(stId);
        else state.expandedCards.add(stId);
        refreshCurrentView();
      } else if (action === "preview-route") {
        e.stopPropagation();
        previewRoute(target.dataset.routeId);
      } else if (action === "select-station") {
        openStationDetail(target.dataset.stationId, { pushHistory: true, panTo: true });
      } else if (action === "focus-station") {
        const st = stationById.get(target.dataset.stationId);
        if (st) {
          state.activeStationId = st.id;
          highlightStationOnMap(st, true);
          showToast(`[${st.direction}] ${st.name} 위치를 지도에 강조했습니다.`);
        }
      }
    });

    /* Map & Control Event Bindings */
    map.on("click", (e) => analyzePoint(e.latlng.lat, e.latlng.lng, "선택 위치"));
    document.getElementById("gpsBtn").addEventListener("click", requestMyLocation);
    document.getElementById("fitAllBtn").addEventListener("click", fitAllVisibleStations);
    resetFiltersBtn.addEventListener("click", () => resetAllFilters(false));
    clearSearchBtn.addEventListener("click", () => {
      searchInput.value = "";
      renderMarkers();
      searchInput.focus();
    });

    function tryImportNaverInput(rawVal) {
      const parsed = parseNaverUrlOrCoords(rawVal);
      if (!parsed) return false;
      searchInput.value = "";
      renderMarkers();
      map.flyTo([parsed.lat, parsed.lng], 16, { duration: 0.55 });
      analyzePoint(parsed.lat, parsed.lng, parsed.label);
      showToast(`${parsed.label}로 이동해 주변 정류장을 분석했습니다.`);
      return true;
    }

    searchInput.addEventListener("input", () => {
      if (tryImportNaverInput(searchInput.value)) return;
      renderMarkers();
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        if (tryImportNaverInput(searchInput.value)) {
          e.preventDefault();
          return;
        }
        const matches = STATIONS.filter((s) => passesFilter(s));
        if (matches.length > 0) {
          e.preventDefault();
          openStationDetail(matches[0].id, { pushHistory: true, panTo: true });
        }
      }
    });
    filterIds.forEach((id) => {
      document.getElementById(id).addEventListener("change", renderMarkers);
    });

    /* H10: Help Modal Controls */
    const helpModal = document.getElementById("helpModal");
    function setHelpModal(open) {
      helpModal.classList.toggle("open", open);
      if (open) document.getElementById("helpCloseBtn").focus();
    }
    document.getElementById("helpBtn").addEventListener("click", () => setHelpModal(true));
    document.getElementById("helpCloseBtn").addEventListener("click", () => setHelpModal(false));
    helpModal.addEventListener("click", (e) => { if (e.target === helpModal) setHelpModal(false); });

    /* H3 & H7: Global Keyboard Shortcuts (/, Esc) */
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== searchInput && !helpModal.classList.contains("open")) {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      } else if (e.key === "Escape") {
        if (helpModal.classList.contains("open")) {
          setHelpModal(false);
        } else if (state.activeRouteId) {
          clearRoutePreview();
          showToast("노선 경로 표시를 해제했습니다.");
        } else if (searchInput.value) {
          searchInput.value = "";
          renderMarkers();
        } else if (state.viewMode !== "overview") {
          clearSelection();
        }
      }
    });

    /* Initial Render */
    renderMarkers();
    renderOverviewPanel();
  </script>
</body>
</html>
"""


def export_local_map(
    master_path: Path = OUTPUT_DIR / "shuttle_master.json",
    out_html: Path = OUTPUT_DIR / "shuttle_map.html",
) -> Path:
    master = json.loads(master_path.read_text(encoding="utf-8"))
    html = HTML_TEMPLATE.replace("__MASTER_JSON__", json.dumps(master, ensure_ascii=False))
    out_html.write_text(html, encoding="utf-8")
    print(f"Exported local mobile-friendly map -> {out_html} ({len(master.get('stations', []))} stations)")
    return out_html


def bundle_mobile_script(ext_dir: Path) -> str:
    """Keep the mobile view usable even without a working MV3 message channel."""
    source = (ext_dir / "mobile.js").read_text(encoding="utf-8")
    master = json.loads((ext_dir / "data/shuttle_master.json").read_bytes())
    if master.get("mobile_commute", {}).get("routes"):
        master = {key: master[key] for key in ("mobile_commute", "service_day_notices") if key in master}
    css = (ext_dir / "mobile.css").read_text(encoding="utf-8")
    if not css.strip() or not (master.get("mobile_commute") or master.get("routes")):
        raise ValueError("Missing mobile stylesheet or timetable")
    # Quote data as a string, never as executable source or HTML. Parse only on mobile.
    def literal(value):
        return (json.dumps(value, ensure_ascii=False).replace("<", r"\u003c")
                .replace("\u2028", r"\u2028").replace("\u2029", r"\u2029"))

    data = json.dumps(master, ensure_ascii=False, separators=(",", ":"))
    marker = "/* MOBILE_BUNDLE */ null"
    if source.count(marker) != 1:
        raise ValueError("Missing mobile bundle insertion point")
    return source.replace(marker, f"{{ css: {literal(css)}, read: () => JSON.parse({literal(data)}) }}")


def package_extension_zip(
    ext_dir: Path = EXTENSION_DIR,
    out_zip: Path = OUTPUT_DIR / "samsung_shuttle_extension.zip",
) -> Path:
    """Bundle chrome_extension/ into a ready-to-install ZIP for mobile & desktop Chromium browsers."""
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(ext_dir.rglob("*")):
            if path.is_file() and path.name != ".gitkeep":
                name = path.relative_to(ext_dir).as_posix()
                if name == "mobile.js" and (ext_dir / "data/shuttle_master.json").is_file():
                    zf.writestr(name, bundle_mobile_script(ext_dir).encode("utf-8"))
                else:
                    zf.write(path, arcname=name)
    print(f"Packaged Chrome extension ZIP -> {out_zip}")
    return out_zip


if __name__ == "__main__":
    export_local_map()
    package_extension_zip()
