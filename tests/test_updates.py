import subprocess
from pathlib import Path

EXT = Path(__file__).resolve().parents[1] / "chrome_extension"


def test_update_service_and_notice_rules():
    subprocess.run(["node", "-e", r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const manifest = require("./manifest.json");
assert(manifest.host_permissions.includes("https://api.github.com/*"));
const cache = {};
global.chrome = {
  runtime: {getManifest: () => ({version:"1.7.67"})},
  storage: {local:{get:async () => cache,set:async o => Object.assign(cache,o)}}
};
let calls=0, offline=false, tag="v1.7.68";
global.fetch = async (url, opts) => {
  assert.equal(opts.credentials,"omit");
  assert.equal(opts.referrerPolicy,"no-referrer");
  assert.match(url,/^https:\/\/api\.github\.com\/repos\/HyungDZ\/samsungshuttlehelper\/(releases\/latest|contents\/notices.json\?ref=main)$/);
  calls++;
  if(offline) throw Error();
  return {ok:true,json:async () => url.endsWith("latest") ?
    {tag_name:tag,body:"<!-- changes -->Hello<!-- links -->",assets:[{name:"samsung_shuttle_helper_1.7.68.zip"}]} :
    [{id:"ok",site:"A",text:"Notice",level:"일반",start:"2026-01-01",end:"2026-01-02"},null]};
};
const worker = new Function(fs.readFileSync("update_service.js","utf8")+"; return ShuttleUpdateService")();
require("./updates.js");
const {newer,visible} = ShuttleUpdates;
(async()=>{
  const [result] = await Promise.all([worker.check(false),worker.check(false)]);
  assert.equal(result.latest.notes,"Hello");
  await worker.check(false);
  assert.equal(calls,2);
  cache.shuttleNews.at-=21600000;
  await worker.check(false);
  assert.equal(calls,4);
  assert(newer("1.10.0","1.9.99"));
  for(const v of ["1.7.67","1.7.66","1.7.68-beta","1.6.99"]) assert(!newer(v,"1.7.67"));
  const t=Date.parse("2026-01-01");
  assert(visible(result,{}, "A", t).banner);
  assert.equal(visible(result,{}, "A", t).notices.length,1);
  assert.equal(visible(result,{}, "B", t).notices.length,0);
  assert.equal(visible(result,{}, "A", t+86400000).notices.length,0);
  assert(!visible(result,{skip:"1.7.68"},"",t).banner);
  assert(visible(result,{skip:"1.7.67"},"",t).banner);
  const later={later:"1.7.68",until:t+86400000};
  assert(!visible(result,later,"",t).banner);
  assert(visible(result,later,"",later.until).banner);
  tag="v1.7.69-beta";
  assert((await worker.check(true)).offline);
  offline=true;
  const stale=await worker.check(true);
  assert(stale.offline && stale.noticeError);
  assert.equal(stale.latest.version,"1.7.68");
})().catch(e=>{console.error(e);process.exitCode=1});
"""], cwd=EXT, check=True)


def test_automatic_update_rules():
    subprocess.run(["node", str(EXT.parent / "tests" / "auto_update.js")], check=True, timeout=60)


def test_automatic_update_stays_in_the_worker():
    import json
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    assert all("auto_update.js" not in script["js"] for script in manifest["content_scripts"])
    assert '"auto_update.js"' in (EXT / "background.js").read_text(encoding="utf-8")
