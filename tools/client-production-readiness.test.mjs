import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
import {clientMasterSearchUrl,clientMasterSearchRows,searchClientMaster} from "../lib/master-search.ts";
import {clientNotificationPageUrl,parseClientNotificationPage,markClientNotificationsRead,safeNotificationHref} from "../lib/client-notifications.ts";

const compiled=ts.transpileModule(readFileSync(new URL("../lib/pss-api.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const json=value=>new Response(JSON.stringify({ok:true,data:value}),{status:200});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
async function fixture(run) {
  const before={fetch:globalThis.fetch,window:globalThis.window,BroadcastChannel:globalThis.BroadcastChannel,url:process.env.NEXT_PUBLIC_PSS_API_URL};
  const entries=new Map([["pss-api:actorA:/v1/dashboard/summary?view=overview",'{"value":"expired-private-fixture","expiresAt":9999999999999}'],["theme","dark"]]);
  globalThis.window={sessionStorage:{get length(){ return entries.size },key:i=>[...entries.keys()][i]??null,removeItem:k=>entries.delete(k)},localStorage:{setItem(){}},addEventListener(){},dispatchEvent(){}};
  globalThis.BroadcastChannel=undefined;
  process.env.NEXT_PUBLIC_PSS_API_URL="https://synthetic.invalid";
  let actor="actorA", signOuts=0;
  const auth={getSession:async()=>({data:{session:actor?{user:{id:actor},access_token:"fixture-"+actor}:null}}),signOut:async()=>{signOuts++},refreshSession:async()=>({data:{session:null}})};
  const mod={exports:{}};
  new Function("require","module","exports",compiled)(name=>({createClient:()=>({auth})}),mod,mod.exports);
  try { await run({...mod.exports, entries, setActor:id=>actor=id, signedOut:()=>signOuts}); }
  finally{globalThis.fetch=before.fetch;globalThis.window=before.window;globalThis.BroadcastChannel=before.BroadcastChannel;if(before.url===undefined)delete process.env.NEXT_PUBLIC_PSS_API_URL;else process.env.NEXT_PUBLIC_PSS_API_URL=before.url;}
}
test("sensitive completed responses are never read from session storage, browser cache or stale memory; reference data coalesces safely", async()=>{
  await fixture(async({pssApi,entries,setActor})=>{
    let calls=0;
    globalThis.fetch=async(_url,init)=>{assert.equal(init.cache,"no-store");return json(++calls)};
    assert.equal((await pssApi("/v1/dashboard/summary?view=overview")).data,1);
    assert.equal(entries.has("pss-api:actorA:/v1/dashboard/summary?view=overview"),false);
    assert.equal(entries.get("theme"),"dark");
    assert.equal((await pssApi("/v1/dashboard/summary?view=overview")).data,2);
    assert.equal((await pssApi("/v1/reports/client-complete")).data,3);
    assert.equal((await pssApi("/v1/reports/client-complete")).data,4);
    assert.equal((await pssApi("/v1/provider-capabilities")).data,5);
    assert.equal((await pssApi("/v1/provider-capabilities")).data,5);
    assert.equal((await pssApi("/v1/provider-capabilities",{cache:"no-store"})).data,6);
    setActor("actorB");
    assert.equal((await pssApi("/v1/provider-capabilities")).data,7);
    let big=0;
    globalThis.fetch=async()=>{big++;return json("a".repeat(260000))};
    await pssApi("/v1/client-courier-capabilities");
    await pssApi("/v1/client-courier-capabilities");
    assert.equal(big,2);
  });
});
test("late JSON responses from a previous user and prior-user 401 do not reach the new user or sign them out",async()=>{
  await fixture(async({pssApi,setActor,signedOut})=>{
    const late=deferred();
    globalThis.fetch=async()=>late.promise;
    const pending=pssApi("/v1/shipments");
    await delay(10);setActor("actorB");late.resolve(json("privateA"));
    await assert.rejects(pending,/account changed/);
    setActor("actorA");
    globalThis.fetch=async()=>{setActor("actorB");return new Response("{}",{status:401})};
    await assert.rejects(pssApi("/v1/shipments"),/account changed/);
    assert.equal(signedOut(),0);
  });
});
test("same-user sign-out/re-entry invalidates pending responses and stale 401 documents never sign out the new actor",async()=>{
  await fixture(async({pssApi,pssApiFile,clearPssReadCaches,setActor,signedOut})=>{
    const late=deferred();
    globalThis.fetch=async()=>late.promise;
    const pending=pssApi("/v1/shipments");
    await delay(10);
    clearPssReadCaches();
    // Even when the same identity returns, the prior authenticated browser
    // lifecycle cannot complete a stale UI request.
    late.resolve(json("old-session-payload"));
    await assert.rejects(pending,/account changed/);
    globalThis.fetch=async()=>{setActor("actorB");return new Response("{}",{status:401})};
    await assert.rejects(pssApiFile("/v1/documents/fixture"),/account changed/);
    assert.equal(signedOut(),0);
  });
});
test("caller abort cancels obsolete fetch, not an independent request of same URL",async()=>{
  await fixture(async({pssApi})=>{
    let calls=0; const independent=deferred();
    globalThis.fetch=async(_url,{signal})=>{
      const order=++calls;
      if(order===2)return independent.promise;
      return new Promise((_r,j)=>signal.addEventListener("abort",()=>j(signal.reason),{once:true}));
    };
    const controller=new AbortController();
    const obsolete=pssApi("/v1/shipments",{signal:controller.signal});
    await delay(10);
    const second=pssApi("/v1/shipments");
    await delay(10);
    controller.abort();
    await assert.rejects(obsolete,{name:"AbortError"});
    independent.resolve(json("new"));
    assert.equal((await second).data,"new");
    assert.equal(calls,2);
  });
});
test("global shipment search calls the exact scoped literal Worker route and retains server matches",()=>{
  const url=new URL(clientMasterSearchUrl("   older%_ invoice   "),"https://synthetic.invalid");
  assert.equal(url.pathname,"/v1/shipments");assert.equal(url.searchParams.get("view"),"client_register");assert.equal(url.searchParams.get("limit"),"20");assert.equal(url.searchParams.get("offset"),"0");assert.equal(url.searchParams.get("search"),"older%_ invoice");
  const rows=clientMasterSearchRows([{id:"old/1",lr_number:"LR-001",invoice_number:"INV-OLD",origin:"Noida",destination:"Delhi"}],"older%_ invoice");
  assert.equal(searchClientMaster("older%_ invoice",rows)[0].href,"/dashboard/shipmentTracking?id=old%2F1");
  assert.throws(()=>clientMasterSearchRows([{id:"x"},{id:"x"}],"x"),/invalid reference/);
  assert.throws(()=>clientMasterSearchRows([{lr_number:"missing"}],"x"),/invalid reference/);
});
const row=i=>({id:"notice-"+i,is_read:0,title:"Notification "+i,action_href:"/dashboard"});
const page=(offset,total,records)=>({data:records,pagination:{limit:50,offset,next_offset:offset+records.length,total,has_more:offset+records.length<total}});
test("notification page validates pagination, duplicate records, boolean/number unread and safe internal links",()=>{
  assert.equal(clientNotificationPageUrl(50),"/v1/notifications?limit=50&offset=50");
  const first=parseClientNotificationPage(page(0,51,Array.from({length:50},(_,i)=>row(i))),0,String);
  assert.equal(first.items.length,50);assert.equal(first.hasMore,true);
  const last=parseClientNotificationPage(page(50,51,[{...row(50),is_read:true}]),50,String);
  assert.equal(last.items[0].unread,false);assert.equal(last.hasMore,false);
  assert.throws(()=>parseClientNotificationPage(page(0,51,[row(0)]),0,String),/changed|incomplete/);
  assert.throws(()=>parseClientNotificationPage(page(0,2,[row(0),row(0)]),0,String),/duplicate/);
  for(const url of ["javascript:alert(1)","//evil.invalid","https://evil.invalid","/dashboard/../../sign-in","/dashboard/%2f%2fevil","/dashboard/\\\\evil"])assert.equal(safeNotificationHref(url),"/dashboard");
  assert.equal(safeNotificationHref("/dashboard/shipmentTracking?id=fixture"),"/dashboard/shipmentTracking?id=fixture");
});
test("notification update is bounded to four concurrent writes and only exact confirmation counts; actor change stops later batches",async()=>{
  let concurrent=0,max=0;
  const result=await markClientNotificationsRead(["1","2","3","4","5","6","2"],async id=>{
    concurrent++;max=Math.max(max,concurrent);await delay(5);concurrent--;
    if(id==="2")throw Error("network");
    if(id==="4")return {data:{id:"wrong",is_read:true}};
    if(id==="6")return {data:{id,is_read:false}};
    return {data:{id,is_read:true}};
  });
  assert.equal(max,4);assert.deepEqual(result.confirmed,["1","3","5"]);assert.deepEqual(result.failed,["2","4","6"]);
  let allowed=true,calls=0;
  await markClientNotificationsRead(["1","2","3","4","5"],async id=>{calls++;allowed=false;return {data:{id,is_read:true}}},()=>allowed);
  assert.equal(calls,4);
});
