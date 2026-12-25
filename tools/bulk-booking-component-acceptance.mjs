import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import React from 'react';
import Renderer,{act} from 'react-test-renderer';
import ts from 'typescript';
import * as csv from '../lib/bulk-booking-csv.ts';
import * as rows from '../lib/bulk-booking-rows.ts';
import * as outcomes from '../lib/bulk-booking-outcomes.ts';
import * as warehouses from '../lib/booking-warehouse.ts';
const req=createRequire(import.meta.url); globalThis.IS_REACT_ACT_ENVIRONMENT=true;
globalThis.window={setTimeout,clearTimeout,location:{search:''}};
globalThis.document={querySelector:()=>null};
let actor,authChange,requests,bookHandler,quoteHandler,view;
const auth={getSession:async()=>({data:{session:{user:{id:actor}}}}),onAuthStateChange:cb=>{authChange=cb;return {data:{subscription:{unsubscribe(){}}}}}};
const icons=new Proxy({}, {get:(_,name)=>name==='__esModule'?true:()=>null});
const baseQuote={quote_id:'q',total:500,subtotal:424,gst:76,chargeableWeightKg:20,lane:'N1-N2',lines:[]};
const api={getPssErrorDetails:e=>({message:e.message,category:e.category??'network',providerCode:e.providerCode}),pssApi:async(url,options={})=>{
  if(options.expectedUserId && options.expectedUserId!==actor)throw Object.assign(Error('Account changed'),{category:'auth'});
  requests.push({actor,url,options,body:options.body?JSON.parse(options.body):null});
  if(url.startsWith('/v1/warehouses'))return {data:[]};
  if(url==='/v1/kyc-status')return {data:{approved:true,status:'approved',missing_fields:[]}};
  if(url==='/v1/client-courier-capabilities')return {data:{delhivery:{available_for_client:true,booking_enabled:true}}};
  if(url==='/v1/provider-account-policies')return {data:[{id:'carrier-a',provider:'delhivery',account_name:'10',enabled:true},{id:'carrier-b',provider:'delhivery',account_name:'6',enabled:true}]};
  if(url==='/v1/pricing/quotes')return quoteHandler(JSON.parse(options.body));
  if(url==='/v1/shipments'&&options.method==='POST')return bookHandler(JSON.parse(options.body),options);
  throw Error('Unexpected request '+url);
}};
const mocks={'lucide-react':icons,'@/components/ui/dropdown':{__esModule:true,default:()=>null},'@/components/ui/confirmationToast':{__esModule:true,default:()=>null},'@/lib/pss-api':api,'@/lib/supabase/client':{createClient:()=>({auth})},'@/lib/client-verification-cache':{readActiveClientVerificationCache:()=>null,readClientVerificationCache:()=>null,writeClientVerificationCache(){}},'@/lib/client-pricing-data':{canonicalDelhiveryB2BAccountName:v=>v,isActiveDelhiveryB2BAccount:()=>true},'@/lib/booking-warehouse':warehouses,'@/lib/bulk-booking-csv':csv,'@/lib/bulk-booking-rows':rows,'@/lib/bulk-booking-outcomes':outcomes,'@/lib/xlsx':{columnName:i=>String(i)},'@/components/ui/pincodeLocation':{usePincodeLocation:()=>({location:null,lookupState:'idle'}),PincodeLocationHint:()=>null}};
const source=readFileSync(new URL('../components/block/shipmentBooking.tsx',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={exports:{}};new Function('require','module','exports',js)(name=>name in mocks?mocks[name]:req(name),mod,mod.exports);
const Component=mod.exports.default;
const flush=(ms=5)=>act(async()=>{await new Promise(r=>setTimeout(r,ms))});
const txt=n=>Array.isArray(n)?n.map(txt).join(' '):typeof n==='string'?n:n?.children?txt(n.children):'';
const button=label=>{const n=view.root.findAllByType('button').find(n=>txt(n).includes(label));assert.ok(n,'Missing button: '+label);return n};
const click=async(label)=>{await act(async()=>button(label).props.onClick());await flush()};
const fileInput=accept=>{const n=view.root.findAllByType('input').find(n=>n.props.type==='file'&&n.props.accept===accept);assert.ok(n,'Missing file: '+accept);return n};
const pickFile=async(accept,file)=>{await act(async()=>fileInput(accept).props.onChange({target:{files:[file],value:'fixture'}}));await flush()};
const byLabel=label=>{const n=view.root.findAllByType('input').find(n=>n.props['aria-label']===label);assert.ok(n,'Missing input: '+label);return n};
const header=['from','to','origin_city','origin_state','origin_pincode','destination_city','destination_state','destination_pincode','consignor','consignee','consignor_phone','consignee_phone','description','weight_kg','pieces','shipment_value','invoice_available','payment_mode','cod_amount','eway_bill_available','dc_number','dc_date','dc_seller','dc_buyer','dc_value','dc_reason','box_length_cm','box_width_cm','box_height_cm','invoice_number','box_groups'];
const fixture=(i,changes={})=>({from:'Origin '+i,to:'Destination '+i,origin_city:'Noida',origin_state:'Uttar Pradesh',origin_pincode:'201306',destination_city:'Delhi',destination_state:'Delhi',destination_pincode:'110001',consignor:'Fixture sender',consignee:'Fixture recipient',consignor_phone:'6000000000',consignee_phone:'7000000000',description:'Synthetic parcel '+i,weight_kg:'20',pieces:'1',shipment_value:'1500',invoice_available:'yes',payment_mode:'Prepaid',invoice_number:'INV-'+i,box_length_cm:'10',box_width_cm:'10',box_height_cm:'10',...changes});
const makeCsv=(fixtures)=>new File([header.join(',')+'\n'+fixtures.map(row=>header.map(k=>'"'+String(row[k]??'').replaceAll('"','""')+'"').join(',')).join('\n')],'fixture.csv',{type:'text/csv'});
const invoice=new File(['%PDF-synthetic fixture'],'not-invoice-number.pdf',{type:'application/pdf'});
const mount=async()=>{actor='A';requests=[];quoteHandler=async p=>({data:{...baseQuote,provider_account_id:p.provider_account_id,quote_id:'q-'+p.provider_account_id}});bookHandler=async()=>({data:{id:'s',lr_number:'SYNTHETIC-LR'}});await act(async()=>{view=Renderer.create(React.createElement(Component))});await flush(20)};
const unmount=async()=>{if(view)await act(async()=>view.unmount());view=undefined};
const review=async(records)=>{await click('Bulk upload');await pickFile('.csv,.xlsx',makeCsv(records));await click('Validate file');await click('Review shipments');await flush(20)};
const choose=async(n='10')=>{await click('Use Delhivery B2B for all valid');await click(n);await flush(20)};
const bookings=()=>requests.filter(x=>x.url==='/v1/shipments'&&x.options.method==='POST');
let passed=0;const failures=[];const scenario=async(name,fn)=>{try{await mount();await fn();passed++}catch(e){failures.push(name+': '+e.message)}finally{await unmount()}};
await scenario('DC-only row cannot submit without explicit courier and invoice',async()=>{await review([fixture(1,{invoice_available:'no',invoice_number:'',dc_number:'DC-1'})]);assert.equal(button('Confirm bulk bookings').props.disabled,true);assert.equal(requests.filter(x=>x.url==='/v1/pricing/quotes').length,0,'No quote with implicit courier');assert.equal(bookings().length,0)});
await scenario('Mixed-box CSV reaches quote and booking with actual invoice reference',async()=>{await review([fixture(2,{pieces:'3',box_length_cm:'',box_width_cm:'',box_height_cm:'',box_groups:'10x10x10x2;20x30x40x1'})]);await choose();const nativeUpload=byLabel('Upload invoice for row 2');assert.equal(nativeUpload.props.type,'file');assert.ok(!nativeUpload.props.className.includes('hidden'));assert.match(nativeUpload.props.className,/focus-visible:ring-2/);await pickFile('.pdf,.jpg,.jpeg,.png',invoice);await flush();const qs=requests.filter(x=>x.url==='/v1/pricing/quotes');assert.deepEqual(qs.at(-1).body.dimensions,[{length:10,width:10,height:10,quantity:2},{length:20,width:30,height:40,quantity:1}]);assert.equal(button('Confirm bulk bookings').props.disabled,false);await click('Confirm bulk bookings');assert.equal(bookings().length,1);assert.equal(bookings()[0].body.invoice_reference,'INV-2');assert.equal(bookings()[0].body.invoice_documents[0].invoice_number,'INV-2');assert.equal(bookings()[0].options.expectedUserId,'A')});
await scenario('Signed-in account change discards old draft and refuses old handler',async()=>{await review([fixture(3,{invoice_available:'no'})]);const old=button('Confirm bulk bookings').props.onClick;actor='B';assert.ok(authChange,'No auth change subscription');await act(async()=>authChange('SIGNED_IN',{user:{id:actor}}));await flush();assert.ok(!JSON.stringify(view.toJSON()).includes('Destination 3'));await act(async()=>old());await flush();assert.equal(bookings().length,0)});
const attachNth=async(index,file=invoice)=>{const n=view.root.findAllByType('input').filter(n=>n.props.type==='file'&&n.props.accept==='.pdf,.jpg,.jpeg,.png')[index];assert.ok(n);await act(async()=>n.props.onChange({target:{files:[file],value:'fixture'}}));await flush(15)};
const seen=needle=>JSON.stringify(view.toJSON()).includes(needle);
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
await scenario('Reject malformed mixed groups, skip row and retain valid legacy dimensions',async()=>{
  await review([fixture(1,{pieces:'3',box_groups:'10x10x10x1',box_length_cm:'',box_width_cm:'',box_height_cm:''}),fixture(2)]);assert.ok(seen('total box group count must equal pieces'));await choose();assert.equal(requests.filter(r=>r.url==='/v1/pricing/quotes').length,1);await attachNth(0);await click('Confirm bulk bookings');assert.equal(bookings().length,1);assert.ok(seen('invalid rows not submitted'));
});
await scenario('Wrong-account response and courier change cannot reuse stale quote',async()=>{
  await review([fixture(1)]);await choose();await attachNth(0);assert.equal(button('Confirm bulk bookings').props.disabled,false);
  const response=deferred();quoteHandler=()=>response.promise;
  await click('10 · PSS pricing applied at booking');await click('6');assert.equal(button('Confirm bulk bookings').props.disabled,true);
  response.resolve({data:{...baseQuote,provider_account_id:'carrier-a',quote_id:'q-old'}});await flush();assert.ok(seen("This quote did not match the selected courier"));assert.equal(button('Confirm bulk bookings').props.disabled,true);assert.equal(bookings().length,0);
});
await scenario('Invalid or empty invoice is not attached; missing invoice number blocks booking',async()=>{
  await review([fixture(1,{invoice_number:''})]);await choose();await attachNth(0,new File(['fake'],'invalid.pdf',{type:'application/pdf'}));assert.ok(seen('invalid invoice was not attached'));assert.equal(button('Confirm bulk bookings').props.disabled,true);await attachNth(0,invoice);assert.equal(button('Confirm bulk bookings').props.disabled,true);
  await act(async()=>byLabel('Invoice number for row 2').props.onChange({target:{value:'ACTUAL-01'}}));await flush();assert.equal(button('Confirm bulk bookings').props.disabled,false);await click('Confirm bulk bookings');assert.equal(bookings()[0].body.invoice_documents[0].invoice_number,'ACTUAL-01');
});
await scenario('Partial batch retains accepted rows, same-key retry only unresolved, same exact file blocked',async()=>{
  const batch=[fixture(1),fixture(2),fixture(3)];await review(batch);await choose();for(let i=0;i<3;i++)await attachNth(i);
  let retry=false;bookHandler=async(p)=>{if(p.invoice_number==='INV-2'&&!retry)throw Object.assign(Error('Lost response'),{category:'network'});if(p.invoice_number==='INV-3')throw Object.assign(Error('Carrier accepted without LR'),{category:'provider',payload:{data:{id:'synthetic-3'},error:{code:'PROVIDER_LR_TIMEOUT'}}});return {data:{id:'synthetic-'+p.invoice_number,lr_number:'LR-'+p.invoice_number}}};
  await click('Confirm bulk bookings');await flush(20);assert.equal(bookings().length,3);assert.ok(seen('awaiting LR/AWB'));assert.ok(seen('Retry 1 unresolved rows'));const first=bookings().find(b=>b.body.invoice_number==='INV-2');retry=true;await click('Retry 1 unresolved rows');await flush(20);assert.equal(bookings().length,4);assert.deepEqual(bookings().at(-1).body,first.body);assert.equal(bookings().at(-1).options.headers['Idempotency-Key'],first.options.headers['Idempotency-Key']);assert.ok(!seen('Retry 1 unresolved rows'));
  await click('Upload another file');await click('Bulk upload');await pickFile('.csv,.xlsx',makeCsv(batch));await click('Validate file');assert.ok(seen('exact file already had booking attempts'));assert.equal(bookings().length,4);
});
await scenario('Account switch midway through concurrent batch does not submit later group',async()=>{
  await review([fixture(1),fixture(2),fixture(3),fixture(4)]);await choose();for(let i=0;i<4;i++)await attachNth(i);
  const pending=deferred();bookHandler=()=>pending.promise;await click('Confirm bulk bookings');await flush(20);assert.equal(bookings().length,3);actor='B';await act(async()=>authChange('SIGNED_IN',{user:{id:'B'}}));await flush();pending.resolve({data:{id:'synthetic-old',lr_number:'SYNTHETIC-LR'}});await flush(20);assert.equal(bookings().length,3);assert.ok(bookings().every(b=>b.actor==='A'&&b.options.expectedUserId==='A'));assert.ok(!seen('Destination 4'));
});
await scenario('Supplementary generated DC downloads a PDF and does not silently submit a carrier booking',async()=>{
  const downloadable=[];let imageCount=0;const oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;
  const drawing={drawImage(){},fillRect(){},strokeRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},fillText(){},measureText(t){return {width:t.length*10}}};
  globalThis.Image=class {set src(_){imageCount++;queueMicrotask(()=>this.onload())}};
  document.createElement=name=>name==='canvas'?{width:0,height:0,getContext:()=>drawing,toDataURL:()=>"data:image/jpeg;base64,/9j/2Q=="}:{download:'',href:'',click(){downloadable.at(-1).name=this.download}};
  URL.createObjectURL=blob=>{downloadable.push({blob});return 'blob:synthetic'};URL.revokeObjectURL=()=>{};
  try{
    await review([fixture(1,{invoice_available:'no',invoice_number:'',dc_number:'DC-SYNTHETIC',dc_date:'2026-12-25',dc_seller:'Fixture sender',dc_buyer:'Fixture recipient',dc_value:'1500',dc_reason:'Synthetic transport'})]);await click('Download supplementary DCs');await flush(25);assert.equal(imageCount,1);assert.equal(downloadable.length,1);assert.equal(downloadable[0].name,'DC-SYNTHETIC.pdf');assert.equal(downloadable[0].blob.type,'application/pdf');assert.ok((await downloadable[0].blob.text()).startsWith('%PDF-1.4'));assert.equal(bookings().length,0);await choose();assert.equal(button('Confirm bulk bookings').props.disabled,true);assert.ok(seen('DC-only booking is not available here'));await attachNth(0,invoice);await act(async()=>byLabel('Invoice number for row 2').props.onChange({target:{value:'REAL-INVOICE-1'}}));await flush();await click('Confirm bulk bookings');assert.equal(bookings().length,1);assert.equal(bookings()[0].body.invoice_number,'REAL-INVOICE-1');
  }finally{URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;delete document.createElement;delete globalThis.Image}
});
console.log(`Bulk actual component ${passed}/${passed+failures.length}`); failures.forEach(s=>console.error(s));if(failures.length)process.exitCode=1;
