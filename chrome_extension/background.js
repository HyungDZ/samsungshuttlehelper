// Keep the timetable private to the extension and its isolated content scripts.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== "shuttle-local-assets" || sender.id !== chrome.runtime.id) return;
  const load = (name) => fetch(chrome.runtime.getURL(name)).then((response) => {
    if (!response.ok) throw new Error("Local shuttle asset unavailable");
    return response;
  });
  Promise.all([
    load("data/shuttle_master.json").then((response) => response.json()),
    load("mobile.css").then((response) => response.text()),
    load("styles.css").then((response) => response.text()),
  ]).then(([master, css, desktopCss]) => respond({ master, css, desktopCss }), () => respond(null));
  return true;
});
