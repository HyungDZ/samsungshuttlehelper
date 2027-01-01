(async () => {
  const $ = (id) => document.getElementById(id);
  const say = (text) => { $("status").textContent = text; };
  const current = chrome.runtime.getManifest().version;
  const messages = {
    "other folder": "지금 실행 중인 셔틀헬퍼의 설치 폴더가 아닙니다. 확장 관리 화면에서 폴더 위치를 확인하세요.",
    "source folder": "개발용 소스 폴더는 자동으로 바꾸지 않습니다.",
    denied: "폴더를 수정할 권한이 없어 업데이트하지 못했습니다. 다시 눌러 허용해 주세요.",
  };
  const explain = (error) => say(messages[error?.message] || "업데이트하지 못했습니다. 잠시 뒤 다시 누르거나 설치 ZIP으로 업데이트하세요.");
  let latest = null, folder = null;

  async function show() {
    const ready = await ShuttleAutoUpdate.readyVersion();
    const available = ShuttleAutoUpdate.newer(latest?.version, current) && ready !== latest.version;
    $("version").textContent = `설치된 버전 ${current}${latest ? ` · 최신 버전 ${latest.version}` : ""}`;
    $("restart").hidden = !ready;
    $("install").hidden = !available || !folder;
    $("connect").textContent = folder ? "다른 폴더 연결" : "설치 폴더 연결";
    return { ready, available };
  }
  async function guarded(action) {
    const buttons = [...document.querySelectorAll("button")];
    for (const button of buttons) button.disabled = true;
    try { await action(); } catch (error) { if (error?.name !== "AbortError") explain(error); }
    for (const button of buttons) button.disabled = false;
  }
  async function install() {
    if (await folder.requestPermission({ mode: "readwrite" }) !== "granted") throw new Error("denied");
    say("새 버전을 받고 있습니다.");
    await ShuttleAutoUpdate.install(await ShuttleAutoUpdate.download(latest), folder);
    await show();
    say(`${latest.version} 설치를 마쳤습니다. 다시 시작을 누른 뒤 열어 둔 네이버 탭을 새로고침하세요.`);
    $("restart").focus();
  }

  $("connect").addEventListener("click", () => guarded(async () => {
    const picked = await showDirectoryPicker({ id: "shuttle-helper", mode: "readwrite" });
    await ShuttleAutoUpdate.checkFolder(picked);
    await ShuttleAutoUpdate.saveFolder(folder = picked);
    const { available } = await show();
    say("설치 폴더를 연결했습니다.");
    if (available) await install();
  }));
  $("install").addEventListener("click", () => guarded(install));
  $("restart").addEventListener("click", () => chrome.runtime.reload());

  if (!globalThis.showDirectoryPicker) {
    $("connect").hidden = $("folderHint").hidden = true;
    say("이 브라우저에서는 프로그램을 자동으로 바꿀 수 없습니다. 설치 ZIP을 받아 직접 설치하세요.");
    return;
  }
  folder = await ShuttleAutoUpdate.savedFolder().catch(() => null) || null;
  latest = (await ShuttleUpdateService.check(true)).latest || null;
  const { ready, available } = await show();
  say(ready ? `${ready} 설치를 마쳤습니다. 다시 시작하면 적용됩니다.`
    : !latest ? "최신 버전을 확인하지 못했습니다." : available ? "새 버전이 있습니다." : "최신 버전입니다.");
})();
