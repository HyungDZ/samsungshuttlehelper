(() => {
  const categories = ["지도·노선 표시", "정류장·시간표 정보", "검색·필터", "설치·실행", "화면 조작", "기타"];
  const endpoint = "https://formsubmit.co/ajax/sidiv@naver.com";
  const maxLength = 1500;

  async function deliver(category, value) {
    const comment = typeof value === "string" ? value.trim() : "";
    if (!categories.includes(category) || !comment || comment.length > maxLength) return "invalid";
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          _subject: `[삼성셔틀헬퍼] ${category}`,
          _template: "table",
          _url: "https://github.com/HyungDZ/samsungshuttlehelper",
          "불편 유형": category,
          "의견": comment,
        }),
      });
      if (!response.ok) return "failed";
      const result = await response.json();
      if (result.success === true || result.success === "true") return "sent";
      return "failed";
    } catch (_) {
      return "failed";
    }
  }

  function open(trigger) {
    const root = trigger.getRootNode();
    const container = root === document ? document.body : root;
    if (container.querySelector(".ssh-feedback-dialog")) return;
    const dialog = document.createElement("dialog");
    dialog.className = "ssh-feedback-dialog";
    dialog.setAttribute("aria-labelledby", "ssh-feedback-title");
    dialog.innerHTML = `
      <style>
        .ssh-feedback-dialog {
          box-sizing: border-box; width: min(28rem, calc(100% - 1.5rem)); max-height: calc(100% - 1.5rem);
          max-width: none; margin: auto; padding: 1.1rem; border: 1px solid #cbd5e1; border-radius: .75rem;
          background: #fff; color: #172b3a; font: 15px/1.5 system-ui, sans-serif;
        }
        .ssh-feedback-dialog::backdrop { background: #14283c73; }
        .ssh-feedback-dialog form { display: block; margin: 0; }
        .ssh-feedback-dialog h2 { margin: 0 0 .75rem; font-size: 1.2rem; }
        .ssh-feedback-dialog label { display: block; margin: .65rem 0 .25rem; font-weight: 600; }
        .ssh-feedback-dialog :is(select, textarea) {
          box-sizing: border-box; width: 100%; padding: .5rem; border: 1px solid #abbcca;
          border-radius: .4rem; background: #fff; color: inherit; font: inherit;
        }
        .ssh-feedback-dialog textarea { resize: vertical; }
        .ssh-feedback-dialog p { margin: .5rem 0; font-size: .9rem; }
        .ssh-feedback-dialog [role="status"] { color: #173f52; font-weight: 600; }
        .ssh-feedback-actions { display: flex; justify-content: flex-end; gap: .5rem; margin-top: .75rem; }
        .ssh-feedback-actions button {
          min-height: 44px; padding: .4rem .8rem; border: 1px solid #cbd5e1; border-radius: .4rem;
          background: #fff; color: #172b3a; font: inherit; cursor: pointer;
        }
        .ssh-feedback-actions [type="submit"] { background: #09566a; border-color: #09566a; color: #fff; }
        .ssh-feedback-actions button:disabled { opacity: .6; cursor: default; }
      </style>
      <form>
        <h2 id="ssh-feedback-title">개선 요청</h2>
        <label for="ssh-feedback-category">불편 유형</label>
        <select id="ssh-feedback-category" required autofocus><option value="">유형을 선택하세요</option></select>
        <label for="ssh-feedback-comment">불편한 점</label>
        <textarea id="ssh-feedback-comment" rows="4" maxlength="${maxLength}" required></textarea>
        <p>선택한 유형과 작성한 내용은 FormSubmit을 통해 개발자에게 메일로 전달됩니다.</p>
        <p role="status"></p>
        <div class="ssh-feedback-actions">
          <button type="button">닫기</button><button type="submit">보내기</button>
        </div>
      </form>`;
    const form = dialog.querySelector("form");
    const category = form.querySelector("select");
    const comment = form.querySelector("textarea");
    const status = form.querySelector("[role=status]");
    const submit = form.querySelector("[type=submit]");
    const close = form.querySelector("[type=button]");
    for (const value of categories) {
      category.add(new Option(value, value));
    }
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", (event) => { if (close.disabled) event.preventDefault(); });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const value = comment.value.trim();
      if (!value) {
        status.textContent = "불편한 점을 입력해 주세요.";
        comment.focus();
        return;
      }
      const selected = category.value;
      submit.disabled = close.disabled = category.disabled = comment.disabled = true;
      status.textContent = "보내는 중입니다.";
      let result;
      try {
        result = globalThis.chrome?.runtime?.id
          ? await chrome.runtime.sendMessage({ type: "shuttle-feedback", category: selected, comment: value })
          : await deliver(selected, value);
      } catch (_) {
        result = "failed";
      }
      close.disabled = false;
      if (result === "sent") {
        status.textContent = "개선 요청을 접수했습니다.";
        close.focus();
      } else {
        submit.disabled = category.disabled = comment.disabled = false;
        status.textContent = "개선 요청을 보내지 못했습니다. 내용을 확인한 뒤 다시 시도해 주세요.";
      }
    });
    container.append(dialog);
    dialog.showModal();
  }

  function button(label = "개선 요청") {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "shuttle-feedback";
    node.textContent = label;
    node.addEventListener("click", () => open(node));
    return node;
  }

  globalThis.ShuttleFeedback = { button, deliver, open };
})();
