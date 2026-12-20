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
    def __init__(self, device, wait=time.sleep):
        self.device = device
        self.wait = wait

    def read(self):
        tree = ET.fromstring(self.device.dump_hierarchy(compressed=False))
        if '접속시간이 만료' in value(find(tree, 'tvMessage')):
            self.click(find(tree, 'btnConfirm'))
            self.wait(2)
            tree = ET.fromstring(self.device.dump_hierarchy(compressed=False))
        if any('로그인' in value(find(tree, item)) for item in ('tvMessage', 'tvTitle')):
            raise StopNavigation('loginRequired')
        if self.device.app_current().get('package') != APP:
            raise StopNavigation('failed')
        return tree

    def act(self, action, *args, **kwargs):
        try:
            action(*args, **kwargs)
        finally:
            self.wait(1.8)

    def click(self, node):
        x1, y1, x2, y2 = rectangle(node)
        self.act(self.device.click, (x1 + x2) // 2, (y1 + y2) // 2)

    def include_departure(self, tree, departure):
        hour, minute = map(int, departure.split(':'))
        for field, step in (('tvStartTime', -1), ('tvEndTime', 1)):
            current = find(tree, field)
            shown = value(current)
            if not TIME.fullmatch(shown):
                raise StopNavigation('failed')
            if (field == 'tvStartTime' and shown <= departure) or (field == 'tvEndTime' and shown >= departure):
                continue
            target_hour = min(23, max(0, hour + step))
            target_minute = minute if target_hour == hour else int(shown[-2:])
            self.click(current)
            self.set_wheel(0, target_hour, 24)
            self.set_wheel(1, target_minute, 60)
            self.click(standard_control(self.read(), 'button1'))
            tree = self.read()
            if value(find(tree, field)) != f'{target_hour:02}:{target_minute:02}':
                raise StopNavigation('failed')
        return tree

    def set_wheel(self, index, target, count):
        previous = None
        unchanged = 0
        for _ in range(count // 2 + 4):
            picker = standard_control(self.read(), 'timePicker')
            wheels = [n for n in picker.iter('node') if n.get('class') == 'android.widget.NumberPicker'] if picker is not None else []
            if len(wheels) != 2:
                raise StopNavigation('failed')
            wheel = wheels[index]
            current = value(standard_control(wheel, 'numberpicker_input'))
            if not current.isdecimal():
                raise StopNavigation('failed')
            position = int(current)
            if position == target:
                return
            unchanged = unchanged + 1 if position == previous else 0
            if unchanged >= 3:
                raise StopNavigation('failed')
            previous = position
            step = 1 if (target - position) % count <= count // 2 else -1
            x1, y1, x2, y2 = rectangle(wheel)
            x, y = (x1 + x2) // 2, (y1 + y2) // 2
            half_row = (y2 - y1) // (4 if unchanged else 5)
            self.act(self.device.swipe, x, y + step * half_row, x, y - step * half_row, 0.45)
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
            self.act(self.device.swipe, x, y1 + 4 * (y2 - y1) // 5, x, y1 + (y2 - y1) // 5, 0.45)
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


def navigate(device, selection, wait=time.sleep):
    screen = Screen(device, wait)
    if device.app_current().get('package') != APP:
        screen.act(device.app_start, APP)

    for _ in range(6):
        tree = screen.read()
        menu = find(tree, *MENU[selection['direction']])
        if menu is not None:
            screen.click(menu)
            break
        control = find(tree, 'btnClose', 'btnHome', 'btnBack')
        if control is None:
            screen.act(device.press, 'back')
        else:
            screen.click(control)
    else:
        raise StopNavigation('failed')

    tree = screen.read()
    company = find(tree, 'spin_company')
    expected = COMPANY[selection['workplace']]
    if company is None:
        raise StopNavigation('failed')
    if under(company, expected) is None:
        screen.click(company)
        screen.click(under(screen.read(), expected))
        tree = screen.read()
        company = find(tree, 'spin_company')
        if company is None or under(company, expected) is None:
            raise StopNavigation('failed')

    tree = screen.include_departure(tree, selection['departure'])
    screen.click(find(tree, 'radioRouteName'))
    tree = screen.read()
    screen.click(find(tree, 'edt_search_keyword'))
    screen.act(device.send_keys, selection['route'], clear=True)
    tree = screen.read()
    if value(find(tree, 'edt_search_keyword')) != selection['route']:
        raise StopNavigation('failed')
    screen.click(find(tree, 'btn_search'))
    tree = screen.read()
    if '없습니다' in value(find(tree, 'tvMessage')):
        screen.click(find(tree, 'btnConfirm'))
        tree = screen.read()
    day = selection['serviceDay']
    tab = day_tab(tree, day)
    if tab is None:
        return {'status': 'dayUnavailable'}
    if tab.get('selected') != 'true':
        screen.click(tab)
        tree = screen.read()
    if '없습니다' in value(find(tree, 'tvMessage')):
        return {'status': 'routeNotFound'}
    for page in screen.pages(tree, 'btnShowRoute', 8):
        tab = day_tab(page, day)
        if tab is None or tab.get('selected') != 'true' or selection['direction'] not in value(find(page,'tvBusType')):
            return {'status': 'dayUnavailable'}
        matches = route_cards(page, selection['route'], selection['departure'])
        if len(matches) > 1:
            return {'status': 'ambiguousRoute'}
        if matches:
            card = next(n for n in page.iter('node') if n.get('resource-id') == PREFIX+'lLayout_item'
                        and find(n,'btnShowRoute') is matches[0])
            order = original_order(value(find(card,'txtStationList')), selection)
            screen.click(matches[0])
            break
    else:
        return {'status': 'routeNotFound'}

    detail = screen.read()
    if normalized(value(find(detail,'tvRouteName'))) != normalized(selection['route']):
        return {'status':'routeChanged'}
    screen.click(find(detail, 'btnRouteList'))
    tree = screen.read()
    departure = selection['departure']
    picker = find(tree, 'spinStartTime')
    if picker is not None and under(picker, departure) is None:
        screen.click(picker)
        screen.click(under(screen.read(), departure))
        tree = screen.read()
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
                row = next(n for n in page.iter('node') if n.get('resource-id') == PREFIX+'txtTop'
                           and normalized(value(n)) == normalized(str(order)+'.'+selection['stop']))
                screen.click(row)
                found['mapOpened'] = find(screen.read(),'btnRouteList') is not None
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
            devices = subprocess.check_output(['adb','devices'], text=True, timeout=5)
            choices = re.findall(r'^(emulator-[0-9]+)\s+device$', devices, re.M)
            if len(choices) != 1:
                return {'status':'noDevice'}
            serial = choices[0]
        else:
            serial = subprocess.check_output(['adb', flag, 'get-serialno'], stderr=subprocess.DEVNULL,
                                         text=True, timeout=5).strip()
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
