(() => {
  let host = null;
  let shadow = null;
  let card = null;
  let titleEl = null;
  let sugText = null;
  let actionsEl = null;
  let replaceBtn = null;
  let copyBtn = null;

  let activeEl = null;
  let lastOriginal = "";
  let lastSuggestion = "";
  let lastSentKey = "";
  let warnedMissingKey = false;
  let debounceTimer = null;
  let isReplacing = false;

  function ensureUI() {
    if (host) return;
    host = document.createElement("div");
    host.id = "say-it-shadow-host";
    host.style.cssText = "position:fixed;z-index:2147483647;display:none;";
    shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .card {
        width: 330px;
        max-width: calc(100vw - 16px);
        background: #ffffff;
        color: #202124;
        border: 1px solid #dadce0;
        border-radius: 10px;
        box-shadow: 0 6px 20px rgba(0,0,0,0.2);
        padding: 10px 12px;
        font-family: Arial, sans-serif;
        font-size: 13px;
      }
      .header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 6px;
        font-weight: bold;
        color: #1a73e8;
        font-size: 11px;
      }
      .close {
        cursor: pointer;
        color: #5f6368;
        font-size: 16px;
        border: none;
        background: none;
        padding: 0 4px;
      }
      .text {
        background: #f1f3f4;
        padding: 8px;
        border-radius: 6px;
        margin-bottom: 8px;
        line-height: 1.4;
        font-size: 13px;
        white-space: pre-wrap;
      }
      .actions {
        display: flex;
        gap: 6px;
      }
      button.act {
        flex: 1;
        padding: 5px 8px;
        border: none;
        border-radius: 5px;
        cursor: pointer;
        font-weight: bold;
        font-size: 12px;
      }
      .replace { background: #1a73e8; color: white; }
      .copy { background: #34a853; color: white; }
    `;

    card = document.createElement("div");
    card.className = "card";

    const header = document.createElement("div");
    header.className = "header";
    titleEl = document.createElement("span");
    titleEl.textContent = "Say It";
    const closeBtn = document.createElement("button");
    closeBtn.className = "close";
    closeBtn.title = "Close (Esc)";
    closeBtn.textContent = String.fromCharCode(215);
    header.appendChild(titleEl);
    header.appendChild(closeBtn);

    sugText = document.createElement("div");
    sugText.className = "text";

    actionsEl = document.createElement("div");
    actionsEl.className = "actions";

    replaceBtn = document.createElement("button");
    replaceBtn.className = "act replace";
    replaceBtn.textContent = "Replace (Tab / Alt+R)";

    copyBtn = document.createElement("button");
    copyBtn.className = "act copy";
    copyBtn.textContent = "Copy";

    actionsEl.appendChild(replaceBtn);
    actionsEl.appendChild(copyBtn);

    card.appendChild(header);
    card.appendChild(sugText);
    card.appendChild(actionsEl);

    shadow.appendChild(style);
    shadow.appendChild(card);
    document.documentElement.appendChild(host);

    closeBtn.addEventListener("click", hideBox);

    replaceBtn.addEventListener("mousedown", (e) => e.preventDefault());
    replaceBtn.addEventListener("click", applyReplacement);

    copyBtn.addEventListener("mousedown", (e) => e.preventDefault());
    copyBtn.addEventListener("click", () => {
      if (!lastSuggestion) return;
      navigator.clipboard.writeText(lastSuggestion);
      copyBtn.textContent = "Copied!";
      setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
    });
  }

  function hideBox() {
    if (host) host.style.display = "none";
    lastSuggestion = "";
  }

  function getAnchorRect(el) {
    if (!el) return null;
    if (el.isContentEditable) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).endContainer)) {
        const r = sel.getRangeAt(0).cloneRange();
        r.collapse(true);
        const cRect = r.getBoundingClientRect();
        if (cRect && (cRect.width > 0 || cRect.height > 0 || cRect.top > 0 || cRect.left > 0)) {
          return cRect;
        }
      }
    }
    return el.getBoundingClientRect();
  }

  function positionAbove(el) {
    const rect = getAnchorRect(el);
    if (!rect) return;
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - 346));
    host.style.left = left + "px";
    host.style.right = "auto";
    if (rect.top > 130) {
      host.style.top = "auto";
      host.style.bottom = (window.innerHeight - rect.top + 8) + "px";
    } else {
      host.style.bottom = "auto";
      host.style.top = (rect.bottom + 8) + "px";
    }
  }

  function showBox(el, title, text, showActions = true) {
    ensureUI();
    titleEl.textContent = title;
    sugText.textContent = text;
    actionsEl.style.display = showActions ? "flex" : "none";
    positionAbove(el);
    host.style.display = "block";
  }

  function findTextRangeInElement(el, original) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const items = [];
    let full = "";
    let n;
    while ((n = walker.nextNode())) {
      const val = n.nodeValue || "";
      items.push({ node: n, start: full.length, end: full.length + val.length });
      full += val;
    }
    const idx = full.lastIndexOf(original);
    if (idx === -1) return null;
    const endIdx = idx + original.length;

    let startNode = null, startOffset = 0, endNode = null, endOffset = 0;
    for (const item of items) {
      if (!startNode && idx >= item.start && idx < item.end) {
        startNode = item.node;
        startOffset = idx - item.start;
      }
      if (endIdx > item.start && endIdx <= item.end) {
        endNode = item.node;
        endOffset = endIdx - item.start;
        break;
      }
    }
    if (!startNode || !endNode) return null;
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  }

  async function replaceSentenceInElement(el, original, replacement) {
    if (original === replacement) return true;

    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const val = el.value;
      const idx = val.lastIndexOf(original);
      if (idx === -1) return false;
      el.focus();
      el.value = val.slice(0, idx) + replacement + val.slice(idx + original.length);
      const newPos = idx + replacement.length;
      el.setSelectionRange(newPos, newPos);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    if (el.isContentEditable) {
      el.focus();
      const range = findTextRangeInElement(el, original);
      if (!range) return false;

      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));

      await new Promise((r) => setTimeout(r, 25));

      const beforeText = el.textContent || "";

      let pasted = false;
      try {
        const dt = new DataTransfer();
        dt.setData("text/plain", replacement);
        const pasteEv = new ClipboardEvent("paste", {
          clipboardData: dt,
          bubbles: true,
          cancelable: true
        });
        el.dispatchEvent(pasteEv);
        pasted = pasteEv.defaultPrevented;
      } catch (e) {}

      await new Promise((r) => setTimeout(r, 15));
      if (pasted && (el.textContent || "") !== beforeText) {
        return true;
      }

      if ((el.textContent || "") === beforeText) {
        const r2 = findTextRangeInElement(el, original);
        if (r2) {
          sel.removeAllRanges();
          sel.addRange(r2);
          document.dispatchEvent(new Event("selectionchange"));
          const ok = document.execCommand("insertText", false, replacement);
          if (ok && (el.textContent || "") !== beforeText) {
            return true;
          }
        }
      }
    }
    return false;
  }

  async function applyReplacement() {
    if (isReplacing || !activeEl || !lastSuggestion) return;
    isReplacing = true;
    try {
      const replaced = await replaceSentenceInElement(activeEl, lastOriginal, lastSuggestion);
      if (replaced) {
        lastSentKey = "";
        hideBox();
      } else {
        navigator.clipboard.writeText(lastSuggestion);
        replaceBtn.textContent = "Copied! Press Ctrl+V";
        setTimeout(() => (replaceBtn.textContent = "Replace (Tab / Alt+R)"), 2000);
      }
    } finally {
      isReplacing = false;
    }
  }

  function getTextBeforeCaret(el) {
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const pos = el.selectionStart ?? el.value.length;
      return el.value.slice(0, pos);
    }
    if (el.isContentEditable) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).endContainer)) {
        const range = sel.getRangeAt(0).cloneRange();
        range.selectNodeContents(el);
        range.setEnd(sel.getRangeAt(0).endContainer, sel.getRangeAt(0).endOffset);
        const txt = range.toString();
        if (txt) return txt;
      }
      return el.innerText || el.textContent || "";
    }
    return "";
  }

  function findEditable(target) {
    const start = target instanceof Element ? target : document.activeElement;
    if (!start) return null;
    const el = start.closest ? start.closest('[contenteditable="true"], textarea, input') : start;
    if (!el) return null;
    if (el.tagName === "TEXTAREA") return !el.readOnly && !el.disabled ? el : null;
    if (el.tagName === "INPUT") {
      const t = (el.type || "text").toLowerCase();
      return ["text", "search", ""].includes(t) && !el.readOnly && !el.disabled ? el : null;
    }
    return el.isContentEditable ? el : null;
  }

  function handleTyping(target) {
    const el = findEditable(target);
    if (!el) return;

    const beforeCaret = getTextBeforeCaret(el).trimEnd();
    if (!beforeCaret.endsWith(".") || beforeCaret.endsWith("..")) return;

    const parts = beforeCaret.split(/(?<=[.!?])\s+|\n+/);
    const sentence = (parts[parts.length - 1] || "").trim();

    if (sentence.length < 4 || !sentence.includes(" ")) return;
    if (/(https?:\/\/|www\.)/i.test(sentence)) return;

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      const settings = await chrome.storage.local.get(["geminiKey", "autoSuggest"]);
      if (settings.autoSuggest === false) return;
      if (!settings.geminiKey) {
        if (!warnedMissingKey) {
          warnedMissingKey = true;
          showBox(el, "Say It", "Open the Say It icon (top-right) and paste your Gemini API key first.", false);
        }
        return;
      }
      if (sentence === lastSentKey) return;

      lastSentKey = sentence;
      activeEl = el;
      lastOriginal = sentence;
      lastSuggestion = "";

      showBox(el, "Say It", "Thinking...", false);

      try {
        const res = await chrome.runtime.sendMessage({ type: "REWRITE", text: sentence });
        if (!res || !res.ok) {
          showBox(el, "Say It", "Error: " + (res?.error || "Could not rewrite"), false);
          return;
        }
        lastSuggestion = res.result;
        const sec = res.ms ? (res.ms / 1000).toFixed(1) + "s" : "";
        showBox(el, `Say It (${sec}) | Tab or Alt+R`, lastSuggestion, true);
      } catch (err) {
        showBox(el, "Say It", "Error: " + err.message, false);
      }
    }, 30);
  }

  window.addEventListener("keydown", (e) => {
    if (!host || host.style.display === "none") return;
    if ((e.key === "Tab" || (e.altKey && e.key.toLowerCase() === "r")) && lastSuggestion) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      applyReplacement();
    } else if (e.key === "Escape") {
      hideBox();
    } else if (e.key === "Enter" && !e.shiftKey) {
      lastSentKey = "";
      hideBox();
    }
  }, true);

  document.addEventListener("input", (e) => {
    if (e.data === "." || e.inputType === "insertText") {
      handleTyping(e.target);
    }
  }, true);

  document.addEventListener("keyup", (e) => {
    if (e.key === ".") {
      handleTyping(e.target);
    }
  }, true);
})();
