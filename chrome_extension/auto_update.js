// Fetches the official release ZIP. Runs in the extension worker and on the update page, never in a web page.
const ShuttleAutoUpdate = (() => {
  const downloads = "https://github.com/HyungDZ/samsungshuttlehelper/releases/download/";
  const NAME = "Samsung Shuttle Helper";
  const MAX_BYTES = 40e6;
  const RETRY_MS = 3600000;
  const PROBE = "update-check.txt";
  const parts = (version) => /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version || "") ? version.split(".").map(Number) : null;
  function newer(next, current) {
    const a = parts(next), b = parts(current);
    return Boolean(a && b) && a.some((n, i) => n > b[i] && a.slice(0, i).every((x, j) => x === b[j]));
  }
  const running = () => chrome.runtime.getManifest().version;

  async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function unzip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error("bad zip");
    const files = new Map();
    let at = view.getUint32(end + 16, true), total = 0;
    for (let left = view.getUint16(end + 10, true); left > 0; left--) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new Error("bad zip");
      const method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (name.endsWith("/")) continue;
      total += size;
      // Plain relative names only, so nothing can be written outside the folder.
      if (!/^[a-z0-9_-][\w-]*(\.[\w-]+)*(\/[a-z0-9_-][\w-]*(\.[\w-]+)*)*$/i.test(name) || total > MAX_BYTES) throw new Error("bad zip");
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const body = bytes.subarray(start, start + packed);
      if (method !== 0 && method !== 8) throw new Error("bad zip");
      const data = method ? await inflate(body) : body;
      if (data.length !== size) throw new Error("bad zip");
      files.set(name, data);
    }
    return files;
  }

  const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

  async function download(latest) {
    if (!parts(latest?.version) || !/^sha256:[0-9a-f]{64}$/.test(latest.digest || "")) throw new Error("no digest");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    let bytes;
    try {
      const response = await fetch(`${downloads}v${latest.version}/samsung_shuttle_helper_${latest.version}.zip`, {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      if (!response.ok || Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("download failed");
      bytes = new Uint8Array(await response.arrayBuffer());
    } finally { clearTimeout(timer); }
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if ("sha256:" + [...hash].map((n) => n.toString(16).padStart(2, "0")).join("") !== latest.digest) throw new Error("wrong digest");
    const files = await unzip(bytes);
    const manifest = json(files.get("manifest.json"));
    if (manifest.name !== NAME || manifest.version !== latest.version) throw new Error("wrong package");
    return files;
  }

  function timetableFrom(files) {
    const master = json(files.get("data/shuttle_master.json"));
    const routes = master.mobile_commute?.routes;
    if (!Array.isArray(routes) || !routes.length || !routes.every((trip) => typeof trip?.name === "string"
        && typeof trip.workplace === "string" && typeof trip.departure === "string" && Array.isArray(trip.stops)
        && trip.stops.every((stop) => typeof stop?.name === "string" && Number.isInteger(stop.order)))) throw new Error("bad timetable");
    return { mobile_commute: master.mobile_commute, service_day_notices: master.service_day_notices };
  }

  // A 1.8 timetable may need 1.8 code, so only the same series is taken alone.
  const sameSeries = (a, b) => parts(a) && parts(b) && parts(a).slice(0, 2).join() === parts(b).slice(0, 2).join();

  function folderStore(mode, action) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open("shuttle-update", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("folder");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const request = action(db.transaction("folder", mode).objectStore("folder"));
        request.onsuccess = () => { resolve(request.result); db.close(); };
        request.onerror = () => { reject(request.error); db.close(); };
      };
    });
  }
  const savedFolder = () => folderStore("readonly", (store) => store.get("install"));
  const saveFolder = (folder) => folderStore("readwrite", (store) => store.put(folder, "install"));

  async function fileAt(folder, name, create) {
    const path = name.split("/"), last = path.pop();
    for (const part of path) folder = await folder.getDirectoryHandle(part, { create });
    return folder.getFileHandle(last, { create });
  }
  async function readFile(folder, name) {
    try { return new Uint8Array(await (await (await fileAt(folder, name, false)).getFile()).arrayBuffer()); }
    catch (error) { if (error.name === "NotFoundError") return null; throw error; }
  }
  async function writeFile(folder, name, bytes) {
    const writer = await (await fileAt(folder, name, true)).createWritable();
    try { await writer.write(bytes); await writer.close(); }
    catch (error) { await writer.abort().catch(() => {}); throw error; }
  }

  // Only the folder this extension is running from may be updated, and never the source checkout.
  async function checkFolder(folder) {
    const manifest = await readFile(folder, "manifest.json");
    if (!manifest || json(manifest).name !== NAME) throw new Error("other folder");
    if (await readFile(folder, "data/.gitkeep")) throw new Error("source folder");
    const token = crypto.randomUUID();
    await writeFile(folder, PROBE, new TextEncoder().encode(token));
    try {
      const seen = await fetch(chrome.runtime.getURL(PROBE), { cache: "no-store" }).then((r) => r.text()).catch(() => "");
      if (seen !== token) throw new Error("other folder");
    } finally { await folder.removeEntry(PROBE).catch(() => {}); }
  }

  // The worker and the update page must not write at the same time.
  const install = (files, folder) => navigator.locks.request("shuttle-install", () => replaceFiles(files, folder));
  async function replaceFiles(files, folder) {
    await checkFolder(folder);
    const names = [...files.keys()].filter((name) => name !== "manifest.json").concat("manifest.json"); // The version changes last.
    const before = new Map();
    try {
      for (const name of names) {
        before.set(name, await readFile(folder, name));
        await writeFile(folder, name, files.get(name));
      }
    } catch (error) {
      for (const [name, bytes] of before) if (bytes) await writeFile(folder, name, bytes).catch(() => {});
      throw error;
    }
  }

  // The version waiting in the folder for a restart, if any.
  async function readyVersion() {
    try {
      const { version } = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" }).then((r) => r.json());
      return newer(version, running()) ? version : "";
    } catch (_) { return ""; }
  }

  async function state() {
    const { shuttleTimetableVersion: timetable } = await chrome.storage.local.get("shuttleTimetableVersion");
    return { ready: await readyVersion(), timetable: newer(timetable, running()) ? timetable : "" };
  }

  // The stored timetable counts only while it is newer than the installed package.
  async function timetable() {
    try {
      const { shuttleTimetableVersion: version } = await chrome.storage.local.get("shuttleTimetableVersion");
      if (!version) return null;
      if (!newer(version, running())) {
        await chrome.storage.local.remove(["shuttleTimetable", "shuttleTimetableVersion"]);
        return null;
      }
      return (await chrome.storage.local.get("shuttleTimetable")).shuttleTimetable || null;
    } catch (_) { return null; }
  }

  let pending = null;
  async function update(latest) {
    const saved = await chrome.storage.local.get(["shuttleNoticePrefs", "shuttleTimetableVersion", "shuttleUpdateFailed"]);
    if (saved.shuttleNoticePrefs?.auto === false || !newer(latest?.version, running())) return;
    const { version } = latest;
    const failed = saved.shuttleUpdateFailed;
    if (failed?.version === version && Math.abs(Date.now() - failed.at) < RETRY_MS) return;
    const wantTimetable = sameSeries(version, running()) && saved.shuttleTimetableVersion !== version;
    let folder = null;
    try {
      folder = await savedFolder();
      if (folder && ((await readyVersion()) === version || await folder.queryPermission({ mode: "readwrite" }) !== "granted")) folder = null;
    } catch (_) { folder = null; }
    if (!wantTimetable && !folder) return;
    try {
      const files = await download(latest);
      if (wantTimetable) {
        await chrome.storage.local.set({ shuttleTimetable: timetableFrom(files), shuttleTimetableVersion: version });
      }
      if (folder) await install(files, folder);
    } catch (_) {
      await chrome.storage.local.set({ shuttleUpdateFailed: { version, at: Date.now() } }).catch(() => {});
    }
  }
  function run(latest) {
    return pending ??= update(latest).catch(() => {}).finally(() => { pending = null; });
  }

  return { newer, unzip, download, timetableFrom, install, checkFolder, savedFolder, saveFolder, readyVersion, state, timetable, run };
})();
