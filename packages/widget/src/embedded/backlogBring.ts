import { type BringRequest, type BringResult, type BringStatus, type BringStop, type Proposal } from "./backlog.js";

/** A batch whose answer was lost is sent again after these waits: a second try writes no second card. */
export const AGAIN_MS = [2000, 5000] as const;
/** BitRelay takes twenty records and 1 MiB at once. An item of plain text grows by a third as it is sealed. */
const BATCH = 20;
const BATCH_BYTES = 1_000_000;
const utf8 = new TextEncoder();

/** Called on BitLogin's review page only, after the one press. `progress`: how many cards are dealt with. */
export async function publishBacklogBring(
  req: BringRequest,
  ids: string[],
  pending: () => Promise<boolean>,
  post: (batch: BringRequest) => Promise<{ statuses: BringStatus[]; stopped?: BringStop }>,
  progress: (done: number) => void = () => {},
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms))
): Promise<BringResult> {
  if (ids.length !== req.items.length) throw new Error("Not one address for each card.");
  const results = ids.map((id) => ({ id, status: "not-tried" as BringStatus }));
  const readers = 1 + req.roster.tags.filter((t) => t[0] === "p").length;
  const size = (item: Proposal) => Math.ceil(utf8.encode(JSON.stringify(item)).length * 1.6) + readers * 300 + 800;
  const goesOn = () => pending().catch(() => false);
  let start = 0;
  while (start < req.items.length) {
    let end = start;
    let bytes = 0;
    while (end < req.items.length && end - start < BATCH) {
      bytes += size(req.items[end]!);
      if (end > start && bytes > BATCH_BYTES) break;
      end++;
    }
    const batch = { ...req, items: req.items.slice(start, end) };
    let answer: Awaited<ReturnType<typeof post>> | null = null;
    let sent = false;
    let lost = false;
    for (let turn = 0; turn <= AGAIN_MS.length && !answer; turn++) {
      if (turn) await wait(AGAIN_MS[turn - 1]!);
      if (!(await goesOn())) break;
      sent = true;
      const got = await post(batch).catch(() => null);
      if (got?.statuses.length === batch.items.length) answer = got;
      else lost = true;
    }
    if (!answer) {
      if (sent) for (let i = start; i < end; i++) results[i]!.status = "unknown";
      return { results, stopped: sent ? "unsure" : "closed" };
    }
    // An earlier try of this batch may have been written: what this answer doesn't find there, nobody can say.
    const known = (status: BringStatus) => !lost || ["stored", "there", "removed"].includes(status);
    answer.statuses.forEach((status, i) => (results[start + i]!.status = known(status) ? status : "unknown"));
    if (answer.stopped) return { results, stopped: answer.stopped };
    start = end;
    progress(start);
  }
  return { results };
}
