/* Automatic update rules with a synthetic release. No network or real folder is used. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const source = fs.readFileSync(path.join(__dirname, "../chrome_extension/auto_update.js"), "utf8");

function zip(files) {
  const locals = [], centrals = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const label = Buffer.from(name), data = Buffer.from(text), packed = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(label.length, 26);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24); central.writeUInt16LE(label.length, 28); central.writeUInt32LE(at, 42);
    locals.push(local, label, packed); centrals.push(central, label);
    at += 30 + label.length + packed.length;
  }
  const end = Buffer.alloc(22), directory = Buffer.concat(centrals);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, directory, end]);
}

const missing = () => Object.assign(new Error("missing"), { name: "NotFoundError" });
function folder(files, prefix = "") {
  return {
    permission: "granted",
    async queryPermission() { return this.permission; },
    async getDirectoryHandle(name) { return folder(files, prefix + name + "/"); },
    async removeEntry(name) { delete files[prefix + name]; },
    async getFileHandle(name, { create } = {}) {
      const key = prefix + name;
      if (!(key in files) && !create) throw missing();
      return {
        getFile: async () => new Blob([files[key]]),
        createWritable: async () => {
          let next;
          return { write: async (bytes) => { if (files.failOn === key) throw new Error("disk full"); next = Buffer.from(bytes).toString(); },
            close: async () => { files[key] = next; }, abort: async () => {} };
        },
      };
    },
  };
}

const master = { mobile_commute: { routes: [{ name: "1호", workplace: "천안", departure: "07:00", stops: [{ name: "가역", order: 1 }] }] }, stations: [] };
const release = (version, extra) => zip({ "content.js": "NEW", "data/shuttle_master.json": JSON.stringify(master),
  "manifest.json": JSON.stringify({ name: "Samsung Shuttle Helper", version }), ...extra });
const describe = (version, bytes) => ({ version, digest: "sha256:" + crypto.createHash("sha256").update(bytes).digest("hex") });

function start({ disk = {}, running = "1.8.0", bytes, installed }) {
  const calls = [];
  const area = {
    get: async (keys) => Object.fromEntries([].concat(keys).filter((key) => key in disk).map((key) => [key, disk[key]])),
    set: async (values) => { Object.assign(disk, values); },
    remove: async (keys) => { for (const key of keys) delete disk[key]; },
  };
  const chrome = { runtime: { getManifest: () => ({ version: running }), getURL: (name) => "chrome-extension://x/" + name }, storage: { local: area } };
  const fetch = async (url, options) => {
    if (url.startsWith("chrome-extension://x/")) {
      const name = url.slice(21);
      if (!installed || !(name in installed)) throw new Error("absent");
      return new Response(installed[name]);
    }
    calls.push(url);
    assert.equal(options.credentials, "omit");
    return new Response(bytes);
  };
  const handle = installed && folder(installed);
  const indexedDB = { open() {
    const request = { result: { close() {}, transaction: () => ({ objectStore: () => ({ get() {
      const got = { result: handle }; queueMicrotask(() => got.onsuccess()); return got; } }) }) } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  const navigator = { locks: { request: (_, job) => job() } };
  const update = new Function("chrome", "fetch", "indexedDB", "navigator", source + "; return ShuttleAutoUpdate")(chrome, fetch, indexedDB, navigator);
  return { update, disk, calls, handle };
}
const old = () => ({ "manifest.json": JSON.stringify({ name: "Samsung Shuttle Helper", version: "1.8.0" }), "content.js": "OLD" });

(async () => {
  const bytes = release("1.8.1"), latest = describe("1.8.1", bytes);

  let run = start({ bytes });
  await Promise.all([run.update.run(latest), run.update.run(latest)]);
  assert.deepEqual(run.calls, ["https://github.com/HyungDZ/samsungshuttlehelper/releases/download/v1.8.1/samsung_shuttle_helper_1.8.1.zip"]);
  assert.equal(run.disk.shuttleTimetableVersion, "1.8.1");
  assert.equal((await run.update.timetable()).mobile_commute.routes[0].name, "1호");
  assert.deepEqual(await run.update.state(), { ready: "", timetable: "1.8.1" });
  await run.update.run(latest);
  assert.equal(run.calls.length, 1, "the same release was downloaded twice");

  run = start({ disk: run.disk, running: "1.8.1", bytes });
  assert.equal(await run.update.timetable(), null, "a timetable no newer than the package must not replace it");
  assert(!("shuttleTimetable" in run.disk));
  await run.update.run(latest);
  assert.equal(run.calls.length, 0);

  run = start({ bytes, disk: { shuttleNoticePrefs: { auto: false } } });
  await run.update.run(latest);
  assert.equal(run.calls.length, 0, "switched off but still downloading");

  const major = release("1.9.0");
  run = start({ bytes: major });
  await run.update.run(describe("1.9.0", major));
  assert(!run.disk.shuttleTimetable, "a timetable of another series needs its own code");

  for (const bad of [{ ...latest, digest: "sha256:" + "0".repeat(64) }, { ...latest, digest: "" }, describe("1.8.2", bytes)]) {
    run = start({ bytes });
    await run.update.run(bad);
    assert(!run.disk.shuttleTimetable, "an unverified package was used");
    const tries = run.calls.length;
    await run.update.run(bad);
    assert.equal(run.calls.length, tries, "a failed download is retried at once");
  }
  for (const name of ["../evil.js", "/evil.js", "a/../../evil.js", "C:evil.js", "a\\evil.js"]) {
    await assert.rejects(run.update.unzip(new Uint8Array(release("1.8.1", { [name]: "x" }))), /bad zip/, name);
  }

  let installed = old();
  run = start({ bytes, installed });
  await run.update.run(latest);
  assert.equal(installed["content.js"], "NEW");
  assert.equal((await run.update.state()).ready, "1.8.1");
  assert(!("update-check.txt" in installed));

  installed = old();
  run = start({ bytes, installed });
  run.handle.permission = "prompt";
  await run.update.run(latest);
  assert.equal(installed["content.js"], "OLD", "files changed without permission");
  assert.equal(run.disk.shuttleTimetableVersion, "1.8.1");

  installed = { ...old(), failOn: "manifest.json" };
  run = start({ bytes, installed });
  await run.update.run(latest);
  assert.equal(installed["content.js"], "OLD", "a failed install was not rolled back");

  installed = { ...old(), "data/.gitkeep": "" };
  run = start({ bytes, installed });
  await run.update.run(latest);
  assert.equal(installed["content.js"], "OLD", "source checkout was overwritten");
  await assert.rejects(run.update.checkFolder(folder(old())), /other folder/);
})().catch((error) => { console.error(error); process.exitCode = 1; });
