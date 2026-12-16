"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const model=require("./docs/plan-model.js");
const retail=require("./docs/plan-retail.js");
const review=require("./docs/plan-review.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");

const now=Date.parse("2026-04-01T11:00:00Z"),until="2026-04-01T11:30:00Z";
const plan=rows=>({name:"Example operations",budget:null,rows});
const bill=rows=>model.calculate(plan(rows));
const roundtrip=(rows,when=now)=>files.open(files.save(plan(rows)),when).project.rows;
const automation="Automation", ledger="Confidential Ledger", dns="DNS Security Policy";
const serviceName="Azure confidential ledger";
const any=(id,service,region,sku,unit,quantity,usage)=>({
  id,name:"Synthetic "+id,service,region,sku,unit,quantity,usage,included:0,rate:null,source:"missing"
});

// Synthetic prices. API dimensions are independent of the guide rules.
function meter(id,armRegionName,serviceName,productName,productId,skuName,meterName,unitOfMeasure,rate,start=0) {
  return {armRegionName,serviceName,productName,productId,skuName,meterName,unitOfMeasure,
    meterId:"11111111-1111-4111-8111-"+String(id).padStart(12,"0"),retailPrice:rate,unitPrice:rate,
    currencyCode:"USD",type:"Consumption",isPrimaryMeterRegion:true,tierMinimumUnits:start,
    effectiveStartDate:"2026-01-01T00:00:00Z",effectiveEndDate:until};
}
const node=any("nodes",automation,"Global","Non-Azure nodes (full month)","registered node-month",1,1);
const nodes=(start,rate)=>meter(1,"Global",automation,"Configuration Management","DZH318Z0BQF4",
  "Non-Azure","Non-Azure Node","1/Month",rate,start);
const free=nodes(0,0),excess=nodes(5,1.23);
const instance=any("ledger",ledger,"eastus","Ledger instance","instance-hour",2,10);
const storage=any("excess",ledger,"eastus","Storage above 100 GB per ledger","GB-month",1,80);
const compute=meter(2,"eastus",serviceName,serviceName,"DZH318Z0HC1C","Standard","Standard Instance","1 Hour",0.375);
const bytes=meter(3,"eastus",serviceName,serviceName,"DZH318Z0HC1C","Additional Storage",
  "Additional Storage Data Stored","1 GB/Month",0.25);
const policy=i=>any("queries-"+i,dns,"Zone "+i,"Queries with rules configured","million queries",1,2.5);
const lists=i=>any("list-"+i,dns,"Zone "+i,"Full 1K domain groups (full month)","1K listed domains-month",1,3);
const queries=i=>meter(10+i,"Zone "+i,"Azure DNS","Azure DNS","DZH318Z0BNX0","DNS Security Policy Queries",
  "DNS Security Policy Queries","1M",i/5);
const domains=i=>meter(20+i,"Zone "+i,"Azure DNS","Azure DNS","DZH318Z0BNX0","DNS Security Policy Domains",
  "DNS Security Policy Domains Managed Domain","1",0.5*i);
const page=Items=>({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",
  CustomerEntityType:"Retail",CustomerEntityId:"Default"});
const priced=(row,...items)=>({...row,...retail.read(row,JSON.stringify(page(items)),now)});

test("Automation grants the first five non-Azure nodes once per subscription in a constant month",()=>{
  const input={...node,scope:"Shared subscription"};
  const rate=priced(input,excess,free);
  assert.equal(rate.rate,0);
  assert.equal(rate.bands,"5=1.23");
  for(const count of [1,5,6,18]) {
    const each={...rate,quantity:count};
    assert.equal(bill([each]).total,Math.max(0,count-5)*123);
    assert.equal(bill([{...each,usageBasis:"combined",usage:count}]).total,bill([each]).total);
  }
  const first={...rate,quantity:4};
  const second={...rate,id:"other",quantity:3,scope:"SHARED SUBSCRIPTION"};
  const report=bill([first,second]);
  assert.equal(report.total,246);
  assert.equal(report.pricingGroups.length,1);
  assert.equal(report.rows[0].cost+report.rows[1].cost,246);
  assert.equal(retail.allowanceRisks([first,second],now).length,0);
  assert.equal(retail.allowanceRisks([first,{...second,scope:"Another subscription"}],now).length,1);
  const short={...second,usage:0.5};
  const held=bill([first,short]);
  assert.equal(held.total,null);
  assert.equal(held.missing,2);
  assert.ok(held.rows.every(r=>r.cost===null && /partial months/.test(r.scopeIssue)));
  const changed=roundtrip([first,short]);
  assert.equal(changed[1].rate,null);
  assert.equal(changed[1].previousRate.reason,"unverified");
  assert.equal(changed[1].previousRate.bands,"5=1.23");
  assert.equal(bill(changed).missing,2);
  for(const edit of [{scope:""},{region:"eastus"},{included:1},{usage:0.5},{usageBasis:"combined",usage:2}]) {
    assert.throws(()=>priced({...input,...edit},free,excess));
  }
  for(const patch of [{skuName:"Azure"},{meterName:"Azure Node"},{unitOfMeasure:"1 Hour"},
    {productId:"DZH318Z0BQF5"},{tierMinimumUnits:4},{effectiveEndDate:new Date(now).toISOString()},
    {effectiveStartDate:"2026-02-01T00:00:00Z"},{meterId:bytes.meterId}]) {
    assert.throws(()=>priced(input,free,{...excess,...patch}));
  }
  assert.throws(()=>priced(input,free));
  assert.throws(()=>priced(input,nodes(0,1.2),excess));
});

test("Confidential Ledger bills one instance per ledger and excess after the separate 100 GB allowances",()=>{
  // 180 GB on the first ledger for half the month and 80 for the other
  // half. The second ledger's unused allowance doesn't reduce the first.
  const net=(Math.max(0,180-100)+Math.max(0,80-100))/2;
  const active=priced(instance,compute);
  const extra=priced({...storage,usage:net},bytes);
  assert.equal(bill([active,extra]).total,750+40*25);
  for(const [row,item] of [[instance,compute],[storage,bytes]]) {
    const offer=retail.pricingRule(row);
    assert.equal(offer.allowedRegions.length,18);
    for(const armRegionName of offer.allowedRegions) {
      const valid=priced({...row,region:armRegionName},{...item,armRegionName});
      assert.equal(valid.rate,item.unitPrice);
    }
    for(const region of ["Global","eastus2","australiacentral","usgovvirginia"]) {
      assert.throws(()=>retail.request({...row,region}));
    }
    for(const change of [{armRegionName:"westus"},{unitOfMeasure:"1/Day"},{productId:"wrong"},
      {isPrimaryMeterRegion:false},{skuName:"Premium"},{serviceName:ledger},{currencyCode:"EUR"}]) {
      assert.throws(()=>priced(row,{...item,...change}));
    }
  }
  assert.throws(()=>priced(instance,bytes));
  assert.throws(()=>priced(storage,compute));
  assert.throws(()=>priced({...storage,included:100},bytes));
  const [held]=roundtrip([{...extra,included:100}]);
  assert.equal(held.rate,null);
  assert.equal(held.previousRate.reason,"unverified");
});

test("DNS Security Policy requires an explicit zone, millions of rule evaluations and whole 1K domain groups",()=>{
  const rows=[];
  for(const i of [1,2,3,4]) {
    const list=lists(i), query=policy(i);
    const domain=priced(list,domains(i)), traffic=priced(query,queries(i));
    assert.equal(bill([domain,traffic]).total,200*i);
    assert.equal(domain.rate,0.5*i); // API '1' is one full block of 1,000.
    assert.equal(traffic.rate,i/5);
    for(const r of [query,list]) {
      const filter=new URL(retail.url(retail.request(r))).searchParams.get("$filter");
      assert.ok(filter.includes("armRegionName eq 'Zone "+i+"'"));
      for(const region of ["Zone 5","eastus","Global","Nonregional"]) {
        assert.throws(()=>retail.request({...r,region}));
      }
    }
    assert.throws(()=>priced(list,domains(i%4+1)));
    assert.throws(()=>priced(query,queries(i%4+1)));
    assert.throws(()=>priced(list,{...domains(i),unitOfMeasure:"1K"}));
    assert.throws(()=>priced(query,{...queries(i),meterName:"Public Queries"}));
    assert.throws(()=>priced(list,queries(i)));
    for(const change of [{usage:0.5},{included:1},{usage:2.5}]) {
      assert.throws(()=>priced({...list,...change},domains(i)));
      const [held]=roundtrip([{...domain,...change}]);
      assert.equal(held.rate,null);
      assert.equal(held.previousRate.reason,"unverified");
    }
    rows.push(traffic,domain);
  }
  assert.equal(bill(rows).total,2000);
  const [quoted]=roundtrip([{...lists(2),usage:0.5,rate:2,source:"manual",quoteRef:"Authorized partial list"}]);
  assert.equal(bill([quoted]).total,100);
});

test("linked drafts select the one matching companion without copying quantity, usage or pricing scope",()=>{
  const runtime={...any("runtime",automation,"Global","Process automation","job minute",2,600),scope:"Job pool"};
  for(const [primary,label,expected] of [
    [runtime,"Non-Azure configuration nodes",node],
    [instance,"Additional ledger storage",storage],
    ...[1,2,3,4].map(i=>[policy(i),"Domain lists",lists(i)])
  ]) {
    const input={...primary,rate:1,source:"manual"};
    const action={id:input.id,label};
    const pair=review.apply([input],[{...action,add:"child"}],now);
    const child=pair[1];
    assert.equal(child.service,expected.service);
    assert.equal(child.parentService,input.service);
    assert.equal(child.sku,expected.sku);
    assert.equal(child.unit,expected.unit);
    assert.equal(child.region,expected.region);
    assert.equal(child.scope,undefined);
    assert.equal(child.quantity,null);
    assert.equal(child.usage,null);
    assert.equal(child.rate,null);
    assert.equal(review.inspect(pair,now).linked,1);
    assert.deepEqual(roundtrip(pair),pair);
    if (primary.service===automation) {
      assert.throws(()=>retail.checkScope(child),/group/);
      assert.equal(retail.groups([child]).ready.length,0);
    } else {
      const other={...expected,region:primary.service===dns?"Zone "+(Number(primary.region.at(-1))%4+1):"westus"};
      assert.throws(()=>review.apply([input,other],[{...action,link:other.id}],now));
    }
  }
});

test("10,000 sorted CSV rows retain scope and evidence, hold partial groups and stop using expired prices",()=>{
  const meters=[priced(instance,compute),priced(storage,bytes)];
  for(let i=1;i<=4;i++) meters.push(priced(policy(i),queries(i)),priced(lists(i),domains(i)));
  const whole=priced({...node,scope:"Subscription A"},free,excess);
  const rows=[...meters,...Array.from({length:9990},(_,i)=>({...whole,id:"node-"+i}))];
  const total=750+80*25+2000+(9990-5)*123;
  assert.equal(bill(rows).total,total);
  const {headers,records}=files.inventory(plan(rows),true);
  const usage=headers.indexOf("Usage each");
  assert.ok(usage>=0);
  records[1][usage]=81; // An extra GB at the same verified regional price.
  records[3][usage]=0.25; // A partial domain block requires a quote.
  records.at(-1)[usage]=0.5; // Invalidate one registration and its whole group.
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const diff=answers.review(rows,head.cells,body,now);
  assert.equal(diff.unchanged.length,9997);
  assert.deepEqual(diff.conflicts.map(c=>c.field),["usage","usage","usage"]);
  const accepted=answers.apply(diff,[0,1,2],now);
  const committed=model.reviewPrices(plan(accepted),now).rows;
  // Flat offers are held at commit. A tiered group's cost is already
  // unavailable before the saved plan rechecks each member's evidence.
  assert.equal(committed[3].rate,null);
  assert.equal(bill(committed).missing,9991);
  const edited=roundtrip(committed);
  assert.deepEqual(edited.map(r=>r.id),rows.map(r=>r.id));
  assert.equal(edited[1].usage,81);
  assert.equal(edited[1].matchedMeter,bytes.meterId);
  assert.equal(edited[3].rate,null);
  assert.equal(edited[3].previousRate.reason,"unverified");
  assert.equal(edited.at(-1).rate,null);
  assert.equal(edited.at(-1).previousRate.bands,"5=1.23");
  const pending=bill(edited);
  assert.equal(pending.total,null);
  assert.equal(pending.missing,9991);
  assert.equal(pending.known,750+81*25+2000-150);
  assert.ok(pending.rows.slice(10).every(r=>r.cost===null && r.scopeIssue));
  const stale=roundtrip(edited,Date.parse(until));
  assert.equal(bill(stale).missing,10000);
  assert.ok(stale.every((r,i)=>r.id===rows[i].id && r.rate===null &&
    r.previousRate.rate===rows[i].rate && r.previousRate.matchedMeter===rows[i].matchedMeter));
});
