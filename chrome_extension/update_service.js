// Only the extension worker contacts GitHub. No page URL or selection is sent.
const ShuttleUpdateService = (() => {
  const api = "https://api.github.com/repos/HyungDZ/samsungshuttlehelper/";
  const hour = 3600000;
  let pending;
  let memory = {};
  async function load(path) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(api + path, {
        signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer",
        cache: "no-store", redirect: "error", headers: { Accept: "application/vnd.github.raw+json" }
      });
      if (!response.ok) throw new Error("GitHub unavailable");
      return await response.json();
    } finally { clearTimeout(timer); }
  }
  async function release() {
    const data = await load("releases/latest");
    const version = /^v(\d{1,5}\.\d{1,5}\.\d{1,5})$/.exec(data.tag_name)?.[1];
    const asset = data.assets?.find(item => item.name === "samsung_shuttle_helper_" + version + ".zip");
    if (!version || data.draft || data.prerelease || !asset) {
      throw new Error("Invalid release");
    }
    return { version, digest: String(asset.digest || ""), notes: String(data.body || "").split("<!-- changes -->").pop()
      .split("<!-- links -->")[0].trim().slice(0, 650) };
  }
  async function notices() {
    const data = await load("contents/notices.json?ref=main");
    if (!Array.isArray(data)) throw new Error("Invalid notices");
    return data.filter(n => n && typeof n.id === "string" && /^[a-z0-9_-]{1,64}$/i.test(n.id) &&
      ["일반", "중요", "긴급"].includes(n.level) && typeof n.text === "string" &&
      (!n.site || typeof n.site === "string") && Date.parse(n.start) < Date.parse(n.end))
      .slice(0, 20).map(n => ({ id: n.id, text: n.text.slice(0, 500), level: n.level,
        site: n.site || "", start: Date.parse(n.start), end: Date.parse(n.end) }));
  }
  async function refresh(force) {
    let old = memory;
    try { old = (await chrome.storage.local.get("shuttleNews")).shuttleNews || old; } catch {}
    const age = Date.now() - old.at;
    if (!force && age >= 0 && age < (old.offline || old.noticeError ? hour / 4 : 6 * hour)) return old;
    const [latest, feed] = await Promise.allSettled([release(), notices()]);
    memory = { at: Date.now(), latest: latest.value || old.latest, notices: feed.value || old.notices || [],
      offline: latest.status === "rejected", noticeError: feed.status === "rejected" };
    try { await chrome.storage.local.set({ shuttleNews: memory }); } catch {}
    return memory;
  }
  return { check(force) {
    if (!pending) pending = refresh(force).finally(() => { pending = null; });
    return pending;
  } };
})();
