"""Linear geo-pixel calibration and distance utilities for UVIS BUS Kakao map."""

from __future__ import annotations

import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterable, Sequence

EARTH_RADIUS_M = 6_371_000.0
DEFAULT_CENTER_X = 540.0
DEFAULT_CENTER_Y = 1274.5


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Return great-circle distance in meters between two WGS84 coordinates."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return EARTH_RADIUS_M * c


@dataclass
class CalibrationPoint:
    """Pixel offset from map center paired with a known WGS84 coordinate."""

    name: str
    lat: float
    lng: float
    px: float
    py: float


@dataclass
class MapCalibration:
    """Linear degree-per-pixel scale at a fixed Kakao map zoom level."""

    k_lat: float  # degrees latitude per pixel (positive; screen y grows southward)
    k_lng: float  # degrees longitude per pixel (positive; screen x grows eastward)
    center_x: float = DEFAULT_CENTER_X
    center_y: float = DEFAULT_CENTER_Y
    validation_error_m: float | None = None
    notes: str = ""

    def pixel_to_latlng(
        self,
        pin_x: float,
        pin_y: float,
        center_lat: float,
        center_lng: float,
    ) -> tuple[float, float]:
        """Convert screen pixel (pin_x, pin_y) to (lat, lng) given current map center."""
        lat = center_lat - (pin_y - self.center_y) * self.k_lat
        lng = center_lng + (pin_x - self.center_x) * self.k_lng
        return (lat, lng)

    def latlng_to_pixel(
        self,
        lat: float,
        lng: float,
        center_lat: float,
        center_lng: float,
    ) -> tuple[float, float]:
        """Convert (lat, lng) to screen pixel (x, y) given current map center."""
        px = self.center_x + (lng - center_lng) / self.k_lng
        py = self.center_y - (lat - center_lat) / self.k_lat
        return (px, py)

    def shift_center(
        self,
        center_lat: float,
        center_lng: float,
        image_dx_px: float,
        image_dy_px: float,
    ) -> tuple[float, float]:
        """Update map center (lat, lng) after map content moved by (image_dx_px, image_dy_px).

        Convention: if a map feature appeared at (x, y) in the previous frame and
        appears at (x + image_dx_px, y + image_dy_px) in the current frame:
        - image_dx_px > 0 means content moved right => camera panned WEST => lng decreases.
        - image_dy_px > 0 means content moved down  => camera panned NORTH => lat increases.
        """
        new_lat = center_lat + image_dy_px * self.k_lat
        new_lng = center_lng - image_dx_px * self.k_lng
        return (new_lat, new_lng)

    def meters_per_pixel(self, ref_lat: float = 36.81) -> tuple[float, float]:
        """Return approximate (meters_per_px_y, meters_per_px_x) at ref_lat."""
        m_per_deg_lat = 111_132.0
        m_per_deg_lng = 111_320.0 * math.cos(math.radians(ref_lat))
        return (self.k_lat * m_per_deg_lat, self.k_lng * m_per_deg_lng)

    def save(self, path: str | Path) -> Path:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(asdict(self), ensure_ascii=False, indent=2), encoding="utf-8")
        return p

    @classmethod
    def load(cls, path: str | Path) -> "MapCalibration":
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls(**data)


def fit_calibration(
    points: Sequence[CalibrationPoint],
    center_x: float = DEFAULT_CENTER_X,
    center_y: float = DEFAULT_CENTER_Y,
) -> MapCalibration:
    """Fit (k_lat, k_lng) by least-squares over all pairwise displacements of points.

    Requires at least 2 points with non-zero displacement along both axes (or
    derives k_lat from k_lng via Mercator cos(lat) ratio if one axis is collinear).
    """
    if len(points) < 2:
        raise ValueError("At least 2 calibration points are required.")

    num_lat = 0.0
    den_lat = 0.0
    num_lng = 0.0
    den_lng = 0.0

    for i in range(len(points)):
        for j in range(i + 1, len(points)):
            p1, p2 = points[i], points[j]
            dy = p2.py - p1.py
            dx = p2.px - p1.px
            dlat = p2.lat - p1.lat
            dlng = p2.lng - p1.lng
            # dlat = -k_lat * dy  =>  k_lat = (-dy * dlat) / (dy^2)
            num_lat += (-dy) * dlat
            den_lat += dy * dy
            # dlng = k_lng * dx   =>  k_lng = (dx * dlng) / (dx^2)
            num_lng += dx * dlng
            den_lng += dx * dx

    mean_lat = sum(p.lat for p in points) / len(points)
    cos_lat = math.cos(math.radians(mean_lat))

    k_lat = num_lat / den_lat if den_lat > 1e-6 else None
    k_lng = num_lng / den_lng if den_lng > 1e-6 else None

    if k_lat is None and k_lng is None:
        raise ValueError("Calibration points have zero pixel separation.")
    if k_lat is None:
        k_lat = k_lng * cos_lat
    elif k_lng is None:
        k_lng = k_lat / cos_lat

    if k_lat <= 0 or k_lng <= 0:
        raise ValueError(f"Invalid non-positive scale fitted: k_lat={k_lat}, k_lng={k_lng}")

    return MapCalibration(
        k_lat=k_lat,
        k_lng=k_lng,
        center_x=center_x,
        center_y=center_y,
    )


def validate_calibration(
    cal: MapCalibration,
    center_lat: float,
    center_lng: float,
    test_points: Iterable[CalibrationPoint],
) -> dict[str, float]:
    """Compute position error in meters for each validation point."""
    errors: dict[str, float] = {}
    for pt in test_points:
        pred_lat, pred_lng = cal.pixel_to_latlng(pt.px, pt.py, center_lat, center_lng)
        errors[pt.name] = haversine_m(pt.lat, pt.lng, pred_lat, pred_lng)
    return errors


def median_latlng(coords: Sequence[tuple[float, float]]) -> tuple[float, float]:
    """Merge multi-tile duplicate station observations by coordinate-wise median."""
    if not coords:
        raise ValueError("coords must be non-empty")
    lats = sorted(c[0] for c in coords)
    lngs = sorted(c[1] for c in coords)
    n = len(coords)
    mid = n // 2
    if n % 2 == 1:
        return (lats[mid], lngs[mid])
    return ((lats[mid - 1] + lats[mid]) / 2.0, (lngs[mid - 1] + lngs[mid]) / 2.0)
