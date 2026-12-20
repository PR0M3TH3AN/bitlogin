import { it, expect, vi } from "vitest";
import { fromBrowser, offer } from "../packages/demo/public/assets/page-actions.js";

const port = () => ({postMessage:vi.fn(), close:vi.fn(), onmessage:null});
it("refuses synthetic, framed and ordinary cross-window messages",()=>{
  const e={isTrusted:true,source:null,origin:"https://menu.bitbrowser.invalid",data:"page-actions/1",ports:[port()]};
  expect(fromBrowser(e)).toBe(true);
  for(const change of [{source:{}},{isTrusted:false},{origin:"https://example.org"},{ports:[]}])
    expect(fromBrowser({...e,...change})).toBe(false);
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
