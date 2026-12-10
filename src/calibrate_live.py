"""Live 3-point mapDaum calibration script (Anchor Jump + Visual Odometry)."""

from __future__ import annotations

import json
import time
from pathlib import Path

from src.calibration import (
    CalibrationPoint,
    DEFAULT_CENTER_X,
    DEFAULT_CENTER_Y,
    fit_calibration,
    haversine_m,
)
from src.detector import estimate_map_shift
from src.device import UvisDevice

ROOT = Path(__file__).resolve().parents[1]
ANCHORS_PATH = ROOT / "config" / "anchors.json"
CALIBRATION_PATH = ROOT / "config" / "calibration.json"


def run_live_calibration() -> Path:
    t0 = time.time()
    cfg = json.loads(ANCHORS_PATH.read_text(encoding="utf-8"))
    anchors = cfg["calibration_anchors"][:3]
    assert len(anchors) >= 3, "Need at least 3 calibration anchors."

    dev = UvisDevice()
    dev.open_map_search("출근")

    frames = []
    for a in anchors:
        print(f"[캘리브레이션] Anchor 이동: {a['name']} ({a['query']})")
        dev.jump_to_address(a["query"])
        frames.append((a, dev.screenshot_bgr()))

    # Measure pairwise map content shifts between overlapping anchors:
    # A0 -> A1 and A1 -> A2
    (a0, img0), (a1, img1), (a2, img2) = frames
    dx01, dy01, conf01 = estimate_map_shift(img0, img1)
    dx12, dy12, conf12 = estimate_map_shift(img1, img2)
    print(f"  shift A0->A1: dx={dx01:.1f}, dy={dy01:.1f}, conf={conf01:.3f}")
    print(f"  shift A1->A2: dx={dx12:.1f}, dy={dy12:.1f}, conf={conf12:.3f}")

    if conf01 < 0.50 or conf12 < 0.50:
        raise RuntimeError(
            f"Low overlap confidence during calibration (conf01={conf01}, conf12={conf12}). "
            "Pick calibration anchors within 300~800m of each other."
        )

    # Express all 3 anchor centers in the pixel coordinate frame of A0:
    # When camera moves from A0 to A1, map content shifts by (dx01, dy01),
    # meaning A1's location in A0's frame was at (cx - dx01, cy - dy01).
    cx, cy = DEFAULT_CENTER_X, DEFAULT_CENTER_Y
    p0 = CalibrationPoint(a0["name"], a0["lat"], a0["lng"], cx, cy)
    p1 = CalibrationPoint(a1["name"], a1["lat"], a1["lng"], cx - dx01, cy - dy01)
    p2 = CalibrationPoint(a2["name"], a2["lat"], a2["lng"], cx - dx01 - dx12, cy - dy01 - dy12)

    # Fit on A0 & A2 (longest baseline), validate on A1 (3rd anchor)
    cal = fit_calibration([p0, p2], center_x=cx, center_y=cy)
    pred_lat, pred_lng = cal.pixel_to_latlng(p1.px, p1.py, a0["lat"], a0["lng"])
    err_m = haversine_m(a1["lat"], a1["lng"], pred_lat, pred_lng)

    # Refit on all 3 points for best accuracy while recording hold-out validation error
    cal_all = fit_calibration([p0, p1, p2], center_x=cx, center_y=cy)
    cal_all.validation_error_m = round(err_m, 2)
    cal_all.notes = f"3-point calibrated ({a0['name']}, {a1['name']}, {a2['name']}); holdout_err={err_m:.2f}m"
    cal_all.save(CALIBRATION_PATH)

    m_y, m_x = cal_all.meters_per_pixel()
    elapsed = time.time() - t0
    print(
        f"[캘리브레이션 완료] k_lat={cal_all.k_lat:.8e}, k_lng={cal_all.k_lng:.8e} "
        f"(~{m_y:.3f} m/px Y, {m_x:.3f} m/px X)"
    )
    print(f"  3번째 기준점 검증 오차: {err_m:.2f} m (목표 <= 30.0 m) / 소요 {elapsed:.1f}s")
    if err_m > 30.0:
        print("  [주의] 검증 오차가 30m를 초과했습니다. 주소 지오코딩 위치를 확인하세요.")
    return CALIBRATION_PATH


if __name__ == "__main__":
    run_live_calibration()
