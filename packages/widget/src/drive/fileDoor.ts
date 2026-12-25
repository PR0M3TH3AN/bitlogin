/**
 * File requests of a site's own folder, carried by the signer frame (docs/own-files.md, "Who sends").
 *
 * BitLogin's worker reaches no file server: its headers and its own guard allow BitLogin's address and BitRelay alone.
 * It decides what is sent, seals it, signs for it, and checks what comes back; the frame, whose headers allow https,
 * only carries. The frame carries nothing but a Blossom request, written out whole here: a server's address, `/upload` or
 * a file's hash, five headers, and the sealed bytes. The site that shows the frame can't put one: they come from the
 * worker alone.
 */
import { cleanServer, DRIVE_LIMITS } from "./tree.js";

export interface FileAsk {
  method: "HEAD" | "GET" | "PUT" | "DELETE";
  url: string;
  headers: Record<string, string>;
  body?: Uint8Array;
}
export interface FileAnswer {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}

const SENT = ["authorization", "content-type", "x-sha-256", "x-content-length", "x-content-type"];
const READ = ["x-reason", "x-reason-code", "x-room", "x-uploads-today", "x-file-limit", "retry-after"];
/** How a redirect is told to the worker: no address, and never a file. */
const SENT_ELSEWHERE = 302;
/** What sealing adds to a file, with room to spare; and the most an answer that isn't a file may be. */
const BYTES_MOST = DRIVE_LIMITS.fileBytes + 1024;
const WORDS_MOST = 64 * 1024;
/** A question about a file, and taking one off, are short: a server that says nothing holds nobody up for longer. */
const QUESTION_MS = 10_000;
const isShort = (method: string | undefined): boolean => method === "HEAD" || method === "DELETE";

/** The request, read strictly, or null. `local`: BitLogin itself runs at a local address, as in a test. */
export function readFileAsk(input: unknown, local: boolean): FileAsk | null {
  const d = input as { method?: unknown; url?: unknown; headers?: unknown; body?: unknown } | null;
  if (!d || typeof d !== "object" || typeof d.url !== "string" || !d.headers || typeof d.headers !== "object") return null;
  const cut = d.url.lastIndexOf("/");
  const [server, path] = [d.url.slice(0, cut), d.url.slice(cut + 1)];
  if (!server || cleanServer(server) !== server || (!local && !server.startsWith("https://"))) return null;
  const upload = path === "upload";
  if (!upload && !/^[0-9a-f]{64}$/u.test(path)) return null;
  const method = d.method;
  if (method !== "HEAD" && !(upload ? method === "PUT" : method === "GET" || method === "DELETE")) return null;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(d.headers)) {
    if (!SENT.includes(name) || typeof value !== "string" || value.length > 16_384) return null;
    headers[name] = value;
  }
  const put = method === "PUT";
  if (put !== d.body instanceof Uint8Array || (put && (d.body as Uint8Array).length > BYTES_MOST)) return null;
  return { method: method as FileAsk["method"], url: d.url, headers, ...(put ? { body: d.body as Uint8Array } : {}) };
}

/** In the frame: one request, sent as it stands. Null where nothing answered, or it isn't one of these. */
export async function carryFileAsk(input: unknown, inner: typeof fetch, local: boolean, questionMs = QUESTION_MS): Promise<FileAnswer | null> {
  const ask = readFileAsk(input, local);
  if (!ask) return null;
  const stop = new AbortController();
  const timer = isShort(ask.method) ? setTimeout(() => stop.abort(), questionMs) : undefined;
  try {
    const response = await inner(ask.url, {
      method: ask.method,
      headers: ask.headers,
      ...(ask.body ? { body: ask.body as Uint8Array<ArrayBuffer> } : {}),
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      // Never sent on to another address, a file that is fetched neither: the person chose this one.
      redirect: "manual",
      signal: stop.signal
    });
    // It answered, but would send it elsewhere: said as that, which isn't the same as no answer.
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) return { status: SENT_ELSEWHERE, headers: {}, body: new Uint8Array(0) };
    const headers: Record<string, string> = {};
    for (const name of READ) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value.slice(0, 1000);
    }
    const body = await readBody(response, ask.method === "GET" ? BYTES_MOST : WORDS_MOST);
    return body ? { status: response.status, headers, body } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Read as it comes, and let go of where it grows past what it may be. */
async function readBody(response: Response, most: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > most) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** An answer as the worker takes it: from its own page, and read all the same. */
export function readFileAnswer(input: unknown): Response | null {
  const d = input as Partial<FileAnswer> | null;
  if (!d || typeof d !== "object" || !Number.isInteger(d.status) || d.status! < 200 || d.status! > 599 || !(d.body instanceof Uint8Array) || !d.headers || typeof d.headers !== "object") return null;
  const headers = new Headers();
  for (const name of READ) {
    const value = d.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  return new Response([204, 205, 304].includes(d.status!) ? null : (d.body as Uint8Array<ArrayBuffer>), { status: d.status!, headers });
}

/**
 * In the worker: a `fetch` for file servers that goes by its page. `send` puts one to the page; `heard` is the page's
 * answer. One the page never answers ends as a server that didn't: after `waitMs`, a question after `questionMs`. `may` is asked before each, and a no sends nothing.
 */
export function createFileCarrier(send: (id: string, ask: FileAsk) => void, waitMs: number, may: (server: string) => Promise<boolean>, questionMs = QUESTION_MS) {
  const waiting = new Map<string, (answer: Response | null) => void>();
  return {
    heard(id: unknown, answer: unknown): void {
      if (typeof id === "string") waiting.get(id)?.(readFileAnswer(answer));
    },
    async fetch(url: string, init: RequestInit): Promise<Response> {
      if (!(await may(url.slice(0, url.lastIndexOf("/"))).catch(() => false))) throw new TypeError("Not one of this person's file servers, or not allowed.");
      const id = crypto.randomUUID();
      const headers = Object.fromEntries([...new Headers(init.headers)]);
      const body = init.body instanceof ArrayBuffer ? new Uint8Array(init.body) : ArrayBuffer.isView(init.body) ? new Uint8Array(init.body.buffer, init.body.byteOffset, init.body.byteLength) : undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const answer = await new Promise<Response | null>((done) => {
          waiting.set(id, done);
          timer = setTimeout(() => done(null), isShort(init.method) ? Math.min(questionMs, waitMs) : waitMs);
          send(id, { method: (init.method ?? "GET") as FileAsk["method"], url, headers, ...(body ? { body } : {}) });
        });
        if (!answer) throw new TypeError("The file server couldn't be reached.");
        return answer;
      } finally {
        clearTimeout(timer);
        waiting.delete(id);
      }
    }
  };
}
