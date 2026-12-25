const MODELS_BY_MODE = {
  flash: ["gemini-2.5-flash-lite", "gemini-3.8-flash"],
  focus: ["gemini-3.8-flash", "gemini-2.5-flash-lite"],
  research: ["gemini-3.8-flash", "gemini-2.5-flash-lite"],
};

const TOOLS = [
  {
    functionDeclarations: [
      {
        name: "calculate",
        description: "Evaluate a math expression safely (+, -, *, /, %, parentheses, powers).",
        parameters: {
          type: "OBJECT",
          properties: {
            expression: { type: "STRING", description: "Math expression, e.g. (148 * 35) / 100" },
          },
          required: ["expression"],
        },
      },
      {
        name: "web_search",
        description: "Look up factual summaries from Wikipedia for general topics, people, or concepts.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Search topic or title" },
          },
          required: ["query"],
        },
      },
      {
        name: "current_time",
        description: "Get current date and time in a given IANA timezone (defaults to Asia/Kolkata).",
        parameters: {
          type: "OBJECT",
          properties: {
            timeZone: { type: "STRING", description: "e.g. Asia/Kolkata or UTC" },
          },
        },
      },
      {
        name: "unit_convert",
        description: "Convert common units: km/mi, kg/lb, cm/in, c/f.",
        parameters: {
          type: "OBJECT",
          properties: {
            value: { type: "NUMBER" },
            from: { type: "STRING" },
            to: { type: "STRING" },
          },
          required: ["value", "from", "to"],
        },
      },
    ],
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function evalSafeMath(expr = "") {
  const cleaned = String(expr).replace(/\^/g, "**").replace(/[^0-9+\-*/().% eE]/g, "").trim();
  if (!cleaned) return { error: "Empty or invalid math expression" };
  if (/[a-zA-DF-Z_$]/.test(cleaned.replace(/\be\b/g, ""))) {
    return { error: "Unsupported characters in expression" };
  }
  const value = Function(`"use strict"; return (${cleaned});`)();
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { error: "Result is not a finite number" };
  }
  return { expression: cleaned, result: value };
}

function convertUnits({ value, from = "", to = "" }) {
  const v = Number(value);
  const f = String(from).toLowerCase().trim();
  const t = String(to).toLowerCase().trim();
  if (!Number.isFinite(v)) return { error: "Invalid numeric value" };
  if (f === t) return { value: v, unit: t };

  const table = {
    "km->mi": (x) => x * 0.621371,
    "mi->km": (x) => x / 0.621371,
    "kg->lb": (x) => x * 2.20462,
    "lb->kg": (x) => x / 2.20462,
    "cm->in": (x) => x / 2.54,
    "in->cm": (x) => x * 2.54,
    "c->f": (x) => (x * 9) / 5 + 32,
    "f->c": (x) => ((x - 32) * 5) / 9,
  };
  const fn = table[`${f}->${t}`];
  if (!fn) return { error: `Unsupported conversion: ${from} to ${to}` };
  return { from: v, fromUnit: f, to: Number(fn(v).toFixed(4)), toUnit: t };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function runTool(name, args = {}) {
  try {
    if (name === "calculate") return evalSafeMath(args.expression);
    if (name === "unit_convert") return convertUnits(args);
    if (name === "current_time") {
      const tz = args.timeZone || "Asia/Kolkata";
      const now = new Date();
      return {
        timeZone: tz,
        formatted: new Intl.DateTimeFormat("en-IN", {
          timeZone: tz,
          dateStyle: "full",
          timeStyle: "medium",
        }).format(now),
        iso: now.toISOString(),
      };
    }
    if (name === "web_search") {
      const q = encodeURIComponent(String(args.query || "").trim().replace(/\s+/g, "_"));
      if (!q) return { error: "Empty search query" };
      const res = await fetchWithTimeout(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${q}`,
        { headers: { "User-Agent": "NexoraAI/1.0" } },
        8000
      );
      if (!res.ok) return { error: `Lookup status ${res.status}` };
      const data = await res.json().catch(() => ({}));
      return {
        title: data.title || args.query,
        summary: data.extract || "No summary available.",
        url: data.content_urls?.desktop?.page || null,
      };
    }
    return { error: `Unknown tool: ${name}` };
  } catch (err) {
    return { error: err?.message || "Tool execution failed" };
  }
}

function normalizeContents(body = {}) {
  if (Array.isArray(body.contents) && body.contents.length > 0) {
    return body.contents.map((item) => ({
      role: item.role === "assistant" ? "model" : item.role || "user",
      parts: Array.isArray(item.parts)
        ? item.parts
        : [{ text: String(item.content ?? item.text ?? "") }],
    }));
  }
  if (Array.isArray(body.messages) && body.messages.length > 0) {
    return body.messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.content ?? m.text ?? "") }],
    }));
  }
  if (typeof body.prompt === "string" && body.prompt.trim()) {
    return [{ role: "user", parts: [{ text: body.prompt.trim() }] }];
  }
  return [];
}

function buildSystemInstruction(body = {}, mode = "flash") {
  const base =
    typeof body.systemInstruction === "string"
      ? body.systemInstruction
      : body.systemInstruction?.parts?.[0]?.text ||
        "You are Nexora AI, a sharp, helpful assistant. Reply clearly in the user's language (Hinglish or English). Use tools when exact math, conversions, current time, or factual lookups help.";

  const modeHint =
    mode === "focus"
      ? " Give structured, step-by-step, high-accuracy reasoning."
      : mode === "research"
        ? " Verify facts with web_search when helpful and cite source titles/URLs if returned."
        : " Keep answers fast and concise.";

  return { parts: [{ text: base + modeHint }] };
}

async function callGeminiWithFallback(payload, models, apiKey) {
  let lastError = "Model temporarily overloaded.";
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
          18000
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok) return { data, model };

        lastError = data?.error?.message || `HTTP ${res.status}`;
        if (res.status === 503 || res.status === 429 || res.status === 500) {
          await sleep(700 * (attempt + 1));
          continue;
        }
        break;
      } catch (err) {
        lastError = err?.name === "AbortError" ? "Upstream timeout" : err?.message || "Network error";
        await sleep(600 * (attempt + 1));
      }
    }
  }
  throw new Error(lastError);
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed. Use POST." });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel env." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const mode = ["flash", "focus", "research"].includes(body.mode) ? body.mode : "flash";
    const contents = normalizeContents(body);

    if (!contents.length) {
      return res.status(400).json({ error: "No message content provided." });
    }

    const models = MODELS_BY_MODE[mode];
    const systemInstruction = buildSystemInstruction(body, mode);
    const generationConfig = {
      temperature: mode === "focus" ? 0.3 : mode === "research" ? 0.4 : 0.7,
      maxOutputTokens: mode === "focus" ? 2048 : 1200,
    };

    const workingContents = structuredClone ? structuredClone(contents) : JSON.parse(JSON.stringify(contents));
    const toolsUsed = [];
    let usedModel = models[0];

    for (let step = 0; step < 4; step++) {
      const { data, model } = await callGeminiWithFallback(
        { systemInstruction, contents: workingContents, tools: TOOLS, generationConfig },
        models,
        apiKey
      );
      usedModel = model;

      const parts = data?.candidates?.[0]?.content?.parts || [];
      const fnCall = parts.find((p) => p.functionCall)?.functionCall;

      if (fnCall) {
        const result = await runTool(fnCall.name, fnCall.args || {});
        toolsUsed.push({ tool: fnCall.name, args: fnCall.args || {}, ok: !result?.error });

        workingContents.push({ role: "model", parts: [{ functionCall: fnCall }] });
        workingContents.push({
          role: "user",
          parts: [{ functionResponse: { name: fnCall.name, response: result } }],
        });
        continue;
      }

      const text = parts.map((p) => p.text || "").join("").trim() || "No response generated.";
      return res.status(200).json({ text, model: usedModel, mode, toolsUsed });
    }

    return res.status(200).json({
      text: "Tool steps limit reached before final answer. Try asking more specifically.",
      model: usedModel,
      mode,
      toolsUsed,
    });
  } catch (err) {
    return res.status(502).json({ error: err?.message || "Unexpected server error." });
  }
}
