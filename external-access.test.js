"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const sheet=require("./docs/plan-sheet.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");

const avd="Virtual Desktop", user="external user-month", local="active vCPU-hour on Azure Local";
const apps="External users, apps only", desktop="External users, desktops + apps";
const fee="Azure Local AVD service fee";
const now=Date.parse("2026-05-01T11:00:00Z"),until="2026-05-01T11:30:00Z";
const plan=rows=>({name:"Example",budget:null,rows});
const row=(id,sku,quantity,region="eastus")=>({
  id,name:"Fictional "+id,service:avd,region,sku,quantity,usage:1,included:0,unit:user,rate:null,source:"missing"
});
function meter(id,skuName,meterName,unitOfMeasure,rate) {
  return {serviceName:"Windows Virtual Desktop",productName:"Azure Virtual Desktop",productId:"DZH318Z0D45N",
    skuName,meterName,unitOfMeasure,retailPrice:rate,unitPrice:rate,armRegionName:"eastus",
    isPrimaryMeterRegion:true,currencyCode:"USD",type:"Consumption",tierMinimumUnits:0,
    meterId:"11111111-1111-4111-8111-"+String(id).padStart(12,"0"),
    effectiveStartDate:"2026-01-01T00:00:00Z",effectiveEndDate:until};
}
const tiers=[
  [apps,meter(1,"App Hosting","App Hosting App Users","1/Month",1.25)],
  [desktop,meter(2,"Desktop & App Hosting","Desktop & App Hosting Desktop and App Users","1/Month",2.75)]
];
const hostFee=meter(3,"AVD for Azure Stack HCI","AVD for Azure Stack HCI Service Fee/vCPU","1/Hour",0.035);
const page=Items=>({BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default",
  Count:Items.length,Items,NextPageLink:null});
const priced=(input,...items)=>({...input,...retail.read(input,JSON.stringify(page(items)),now)});
const west=item=>({...item,armRegionName:"westus",isPrimaryMeterRegion:false});
const open=(rows,at=now)=>files.open(files.save(plan(rows)),at).project.rows;

test("charge one whole billing month for each distinct connected user at a single access tier",()=>{
  // Five connected to RemoteApps. Two of those and three others opened
  // desktops. The desktop tier replaces both lower fees. No upgrade row.
  const lower=priced(row("app",apps,5-2),tiers[0][1]);
  const higher=priced(row("desk",desktop,2+3),tiers[1][1]);
  assert.equal(model.calculate(plan([lower,higher])).total,3*125+5*275);
  for (const [sku,m] of tiers) {
    const input=row("users",sku,8);
    assert.equal(retail.linux(input),false);
    const combined=priced({...input,usageBasis:"combined",usage:8},m);
    assert.equal(model.calculate(plan([combined])).total,8*100*m.unitPrice);
    for(const edit of [{included:1},{usage:0.5},{usage:2},{usageBasis:"combined",usage:7}]) {
      assert.throws(()=>priced({...input,...edit},m));
    }
    for(const bad of [{serviceName:"Virtual Machines"},{productId:"Other"},{unitOfMeasure:"1/Hour"},
      {meterName:m.skuName+" User"},{skuName:"App to Desktop Upgrade",meterName:"App to Desktop Upgrade User"},
      {effectiveStartDate:until},{effectiveEndDate:new Date(now).toISOString()}]){
      assert.throws(()=>priced(input,{...m,...bad}));
    }
    assert.throws(()=>priced(input,m,{...m,meterId:hostFee.meterId}));
    const [partial]=open([{...priced(input,m),usage:0.5}]);
    assert.equal(partial.rate,null);
    assert.equal(partial.previousRate.reason,"unverified");
    assert.equal(partial.previousRate.rate,m.unitPrice);
  }
});

test("bind East US primaries to actual regions and take Chile Central's own rate",()=>{
  for(const [sku,m] of tiers) {
    const input=row("one",sku,1,"westus");
    assert.equal(priced(input,west(m),m).primaryRegion,"eastus");
    assert.throws(()=>priced(input,m));
    assert.throws(()=>priced(input,west(m)));
    for(const change of [{meterId:hostFee.meterId},{productId:"Other"},
      {effectiveStartDate:"2026-02-01T00:00:00Z"},{unitPrice:4,retailPrice:4}]) {
      assert.throws(()=>priced(input,m,{...west(m),...change}));
    }
    const chile={...m,armRegionName:"chilecentral",meterId:hostFee.meterId,retailPrice:3.95,unitPrice:3.95};
    const distinct=priced({...input,region:"chilecentral"},m,chile);
    assert.equal(distinct.rate,3.95);
    assert.equal(distinct.matchedMeter,chile.meterId);
    assert.equal(distinct.primaryRegion,undefined);
    for(const region of ["Global","italynorth","israelcentral","taiwannorth","usgovarizona","notaregion"]) {
      assert.throws(()=>retail.request({...input,region}),region);
    }
  }
});

test("a single overlap review spans pools, regions and subscription tiers and expires on changed counts",()=>{
  const app=priced(row("pool-a",apps,9),tiers[0][1]);
  const desk=priced(row("pool-b",desktop,6,"westus"),west(tiers[1][1]),tiers[1][1]);
  const label="Potential duplicate external users";
  const inspect=rows=>review.inspect(rows,now).items.filter(i=>i.label===label);
  assert.equal(inspect([app]).length,0);
  assert.equal(inspect([app,{...app,id:"other"}]).length,1);
  const [check]=inspect([app,desk]);
  assert.equal(check.state,"open");
  assert.match(check.hint,/tenant/);
  assert.throws(()=>review.apply([app,desk],[{id:app.id,label,link:desk.id}],now));
  const distinct=review.apply([app,desk],[{id:app.id,label,reason:"Separate populations in one billing month."}],now);
  assert.equal(review.inspect(distinct,now).open,0);
  assert.equal(review.inspect(distinct.slice().reverse(),now).open,0);
  assert.equal(inspect([distinct[0],{...desk,quantity:7}])[0].state,"open");
  assert.equal(inspect([distinct[0],{...desk,sku:apps}])[0].state,"open");
  const {headers,records}=files.inventory(plan(distinct),true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const diff=answers.review(distinct,head.cells,body,now);
  assert.equal(diff.unchanged.length,2);
  const returned=answers.apply(diff,[],now);
  assert.equal(review.inspect(open(returned),now).open,0);
  assert.equal(open(returned,Date.parse(until)).every(r=>r.rate===null),true);
});

test("Azure Local session host vCPU-hours do not price physical cores, guest rights, Azure hosts or access rights",()=>{
  const input={...row("avd",fee,3),usage:8*125,unit:local};
  const pricedHost=priced(input,hostFee);
  assert.equal(retail.linux(input),false);
  assert.equal(model.calculate(plan([pricedHost])).total,10500);
  assert.throws(()=>priced(input,tiers[0][1]));
  assert.throws(()=>priced({...input,unit:user},hostFee));
  assert.throws(()=>priced({...input,unit:"VM-hour"},hostFee));
  assert.equal(retail.request({...input,region:"israelcentral"}).region,"israelcentral");
  assert.throws(()=>retail.request({...input,region:"italynorth"}));
  const label="Azure Local host fee";
  const linked=review.apply([pricedHost],[{id:input.id,label,add:"machine"}],now);
  const draft=linked[1];
  assert.equal(draft.service,"Azure Local");
  assert.equal(draft.parentService,avd);
  assert.equal(draft.unit,"physical core-month");
  assert.equal(draft.sku,"");
  assert.equal(draft.region,"");
  assert.equal(draft.quantity,null);
  assert.equal(draft.usage,null);
  assert.equal(draft.rate,null);
  assert.ok(review.inspect(linked,now).items.some(i=>i.label==="Windows Server guest subscription"));
  for(const unit of ["physical core-month","physical core-day"]) {
    const hosts={...draft,unit,region:"Global",quantity:16,usage:1,source:"manual",rate:1};
    const withHost=review.apply([pricedHost,hosts],[{id:input.id,label,link:hosts.id}],now);
    assert.equal(review.inspect(withHost,now).linked,1);
    assert.equal(model.calculate(plan(withHost)).total,10500+1600);
  }
  const guest={...draft,unit:"physical core-month for Windows guests"};
  assert.throws(()=>review.apply([pricedHost,guest],[{id:input.id,label,link:guest.id}],now));
  const original=["1 AVD | eastus | Windows 11 Standard_D2s_v5 | VM-hour",
    "3 AVD | eastus | "+fee+" | "+local,"6 AVD | eastus | "+apps+" | "+user];
  const draftList=sheet.prepare(original.join("\n"));
  const rows=original.map((_,i)=>sheet.resolve(draftList,i).row);
  assert.deepEqual(rows.map(r=>r.unit),["VM-hour",local,user]);
  assert.ok(rows.every(r=>r.usage===null));
  assert.equal(retail.makeRequests(rows).meters.length,3);
});

test("legacy manual external user and guest quotes survive without being relabeled or assigned retail discounts",()=>{
  const legacy=[
    {...row("legacy","Custom license",2),usage:0.5},
    {...row("guest","Existing agreement",16,"Global"),service:"Azure Local",unit:"physical core-month for Windows guests",usage:0.5}
  ].map(r=>({...r,rate:2,source:"manual",quoteRef:"Synthetic agreement",quoteUntil:until}));
  assert.deepEqual(open(legacy),legacy);
  assert.equal(model.calculate(plan(legacy)).total,1800);
  const expired=open(legacy,Date.parse(until));
  assert.ok(expired.every(r=>r.rate===null && r.previousRate.quoteRef==="Synthetic agreement"));
});
