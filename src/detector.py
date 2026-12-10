"""OpenCV STOP marker detector, Visual Odometry shift estimator, and UVIS XML parsers."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import Sequence

import cv2
import numpy as np


def load_image_bgr(path: str | Path) -> np.ndarray:
    """Unicode-safe image loader for Windows paths containing Korean characters."""
    data = np.fromfile(str(path), dtype=np.uint8)
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        raise FileNotFoundError(f"Could not decode image: {path}")
    return img

DEFAULT_MAP_BOUNDS = (0, 239, 1080, 2310)
DEFAULT_ODOMETRY_BOUNDS = (0, 425, 1080, 2090)

# Measured on 1080x2400 UVIS BUS Kakao Map screenshots:
# Red STOP circle diameter is ~78px (radius ~39px), pin tip is 61px below circle center.
STOP_CIRCLE_RADIUS_PX = 39.0
PIN_TIP_Y_OFFSET_PX = 61.0
BOUNDS_RE = re.compile(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]")
STATION_ORDER_RE = re.compile(r"^(\d+)\.\s*(.+)$")


@dataclass(frozen=True)
class StopMarker:
    """Detected red circular STOP marker and its map pin tip coordinates."""

    cx: float
    cy: float
    pin_x: float
    pin_y: float
    radius: float
    area: int
    white_pixels: int
    overlapped: bool
    clipped: bool


def _build_red_mask(image_bgr: np.ndarray, map_bounds: tuple[int, int, int, int]) -> np.ndarray:
    """Create binary mask for saturated red pixels inside map_bounds."""
    x1, y1, x2, y2 = map_bounds
    h, w = image_bgr.shape[:2]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(w, x2), min(h, y2)

    hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)
    m1 = cv2.inRange(hsv, (0, 140, 120), (10, 255, 255))
    m2 = cv2.inRange(hsv, (170, 140, 120), (180, 255, 255))
    mask = cv2.bitwise_or(m1, m2)

    roi_mask = np.zeros_like(mask)
    roi_mask[y1:y2, x1:x2] = mask[y1:y2, x1:x2]
    # Mask out top search bar & bottom "주변 정류장" button overlay on mapDaum
    roi_mask[: min(h, 420), :] = 0
    roi_mask[max(0, 2110) :, : min(w, 310)] = 0
    return roi_mask


def _count_white_interior(image_bgr: np.ndarray, cx: float, cy: float, r: int = 28) -> int:
    """Count bright white pixels ('STOP' text) inside a candidate marker center."""
    h, w = image_bgr.shape[:2]
    x1 = max(0, int(round(cx)) - r)
    y1 = max(0, int(round(cy)) - r)
    x2 = min(w, int(round(cx)) + r)
    y2 = min(h, int(round(cy)) + r)
    if x2 <= x1 or y2 <= y1:
        return 0
    patch = image_bgr[y1:y2, x1:x2]
    white = (patch[:, :, 0] > 220) & (patch[:, :, 1] > 220) & (patch[:, :, 2] > 220)
    return int(np.sum(white))


def detect_stop_markers(
    image_bgr: np.ndarray,
    map_bounds: tuple[int, int, int, int] = DEFAULT_MAP_BOUNDS,
    pin_y_offset: float = PIN_TIP_Y_OFFSET_PX,
) -> list[StopMarker]:
    """Detect red STOP markers using HSV red mask + Distance Transform peak separation.

    Reliably rejects the smaller translucent pink 'my location' dot (~46x46px) by
    requiring radius >= 26px (via filled disk distance transform) and white 'STOP'
    interior pixels.
    """
    red_mask = _build_red_mask(image_bgr, map_bounds)

    # Close the white 'STOP' text holes inside each red disk so distanceTransform
    # produces a clean single peak at each marker center (or multiple peaks when
    # two markers overlap).
    kernel_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19))
    filled = cv2.morphologyEx(red_mask, cv2.MORPH_CLOSE, kernel_close)
    kernel_open = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    filled = cv2.morphologyEx(filled, cv2.MORPH_OPEN, kernel_open)

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(filled, connectivity=8)
    h, w = image_bgr.shape[:2]
    markers: list[StopMarker] = []

    for lbl in range(1, num_labels):
        bx, by, bw, bh, comp_area = stats[lbl]
        if comp_area < 2400:
            # Rejects small icons and the 46x46 (~1688px) my-location red dot
            continue

        comp_mask = np.pad(
            (labels[by : by + bh, bx : bx + bw] == lbl).astype(np.uint8),
            pad_width=1,
            mode="constant",
            constant_values=0,
        )
        dist = cv2.distanceTransform(comp_mask, cv2.DIST_L2, 5)[1:-1, 1:-1]
        max_r = float(dist.max())
        if max_r < 25.0:
            continue

        # Local maxima of distance transform separate partially overlapped markers
        dilated = cv2.dilate(dist, np.ones((27, 27), np.uint8))
        peak_mask = (dist == dilated) & (dist >= max(25.0, max_r * 0.72))
        ys, xs = np.where(peak_mask)

        # Group adjacent equal-height pixels belonging to the same peak
        peaks: list[tuple[float, float, float]] = []
        used = np.zeros(len(xs), dtype=bool)
        order = np.argsort(-dist[ys, xs])
        for idx in order:
            if used[idx]:
                continue
            px0, py0 = float(xs[idx]), float(ys[idx])
            r0 = float(dist[ys[idx], xs[idx]])
            # Merge peaks closer than 22px (single circle plateau)
            near = ((xs - px0) ** 2 + (ys - py0) ** 2) < (22.0 ** 2)
            used[near] = True
            peaks.append((bx + float(np.mean(xs[near])), by + float(np.mean(ys[near])), r0))

        # Check if component is an overlapped pair even when centers are < 22px apart
        # (single unclipped marker has filled area ~4750-4950px, w~78, h~78)
        raw_red_area = int(np.sum(red_mask[by : by + bh, bx : bx + bw] > 0))
        is_tight_overlap = (len(peaks) > 1) or (raw_red_area > 4750) or (max(bw, bh) > 84)
        clipped = (bx <= 2) or (bx + bw >= w - 2) or (by <= map_bounds[1] + 2) or (by + bh >= map_bounds[3] - 2)

        for cx, cy, peak_r in peaks:
            # Refine cx for horizontally clipped edge markers so pin_x stays accurate
            adj_cx = cx
            if clipped and bw < 74:
                if bx <= 2:
                    adj_cx = float(bx + bw) - STOP_CIRCLE_RADIUS_PX
                elif bx + bw >= w - 2:
                    adj_cx = float(bx) + STOP_CIRCLE_RADIUS_PX

            white_px = _count_white_interior(image_bgr, cx, cy)
            if white_px < 35:
                continue

            markers.append(
                StopMarker(
                    cx=round(adj_cx, 1),
                    cy=round(cy, 1),
                    pin_x=round(adj_cx, 1),
                    pin_y=round(cy + pin_y_offset, 1),
                    radius=round(peak_r, 1),
                    area=raw_red_area,
                    white_pixels=white_px,
                    overlapped=is_tight_overlap,
                    clipped=clipped,
                )
            )

    markers.sort(key=lambda m: (round(m.cy / 40.0), m.cx))
    return markers


def _mask_markers_and_ui(image_bgr: np.ndarray) -> np.ndarray:
    """Return boolean mask (True = clean map pixel) excluding STOP markers & UI widgets."""
    h, w = image_bgr.shape[:2]
    valid = np.ones((h, w), dtype=bool)
    # Exclude top header/search bar and bottom buttons/kakao logo
    valid[:430, :] = False
    valid[2090:, :] = False
    # Exclude my-location button [922,455][1044,577]
    valid[445:590, 910:1060] = False

    # Exclude STOP markers and their gray label boxes beneath them
    for m in detect_stop_markers(image_bgr):
        x1 = max(0, int(m.cx) - 140)
        x2 = min(w, int(m.cx) + 140)
        y1 = max(0, int(m.cy) - 55)
        y2 = min(h, int(m.cy) + 135)
        valid[y1:y2, x1:x2] = False
    return valid


def estimate_map_shift(
    prev_bgr: np.ndarray,
    curr_bgr: np.ndarray,
    bounds: tuple[int, int, int, int] = DEFAULT_ODOMETRY_BOUNDS,
    patch_size: int = 220,
    expected_shift: tuple[float, float] | None = None,
) -> tuple[float, float, float]:
    """Estimate map content shift (image_dx_px, image_dy_px, confidence) between two frames.

    Uses multi-patch normalized cross-correlation (TM_CCOEFF_NORMED) with STOP markers
    masked out and median inlier consensus. If expected_shift=(edx, edy) is provided
    from the finger swipe vector, rejects physically impossible false matches.
    Convention: a feature at (x, y) in prev_bgr moves to (x + dx, y + dy) in curr_bgr.
    """
    x1, y1, x2, y2 = bounds
    prev_gray = cv2.cvtColor(prev_bgr, cv2.COLOR_BGR2GRAY)
    curr_gray = cv2.cvtColor(curr_bgr, cv2.COLOR_BGR2GRAY)

    prev_valid = _mask_markers_and_ui(prev_bgr)
    curr_roi = curr_gray[y1:y2, x1:x2]

    # Sample a 3x5 grid of candidate template patches from prev_bgr
    half = patch_size // 2
    xs = np.linspace(x1 + half + 30, x2 - half - 30, 3, dtype=int)
    ys = np.linspace(y1 + half + 30, y2 - half - 30, 5, dtype=int)

    votes: list[tuple[float, float, float]] = []
    for py in ys:
        for px in xs:
            p_y1, p_y2 = py - half, py + half
            p_x1, p_x2 = px - half, px + half
            if float(np.mean(prev_valid[p_y1:p_y2, p_x1:p_x2])) < 0.70:
                continue
            # If expected_shift is known, skip patches predicted to scroll off-screen
            if expected_shift is not None:
                edx, edy = expected_shift
                pred_cx, pred_cy = px + edx, py + edy
                if not (x1 + half * 0.5 <= pred_cx <= x2 - half * 0.5 and y1 + half * 0.5 <= pred_cy <= y2 - half * 0.5):
                    continue
            tmpl = prev_gray[p_y1:p_y2, p_x1:p_x2]
            if float(np.std(tmpl)) < 6.0:
                continue

            res = cv2.matchTemplate(curr_roi, tmpl, cv2.TM_CCOEFF_NORMED)
            _, max_val, _, max_loc = cv2.minMaxLoc(res)
            if max_val < 0.65:
                continue
            matched_x1 = x1 + max_loc[0]
            matched_y1 = y1 + max_loc[1]
            dx = float(matched_x1 - p_x1)
            dy = float(matched_y1 - p_y1)

            # Physical sanity gate against finger swipe vector
            if expected_shift is not None:
                edx, edy = expected_shift
                tol_x = max(180.0, abs(edx) * 0.90)
                tol_y = max(200.0, abs(edy) * 0.90)
                if abs(dx - edx) > tol_x or abs(dy - edy) > tol_y:
                    continue

            votes.append((dx, dy, float(max_val)))

    if not votes:
        return (0.0, 0.0, 0.0)

    dxs = np.array([v[0] for v in votes])
    dys = np.array([v[1] for v in votes])
    scores = np.array([v[2] for v in votes])

    # Find largest tight cluster within 5px (more robust than raw median when outliers exist)
    best_inliers = None
    best_count = 0
    for i in range(len(votes)):
        inl = (np.abs(dxs - dxs[i]) <= 5.0) & (np.abs(dys - dys[i]) <= 5.0)
        cnt = int(np.sum(inl))
        if cnt > best_count or (cnt == best_count and best_inliers is not None and float(np.mean(scores[inl])) > float(np.mean(scores[best_inliers]))):
            best_count = cnt
            best_inliers = inl

    if best_inliers is None or best_count == 0:
        return (0.0, 0.0, 0.0)

    final_dx = float(np.median(dxs[best_inliers]))
    final_dy = float(np.median(dys[best_inliers]))
    mean_score = float(np.mean(scores[best_inliers]))
    # Require >= 2 agreeing patches for high confidence (or 1 very high >0.92 match)
    if best_count >= 2:
        conf = mean_score
    else:
        conf = mean_score * 0.70
    return (final_dx, final_dy, round(conf, 4))


# ---------- UVIS BUS XML Parsers ----------


def parse_search_station_name(xml_str: str) -> tuple[str | None, str | None]:
    """Parse (bus_type, station_name) from Tap-to-Read route list XML.

    Returns (None, None) if XML is not the station route list screen.
    """
    root = ET.fromstring(xml_str)
    bus_type = None
    search_type = None
    station_name = None

    for elem in root.iter("node"):
        rid = elem.attrib.get("resource-id", "")
        text = (elem.attrib.get("text") or "").strip()
        if rid == "kr.co.s1.uvisgen:id/tvBusType":
            bus_type = text
        elif rid == "kr.co.s1.uvisgen:id/tvSearchType":
            search_type = text
        elif rid == "kr.co.s1.uvisgen:id/tvSearchString":
            station_name = text

    if search_type == "정류장명" and station_name:
        return (bus_type, station_name)
    return (None, None)


def parse_station_list_etas(xml_str: str) -> list[dict]:
    """Parse per-stop expected arrival times from '노선보기 -> 정류장목록' popup XML."""
    root = ET.fromstring(xml_str)
    rows: list[dict] = []
    for elem in root.iter("node"):
        if elem.attrib.get("resource-id") != "kr.co.s1.uvisgen:id/lLayout_item":
            continue
        top_txt = ""
        bot_txt = ""
        for child in elem.iter("node"):
            rid = child.attrib.get("resource-id", "")
            if rid == "kr.co.s1.uvisgen:id/txtTop":
                top_txt = (child.attrib.get("text") or "").strip()
            elif rid == "kr.co.s1.uvisgen:id/txtBottom":
                bot_txt = (child.attrib.get("text") or "").strip()
        if not top_txt:
            continue
        m = STATION_ORDER_RE.match(top_txt)
        if m:
            order = int(m.group(1))
            name = m.group(2).strip()
        else:
            order = len(rows) + 1
            name = top_txt
        rows.append({"order": order, "name": name, "eta": bot_txt})
    return rows


def parse_timetable_regions(xml_str: str) -> list[dict]:
    """Parse (departure, region, route_name) rows from '한눈에 보이는 시간표' XML."""
    root = ET.fromstring(xml_str)
    rows: list[dict] = []
    for elem in root.iter("node"):
        if elem.attrib.get("resource-id") != "kr.co.s1.uvisgen:id/lLayoutParent":
            continue
        dep = ""
        area = ""
        route = ""
        for child in elem.iter("node"):
            rid = child.attrib.get("resource-id", "")
            txt = (child.attrib.get("text") or "").strip()
            if rid == "kr.co.s1.uvisgen:id/tvDepTime":
                dep = txt
            elif rid == "kr.co.s1.uvisgen:id/tvArea":
                area = txt
            elif rid == "kr.co.s1.uvisgen:id/tvRouteName":
                route = txt
        if dep and route:
            rows.append({"departure": dep, "region": area, "route_name": route})
    return rows
