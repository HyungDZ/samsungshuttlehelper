import pytest
from uvis_connector.host import original_order, valid_schedule, StopNavigation, is_selection


def test_shared_route():
    item = dict(summary="천안캠,청당", segment=True, order=2, stop="청당")
    assert original_order("천안캠,온양캠퍼스,청당", item) == 3
    with pytest.raises(StopNavigation):
        original_order("천안캠,천안역,청당", item)


def test_repeated_departure():
    assert not valid_schedule({1:"22:30", 2:"22:30"}, "22:30", 2)
    assert not valid_schedule({1:"22:30", 2:"22:29"}, "22:30", 2)
    assert valid_schedule({1:"23:59", 2:"00:03"}, "23:59", 2)


def test_mixed_departure_placeholder():
    times = {1: "22:30", 2: "22:30", 3: "22:44"}
    assert not valid_schedule(times, "22:30", 2)
    assert valid_schedule(times, "22:30", 3)
    assert valid_schedule({1: "06:15", 2: "06:23"}, "06:15", 2)


def test_only_supported_devices():
    item = dict(workplace="삼성전자 천안", direction="퇴근", serviceDay="토요일",
                order=2, route="노선", departure="22:30", stop="청당", summary="천안캠,청당")
    assert is_selection(dict(item, device="emulator"))
    assert not is_selection(dict(item, device="other"))


def test_wifi_requires_one_connected_ip():
    from uvis_connector.host import wireless_serial
    listing = "List of devices attached\nUSB123\tdevice\n192.0.2.1:1111\toffline\n"
    assert wireless_serial(listing) is None
    listing += "192.0.2.2:2222\tdevice\n"
    assert wireless_serial(listing) == "192.0.2.2:2222"
    assert wireless_serial(listing + "192.0.2.3:3333\tdevice\n") is None


def test_uvis_local_result_and_history():
    import subprocess
    subprocess.run(["node", "-e", r"""
const assert = require('node:assert/strict');
const model = require('./chrome_extension/mobile_model.js');
const data = require('./chrome_extension/data/shuttle_master.json').mobile_commute;
const trip = data.routes.find(t=>t.name==='천안캠남부오거리22:30');
const stop = trip.stops[1];
assert.equal(stop.name,'두정우남 건너편 버스정류장(천안)');
const records = {};
let request;
global.chrome = {storage:{local:{get:async key=>({...records}),set:async obj=>Object.assign(records,obj)}},
  runtime:{sendMessage:async msg=>{
    request=msg.selection;
    return {status:'opened',order:2,appTime:'22:30',timeVerified:true,mapOpened:true};
  }}};
global.Option = class {};
global.document = {createElement:()=>({setAttribute(){},add(){},append(...args){this.children=args},
  addEventListener(name,fn){this[name]=fn}})};
const render = (day='평일')=>model.uvisVerification({trip:{...trip,service_day:day},stop},day).children;
(async()=>{
  const [,ref,device,target,action,status] = render();
  assert.match(ref.textContent,/하차 시각 미제공/);
  device.value='wifi'; target.value='map';
  await action.click({isTrusted:true});
  assert.equal(request.device,'wifi'); assert.equal(request.map,true);
  assert.equal(request.order,2); assert.equal(request.stop,stop.name);
  assert.match(status.textContent,/시각 대조 보류/);
  assert.match(status.textContent,/핀 위치는 직접 확인/);
  const recent=render()[6], other=render('토요일')[6];
  await Promise.resolve();
  assert.match(recent.textContent,/최근 조회 .*시각 대조 보류/);
  assert.equal(other.textContent,'');
  const result={status:'opened',order:2,timeVerified:true,appTime:'22:30'};
  assert.match(model.uvisResultLabel(result,'22:30','22:30'),/시각 대조 보류/);
  assert.match(model.uvisResultLabel({...result,appTime:'04:36'},'04:36','04:35'),/시각 일치/);
  delete global.chrome;
  assert.ok(render()[4]);
  for (const get of [()=>undefined, ()=>{throw Error('blocked')}, ()=>Promise.reject(Error('denied'))]) {
    global.browser={runtime:{},storage:{local:{get,set:get}}};
    assert.ok(render()[4]);
    await Promise.resolve();
  }
  for (const ua of [{userAgent:'iPhone'}, {userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}]) {
    Object.defineProperty(global,'navigator',{value:ua,configurable:true});
    for (const standalone of [false,true]) {
      const section=model.uvisVerification({trip,stop},'평일',standalone);
      assert.equal(section.children.length,3);
      const [copy,guide,status]=section.children;
      assert.equal(copy.textContent,'노선명 복사');
      assert.equal(guide.children[0].textContent,'UVIS 대조 기준');
      await copy.onclick();
      assert.equal(status.textContent,trip.name);
      assert.equal(guide.open,true);
    }
  }
})().catch(e=>{console.error(e);process.exitCode=1});
"""], check=True)


def test_fast_navigate_skips_redundant_waits_and_retries_route_list():
    from uvis_connector.host import APP, PREFIX, navigate

    def xml(body):
        return f'<hierarchy><node package="{APP}" bounds="[0,0][1080,2400]">{body}</node></hierarchy>'

    home = xml(f'<node resource-id="{PREFIX}rLayoutOffWorkSearch" bounds="[10,10][200,100]" />')
    search_form = xml(
        f'<node resource-id="{PREFIX}spin_company" bounds="[0,0][300,80]">'
        f'<node text="삼성전자(온양/천안)" bounds="[0,0][300,80]" /></node>'
        f'<node resource-id="{PREFIX}tvStartTime" text="00:00" bounds="[0,80][200,140]" />'
        f'<node resource-id="{PREFIX}tvEndTime" text="23:59" bounds="[200,80][400,140]" />'
        f'<node resource-id="{PREFIX}radioRouteName" checked="true" bounds="[0,140][200,200]" />'
        f'<node resource-id="{PREFIX}edt_search_keyword" text="{{kw}}" bounds="[0,200][500,260]" />'
        f'<node resource-id="{PREFIX}btn_search" bounds="[500,200][700,260]" />'
    )
    results = xml(
        f'<node resource-id="{PREFIX}tvBusType" text="퇴근버스" bounds="[0,0][300,60]" />'
        f'<node resource-id="{PREFIX}btn_weekday" text="평일" selected="true" bounds="[0,60][200,120]" />'
        f'<node resource-id="{PREFIX}lLayout_item" bounds="[0,120][1000,300]">'
        f'<node resource-id="{PREFIX}tvRouteName" text="천안캠남부오거리22:30" bounds="[0,120][600,180]" />'
        f'<node resource-id="{PREFIX}tvStartTime" text="22:30" bounds="[600,120][800,180]" />'
        f'<node resource-id="{PREFIX}txtStationList" text="천안캠퍼스,두정우남" bounds="[0,180][800,240]" />'
        f'<node resource-id="{PREFIX}btnShowRoute" bounds="[800,120][1000,240]" />'
        f'</node>'
    )
    detail = xml(
        f'<node resource-id="{PREFIX}tvRouteName" text="천안캠남부오거리22:30" bounds="[0,0][600,80]" />'
        f'<node resource-id="{PREFIX}btnRouteList" bounds="[800,0][1000,80]" />'
    )
    stop_list = xml(
        f'<node resource-id="{PREFIX}lLayout_item" bounds="[0,100][1000,200]">'
        f'<node resource-id="{PREFIX}txtTop" text="1. 천안캠퍼스" bounds="[0,100][600,150]" />'
        f'<node resource-id="{PREFIX}txtBottom" text="22:30" bounds="[0,150][600,200]" />'
        f'</node>'
        f'<node resource-id="{PREFIX}lLayout_item" bounds="[0,200][1000,300]">'
        f'<node resource-id="{PREFIX}txtTop" text="2. 두정우남" bounds="[0,200][600,250]" />'
        f'<node resource-id="{PREFIX}txtBottom" text="22:38" bounds="[0,250][600,300]" />'
        f'</node>'
    )

    class FakeDevice:
        def __init__(self):
            self.state = 'home'
            self.kw = ''
            self.route_list_clicks = 0
            self.app_current_calls = 0
            self.clicked_coords = []

        def app_current(self):
            self.app_current_calls += 1
            return {'package': APP}

        def dump_hierarchy(self, compressed=False):
            if self.state == 'home':
                return home
            if self.state == 'form':
                return search_form.format(kw=self.kw)
            if self.state == 'results':
                return results
            if self.state == 'detail':
                return detail
            if self.state == 'list':
                return stop_list
            return detail

        def click(self, x, y):
            self.clicked_coords.append((x, y))
            if self.state == 'home':
                self.state = 'form'
            elif self.state == 'form' and x > 500:
                self.state = 'results'
            elif self.state == 'results' and x > 800:
                self.state = 'detail'
            elif self.state == 'detail' and x > 800:
                self.route_list_clicks += 1
                # Simulate first click swallowed during Kakao map init; second click opens list.
                if self.route_list_clicks >= 2:
                    self.state = 'list'
            elif self.state == 'list' and y >= 200:
                self.state = 'map'

        def send_keys(self, text, clear=False):
            self.kw = text

    dev = FakeDevice()
    now = [0.0]
    sleeps = []

    def fake_wait(sec):
        sleeps.append(sec)
        now[0] += sec

    selection = dict(
        workplace='삼성전자 천안', direction='퇴근', serviceDay='평일',
        route='천안캠남부오거리22:30', departure='22:30', stop='두정우남',
        order=2, summary='천안캠퍼스,두정우남', device='usb', map=True,
    )
    result = navigate(dev, selection, wait=fake_wait, clock=lambda: now[0])
    assert result == {'status': 'opened', 'appTime': '22:38', 'order': 2, 'timeVerified': True, 'mapOpened': True}
    assert dev.route_list_clicks == 2
    # XML package attribute avoided all app_current() RPCs when UVIS is already foreground.
    assert dev.app_current_calls == 0
    # radioRouteName was already checked, so it was not clicked (center (100,170)).
    assert (100, 170) not in dev.clicked_coords
    # Every action wait is well below the old 1.8s fixed delay.
    assert max(sleeps) <= 0.25


def test_fast_wheel_swipes_quickly():
    from uvis_connector.host import APP, Screen

    hour = [8]
    swipes = []

    class FakeDevice:
        def dump_hierarchy(self, compressed=False):
            h = hour[0]
            return (
                f'<hierarchy><node package="{APP}" bounds="[0,0][1080,2400]">'
                f'<node package="{APP}" resource-id="android:id/timePicker" bounds="[0,0][800,600]">'
                f'<node class="android.widget.NumberPicker" bounds="[0,0][300,600]">'
                f'<node package="{APP}" resource-id="android:id/numberpicker_input" text="{h:02}" bounds="[0,200][300,400]" />'
                f'</node>'
                f'<node class="android.widget.NumberPicker" bounds="[300,0][600,600]">'
                f'<node package="{APP}" resource-id="android:id/numberpicker_input" text="00" bounds="[300,200][600,400]" />'
                f'</node>'
                f'</node></node></hierarchy>'
            )

        def swipe(self, x1, y1, x2, y2, duration):
            swipes.append((y1, y2, duration))
            hour[0] = (hour[0] + (1 if y1 > y2 else -1)) % 24

    waits = []
    screen = Screen(FakeDevice(), wait=waits.append)
    screen.set_wheel(0, 5, 24)
    assert hour[0] == 5
    assert len(swipes) == 3
    assert all(d <= 0.25 for _, _, d in swipes)
    assert sum(waits) < 0.7
