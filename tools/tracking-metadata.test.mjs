import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {shipmentServiceLabel,shipmentPaymentLabel} from "../lib/tracking-metadata.ts";
test("tracking never invents service or payment metadata",()=>{
  for(const absent of [undefined,null,""," ","unknown","BTC","PRIVATE ACCOUNT"]) {
    assert.equal(shipmentServiceLabel(absent),"Service type unknown");
    assert.equal(shipmentPaymentLabel(absent),"Payment unknown");
  }
  assert.equal(shipmentServiceLabel(" b2b "),"B2B");
  assert.equal(shipmentServiceLabel("B2C"),"B2C");
  assert.equal(shipmentServiceLabel("B2BC"),"B2BC");
  for(const [raw,label] of [["COD","COD"],["cash-on-delivery","COD"],["Pre-Paid","Prepaid"],["prepaid","Prepaid"],["To Pay","To Pay"],["to_pay","To Pay"]]) assert.equal(shipmentPaymentLabel(raw),label);
});
test("audited semantic contrast pairs exceed 4.5:1",()=>{
  const luminance=hex=>{const c=hex.match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=0.04045?x/12.92:Math.pow((x+.055)/1.055,2.4));return c[0]*.2126+c[1]*.7152+c[2]*.0722;};
  const contrast=(a,b)=>{let l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return(l[0]+.05)/(l[1]+.05);};
  const css=readFileSync(new URL("../app/globals.css",import.meta.url),"utf8");
  const light=css.split(".dark {")[0]; const dark=css.split(".dark {")[1];
  for(const [block,key,color] of [[light,"muted-foreground","595961"],[light,"destructive","b91c1c"],[dark,"muted-foreground","b9bac3"],[dark,"destructive","ff9791"],[dark,"destructive-foreground","141414"]]) assert.ok(block.includes("--"+key+": #"+color+";"));
  for(const [a,b] of [["595961","ffffff"],["595961","f5f5f7"],["595961","f2f8fe"],["b91c1c","fff5f5"],["b91c1c","ffffff"],["b9bac3","292929"],["ff9791","292929"],["ff9791","141414"],["526178","ffffff"]]) assert.ok(contrast(a,b)>=4.5,a+"/"+b+" "+contrast(a,b));
});
