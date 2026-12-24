export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: "GEMINI_API_KEY missing" });

  const models = ["gemini-2.5-flash-lite", "gemini-3.8-flash"];
  let errMsg = "High demand";

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    for (const model of models) {
      for (let i = 0; i < 2; i++) {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: body.systemInstruction,
              contents: body.contents,
            }),
          }
        );
        const data = await r.json().catch(() => ({}));
        if (r.ok) {
          const text =
            data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() || "No reply";
          return res.status(200).json({ text, model });
        }
        errMsg = data?.error?.message || `HTTP ${r.status}`;
        if (r.status === 503 || r.status === 429) {
          await new Promise((ok) => setTimeout(ok, 800 * (i + 1)));
          continue;
        }
        break;
      }
    }
    return res.status(502).json({ error: errMsg });
  } catch (e) {
    return res.status(500).json({ error: e?.message || "Server error" });
  }
}
