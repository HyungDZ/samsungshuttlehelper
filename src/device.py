"""Safe UI automation wrapper around uiautomator2 for UVIS BUS (kr.co.s1.uvisgen)."""

from __future__ import annotations

import random
import time
from typing import Literal

import cv2
import numpy as np

from src.detector import parse_search_station_name

UVIS_PACKAGE = "kr.co.s1.uvisgen"

# Confirmed resource IDs on UVIS BUS (1080x2400)
RID_BACK = f"{UVIS_PACKAGE}:id/btnBack"
RID_HOME = f"{UVIS_PACKAGE}:id/btnHome"
RID_GO_WORK = f"{UVIS_PACKAGE}:id/rLayoutGoWorkSearch"
RID_OFF_WORK = f"{UVIS_PACKAGE}:id/rLayoutOffWorkSearch"
RID_WHOLE_TIMETABLE = f"{UVIS_PACKAGE}:id/rLayoutWholeTimeTable"
RID_RADIO_MAP = f"{UVIS_PACKAGE}:id/radioMapSearch"
RID_RADIO_ROUTE = f"{UVIS_PACKAGE}:id/radioRouteName"
RID_BTN_SEARCH = f"{UVIS_PACKAGE}:id/btn_search"
RID_MAP_DAUM = f"{UVIS_PACKAGE}:id/mapDaum"
RID_EDIT_SEARCH_ADDR = f"{UVIS_PACKAGE}:id/editSearchAddress"
RID_BTN_MOVE = f"{UVIS_PACKAGE}:id/btnMove"
RID_BTN_REQUEST_STATION = f"{UVIS_PACKAGE}:id/btnRequestStation"
RID_BTN_SHOW_ROUTE = f"{UVIS_PACKAGE}:id/btnShowRoute"
RID_BTN_ROUTE_LIST = f"{UVIS_PACKAGE}:id/btnRouteList"
RID_BTN_CLOSE = f"{UVIS_PACKAGE}:id/btnClose"


class UvisDevice:
    """UI-only controller for UVIS BUS with enforced 1.2~1.8s human-like action delays."""

    def __init__(
        self,
        serial: str | None = None,
        min_delay: float = 1.2,
        max_delay: float = 1.8,
    ) -> None:
        import uiautomator2 as u2

        if min_delay < 1.2:
            raise ValueError("Guardrail violation: min_delay must be >= 1.2 seconds.")
        self._serial = serial or self._detect_online_serial()
        self.d = u2.connect(self._serial) if self._serial else u2.connect()
        self.min_delay = min_delay
        self.max_delay = max(min_delay, max_delay)
        self.keep_screen_awake()

    @staticmethod
    def _detect_online_serial() -> str | None:
        import adbutils

        devices = adbutils.adb.device_list()
        if not devices:
            return None
        # Prefer physical USB devices over emulators
        for dev in devices:
            if not dev.serial.startswith("emulator-"):
                return dev.serial
        return devices[0].serial

    def keep_screen_awake(self) -> None:
        """Prevent screen sleep while USB-connected during collection."""
        try:
            self.d.screen_on()
            self.d.shell("svc power stayon usb")
        except Exception:
            pass

    def _reconnect(self, wait_timeout: float = 60.0) -> None:
        import uiautomator2 as u2

        deadline = time.time() + wait_timeout
        last_err = None
        while time.time() < deadline:
            try:
                self.d = u2.connect(self._serial) if self._serial else u2.connect()
                self.keep_screen_awake()
                return
            except Exception as err:
                last_err = err
                time.sleep(2.0)
        raise RuntimeError(f"Could not reconnect ADB device within {wait_timeout:.0f}s: {last_err}")

    def _call_retry(self, fn, retries: int = 3):
        last_err = None
        for attempt in range(retries):
            try:
                return fn()
            except Exception as err:
                last_err = err
                if attempt < retries - 1:
                    self._reconnect()
        raise last_err

    def exists_id(self, resource_id: str) -> bool:
        return bool(self._call_retry(lambda: bool(self.d(resourceId=resource_id).exists)))

    def wait_action(self, extra: float = 0.0) -> None:
        time.sleep(random.uniform(self.min_delay, self.max_delay) + extra)

    def ensure_app_foreground(self) -> None:
        cur = self._call_retry(lambda: self.d.app_current())
        if cur.get("package") != UVIS_PACKAGE:
            self._call_retry(lambda: self.d.app_start(UVIS_PACKAGE))
            self.wait_action(extra=1.0)

    def dump_xml(self) -> str:
        return self._call_retry(lambda: self.d.dump_hierarchy(compressed=False))

    def screenshot_bgr(self) -> np.ndarray:
        def _cap():
            img = self.d.screenshot(format="opencv")
            if img is None:
                raise RuntimeError("Failed to capture screenshot from device.")
            return img

        img = self._call_retry(_cap)
        if img.ndim == 3 and img.shape[2] == 4:
            img = cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
        return img

    def swipe_safe(self, sx: int, sy: int, ex: int, ey: int, duration: float = 0.55) -> None:
        self._call_retry(lambda: self.d.swipe(sx, sy, ex, ey, duration=duration))

    def click_xy(self, x: int, y: int) -> None:
        self._call_retry(lambda: self.d.click(x, y))

    def click_id(self, resource_id: str, timeout: float = 5.0, extra_wait: float = 0.0) -> bool:
        def _do():
            elem = self.d(resourceId=resource_id)
            if not elem.wait(timeout=timeout):
                return False
            elem.click()
            return True

        ok = self._call_retry(_do)
        if ok:
            self.wait_action(extra=extra_wait)
        return ok

    def go_home(self) -> None:
        self.ensure_app_foreground()
        if self.exists_id(RID_GO_WORK):
            return
        if self.exists_id(RID_HOME):
            self.click_id(RID_HOME)
            return
        for _ in range(5):
            if self.exists_id(RID_GO_WORK):
                return
            if self.exists_id(RID_BACK):
                self.click_id(RID_BACK)
            else:
                self._call_retry(lambda: self.d.press("back"))
                self.wait_action()

    def open_map_search(self, direction: Literal["출근", "퇴근"]) -> None:
        """Navigate from Home to 출근 or 퇴근 map search screen (mapDaum)."""
        self.go_home()
        menu_id = RID_GO_WORK if direction == "출근" else RID_OFF_WORK
        if not self.click_id(menu_id):
            raise RuntimeError(f"Could not find home menu button for {direction}")
        if not self.click_id(RID_RADIO_MAP):
            raise RuntimeError("Could not find '지도' radio button.")
        if not self.click_id(RID_BTN_SEARCH, extra_wait=0.8):
            raise RuntimeError("Could not find '검색' button.")
        if not self._call_retry(lambda: self.d(resourceId=RID_MAP_DAUM).wait(timeout=8.0)):
            raise RuntimeError("mapDaum did not load after opening map search.")

    def ensure_on_map(self, direction: Literal["출근", "퇴근"]) -> None:
        """Self-heal navigation: guarantee mapDaum + editSearchAddress are active."""
        if self.exists_id(RID_EDIT_SEARCH_ADDR):
            return
        self.open_map_search(direction)

    def jump_to_address(self, query: str, direction: Literal["출근", "퇴근"] | None = None) -> None:
        """Replace the focused address using uiautomator2's Unicode input."""
        if direction is not None:
            self.ensure_on_map(direction)
        def edit():
            return self.d(resourceId=RID_EDIT_SEARCH_ADDR)

        if not self._call_retry(lambda: edit().wait(timeout=5.0)):
            if direction is not None:
                self.open_map_search(direction)
            if not self._call_retry(lambda: edit().wait(timeout=5.0)):
                raise RuntimeError("editSearchAddress not visible on screen.")

        def enter_query():
            edit().click()
            self.wait_action()
            try:
                self.d.send_keys(query, clear=True)
            finally:
                self.wait_action()

        self._call_retry(enter_query)
        if not self.click_id(RID_BTN_MOVE, extra_wait=1.5):
            raise RuntimeError("btnMove not clickable.")
        if not self.exists_id(RID_BTN_REQUEST_STATION):
            self._call_retry(lambda: self.d.press("back"))
            self.wait_action()
        if not self.exists_id(RID_MAP_DAUM):
            if direction is not None:
                self.open_map_search(direction)
                self.jump_to_address(query, direction=None)
            else:
                raise RuntimeError("Left mapDaum unexpectedly after jump_to_address.")

    def click_nearby_stations(self) -> None:
        """Tap '주변 정류장' button and wait for STOP markers to render."""
        if not self.click_id(RID_BTN_REQUEST_STATION, extra_wait=0.8):
            raise RuntimeError("btnRequestStation not found.")

    def pan_map(self, swipe_dx: int, swipe_dy: int, duration: float = 0.65) -> None:
        """Smoothly drag mapDaum with slow duration to minimize fling inertia."""
        cx, cy = 540, 1274
        sx = int(max(120, min(960, cx - swipe_dx // 2)))
        sy = int(max(500, min(1950, cy - swipe_dy // 2)))
        ex = int(max(120, min(960, cx + swipe_dx // 2)))
        ey = int(max(500, min(1950, cy + swipe_dy // 2)))
        self.swipe_safe(sx, sy, ex, ey, duration=duration)
        self.wait_action(extra=0.5)

    def tap_marker_and_read_name(self, cx: float, cy: float) -> tuple[str | None, str | None]:
        """Tap a STOP marker on mapDaum, read exact tvSearchString from XML, and return to map."""
        self.click_xy(int(round(cx)), int(round(cy)))
        self.wait_action(extra=0.4)
        xml_str = self.dump_xml()
        bus_type, station_name = parse_search_station_name(xml_str)
        if station_name:
            if not self.exists_id(RID_MAP_DAUM):
                self.click_id(RID_BACK, extra_wait=0.3)
            return (bus_type, station_name)
        if not self.exists_id(RID_MAP_DAUM):
            self.click_id(RID_BACK, extra_wait=0.3)
        return (None, None)
