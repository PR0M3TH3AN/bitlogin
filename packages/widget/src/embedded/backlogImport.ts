import { importResults, type ImportRequest, type ImportResult } from "./backlog.js";

/** Called on the BitLogin review page only after the separate publication press. */
export async function publishBacklogImport(
  req: ImportRequest,
  pending: () => Promise<boolean>,
  post: (batch: ImportRequest) => Promise<ImportResult[]>
): Promise<{ results: ImportResult[] }> {
  const results: ImportResult[] = req.events.map(({ id }) => ({ id, status: "not-tried" }));
  const utf8 = new TextEncoder();
  let start = 0;
  while (start < req.events.length) {
    let end = Math.min(start + 20, req.events.length);
    while (end > start && utf8.encode(JSON.stringify({ events: req.events.slice(start, end) })).length > 1024 * 1024) end--;
    if (end === start || !(await pending().catch(() => false))) break;
    const events = req.events.slice(start, end);
    let answer: ImportResult[] | null = null;
    try {
      answer = importResults(events, await post({ ...req, events }));
    } catch {
      // A lost response can follow a committed write. Do not retry or send the next batch.
    }
    if (!answer) {
      for (let i = start; i < end; i++) results[i]!.status = "unknown";
      break;
    }
    results.splice(start, answer.length, ...answer);
    if (answer.some(({ status }) => status !== "stored" && status !== "duplicate")) break;
    start = end;
  }
  return { results };
}
