const SYSTEM_PROMPT = "Rewrite into native, natural, casual spoken English. Keep the exact meaning. Output only the rewritten sentence(s).";
const CACHE_VER = 3;

async function generateWithModel(modelPath, key, text, useNoThinking = true) {
  const generationConfig = { maxOutputTokens: 80, temperature: 0.7 };
  if (useNoThinking) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/${modelPath}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ parts: [{ text }] }],
        generationConfig
      })
    }
  );
  const data = await res.json();
  if (res.ok) {
    const out = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!out) throw new Error("Gemini returned an empty response.");
    return { ok: true, out, usedNoThinking: useNoThinking };
  }
  if (res.status === 400 && useNoThinking) {
    return generateWithModel(modelPath, key, text, false);
  }
  return {
    ok: false,
    status: res.status,
    error: data.error?.message || `Error ${res.status}`
  };
}

function isRetryableStatus(status) {
  return status === 404 || status === 429 || status === 500 || status === 503;
}

function scoreModel(name) {
  let score = 20;
  if (name.includes("flash-lite")) score = 0;
  else if (name.includes("flash")) score = 10;
  else if (name.includes("pro")) score = 30;
  if (name.includes("preview") || name.includes("exp")) score += 5;
  return score;
}

async function rewriteWithGemini(text) {
  const t0 = Date.now();
  const stored = await chrome.storage.local.get(["geminiKey", "workingModel", "workingNoThinking", "cacheVer"]);
  const key = (stored.geminiKey || "").trim();
  if (!key) throw new Error("Please paste your Gemini API key in the Say It popup first.");

  let workingModel = stored.cacheVer === CACHE_VER ? stored.workingModel : null;
  let workingNoThinking = stored.workingNoThinking !== false;
  const tried = new Set();
  let lastError = "API request failed";

  if (workingModel) {
    tried.add(workingModel);
    const attempt = await generateWithModel(workingModel, key, text, workingNoThinking);
    if (attempt.ok) return { result: attempt.out, ms: Date.now() - t0 };
    lastError = attempt.error;
    if (!isRetryableStatus(attempt.status)) throw new Error(lastError);
    await chrome.storage.local.remove(["workingModel", "workingNoThinking"]);
  }

  const listRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
  );
  const listData = await listRes.json();
  if (!listRes.ok) throw new Error(listData.error?.message || lastError);

  const candidates = (listData.models || []).filter(
    (m) =>
      !tried.has(m.name) &&
      m.supportedGenerationMethods?.includes("generateContent") &&
      m.name.includes("gemini") &&
      !/embedding|tts|image|robotics|audio|live|thinking|deep-research/i.test(m.name)
  );
  candidates.sort((a, b) => scoreModel(a.name) - scoreModel(b.name) || b.name.localeCompare(a.name));

  for (const m of candidates.slice(0, 5)) {
    const attempt = await generateWithModel(m.name, key, text, true);
    if (attempt.ok) {
      await chrome.storage.local.set({
        workingModel: m.name,
        workingNoThinking: attempt.usedNoThinking,
        cacheVer: CACHE_VER
      });
      return { result: attempt.out, ms: Date.now() - t0 };
    }
    lastError = attempt.error;
    if (!isRetryableStatus(attempt.status)) break;
  }

  throw new Error(lastError);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "REWRITE") {
    rewriteWithGemini(msg.text)
      .then((data) => sendResponse({ ok: true, result: data.result, ms: data.ms }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
