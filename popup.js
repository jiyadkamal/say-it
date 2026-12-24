const inputEl = document.getElementById("inputText");
const outputEl = document.getElementById("outputBox");
const rewriteBtn = document.getElementById("rewriteBtn");
const copyBtn = document.getElementById("copyBtn");
const apiKeyEl = document.getElementById("apiKey");
const autoSuggestEl = document.getElementById("autoSuggest");

document.addEventListener("DOMContentLoaded", async () => {
  const { geminiKey, autoSuggest } = await chrome.storage.local.get(["geminiKey", "autoSuggest"]);
  if (geminiKey) apiKeyEl.value = geminiKey;
  autoSuggestEl.checked = autoSuggest !== false;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => window.getSelection().toString()
      });
      const selected = results?.[0]?.result?.trim();
      if (selected) inputEl.value = selected;
    } catch (e) {}
  }
});

apiKeyEl.addEventListener("change", () => {
  chrome.storage.local.set({ geminiKey: apiKeyEl.value.trim() });
});

autoSuggestEl.addEventListener("change", () => {
  chrome.storage.local.set({ autoSuggest: autoSuggestEl.checked });
});

rewriteBtn.addEventListener("click", async () => {
  const text = inputEl.value.trim();
  const key = apiKeyEl.value.trim();

  if (!key) {
    outputEl.textContent = "Please paste your Gemini API key below first.";
    return;
  }
  if (!text) {
    outputEl.textContent = "Please enter or highlight a sentence first.";
    return;
  }

  await chrome.storage.local.set({ geminiKey: key });
  rewriteBtn.disabled = true;
  rewriteBtn.textContent = "Rewriting...";
  copyBtn.style.display = "none";

  try {
    const res = await chrome.runtime.sendMessage({ type: "REWRITE", text });
    if (!res || !res.ok) throw new Error(res?.error || "API request failed");

    outputEl.textContent = res.result;
    copyBtn.style.display = "block";
  } catch (err) {
    outputEl.textContent = "Error: " + err.message;
  } finally {
    rewriteBtn.disabled = false;
    rewriteBtn.textContent = "Make it Casual & Natural";
  }
});

copyBtn.addEventListener("click", () => {
  navigator.clipboard.writeText(outputEl.textContent);
  copyBtn.textContent = "Copied!";
  setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
});
