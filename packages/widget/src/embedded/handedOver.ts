/**
 * The records this frame handed its site as signed, by id, for ten minutes: the only ones it will have sent to BitRelay
 * for that site (`relayPublish`, docs/bitrelay-enroll.md). Kept in memory: after a reload an older one isn't known.
 */
export const HANDED_MS = 10 * 60_000;
const MOST = 2000;

export class HandedOver {
  private readonly at = new Map<string, number>();

  note(reply: object, now: number): void {
    const { t, event } = reply as { t?: unknown; event?: { id?: unknown } };
    if ((t !== "signed" && t !== "bagAdded") || typeof event?.id !== "string") return;
    this.at.delete(event.id);
    this.at.set(event.id, now);
    for (const [id, at] of this.at) {
      if (now - at <= HANDED_MS && this.at.size <= MOST) break;
      this.at.delete(id);
    }
  }

  has(event: unknown, now: number): boolean {
    const id = (event as { id?: unknown } | null)?.id;
    const at = typeof id === "string" ? this.at.get(id) : undefined;
    return at !== undefined && now - at <= HANDED_MS;
  }
}
