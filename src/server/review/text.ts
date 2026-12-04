/** Text helpers shared by the review runners (index.ts and chat.ts), kept here so neither imports the other. */

const MAX_ERROR_CHARS = 600;

/** A readable error message with anything that looks like a credential removed. */
export function safeErrorMessage(e: unknown): string {
  const name = e instanceof Error ? e.name : "Error";
  const raw = e instanceof Error ? e.message : String(e);
  const cleaned = raw
    .replace(/\b(?:AKIA|ASIA|AROA|AIDA)[A-Z0-9]{12,}\b/g, "[redacted]")
    .replace(/(secret|token|signature|credential|authorization)(["'\s:=]+)[^\s"',;]+/gi, "$1$2[redacted]")
    .replace(/[A-Za-z0-9+/=_-]{60,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  const text = name && name !== "Error" && !cleaned.startsWith(name) ? `${name}: ${cleaned}` : cleaned;
  return text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS)}…` : text;
}

/** JSON from a final answer that the SDK could not parse: tolerates a markdown fence or text around one object. */
export function parseLooseJson(text: string | undefined): unknown {
  if (!text) return null;
  const candidates = [text.trim()];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence?.[1]) candidates.push(fence[1].trim());
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const v: unknown = JSON.parse(c);
      if (v && typeof v === "object") return v;
    } catch {
      // try the next candidate
    }
  }
  return null;
}
