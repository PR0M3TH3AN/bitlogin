// The whole backlog in one review (docs/agents-backlog.md, "The whole backlog at once"): what the card says before the
// one press, and what stands there after it. Drawn as text alone: nothing a site sent is ever put here as markup.

const count = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const cardsWords = (n) => count(n, "card", "cards");
/** Up to one place, and never less than it is where it is what they need. */
const megabytes = (bytes, round) => `${(Math.max(round(bytes / 100_000), bytes > 0 && round === Math.ceil ? 1 : 0) / 10).toLocaleString("en-US")} MB`;
export const needWords = (bytes) => megabytes(bytes, Math.ceil);
export const freeWords = (bytes) => megabytes(bytes, Math.floor);

const joined = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** The readers the roster names: the person, the computers that run their agents, and the agents by name. */
export function readersOf(roster) {
  const runners = [];
  const agents = [];
  for (const [tag, key, role, name] of roster.tags) {
    if (tag !== "p") continue;
    if (role === "runner") runners.push({ key, name: "A computer you chose" });
    else agents.push({ key, name });
  }
  return { runners, agents };
}
export function readersWords(roster) {
  const { runners, agents } = readersOf(roster);
  const [computers, one] = runners.length === 1 ? ["the computer you chose", agents.length ? "the computer" : "it"] : [`the ${runners.length} computers you chose`, agents.length ? "one of the computers" : "one of them"];
  const named = agents.length > 6 ? count(agents.length, "agent", "agents") : joined(agents.map(({ name }) => name));
  const readers = agents.length ? `You, ${computers}, and ${agents.length === 1 ? "this agent" : "these agents"}: ${named}.` : `You and ${computers}.`;
  return `${readers} An agent working on ${one} could read them too. A computer you add later gets them as well.`;
}

/** The cards by project, the largest first; each keeps the order the board gave it. */
export function byArea(items) {
  const areas = new Map();
  for (const item of items) {
    // Every other name is shown as it was sent; this one is what the board says too.
    const area = (item.area ?? "general") === "general" ? "No project" : item.area;
    if (!areas.has(area)) areas.set(area, []);
    areas.get(area).push(item);
  }
  return [...areas].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
}

/** When BitRelay's day begins anew (00:00 UTC), by this person's own clock. */
const newDay = () => {
  const day = new Date();
  day.setUTCHours(24, 0, 0, 0);
  return day.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
};

/** Why nothing can be published, before anybody is asked; null where it can. */
export function cantBring(count, { bytes, room }) {
  if (!room) return { stopped: "refused", said: "BitRelay didn't answer.", small: "Nothing was published. Try again in a minute." };
  if (bytes > room.bytes) return { stopped: "room", said: "There isn't enough room at BitRelay.", small: `These cards need ${needWords(bytes)}, and ${freeWords(room.bytes)} is free for them. Nothing was published.` };
  if (count > room.today) return { stopped: "today", said: "That's more than BitRelay takes from you today.", small: `It takes ${cardsWords(room.today)} more until ${newDay()}. Nothing was published.` };
  return null;
}

const WHY = {
  room: "Your room at BitRelay is full. The rest wasn't published.",
  unsure: "The connection was lost.",
  closed: "It stopped before the end.",
  refused: "BitRelay didn't take the rest."
};
/** How it ended. What a second try would do is said wherever some are missing. */
export function broughtWords({ results, stopped }) {
  const of = (...wanted) => results.filter(({ status }) => wanted.includes(status)).length;
  const there = of("stored", "there");
  const removed = of("removed");
  const gone = removed ? `${cardsWords(removed)} you deleted earlier ${removed === 1 ? "stays" : "stay"} deleted.` : "";
  if (!stopped) return { said: `${cardsWords(there)} ${there === 1 ? "is" : "are"} on your board.`, small: gone, ...(gone ? { longer: true } : {}) };
  const unknown = of("unknown");
  return {
    how: there || unknown ? "unsure" : "failed",
    said: `${there.toLocaleString("en-US")} of ${cardsWords(results.length)} ${there === 1 ? "is" : "are"} on your board.`,
    small: [stopped === "today" ? `BitRelay takes no more today. Go on after ${newDay()}.` : WHY[stopped], unknown ? `We can't tell about ${unknown === 1 ? "one" : unknown.toLocaleString("en-US")} of the others.` : "", "Go on from your board: no card is put there twice.", gone].filter(Boolean).join(" ")
  };
}

const el = (name, text = "", className = "") => {
  const made = document.createElement(name);
  if (text) made.textContent = text;
  if (className) made.className = className;
  return made;
};
const cardLine = (item) => {
  const line = el("li");
  line.append(el("strong", item.title), el("span", `Priority ${item.priority ?? 2}`, "connect-small"));
  if (item.body) line.append(el("p", item.body, "cards-body"));
  if (item.checks?.length) {
    const checks = el("ul");
    checks.append(...item.checks.map((check) => el("li", check)));
    line.append(el("span", "Done when", "connect-small"), checks);
  }
  return line;
};

/** Everything the person needs before the press. A project's cards are drawn as it is opened: there may be 2,000. */
export function paintBring(card, req, { bytes, room }) {
  const find = (id) => card.querySelector(`#cards-${id}`);
  const all = cardsWords(req.items.length);
  const areas = byArea(req.items);
  find("title").textContent = `Publish ${all} to your board?`;
  find("press").textContent = `One press signs and publishes ${req.items.length === 1 ? "it" : `all ${all}`} as you.`;
  find("readers").textContent = readersWords(req.roster);
  const { runners, agents } = readersOf(req.roster);
  find("keys").replaceChildren(
    ...[...runners, ...agents].map(({ key, name }) => {
      const line = el("li", name);
      line.append(el("span", key, "connect-key"));
      return line;
    })
  );
  find("room").textContent = `They go to BitRelay and take ${needWords(bytes)}. ${freeWords(room.bytes)} is free for them there.`;
  find("list-title").textContent = areas.length === 1 ? `Read ${req.items.length === 1 ? "it" : "them"} all` : `Read them all, in ${areas.length} projects`;
  find("list").replaceChildren(
    ...areas.map(([area, items]) => {
      const part = el("details");
      const top = el("summary");
      top.append(el("span", area), el("span", cardsWords(items.length), "connect-small"));
      const list = el("ul");
      part.append(top, list);
      part.addEventListener("toggle", () => part.open && !list.childElementCount && list.append(...items.map(cardLine)));
      return part;
    })
  );
}
/** Its text and handlers go with the question: a panel stays between them. */
export function clearBring(card) {
  for (const id of ["keys", "list"]) card.querySelector(`#cards-${id}`).replaceChildren();
}
