const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export type Usage = { calls: number; inputTokens: number; outputTokens: number; ms: number };
export const emptyUsage = (): Usage => ({ calls: 0, inputTokens: 0, outputTokens: 0, ms: 0 });

type Ask = { system: string; prompt: string; json?: boolean; temperature?: number };

export async function generate(model: string, ask: Ask, usage: Usage): Promise<string> {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!key) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY is not set (.env at the repo root)");
  const body = {
    systemInstruction: { parts: [{ text: ask.system }] },
    contents: [{ role: "user", parts: [{ text: ask.prompt }] }],
    generationConfig: {
      temperature: ask.temperature ?? 0.7,
      ...(ask.json ? { responseMimeType: "application/json" } : {}),
    },
  };
  let last = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const started = Date.now();
    try {
      const res = await fetch(`${ENDPOINT}/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
      });
      usage.ms += Date.now() - started;
      if (!res.ok) {
        last = `${res.status} ${(await res.text()).slice(0, 300)}`;
      } else {
        const data = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
        };
        usage.calls++;
        usage.inputTokens += data.usageMetadata?.promptTokenCount ?? 0;
        usage.outputTokens += (data.usageMetadata?.candidatesTokenCount ?? 0) + (data.usageMetadata?.thoughtsTokenCount ?? 0);
        const text = (data.candidates?.[0]?.content?.parts ?? [])
          .filter((p) => !p.thought)
          .map((p) => p.text ?? "")
          .join("")
          .trim();
        if (text) return text;
        last = "empty reply";
      }
    } catch (err) {
      last = err instanceof Error ? `${err.message}${err.cause ? ` (${String((err.cause as Error).message ?? err.cause)})` : ""}` : String(err);
    }
    await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
  }
  throw new Error(`${model}: ${last}`);
}

export async function generateJson<T>(model: string, ask: Ask, usage: Usage): Promise<T> {
  const text = await generate(model, { ...ask, json: true }, usage);
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text) as T;
}
