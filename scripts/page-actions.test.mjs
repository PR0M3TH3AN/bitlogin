import { it, expect, vi } from "vitest";
import { offer, pageActions } from "../packages/demo/public/assets/page-actions.js";

const port = () => ({postMessage:vi.fn(), close:vi.fn(), onmessage:null});
function listen() {
  const listeners = {};
  const top = { addEventListener: (name, listener) => { listeners[name] = listener; } };
  top.top = top;
  vi.stubGlobal("window", top);
  vi.stubGlobal("document", { hidden: false, addEventListener: vi.fn() });
  return listeners;
}

it("refuses synthetic, framed and ordinary cross-window messages at the listener", () => {
  const listeners = listen();
  try {
    const p = port();
    const choices = vi.fn(() => []);
    pageActions(choices);
    const event = { isTrusted: true, source: null, origin: "https://menu.bitbrowser.invalid", data: "page-actions/1", ports: [p] };
    for (const change of [
      { source: {} }, { isTrusted: false }, { origin: "https://example.org" },
      { origin: event.origin + ".example.org" }, { data: "page-actions/2" }, { ports: [] }, { ports: [p, port()] }
    ]) listeners.message({ ...event, ...change });
    window.top = {};
    listeners.message(event);
    window.top = window;
    window.opener = {};
    listeners.message(event);
    window.opener = null;
    document.hidden = true;
    listeners.message(event);
    expect(choices).not.toHaveBeenCalled();
    expect(p.postMessage).not.toHaveBeenCalled();
    document.hidden = false;
    listeners.message(event);
    expect(choices).toHaveBeenCalledTimes(1);
    expect(p.postMessage).toHaveBeenCalledWith("");
  } finally { vi.unstubAllGlobals(); }
});
it("sends labels only and consumes at most one index",()=>{
  const p=port();
  const open=vi.fn();
  offer(p,()=>true,[{title:"File\nname",detail:"Private",id:"secret",key:"private",open}]);
  expect(p.postMessage).toHaveBeenCalledWith("File name\tPrivate");
  const send=p.onmessage;
  send({data:"0"});
  send({data:"0"});
  expect(open).toHaveBeenCalledTimes(1);
});
it("ignores hidden, malformed, stale and cancelled responses",()=>{
  const open=vi.fn();
  for(const reason of ["hidden","cancel","-1","0.0","00","1",0,"0\n"]) {
    const p=port();
    const stop=offer(p,()=>reason!=="hidden",[{title:"One",detail:"",open}]);
    const send=p.onmessage;
    if(reason==="cancel") stop();
    send({data:reason==="hidden" || reason==="cancel" ? "0" : reason});
  }
  expect(open).not.toHaveBeenCalled();
});
it("a public draft can request review only, with three bounded lines",()=>{
  const review=vi.fn(async()=>{});
  const draft={lines:["old","",""],review};
  const p=port();
  offer(p,()=>true,[],draft);
  expect(p.postMessage).toHaveBeenCalledWith("public-profile/1\nold\n\n");
  p.onmessage({data:"public-profile/1\nnew\nSample\nAbout"});
  expect(review).toHaveBeenCalledWith(["new","Sample","About"]);
  for(const value of ["publish","public-profile/1\nname\nname\nbio\nextra","public-profile/1\nname\nname\n"+"x".repeat(281)]) {
    const q=port();
    offer(q,()=>true,[],draft);
    q.onmessage({data:value});
  }
  expect(review).toHaveBeenCalledTimes(1);
});
it("withdraws a profile on an account change, even if that account returns", () => {
  let channel;
  vi.stubGlobal("BroadcastChannel",class {
    constructor() { channel=this; }
    close=vi.fn();
  });
  try {
    const p=port();
    const review=vi.fn(async()=>{});
    const cancel=offer(p,()=>true,[],{lines:["first","",""],review},true);
    const stale=p.onmessage;
    channel.onmessage({data:{account:true}});
    channel.onmessage({data:{account:true}});
    stale({data:"public-profile/1\nsecond\n\n"});
    cancel();
    expect(p.postMessage.mock.calls).toEqual([["public-profile/1\nfirst\n\n"],[""]]);
    expect(p.close).toHaveBeenCalledTimes(1);
    expect(channel.close).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it("withdraws the original offer on in-page navigation without waiting for hashchange", () => {
  const listeners = listen();
  try {
    const open = vi.fn();
    const withdraw = pageActions(() => [{ title: "Files", detail: "", open }]);
    for (const leave of [withdraw, listeners.click, listeners.hashchange]) {
      const p = port();
      listeners.message({ isTrusted: true, source: null, origin: "https://menu.bitbrowser.invalid", data: "page-actions/1", ports: [p] });
      const stale = p.onmessage;
      leave();
      stale({ data: "0" });
      expect(p.postMessage.mock.calls).toEqual([["Files\t"], [""]]);
      expect(p.close).toHaveBeenCalledTimes(1);
    }
    expect(open).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});
