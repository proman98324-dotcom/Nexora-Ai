const MODELS = [
  const MODELS = [
  "gemini-2.5-flash-lite",
  "gemini-3.8-flash"
];

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Server API key missing." });
  }

  try {
    const { contents, systemInstruction } = req.body || {};
    if (!Array.isArray(contents) || contents.length === 0) {
      return res.status(400).json({ error: "Invalid request payload." });
    }

    let replyText = null;
    let lastError = "Failed to get response.";

    for (const model of MODELS) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction,
            contents
          })
        }
      );

      const data = await response.json();
      if (response.ok) {
        replyText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (replyText) break;
      } else {
        lastError = data?.error?.message || `HTTP ${response.status}`;
      }
    }

    if (!replyText) {
      return res.status(502).json({ error: lastError });
    }

    return res.status(200).json({ text: replyText });
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Server error." });
  }
}
