// How fast is this device (/speed/, 2026-12-08): BitLogin's two slow hashes, timed in BitLogin's own worker, on
// made-up input. Nothing is typed, nothing is sent, nothing is kept. The numbers are for the person to copy and say.
const $ = (id) => document.getElementById(id);
const ROUNDS = 3;

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const ms = (n) => `${n.toLocaleString("en-US")} ms`;
/** Which device, in the browser's own words: the person reads it back with the numbers. */
const device = () => navigator.userAgent;

let text = "";
const run = () => {
  $("run").disabled = true;
  $("copy").hidden = true;
  $("results").hidden = true;
  $("said").textContent = "Timing… This takes a few seconds, longer on a slow device.";
  const got = { signIn: [], pairing: [] };
  const worker = new Worker(new URL("../vendor/bitlogin/bitlogin-speed.js", import.meta.url), { type: "module" });
  const end = (said) => {
    worker.terminate();
    $("said").textContent = said;
    $("run").disabled = false;
    $("run").textContent = "Time it again";
  };
  worker.addEventListener("message", (event) => {
    const m = event.data;
    if (m?.t === "result" && Object.hasOwn(got, m.which) && typeof m.ms === "number") {
      got[m.which].push(m.ms);
      $("said").textContent = `Timing… ${got.signIn.length + got.pairing.length} of ${ROUNDS * 2} done.`;
    } else if (m?.t === "done") {
      for (const which of Object.keys(got)) {
        $(which).textContent = `${ms(median(got[which]))} (each run: ${got[which].map(ms).join(", ")})`;
        $(which).dataset.ms = String(median(got[which]));
      }
      text = `BitLogin speed: sign-in ${ms(median(got.signIn))}, pairing ${ms(median(got.pairing))} (runs: ${got.signIn.join("/")} and ${got.pairing.join("/")}). Device: ${device()}`;
      $("results").hidden = false;
      $("copy").hidden = false;
      end("Done. Copy the numbers and send them to whoever asked.");
    } else if (m?.t === "failed") {
      end(`This device couldn't run it (${String(m.why)}). That is worth saying too.`);
    }
  });
  worker.addEventListener("error", () => end("This device couldn't run it. That is worth saying too."));
  worker.postMessage({ t: "run", rounds: ROUNDS });
};

$("run").addEventListener("click", run);
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(text);
    $("said").textContent = "Copied.";
  } catch {
    // Where the browser won't let a page copy, the line is shown to be copied by hand.
    $("said").textContent = text;
  }
});
