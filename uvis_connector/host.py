"""Open a selected shuttle run using only the UVIS BUS screen UI."""

import json
import re
import struct
import subprocess
import sys
import time
import unicodedata
from xml.etree import ElementTree as ET

APP = 'kr.co.s1.uvisgen'
PREFIX = f'{APP}:id/'
TIME = re.compile(r'(?:[01]\d|2[0-3]):[0-5]\d')
ORDERED_STOP = re.compile(r'(\d+)\.\s*(.+)')
BOUNDS = re.compile(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]')
COMPANY = {'삼성전자 천안': '삼성전자(온양/천안)', '천안': '삼성SDI(천안)', '기흥': '삼성SDI(기흥)'}
MENU = {'출근': ('rLayoutGoWorkSearch', 'btnMenuGoWorkSearch'),
        '퇴근': ('rLayoutOffWorkSearch', 'btnMenuOffWorkSearch'),
        '셔틀': ('btnMenuShuttleSearch',)}


class StopNavigation(Exception):
    pass


def normalized(text):
    return ''.join(unicodedata.normalize('NFC', text).split())


def find(tree, *ids):
    requested = {PREFIX + rid for rid in ids}
    return next((node for node in tree.iter('node') if node.get('resource-id') in requested), None)


def value(node):
    return node.get('text', '').strip() if node is not None else ''


def under(tree, text):
    return next((node for node in tree.iter('node') if value(node) == text), None)


def standard_control(tree, name):
    return next((node for node in tree.iter('node') if node.get('package') == APP
                 and node.get('resource-id') == f'android:id/{name}'), None)


def rectangle(node):
    match = BOUNDS.fullmatch(node.get('bounds', '')) if node is not None else None
    if match:
        x1, y1, x2, y2 = map(int, match.groups())
        if x2 > x1 and y2 > y1:
            return x1, y1, x2, y2
    raise StopNavigation('failed')


def search_keyword(route, departure):
    suffix = route[route.rfind(']') + 1:].strip()
    if ']' in route and suffix.endswith(departure) and len(suffix) > 5:
        return suffix[:-5].strip()
    return suffix if len(suffix) > 5 else route


def route_cards(tree, route, departure):
    matches = []
    for card in tree.iter('node'):
        if card.get('resource-id') != PREFIX + 'lLayout_item':
            continue
        button = find(card, 'btnShowRoute')
        if button is not None and normalized(value(find(card, 'tvRouteName'))) == normalized(route):
            if value(find(card, 'tvStartTime')) == departure:
                matches.append(button)
    return matches


def displayed_stop(tree, order, name):
    for item in tree.iter('node'):
        if item.get('resource-id') != PREFIX + 'lLayout_item':
            continue
        match = ORDERED_STOP.fullmatch(value(find(item, 'txtTop')))
        if match and int(match[1]) == order and normalized(match[2]) == normalized(name):
            shown = value(find(item, 'txtBottom'))
            return {'status': 'opened', 'appTime': shown if TIME.fullmatch(shown) else ''}
    return None


class Screen:
    ACTION_DELAY = 0.14
    NAV_DELAY = 0.20
    SCROLL_DELAY = 0.20
    SCROLL_DURATION = 0.18
    POLL_INTERVAL = 0.15
    POLL_TIMEOUT = 8.0

    def __init__(self, device, wait=time.sleep, clock=time.monotonic):
        self.device = device
        self.wait = wait
        self.clock = clock

    def read(self, allow_transient=False):
        tree = ET.fromstring(self.device.dump_hierarchy(compressed=False))
        if '접속시간이 만료' in value(find(tree, 'tvMessage')):
            self.click(find(tree, 'btnConfirm'), delay=0.35)
            tree = ET.fromstring(self.device.dump_hierarchy(compressed=False))
        if any('로그인' in value(find(tree, item)) for item in ('tvMessage', 'tvTitle')):
            raise StopNavigation('loginRequired')
        if not any(node.get('package') == APP for node in tree.iter('node')):
            if self.device.app_current().get('package') != APP:
                if not allow_transient:
                    raise StopNavigation('failed')
        return tree

    def wait_until(self, predicate, timeout=None, interval=None, initial=None, allow_transient=False):
        if initial is not None and predicate(initial):
            return initial
        limit = self.clock() + (self.POLL_TIMEOUT if timeout is None else timeout)
        step = self.POLL_INTERVAL if interval is None else interval
        tree = initial
        while True:
            tree = self.read(allow_transient=allow_transient)
            if predicate(tree):
                return tree
            if self.clock() >= limit:
                return tree
            self.wait(step)

    def act(self, action, *args, delay=None, **kwargs):
        pause = self.ACTION_DELAY if delay is None else delay
        try:
            action(*args, **kwargs)
        finally:
            if pause > 0:
                self.wait(pause)

    def click(self, node, delay=None):
        x1, y1, x2, y2 = rectangle(node)
        self.act(self.device.click, (x1 + x2) // 2, (y1 + y2) // 2, delay=delay)

    def include_departure(self, tree, departure):
        hour, minute = map(int, departure.split(':'))
        for field, step in (('tvStartTime', -1), ('tvEndTime', 1)):
            current = find(tree, field)
            shown = value(current)
            if not TIME.fullmatch(shown):
                raise StopNavigation('failed')
            if (field == 'tvStartTime' and shown <= departure) or (field == 'tvEndTime' and shown >= departure):
                continue
            shown_min = int(shown[-2:])
            same_hour = f'{hour:02}:{shown_min:02}'
            if (field == 'tvStartTime' and same_hour <= departure) or (field == 'tvEndTime' and same_hour >= departure):
                target_hour, target_minute = hour, shown_min
            else:
                target_hour = min(23, max(0, hour + step))
                target_minute = minute if target_hour == hour else shown_min
            expected_time = f'{target_hour:02}:{target_minute:02}'
            self.click(current, delay=self.ACTION_DELAY)
            picker_tree = self.wait_until(lambda t: standard_control(t, 'timePicker') is not None, timeout=3.0)
            picker_tree = self.set_wheel(0, target_hour, 24, tree=picker_tree)
            picker_tree = self.set_wheel(1, target_minute, 60, tree=picker_tree)
            self.click(standard_control(picker_tree, 'button1'), delay=self.ACTION_DELAY)
            tree = self.wait_until(lambda t: value(find(t, field)) == expected_time, timeout=3.0)
            if value(find(tree, field)) != expected_time:
                raise StopNavigation('failed')
        return tree

    def set_wheel(self, index, target, count, tree=None):
        previous = None
        unchanged = 0
        current_tree = tree
        for _ in range(count // 2 + 4):
            if current_tree is None:
                current_tree = self.read()
            picker = standard_control(current_tree, 'timePicker')
            wheels = [n for n in picker.iter('node') if n.get('class') == 'android.widget.NumberPicker'] if picker is not None else []
            if len(wheels) != 2:
                raise StopNavigation('failed')
            wheel = wheels[index]
            current = value(standard_control(wheel, 'numberpicker_input'))
            if not current.isdecimal():
                raise StopNavigation('failed')
            position = int(current)
            if position == target:
                return current_tree
            unchanged = unchanged + 1 if position == previous else 0
            if unchanged >= 3:
                raise StopNavigation('failed')
            previous = position
            step = 1 if (target - position) % count <= count // 2 else -1
            x1, y1, x2, y2 = rectangle(wheel)
            x, y = (x1 + x2) // 2, (y1 + y2) // 2
            half_row = (y2 - y1) // (4 if unchanged else 5)
            self.act(self.device.swipe, x, y + step * half_row, x, y - step * half_row,
                     0.22, delay=0.18)
            current_tree = None
        raise StopNavigation('failed')

    def pages(self, first, row_id, maximum):
        tree = first
        for _ in range(maximum):
            yield tree
            scrollable = next((node for node in tree.iter('node') if node.get('scrollable') == 'true'
                               and find(node, row_id) is not None), None)
            if scrollable is None:
                return
            x1, y1, x2, y2 = rectangle(scrollable)
            x = (x1 + x2) // 2
            self.act(self.device.swipe, x, y1 + 4 * (y2 - y1) // 5, x, y1 + (y2 - y1) // 5,
                     self.SCROLL_DURATION, delay=self.SCROLL_DELAY)
            following = self.read()
            if ET.tostring(following) == ET.tostring(tree):
                return
            tree = following
        yield tree


def original_order(summary, selection):
    rows = [normalized(x) for x in summary.split(',')]
    kept = [(i, x) for i, x in enumerate(rows, 1)
            if not (selection.get('segment') and re.match(r'^(온양|아산)캠퍼스', x))]
    if [x for _, x in kept] != [normalized(x) for x in selection['summary'].split(',')]:
        raise StopNavigation('routeChanged')
    index = selection['order'] - 1
    if not 0 <= index < len(kept) or kept[index][1] != normalized(selection['stop']):
        raise StopNavigation('stopNotFound')
    return kept[index][0]


def day_tab(tree, day):
    return next((n for n in tree.iter('node') if n.get('resource-id','').startswith(PREFIX+'btn_')
                 and normalized(value(n)) == day), None)


def valid_schedule(times, departure, order):
    if times.get(1) != departure or not times.get(order):
        return False
    # A later distinct time does not validate a repeated origin at this stop.
    if order > 1 and times[order] == departure:
        return False
    def minutes(t):
        return 60 * int(t[:2]) + int(t[3:])
    offsets = [(minutes(times[i])-minutes(departure)) % 1440 for i in sorted(times) if times[i]]
    return len(set(offsets)) >= 2 and offsets == sorted(offsets) and max(offsets) <= 360


def navigate(device, selection, wait=time.sleep, clock=time.monotonic):
    screen = Screen(device, wait, clock)
    initial = ET.fromstring(device.dump_hierarchy(compressed=False))
    if not any(node.get('package') == APP for node in initial.iter('node')):
        screen.act(device.app_start, APP, delay=0.25)
        initial = screen.wait_until(
            lambda t: find(t, *MENU[selection['direction']], 'btnHome', 'btnClose', 'btnBack') is not None,
            timeout=6.0, allow_transient=True,
        )

    tree = initial
    for attempt in range(6):
        if attempt > 0:
            tree = screen.read()
        else:
            if '접속시간이 만료' in value(find(tree, 'tvMessage')) or any(
                '로그인' in value(find(tree, item)) for item in ('tvMessage', 'tvTitle')
            ):
                tree = screen.read()
        menu = find(tree, *MENU[selection['direction']])
        if menu is not None:
            screen.click(menu, delay=screen.NAV_DELAY)
            break
        control = find(tree, 'btnHome') or find(tree, 'btnClose') or find(tree, 'btnBack')
        if control is None:
            screen.act(device.press, 'back', delay=screen.NAV_DELAY)
        else:
            screen.click(control, delay=screen.NAV_DELAY)
    else:
        raise StopNavigation('failed')

    tree = screen.wait_until(lambda t: find(t, 'spin_company') is not None, timeout=5.0)
    company = find(tree, 'spin_company')
    expected = COMPANY[selection['workplace']]
    if company is None:
        raise StopNavigation('failed')
    if under(company, expected) is None:
        screen.click(company, delay=screen.ACTION_DELAY)
        popup = screen.wait_until(lambda t: under(t, expected) is not None, timeout=3.0)
        screen.click(under(popup, expected), delay=screen.ACTION_DELAY)
        tree = screen.wait_until(
            lambda t: find(t, 'spin_company') is not None and under(find(t, 'spin_company'), expected) is not None,
            timeout=3.0,
        )
        company = find(tree, 'spin_company')
        if company is None or under(company, expected) is None:
            raise StopNavigation('failed')

    tree = screen.include_departure(tree, selection['departure'])
    radio = find(tree, 'radioRouteName')
    if radio is None:
        raise StopNavigation('failed')
    if radio.get('checked') != 'true' or find(tree, 'edt_search_keyword') is None:
        screen.click(radio, delay=screen.ACTION_DELAY)
        tree = screen.wait_until(lambda t: find(t, 'edt_search_keyword') is not None, timeout=3.0)
    keyword = search_keyword(selection['route'], selection['departure'])
    screen.click(find(tree, 'edt_search_keyword'), delay=0.10)
    screen.act(device.send_keys, keyword, clear=True, delay=0.12)
    tree = screen.wait_until(
        lambda t: value(find(t, 'edt_search_keyword')) == keyword,
        timeout=2.0,
    )
    if value(find(tree, 'edt_search_keyword')) != keyword:
        raise StopNavigation('failed')
    day = selection['serviceDay']
    screen.click(find(tree, 'btn_search'), delay=screen.NAV_DELAY)
    tree = screen.wait_until(
        lambda t: '없습니다' in value(find(t, 'tvMessage')) or day_tab(t, day) is not None,
        timeout=8.0,
    )
    if '없습니다' in value(find(tree, 'tvMessage')):
        screen.click(find(tree, 'btnConfirm'), delay=screen.ACTION_DELAY)
        tree = screen.wait_until(
            lambda t: day_tab(t, day) is not None or '없습니다' not in value(find(t, 'tvMessage')),
            timeout=3.0,
        )
    tab = day_tab(tree, day)
    if tab is None:
        return {'status': 'dayUnavailable'}
    if tab.get('selected') != 'true':
        screen.click(tab, delay=0.25)
        tree = screen.wait_until(
            lambda t: '없습니다' in value(find(t, 'tvMessage'))
            or (day_tab(t, day) is not None and day_tab(t, day).get('selected') == 'true'),
            timeout=5.0,
        )
    if '없습니다' in value(find(tree, 'tvMessage')):
        return {'status': 'routeNotFound'}
    tree = screen.wait_until(
        lambda t: '없습니다' in value(find(t, 'tvMessage')) or find(t, 'btnShowRoute') is not None,
        timeout=3.0, initial=tree,
    )
    if '없습니다' in value(find(tree, 'tvMessage')):
        return {'status': 'routeNotFound'}
    for page in screen.pages(tree, 'btnShowRoute', 8):
        tab = day_tab(page, day)
        if tab is None or tab.get('selected') != 'true' or selection['direction'] not in value(find(page, 'tvBusType')):
            return {'status': 'dayUnavailable'}
        matches = route_cards(page, selection['route'], selection['departure'])
        if len(matches) > 1:
            return {'status': 'ambiguousRoute'}
        if matches:
            card = next(n for n in page.iter('node') if n.get('resource-id') == PREFIX + 'lLayout_item'
                        and find(n, 'btnShowRoute') is matches[0])
            order = original_order(value(find(card, 'txtStationList')), selection)
            screen.click(matches[0], delay=screen.NAV_DELAY)
            break
    else:
        return {'status': 'routeNotFound'}

    detail = screen.wait_until(
        lambda t: find(t, 'btnRouteList') is not None and bool(value(find(t, 'tvRouteName'))),
        timeout=6.0,
    )
    if normalized(value(find(detail, 'tvRouteName'))) != normalized(selection['route']):
        return {'status': 'routeChanged'}
    screen.click(find(detail, 'btnRouteList'), delay=screen.NAV_DELAY)
    tree = screen.wait_until(lambda t: find(t, 'txtTop') is not None, timeout=3.0)
    if find(tree, 'txtTop') is None and find(tree, 'btnRouteList') is not None:
        screen.click(find(tree, 'btnRouteList'), delay=screen.NAV_DELAY)
        tree = screen.wait_until(lambda t: find(t, 'txtTop') is not None, timeout=3.0)
    departure = selection['departure']
    picker = find(tree, 'spinStartTime')
    if picker is not None and under(picker, departure) is None:
        screen.click(picker, delay=screen.ACTION_DELAY)
        dropdown = screen.wait_until(lambda t: under(t, departure) is not None, timeout=3.0)
        screen.click(under(dropdown, departure), delay=screen.ACTION_DELAY)
        tree = screen.wait_until(
            lambda t: find(t, 'spinStartTime') is not None and under(find(t, 'spinStartTime'), departure) is not None,
            timeout=3.0,
        )
        picker = find(tree, 'spinStartTime')
        if picker is None or under(picker, departure) is None:
            raise StopNavigation('failed')
    times = {}
    for page in screen.pages(tree, 'txtTop', 12):
        for row in page.iter('node'):
            if row.get('resource-id') != PREFIX + 'lLayout_item':
                continue
            match = ORDERED_STOP.fullmatch(value(find(row, 'txtTop')))
            stamp = value(find(row, 'txtBottom'))
            if match and TIME.fullmatch(stamp):
                times[int(match[1])] = stamp
        found = displayed_stop(page, order, selection['stop'])
        if found:
            found['order'] = order
            found['timeVerified'] = valid_schedule(times, departure, order)
            if selection.get('map'):
                row = next(n for n in page.iter('node') if n.get('resource-id') == PREFIX + 'txtTop'
                           and normalized(value(n)) == normalized(str(order) + '.' + selection['stop']))
                screen.click(row, delay=screen.NAV_DELAY)
                after = screen.wait_until(
                    lambda t: find(t, 'btnRouteList') is not None and find(t, 'txtTop') is None,
                    timeout=4.0,
                )
                found['mapOpened'] = find(after, 'btnRouteList') is not None and find(after, 'txtTop') is None
            return found
    return {'status': 'stopNotFound'}


def is_selection(item):
    return (isinstance(item, dict) and item.get('workplace') in COMPANY and item.get('direction') in MENU
            and item.get('serviceDay') in ('평일','휴일','토요일','패밀리데이','월요일','금요일','일요일')
            and isinstance(item.get('summary'), str) and 0 < len(item['summary']) <= 4000
            and item.get('device') in ('usb','emulator','wifi') and type(item.get('order')) is int and 1 <= item['order'] <= 200
            and all(isinstance(item.get(key), str) and 0 < len(item[key]) <= 160 and item[key].isprintable()
                    for key in ('route', 'stop', 'departure')) and TIME.fullmatch(item['departure']))


def wireless_serial(devices):
    # Only explicitly connected IP endpoints. Never connect to a supplied address.
    choices = re.findall(r'^((?:[0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{1,5})[ \t]+device\r?$', devices, re.M)
    return choices[0] if len(choices) == 1 else None


def open_on_usb(item):
    if not is_selection(item):
        return {'status': 'failed'}
    import uiautomator2
    try:
        flag = '-e' if item['device'] == 'emulator' else '-d'
        if item['device'] == 'wifi':
            devices = subprocess.check_output(['adb', '-P', '5038', 'devices'], text=True, timeout=8)
            serial = wireless_serial(devices)
        elif flag == '-e':
            devices = subprocess.check_output(['adb','devices'], text=True, timeout=10)
            choices = re.findall(r'^(emulator-[0-9]+)\s+device$', devices, re.M)
            if len(choices) != 1:
                return {'status':'noDevice'}
            serial = choices[0]
        else:
            serial = subprocess.check_output(['adb', flag, 'get-serialno'], stderr=subprocess.DEVNULL,
                                         text=True, timeout=10).strip()
    except (OSError, subprocess.SubprocessError):
        return {'status': 'noDevice'}
    if not serial or serial == 'unknown' or (flag == '-e' and not re.fullmatch(r'emulator-[0-9]+', serial)):
        return {'status':'noDevice'}
    if item['device'] == 'wifi':
        import adbutils
        serial = adbutils.AdbClient(host='127.0.0.1', port=5038).device(serial=serial)
    device = uiautomator2.connect(serial)
    if not device.info.get('screenOn'):
        return {'status': 'noDevice'}
    return navigate(device, item)


def handle(source, destination, open_selection=open_on_usb):
    try:
        header = source.read(4)
        if len(header) != 4:
            return
        size, = struct.unpack('<I', header)
        if not 0 < size <= 8192:
            return
        result = open_selection(json.loads(source.read(size)))
    except StopNavigation as exc:
        result = {'status': str(exc)}
    except Exception:
        result = {'status': 'failed'}
    response = json.dumps(result).encode('utf-8')
    destination.write(struct.pack('<I', len(response)) + response)
    destination.flush()


if __name__ == '__main__':
    handle(sys.stdin.buffer, sys.stdout.buffer)
