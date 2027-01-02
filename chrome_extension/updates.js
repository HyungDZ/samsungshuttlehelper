globalThis.ShuttleUpdates = (() => {
  const api = globalThis.chrome?.runtime?.getManifest ? globalThis.chrome : globalThis.browser;
  const repo = "https://github.com/HyungDZ/samsungshuttlehelper/releases";
  const room = "https://open.kakao.com/o/gxQSEf2i";
  const android = /Android/i.test(navigator.userAgent) || navigator.userAgentData?.platform === "Android"
    || (navigator.maxTouchPoints > 0 && /^Linux arm/i.test(navigator.platform));
  const canInstall = !android && !/iPhone|iPad|iPod/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
  const version = api?.runtime?.getManifest?.().version || "";
  function newer(next, current) {
    if (![next, current].every(v => /^\d+\.\d+\.\d+$/.test(v))) return false;
    const a = next.split(".").map(Number), b = current.split(".").map(Number);
    return a.some((n, i) => n > b[i] && a.slice(0, i).every((x, j) => x === b[j]));
  }
  function visible(data, prefs, site, now) {
    const v = data.latest?.version;
    return {
      available: newer(v, version),
      banner: newer(v, version) && !(prefs.skip === v || (prefs.later === v && prefs.until > now)),
      notices: (data.notices || []).filter(n => n.start <= now && now < n.end && (!n.site || [].concat(site).includes(n.site)))
    };
  }
  function mount() {
    const host = document.createElement("div");
    const root = host.attachShadow({mode:"closed"});
    const el = (tag, label = "") => {
      const node = document.createElement(tag);
      node.textContent = label;
      return node;
    };
    const style = el("style", `
      :host{display:block;min-width:0;font:13px/1.5 system-ui,sans-serif;color:#193440;text-align:left}
      summary{cursor:pointer;padding:7px 2px;font-weight:650;color:#126158}
      section{margin:4px 0 8px;padding:10px;background:#f2f7f6;border-radius:10px;overflow-wrap:anywhere}
      .banner{background:#e7f2ff;color:#174b82}
      button,a{display:inline-block;border:1px solid #c1d7d4;background:white;border-radius:8px;
        font:inherit;cursor:pointer;text-decoration:none;color:#16554e;margin:4px 4px 0 0;padding:7px 9px}
      a.primary{background:#11645a;color:white;border-color:#11645a}
      p{white-space:pre-line;margin:5px 0}strong{display:block}
      @media(pointer:coarse){button,a{padding:11px}summary{padding:11px 2px}}
    `);
    const bar = el("div"), details = el("details"), title = el("summary"), content = el("section");
    details.append(title, content);
    root.append(style, bar, details);
    let site, data = {}, prefs = {}, status = "", busy = false, checked = 0, ready = false;
    const link = (text, url) => {
      const a = el("a", text);
      a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
      return a;
    };
    const button = (text, fn) => {
      const b = el("button", text);
      b.type = "button"; b.onclick = fn;
      return b;
    };
    async function save(change) {
      prefs = {...prefs, ...change};
      render();
      try { await api.storage.local.set({shuttleNoticePrefs:prefs}); }
      catch { status = "이 화면에서만 숨겼습니다."; render(); }
    }
    function render() {
      const { available, banner, notices } = visible(data, prefs, site, Date.now());
      const unread = notices.filter(n => !prefs.read?.includes(n.id));
      host.toggleAttribute("data-urgent", unread.some(n => n.level === "긴급"));
      host.toggleAttribute("data-new", Boolean(unread.length || banner || data.ready));
      const v = data.latest?.version;
      title.textContent = "공지 · 업데이트 · 카카오톡" + (unread.length || banner ? "  NEW" : "");
      bar.replaceChildren();
      content.replaceChildren(el("strong", "삼성셔틀헬퍼 " + version),
        link("카카오톡 공지방 ↗", room), link("설치 방법", repo + "/latest"),
        button(busy ? "확인 중…" : "업데이트 확인", () => check(true)));
      if (status) {
        const msg = el("p", status);
        msg.setAttribute("role", "status"); content.append(msg);
      }
      const auto = el("label"), toggle = el("input");
      toggle.type = "checkbox"; toggle.checked = prefs.auto !== false;
      toggle.onchange = () => save({auto:toggle.checked});
      auto.append(toggle, canInstall ? " 새 버전과 시간표 자동 업데이트" : " 시간표 자동 업데이트");
      content.append(auto);
      if (data.timetable) content.append(el("p", "시간표는 " + data.timetable + " 버전으로 자동 업데이트했어요."));
      const openUpdater = () => api.runtime.sendMessage({type:"shuttle-open-updater"}).catch(() => {
        status = "업데이트 화면을 열지 못했습니다. 페이지를 새로고침하세요."; render(); });
      if (canInstall) content.append(button("자동 업데이트 설정", openUpdater));
      if (data.ready) {
        const box = el("section"); box.className = "banner";
        box.append(el("strong", data.ready + " 업데이트를 받았어요"), button("다시 시작하고 적용", openUpdater));
        bar.append(box);
      }
      if (available && data.ready !== v) {
        const url = repo + "/download/v" + v + "/samsung_shuttle_helper_" + v + ".zip";
        const download = link("설치 ZIP 다운로드", url);
        download.className = "primary";
        content.append(el("strong", version + " → " + v), el("p", data.latest.notes), download,
          link("변경사항", repo + "/tag/v" + v),
          el("p", canInstall ? "자동 업데이트를 설정하면 ZIP을 다시 설치하지 않아도 됩니다." : "이 기기에서는 프로그램을 자동으로 바꿀 수 없습니다."),
          el("p", "다운로드 후 직접 설치해 주세요. Orion에서는 ZIP을 풀지 마세요."));
        if (banner) {
          const box = el("section"); box.className = "banner";
          box.append(el("strong", "새 버전 " + v + " 출시"),
            ...(canInstall ? [button("지금 업데이트", openUpdater)] : []),
            button("업데이트 안내", () => { details.open = true; download.focus(); }),
            button("24시간 뒤에", () => save({later:v, until:Date.now()+86400000})),
            button("이 버전 숨기기", () => save({skip:v})));
          bar.append(box);
        }
      }
      for (const n of notices) {
        const text = "[" + n.level + "] " + n.text;
        content.append(el("p", text));
        if (!unread.includes(n)) continue;
        const box = el("section");
        box.style.background = {일반:"#e0f6ec",중요:"#fff0cd",긴급:"#ffe4e2"}[n.level];
        box.append(el("p", text), button("확인했어요", () =>
          save({read:[...(prefs.read || []), n.id].slice(-100)})));
        bar.append(box);
      }
    }
    async function check(force) {
      if (busy || (!force && Date.now() - checked < 60000)) return;
      busy = true; checked = Date.now(); render();
      let timer;
      try {
        const result = await Promise.race([
          api.runtime.sendMessage({type:"shuttle-news", force}),
          new Promise(resolve => { timer = setTimeout(resolve, 8500); })
        ]);
        if (!result?.at) throw new Error();
        data = result;
        status = data.offline ? "업데이트 확인 실패 · 저장된 정보만 표시합니다." :
          newer(data.latest?.version, version) ? "" : "최신 버전입니다.";
        if (data.noticeError) status += " 공지 새로고침 실패";
      } catch { status = "자동 확인을 사용할 수 없습니다. 설치 방법에서 최신 버전을 확인하세요."; }
      finally { clearTimeout(timer); busy = false; render(); }
    }
    try {
      api.storage.onChanged?.addListener((changes, area) => {
        if (area !== "local" || (!changes.shuttleNews && !changes.shuttleNoticePrefs)) return;
        if (changes.shuttleNoticePrefs) prefs = changes.shuttleNoticePrefs.newValue || {};
        if (changes.shuttleNews?.newValue && !busy) { data = {...data, ...changes.shuttleNews.newValue}; status = ""; }
        render();
      });
    } catch {}
    (async () => {
      try { prefs = (await api.storage.local.get("shuttleNoticePrefs")).shuttleNoticePrefs || {}; } catch {}
      ready = true;
      check(false);
    })();
    document.addEventListener("visibilitychange", () => {
      if (ready && !document.hidden && host.isConnected) check(false);
    });
    details.addEventListener("toggle", () => { if (details.open) check(false); });
    host.updateSite = value => { if (site !== value) { site = value; render(); } if (ready) check(false); };
    render();
    return host;
  }
  return {mount, newer, visible};
})();
