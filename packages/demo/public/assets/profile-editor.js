// Only the standalone account page can mount this form. No URL or external message supplies a field.
export function editProfile({ root, worker, account, current, close, published }) {
  let stopped = false;
  let offer = null;
  const valid = async () => !stopped && await current() && !stopped;
  const fieldNames = { name: "Public username", display_name: "Display name", about: "About you" };
  const make = (tag, text, className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
  const button = (text, action, primary = false) => Object.assign(make("button", text, primary ? "btn primary" : "btn secondary"), { type:"button", onclick:action });
  const cancel = () => { stopped = true; offer = null; root.replaceChildren(); root.hidden = true; };
  const back = () => { cancel(); close(); };
  const heading = () => {
    offer = null;
    root.hidden = false;
    root.replaceChildren(make("h2", "Public profile"),make("p", account.npub, "profile-key"),
      make("p","Anyone can read these fields. Your private sign-in name and password stay the same.","connect-small"));
  };
  function fail(text) {
    if (stopped) return;
    heading();
    root.append(make("p",text,"connect-warning"),button("Back to account",back));
  }
  // A text input drops line breaks and the headset trims its reply. Show a readable
  // single line, but keep the exact source value until that field actually changes.
  const singleLine = value => value.replace(/[\r\n]+/gu, " ").trim();
  function form(original, values) {
    heading();
    const fields = {};
    for (const [key,title] of Object.entries(fieldNames)) {
      const label = make("label",title);
      const input = document.createElement("input");
      input.type = "text";
      input.autocomplete = "off";
      input.maxLength = key === "about" ? 280 : 48;
      input.value = singleLine(values[key]);
      input.required = key === "name";
      label.append(input);
      fields[key] = input;
      root.append(label);
    }
    const error=make("p","","connect-small");
    error.setAttribute("role","alert");
    const review = button("Review changes", () => {
      const next = {};
      for (const [key,input] of Object.entries(fields)) {
        if (!input.reportValidity()) return;
        if (input.value === singleLine(original.fields[key])) {
          next[key] = original.fields[key];
          continue;
        }
        next[key] = input.value.normalize("NFC").replace(/\s+/gu," ").trim();
        if ((key === "name" && !next[key]) || /[\p{Cc}\p{Cf}]/u.test(next[key]) || next[key].length > input.maxLength) {
          error.textContent = "Check the length and spacing of your " + fieldNames[key].toLowerCase() + ".";
          return;
        }
      }
      const changed = Object.keys(fields).filter(key => original.fields[key] !== next[key]);
      if (!changed.length) { error.textContent = "Change a field before reviewing."; return; }
      heading();
      for (const key of changed) root.append(make("strong",fieldNames[key]),
        make("p",original.fields[key] || "Empty","profile-before"),make("p",next[key] || "Remove this field","profile-after"));
      const shownAt = performance.now();
      const confirm = button("Publish public profile",async event => {
        if (!event.isTrusted || performance.now()-shownAt < 500 || stopped || confirm.disabled) return;
        confirm.disabled = true;
        edit.disabled = true;
        confirm.textContent = "Checking profile…";
        try {
          if (!await valid()) throw Error();
          const result = await worker.publicProfileSave({...original,fields:next});
          if (!await valid()) throw Error();
          if (!result.accepted) return fail("No relay confirmed this change. Reopen the editor to check your profile.");
          published(next, result.profile);
          heading();
          root.append(make("p",result.accepted === 1 ? "One relay accepted your change. Other copies may still be out of date."
            : "Published to " + result.accepted + " relays."),button("Done",back,true));
        } catch { fail("Couldn’t confirm publication. Check the account and latest profile before trying again."); }
      },true);
      const edit = button("Keep editing",()=>form(original,next));
      root.append(confirm,edit);
    },true);
    root.append(error,review,button("Cancel",back));
    offer = () => {
      const initial = Object.values(fields).map(input => input.value);
      if (!initial.every((value,i) => cleanField(value,i))) return null;
      return { lines: initial, async review(values) {
        if (!await valid() || !review.isConnected || document.hidden || root.hidden ||
            !initial.every((value,i)=>value === Object.values(fields)[i].value)) return;
        Object.values(fields).forEach((input,i)=>{ input.value=values[i]; });
        review.click();
      }};
    };
  }
  heading();
  root.append(make("p","Checking your latest profile…"),button("Cancel",back));
  void (async()=>{
    const draft=await worker.publicProfileRead();
    if (!await valid() || draft.pubkey !== account.pubkey) throw Error();
    form(draft,draft.fields);
  })().catch(()=>fail("Couldn’t verify your latest profile. Open a full BitLogin session and check your connection."));
  return Object.assign(cancel,{ draft: () => offer?.() });
}

export function cleanField(value, index) {
  return typeof value === "string" && value.length <= (index === 2 ? 280 : 48) &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}
