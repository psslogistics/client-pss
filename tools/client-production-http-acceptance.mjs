// Run only against a synthetic loopback build. Never contacts production.
// Set NEXT_DIST_DIR to the isolated Next build directory.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { once } from "node:events";
const listener=createServer();
listener.listen(0,"127.0.0.1");
await once(listener,"listening");
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const origin="http://127.0.0.1:"+port;
const env={...process.env,NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:9",NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"sb_publishable_synthetic_fixture_only",NEXT_PUBLIC_PSS_API_URL:"http://127.0.0.1:9",NEXT_TELEMETRY_DISABLED:"1",NODE_ENV:"production"};
const child=spawn(process.execPath,[join(process.cwd(),"node_modules","next","dist","bin","next"),"start","--hostname","127.0.0.1","--port",String(port)],{env,windowsHide:true,stdio:["ignore","pipe","pipe"]});
let logs="";
child.stdout.on("data",bytes=>{logs+=bytes.toString()});
child.stderr.on("data",bytes=>{logs+=bytes.toString()});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let result;
try{
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)throw Error("Synthetic Next start exited: "+logs);
    try{result=await fetch(origin+"/sign-in",{headers:{"accept-encoding":"gzip"},signal:AbortSignal.timeout(2000)});if(result.status===200)break}catch{}
    await delay(100);
  }
  assert.equal(result?.status,200);
  assert.match(await result.text(),/PSS Logistics|Welcome back|Sign in/i);
  assert.equal(result.headers.get("content-encoding"),"gzip");
  assert.equal(result.headers.get("x-content-type-options"),"nosniff");
  assert.equal(result.headers.get("x-frame-options"),"DENY");
  for(const path of ["/dashboard","/dashboard/notificationsAlerts","/dashboard/shipmentTracking?id=synthetic-lr"]){
    const denied=await fetch(origin+path,{redirect:"manual",signal:AbortSignal.timeout(10000)});
    assert.equal(denied.status,307,path);
    assert.equal(new URL(denied.headers.get("location"),origin).pathname,"/sign-in");
    assert.match(denied.headers.get("cache-control"),/private.*no-store/);
  }
  const unsafeNext=await fetch(origin+"/auth/callback?next="+encodeURIComponent("//external.invalid"),{redirect:"manual"});
  assert.equal(new URL(unsafeNext.headers.get("location"),origin).pathname,"/dashboard");
  assert.match(unsafeNext.headers.get("cache-control"),/no-store/);
  const reset=await fetch(origin+"/auth/callback?next=/reset-password",{redirect:"manual"});
  assert.match(reset.headers.get("location"),/reset-link-required/);
  assert.match(reset.headers.get("cache-control"),/no-store/);
  assert.match(reset.headers.get("set-cookie"),/pss_password_recovery=.*HttpOnly/i);
  console.log("Actual Next HTTP: compressed public sign-in/security headers, private no-store protected dashboard/notifications/tracking redirects, safe PKCE callback and recovery clear passed.");
}finally{
  child.kill();
}
