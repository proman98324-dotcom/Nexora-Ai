const models = ["gemini-2.5-flash-lite", "gemini-3.8-flash"];

for (const model of models) {
  for (let attempt = 0; attempt < 2; attempt++) {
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
        data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || "")
          .join("")
          .trim() || "No reply";
      return res.status(200).json({ text, model });
    }

    errMsg = data?.error?.message || `HTTP ${r.status}`;
    if (r.status === 503 || r.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
      continue;
    }
    break;
  }
}
