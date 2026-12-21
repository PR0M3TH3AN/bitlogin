// A short debug log that stays on the device. Standalone: no imports, no
// network, no text from outside. An app names every event and field up front, so
// a value that isn't a number or a listed word can't be stored by mistake.
// Logging never throws: a broken log must not break the app.

/** A whole number up to a limit; one listed word; or any of up to 30 listed words. */
export type Field = number | readonly string[] | { any: readonly string[] };
export type Events = Readonly<Record<string, Readonly<Record<string, Field>>>>;
export type Schema<E extends Events = Events> = {
  app: string;
  /** What can make a frame late. Marked as it happens, read back with the frame. */
  causes: readonly string[];
  events: E;
};
type Value<F> = F extends readonly (infer W)[]
  ? W
  : F extends { any: readonly (infer W)[] }
    ? readonly W[]
    : number;
type Values<F> = { [K in keyof F]?: Value<F[K]> };

export const devices = ["quest-3s", "phone", "desktop"] as const;
export type Device = (typeof devices)[number];
/** [tenths of a second ago, times, event, …fields in order]. Null is unknown. */
export type EventRow = [
  number,
  number,
  string,
  ...(number | string | string[] | null)[],
];
/** [tenths of a second ago, frames, slow, worst ms, causes, level, draws, triangles] */
export type SecondRow = [
  number,
  number,
  number,
  number,
  string[],
  number | null,
  number | null,
  number | null,
];
export type Report = {
  v: 1;
  app: string;
  build: string | null;
  /** Null when the app can't tell. */
  device: Device | null;
  events: EventRow[];
  seconds: SecondRow[];
};

const MAX_FIELDS = 8;
const EVENT_ROWS = 256;
const EVENT_SIZE = 3 + MAX_FIELDS; // time, times, event, fields
const SECOND_ROWS = 600;
const SECOND_SIZE = 8;
const KEEP_MS = 600_000;
const AWAY_MS = 10_000; // A longer gap is a hidden page or a headset put down.
const MAX_BYTES = 8192;
const LIMIT = 0x7fffffff;
const NAME = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;

const whole = (n: unknown, max: number) =>
  typeof n === "number" && n >= 0 ? Math.min(Math.round(n), max) : -1;
/** Two leading digits: enough to debug with, too coarse to recognise a world by. */
export const about = (n: number) => {
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(n || 1)) - 1);
  return Math.round(n / unit) * unit;
};
const listed = (mask: number, words: readonly string[]) =>
  words.filter((_, i) => mask & (1 << i));

/** Refuses a list of names that could carry anything but fixed words. */
export function checkSchema({ app, causes, events }: Schema) {
  const words = (list: readonly string[]) => {
    if (!list.length || new Set(list).size !== list.length)
      throw Error("Empty or repeated words");
    for (const w of list)
      if (!NAME.test(w)) throw Error("Not a fixed name: " + w);
  };
  words([app]);
  if (causes.length > 30) throw Error("Too many causes");
  if (causes.length) words(causes);
  words(Object.keys(events));
  for (const fields of Object.values(events)) {
    const names = Object.keys(fields);
    if (names.length > MAX_FIELDS) throw Error("Too many fields");
    if (names.length) words(names);
    for (const f of Object.values(fields)) {
      if (typeof f === "number") {
        if (!Number.isSafeInteger(f) || f < 1 || f > LIMIT)
          throw Error("Bad limit");
      } else if ("any" in f) {
        if (f.any.length > 30) throw Error("Too many words");
        words(f.any);
      } else words(f);
    }
  }
}

export class DebugLog<E extends Events> {
  private readonly rows = new Int32Array(EVENT_ROWS * EVENT_SIZE);
  private readonly secs = new Int32Array(SECOND_ROWS * SECOND_SIZE);
  private written = 0;
  private seconds = 0;
  // This second so far: start, last frame, frames, slow, worst, its causes,
  // level, draws, triangles, slow limit. In place, so a frame makes no garbage.
  private readonly now = new Float64Array(10);
  /** Set false to stop all recording, for a before and after on a headset. */
  on = true;
  private marked = 0;
  private before = 0; // The last frame's causes: an upload often lands a frame late.
  private readonly names: readonly string[];
  private readonly lists: readonly (readonly [string, Field][])[];
  private earlier?: Report;

  constructor(
    private readonly schema: Schema<E>,
    private readonly about_: { device: Device | null; build?: string },
    private readonly clock: () => number = () => performance.now(),
    private readonly store?: Pick<
      Storage,
      "getItem" | "setItem" | "removeItem"
    >,
  ) {
    checkSchema(schema);
    this.names = Object.keys(schema.events);
    this.lists = Object.values(schema.events).map((f) => Object.entries(f));
    this.setHz(72);
    this.earlier = this.takeEarlier();
  }

  /** A frame is slow when it takes over one and a half refreshes. */
  setHz(hz: number) {
    if (hz > 0) this.now[9] = 1500 / hz;
  }

  /** The number for a cause, looked up once and kept for `cause`. */
  causeId(name: string) {
    return this.schema.causes.indexOf(name);
  }
  /** Something heavy happened in this frame. Safe while drawing. */
  cause(id: number) {
    if (id >= 0) this.marked |= 1 << id;
  }

  /** Once a frame, after the picture is drawn. Writes numbers in place, and one row a second. */
  frame(now: number, level = -1, draws = -1, triangles = -1) {
    if (!this.on) {
      this.now[1] = 0; // The time it was off isn't a slow frame.
      return;
    }
    const s = this.now;
    const gap = now - s[1]!;
    const first = s[1] === 0;
    s[1] = now;
    if (first || !(gap >= 0 && gap < AWAY_MS)) {
      s[0] = now;
      s[2] = s[3] = s[4] = s[5] = 0;
      this.marked = this.before = 0;
      return;
    }
    s[2]!++;
    if (gap > s[9]!) s[3]!++;
    if (gap > s[4]!) {
      s[4] = gap;
      s[5] = this.marked | this.before;
    }
    this.before = this.marked;
    this.marked = 0;
    s[6] = level;
    s[7] = draws;
    s[8] = triangles;
    if (now - s[0]! < 1000) return;
    const at = (this.seconds++ % SECOND_ROWS) * SECOND_SIZE;
    this.secs[at] = now;
    this.secs[at + 1] = s[2]!;
    this.secs[at + 2] = s[3]!;
    this.secs[at + 3] = s[4]! + 0.5;
    this.secs[at + 4] = s[5]!;
    this.secs[at + 5] = level;
    this.secs[at + 6] = draws;
    this.secs[at + 7] = triangles;
    s[0] = now;
    s[2] = s[3] = s[4] = s[5] = 0;
  }

  /** One thing that happened. Anything not on the list is kept as unknown. */
  add<K extends keyof E & string>(event: K, values: Values<E[K]> = {}) {
    if (!this.on) return;
    try {
      const id = this.names.indexOf(event);
      if (id < 0) return;
      const row = new Int32Array(EVENT_SIZE);
      row[0] = this.clock();
      row[1] = 1;
      row[2] = id;
      this.lists[id]!.forEach(([name, field], i) => {
        const v = (values as Record<string, unknown>)[name];
        row[3 + i] =
          typeof field === "number"
            ? whole(v, field)
            : "any" in field
              ? Array.isArray(v)
                ? field.any.reduce(
                    (m, w, b) => (v.includes(w) ? m | (1 << b) : m),
                    0,
                  )
                : -1
              : field.indexOf(v as string);
      });
      const last = ((this.written - 1) % EVENT_ROWS) * EVENT_SIZE;
      if (
        this.written &&
        row.every((n, i) => i < 2 || n === this.rows[last + i])
      ) {
        this.rows[last] = row[0]!;
        this.rows[last + 1]!++;
        return;
      }
      this.rows.set(row, (this.written++ % EVENT_ROWS) * EVENT_SIZE);
    } catch {
      /* The app goes on. */
    }
  }

  /** What is on the device now, newest first. Not for use while drawing. */
  report(): Report {
    const now = this.clock();
    const { app, causes } = this.schema;
    const events: EventRow[] = [];
    const seconds: SecondRow[] = [];
    const ago = (t: number) => Math.max(0, Math.round((now - t) / 100));
    for (
      let i = this.written - 1;
      i >= 0 && i >= this.written - EVENT_ROWS;
      i--
    ) {
      const at = (i % EVENT_ROWS) * EVENT_SIZE;
      const [t, times, id, ...cells] = this.rows.subarray(at, at + EVENT_SIZE);
      if (now - t! > KEEP_MS) break;
      events.push([
        ago(t!),
        times!,
        this.names[id!]!,
        ...this.lists[id!]!.map(([, field], c) => {
          const n = cells[c]!;
          if (n < 0) return null;
          if (typeof field === "number") return n;
          return "any" in field ? listed(n, field.any) : field[n]!;
        }),
      ]);
    }
    for (
      let i = this.seconds - 1;
      i >= 0 && i >= this.seconds - SECOND_ROWS;
      i--
    ) {
      const at = (i % SECOND_ROWS) * SECOND_SIZE;
      const [t, frames, slow, worst, mask, level, draws, triangles] =
        this.secs.subarray(at, at + SECOND_SIZE);
      if (now - t! > KEEP_MS) break;
      const known = (n: number) => (n < 0 ? null : n);
      seconds.push([
        ago(t!),
        frames!,
        slow!,
        worst!,
        listed(mask!, causes),
        known(level!),
        draws! < 0 ? null : about(draws!),
        triangles! < 0 ? null : about(triangles!),
      ]);
    }
    const { device, build } = this.about_;
    return {
      v: 1,
      app,
      build: /^[0-9a-f]{8}$/.test(build ?? "") ? build! : null,
      device: devices.includes(device!) ? device : null,
      events,
      seconds,
    };
  }

  /** The report, cut to its size limit. Events stay; the oldest seconds go first. */
  packed(): Report {
    const r = this.report();
    const size = () => JSON.stringify(r).length;
    while (size() > MAX_BYTES && r.seconds.length)
      r.seconds.length = Math.floor(r.seconds.length * 0.8);
    while (size() > MAX_BYTES)
      r.events.length = Math.floor(r.events.length * 0.8);
    return r;
  }

  /** For a person to read or copy: this page, then the one before it. */
  text() {
    const now = describe(this.report(), this.schema);
    return this.earlier
      ? `${now}\n\nThe page before this one\n${describe(this.earlier, this.schema, "before it closed")}`
      : now;
  }

  /** Keep the log for the next page, or for another page of the same site. For
   * `pagehide` and failures, never while drawing. */
  keep(store: Pick<Storage, "setItem"> | undefined = this.store) {
    try {
      store?.setItem(
        keyOf(this.schema),
        JSON.stringify({ at: Date.now(), report: this.packed() }),
      );
    } catch {
      /* Private mode or a full store: this page's log is still here. */
    }
  }
  /** Forget everything, here and in the tab. */
  clear() {
    this.written = this.seconds = 0;
    this.earlier = undefined;
    try {
      this.store?.removeItem(keyOf(this.schema));
    } catch {
      /* Nothing was kept. */
    }
  }
  private takeEarlier() {
    if (!this.store) return;
    const kept = readKept(this.schema, this.store);
    try {
      this.store.removeItem(keyOf(this.schema));
    } catch {
      /* Shown once more next time. */
    }
    return kept?.report;
  }
}

const keyOf = (schema: Schema) => "bitpulse.debug." + schema.app;
const DAY_MS = 86_400_000;
/** What another page kept in the last day, checked, and left where it is. */
export function readKept(
  schema: Schema,
  store: Pick<Storage, "getItem">,
  now = Date.now(),
): { at: number; report: Report } | undefined {
  try {
    const kept = JSON.parse(store.getItem(keyOf(schema)) ?? "null");
    const age = now - kept?.at;
    if (age >= 0 && age < DAY_MS && checkReport(kept.report, schema))
      return { at: kept.at, report: kept.report };
  } catch {
    /* Nothing that can be read. */
  }
  return;
}

const isWhole = (n: unknown, max = LIMIT): n is number =>
  Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= max;
const isSet = (v: unknown, words: readonly string[]) =>
  Array.isArray(v) &&
  new Set(v).size === v.length &&
  v.every((w) => words.includes(w as string));

/** Exactly the listed names and numbers in range, or false. For whoever receives
 * a report, and for what an earlier page left behind. */
export function checkReport(r: unknown, schema: Schema): r is Report {
  const o = r as Report;
  return (
    !!o &&
    typeof o === "object" &&
    Object.keys(o).join() === "v,app,build,device,events,seconds" &&
    o.v === 1 &&
    o.app === schema.app &&
    (o.build === null ||
      (typeof o.build === "string" && /^[0-9a-f]{8}$/.test(o.build))) &&
    (o.device === null || devices.includes(o.device)) &&
    Array.isArray(o.events) &&
    o.events.length <= EVENT_ROWS &&
    o.events.every((row) => {
      if (!Array.isArray(row)) return false;
      const [ago, times, name, ...cells] = row;
      if (typeof name !== "string" || !Object.hasOwn(schema.events, name))
        return false;
      const fields = Object.values(schema.events[name]!);
      return (
        isWhole(ago, KEEP_MS / 100) &&
        isWhole(times) &&
        cells.length === fields.length &&
        fields.every((f, i) => {
          const v = cells[i];
          if (v === null) return true;
          if (typeof f === "number") return isWhole(v, f);
          return "any" in f ? isSet(v, f.any) : f.includes(v as string);
        })
      );
    }) &&
    Array.isArray(o.seconds) &&
    o.seconds.length <= SECOND_ROWS &&
    o.seconds.every(
      (row) =>
        Array.isArray(row) &&
        row.length === SECOND_SIZE &&
        isWhole(row[0], KEEP_MS / 100) &&
        row.slice(1, 4).every((n) => isWhole(n)) &&
        isSet(row[4], schema.causes) &&
        row.slice(5).every((n) => n === null || isWhole(n)),
    )
  );
}

/** Plain lines, oldest first, built only from listed names and numbers. */
export function describe(r: Report, schema: Schema, since = "ago") {
  const when = (tenths: number) => `${(tenths / 10).toFixed(1)} s ${since}`;
  const lines: [number, string][] = [];
  for (const [ago, times, name, ...cells] of r.events) {
    const parts = Object.keys(schema.events[name]!).flatMap((f, i) => {
      const v = cells[i];
      if (v === null || v === undefined) return [];
      return `${f} ${Array.isArray(v) ? v.join("+") || "none" : v}`;
    });
    const again = times > 1 ? ` ×${times}` : "";
    lines.push([ago, [name + again, ...parts].join(" · ")]);
  }
  for (const [
    ago,
    frames,
    slow,
    worst,
    causes,
    level,
    draws,
    tris,
  ] of r.seconds) {
    if (!slow) continue; // A smooth second says nothing.
    lines.push([
      ago,
      [
        `slow second · ${slow} of ${frames} frames late · worst ${worst} ms`,
        causes.length ? `with ${causes.join("+")}` : "",
        level === null ? "" : `level ${level}`,
        draws === null ? "" : `${draws} draws`,
        tris === null ? "" : `${tris} triangles`,
      ]
        .filter(Boolean)
        .join(" · "),
    ]);
  }
  const smooth = r.seconds.filter(([, , slow]) => !slow).length;
  return [
    `${r.app} · build ${r.build ?? "?"} · ${r.device ?? "device not known"} · ${smooth} of ${r.seconds.length} seconds smooth`,
    ...lines
      .reverse() // The report is newest first, and sorting keeps ties as they are.
      .sort((a, b) => b[0] - a[0])
      .map(([t, text]) => `${when(t)} · ${text}`),
  ].join("\n");
}
