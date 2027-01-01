importScripts("feedback.js", "update_service.js", "auto_update.js");

let verificationPort;

function openUvis(selection, respond) {
  if (verificationPort) {
    respond({ status: "busy" });
    return;
  }
  let port;
  try {
    port = chrome.runtime.connectNative("com.samsung_shuttle.uvis_verify");
    verificationPort = port;
    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      if (verificationPort !== port) return;
      verificationPort = null;
      respond({ status: error ? "bridgeUnavailable" : "failed" });
    });
    port.onMessage.addListener((result) => {
      if (verificationPort !== port) return;
      verificationPort = null;
      respond(result);
      port.disconnect();
    });
    port.postMessage(selection);
  } catch (_) {
    verificationPort = null;
    port?.disconnect();
    respond({ status: "bridgeUnavailable" });
  }
}

// Keep the timetable private to the extension and its isolated content scripts.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === "shuttle-news") {
    if (sender.tab && sender.frameId !== 0) return;
    ShuttleUpdateService.check(message.force === true).then(async (news) => {
      respond({ ...news, ...await ShuttleAutoUpdate.state().catch(() => ({})) });
      ShuttleAutoUpdate.run(news.latest);
    }, () => respond(null));
    return true;
  }
  if (message?.type === "shuttle-open-updater") {
    if (sender.tab && sender.frameId !== 0) return;
    chrome.tabs.create({ url: chrome.runtime.getURL("update.html") });
    return;
  }
  if (message?.type === "shuttle-feedback") {
    if (sender.tab && sender.frameId !== 0) return;
    ShuttleFeedback.deliver(message.category, message.comment).then(respond);
    return true;
  }
  if (message?.type === "shuttle-open-uvis") {
    if (!sender.tab || sender.frameId !== 0) return;
    openUvis(message.selection, respond);
    return true;
  }
  if (message?.type !== "shuttle-local-assets") return;
  const load = (name) => fetch(chrome.runtime.getURL(name)).then((response) => {
    if (!response.ok) throw new Error("Local shuttle asset unavailable");
    return response;
  });
  Promise.all([
    Promise.all([load("data/shuttle_master.json").then((response) => response.json()), ShuttleAutoUpdate.timetable()])
      .then(([master, fresh]) => fresh ? { ...master, ...fresh } : master),
    load("mobile.css").then((response) => response.text()),
    load("styles.css").then((response) => response.text()),
  ]).then(([master, css, desktopCss]) => respond({ master, css, desktopCss }), () => respond(null));
  return true;
});
