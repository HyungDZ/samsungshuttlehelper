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
