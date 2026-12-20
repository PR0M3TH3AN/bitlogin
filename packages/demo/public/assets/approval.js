// Presentation only. Start with the signer's complete wording, never a guessed set based
// on an app name. Combine clauses only if both are present in the same risk group.
export function permissionSummary(lines) {
  const parts = [...lines];
  const combine = (a, b, together) => {
    const first = parts.indexOf(a);
    const second = parts.indexOf(b);
    if (first < 0 || second < 0) return;
    parts[Math.min(first, second)] = together;
    parts.splice(Math.max(first, second), 1);
  };
  for (const line of lines) {
    const prefix = "save its own data ";
    if (line.startsWith(prefix)) {
      const names = line.slice(prefix.length);
      combine(line, "read its own saved data " + names, "read and save its own data " + names);
    }
  }
  combine("post notes", "send private messages", "post notes and send private messages");
  combine("announce a world as yours", "rate worlds, from one to five stars", "announce worlds as yours and rate worlds");
  combine("read your private messages", "change where private messages reach you", "read and reroute your private messages");
  combine("give worlds a pass that says who you are", "give a world access you have granted it", "share your identity and granted access with worlds");
  return parts.map((line) => {
    if (line === "let a world open a terminal on a computer of yours") return "Let a world open a terminal on your computer.";
    return line.charAt(0).toUpperCase() + line.slice(1) + ".";
  }).join(" ");
}

/** The same review for a direct request and a device being paired by phone. */
export function showPermissions(root, words) {
  for (const group of ["ordinary", "sensitive"]) {
    const lines = words[group];
    root.querySelector(`[data-summary="${group}"]`).textContent = permissionSummary(lines);
    root.querySelector(`[data-permissions="${group}"]`).replaceChildren(
      ...lines.map((textContent) => Object.assign(document.createElement("li"), { textContent }))
    );
  }
  root.querySelector("[data-sensitive]").hidden = !words.sensitive.length;
  const count = words.ordinary.length + words.sensitive.length;
  root.querySelector("[data-count]").textContent = `(${count} permission${count === 1 ? "" : "s"})`;
  root.querySelector("details").open = false;
}

// In a wide headset only the review column scrolls. Bring an opened list into
// view, then return to the summary when it closes or the next request arrives.
export function followReviewDetails(page) {
  for (const details of page.querySelectorAll(".approval-summary details")) {
    const column = details.closest(".approval-summary");
    details.addEventListener("toggle", () => {
      if (!details.open) column.scrollTop = 0;
      else if (column.scrollHeight > column.clientHeight) {
        column.scrollTop += details.getBoundingClientRect().top - column.getBoundingClientRect().top;
      }
    });
  }
}
