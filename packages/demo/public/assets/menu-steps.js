// Back, one step at a time, for the Files page inside BitBrowser's menu: each folder, the servers and each form is an
// entry in the browser's history, all at the same address. What an entry says is where the person was, by a folder's id
// alone: never a name.
const read = (state) => (state && typeof state.files === "object" && state.files) || null;

/**
 *   show(step)   Back or Forward reached this step: draw it
 *   busy()       something is under way that must not be drawn over: the step is taken back
 *   form()       ends the open form with "no", where there is one
 */
export function createSteps({ show, busy, form, on = window, past = history }) {
  let going = null;
  let timer = 0;
  const arrived = () => {
    clearTimeout(timer);
    const done = going;
    going = null;
    done?.();
  };
  /** Our own move through the history: its arrival is not a press on Back. */
  const move = (by) =>
    new Promise((done) => {
      going = done;
      timer = setTimeout(arrived, 1000);
      past.go(by);
    });
  /** To the entry the page is really at, however many steps were jumped over. Never by none: that loads the page anew. */
  const back = (from, step) => (from.n === step.n ? undefined : move(from.n - step.n));
  const now = () => read(past.state) ?? { n: 0, at: "root" };
  const heard = (event) => {
    if (going) return arrived();
    const step = read(event.state);
    if (!step) return;
    const from = here;
    here = step;
    if (from.form) {
      // Back out of a form is its "no", and the folder under it is on screen already. A jump further back draws where it
      // landed.
      form();
      if (step.n !== from.n - 1) show(step);
      return;
    }
    if (busy()) {
      // A question in the middle of the work (a server that charges) is answered "no"; the work itself goes on.
      form();
      here = from;
      return void back(from, step);
    }
    // Forward into a form that is over: out of it again.
    if (step.form) {
      here = from;
      return void back(from, step);
    }
    show(step);
  };
  const put = (step) => ({ ...past.state, files: (here = step) });
  let here = { ...now() };
  // A page loaded again at a form's entry has no form: it is that folder.
  delete here.form;
  past.replaceState(put(here), "");
  on.addEventListener("popstate", heard);
  return {
    here: () => here,
    /** Whether a step of our own is still on its way: a press meanwhile would land on the wrong entry. */
    moving: () => !!going,
    to(step) {
      past.pushState(put({ ...step, n: here.n + 1 }), "");
    },
    /** The page is somewhere else without a step to go back from. */
    instead(step) {
      past.replaceState(put({ ...step, n: here.n }), "");
    },
    openForm() {
      if (!here.form) past.pushState(put({ ...here, n: here.n + 1, form: true }), "");
    },
    /** The form was answered on the page: its entry goes too, so the next Back isn't spent on it. */
    async closeForm() {
      if (!here.form) return;
      await move(-1);
      here = now();
    },
    back: () => past.back(),
    end() {
      clearTimeout(timer);
      on.removeEventListener("popstate", heard);
    }
  };
}
