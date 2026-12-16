"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const retail=require("./docs/plan-retail.js");
const model=require("./docs/plan-model.js");
const review=require("./docs/plan-review.js");
const files=require("./docs/plan-files.js");
const answers=require("./docs/plan-answers.js");
const {csv}=require("./docs/plan-import.js");
const regions=require("./docs/plan-regions.js");
const checkedAt="2026-10-15T00:00:00Z", now=Date.parse(checkedAt);
const plan=rows=>({name:"Recovery",budget:null,rows});
const result=rows=>model.calculate(plan(rows));
const row=(service,sku,unit,usage=1,extra={})=>({
  id:"test-1",name:"Fictional data",region:"eastus",service,sku,unit,usage,quantity:1,
  included:0,source:"missing",rate:null,...extra
});
const transfer=row("Bandwidth","Different region within the same continent","GB inter-region outbound",625);
const recovery=row("Site Recovery","VM replicated to Azure after its first 31 days","instance-month",2.5,{region:"Global",id:"owner"});
const blob=(op,copy="LRS",tier="Hot")=>row("Blob Storage","GPv2 "+tier+" "+copy+" "+op,"10K replication operations",3.25,{id:op});
const capacity=row("Blob Storage","GPv2 Hot LRS","GB-month",51000,{id:"blobs",scope:"Capacity"});
const workflow=row("Logic Apps","Workflow blobs GPv2 Hot LRS","GB-month of workflow storage",461123,{id:"apps",scope:"Capacity"});
const meterId="00000000-0000-4000-8000-000000000123";

// Entirely synthetic rates. The local record is the exact GPv2 SKU in
// the chosen region. Only the paired Blob Storage product is primary.
function page(r) {
  const offer=retail.pricingRule(r);
  const items=[0,...offer.thresholds||[]].flatMap((tierMinimumUnits,i)=>{
    const item={serviceName:offer.apiService,productName:offer.product,skuName:offer.apiSku,
      armRegionName:r.region,productId:offer.productId,meterName:offer.meter,unitOfMeasure:offer.apiUnit,
      tierMinimumUnits,retailPrice:3-i,unitPrice:3-i,meterId,isPrimaryMeterRegion:!offer.primaryProduct,
      type:"Consumption",currencyCode:"USD",effectiveStartDate:"2026-10-01T00:00:00Z"};
    return offer.primaryProduct?[item,{...item,productName:"Blob Storage",productId:"DZH318Z0BNZJ",isPrimaryMeterRegion:true}]:[item];
  });
  return envelope(items);
}
const envelope=Items=>({Items,Count:Items.length,NextPageLink:null,BillingCurrency:"USD",CustomerEntityType:"Retail",CustomerEntityId:"Default"});
function price(r) {
  return {...r,...retail.read(r,JSON.stringify(page(r)),now)};
}
function roundTrip(rows) {
  const original=plan(rows);
  const saved=files.save(original);
  const opened=files.open(saved,now).project;
  assert.deepEqual(opened,original);
  const {headers,records}=files.inventory(opened,true,true);
  const [head,...body]=csv(files.csvTable(headers,records.reverse()));
  const returned=answers.review(opened.rows,head.cells,body,now);
  assert.equal(returned.unchanged.length,rows.length);
  assert.deepEqual(answers.apply(returned,[],now),rows);
  assert.ok(files.open(saved,now+86400000).project.rows.every(r=>r.rate===null && r.previousRate.reason==="expired"));
}

test("different-region traffic requires a confirmed route and has no Internet allowance",()=>{
  const ok=regions.entries.filter(p=>retail.groups([{...transfer,region:p.code}]).ready.length);
  assert.equal(ok.length,48);
  for(const {code} of ok) {
    const r={...transfer,region:code};
    assert.equal(result([price(r)]).total,187500);
    const query=new URL(retail.url(retail.request(r))).searchParams.get("$filter");
    assert.match(query,/meterName eq 'Standard Inter-Region Data Transfer'/);
    assert.ok(query.includes("armRegionName eq '"+code+"'") && !query.includes("Global"));
  }
  for(const patch of [{region:"Global"},{region:"chinaeast"},{region:"unconfirmed"},{region:"israelcentral"},
    {region:"malaysiawest"},{region:"polandcentral"},{region:"usgovtexas"},{sku:"Internet outbound, Microsoft network"},
    {sku:"Cross-continent"},{sku:""},{included:100}]) assert.throws(()=>price({...transfer,...patch}));
  assert.equal(result([{...price(transfer),included:100}]).total,null);
  assert.throws(()=>retail.read(transfer,JSON.stringify(page({...transfer,region:"westus"})),now));
});

test("GPv2 cache reads and writes require explicit tier, redundancy and exact product dimensions",()=>{
  const rows=[];
  for(const op of ["read","write"]) for(const copy of ["LRS","ZRS"]) for(const tier of ["Hot","Cool"]) {
    const r=blob(op,copy,tier);
    const rule=retail.pricingRule(r), p=page(r);
    assert.equal(rule.product,"General Block Blob v2");
    assert.equal(rule.apiUnit,"10K");
    assert.equal(rule.apiSku,tier+" "+copy);
    const expected=(op==="read" && copy==="LRS"?tier:tier+" "+copy)+(op==="read"?" Read":" Write")+" Operations";
    assert.equal(rule.meter,expected);
    assert.throws(()=>price({...r,included:1}));
    const query=new URL(retail.url(retail.request(r))).searchParams;
    assert.equal(query.get("$filter").includes("productName eq 'Blob Storage'"),copy==="LRS");
    assert.equal(query.has("meterRegion"),copy==="ZRS");
    assert.equal(result([price(r)]).total,975);
    assert.throws(()=>retail.read(r,JSON.stringify(page(blob(op==="read"?"write":"read",copy,tier))),now));
    if (copy==="LRS") {
      const [local,primary]=p.Items;
      const read=(...items)=>retail.read(r,JSON.stringify(envelope(items)),now);
      assert.throws(()=>read(local));
      assert.throws(()=>read(primary));
      assert.throws(()=>read(local,primary,primary));
      for(const change of [{meterId:meterId.replace(/3$/,"4")},{productId:"Other"},{meterName:"Other"},
        {effectiveStartDate:"2026-09-01T00:00:00Z"},{armRegionName:"westus"},{isPrimaryMeterRegion:undefined},
        {retailPrice:4,unitPrice:4},{unitOfMeasure:"1"},{productName:"Unknown"},{skuName:"Cold LRS"}]) {
        assert.throws(()=>read({...local,...change},primary));
        assert.throws(()=>read(local,{...primary,...change}));
      }
    }
    rows.push({...price(r),id:"op-"+rows.length});
  }
  roundTrip(rows);
});

test("direct ZRS prices reject conflicting secondary records even on a single tier",()=>{
  for(const r of [blob("write","ZRS"),{...capacity,sku:"GPv2 Hot ZRS"},
                  {...workflow,sku:"Workflow blobs GPv2 Hot ZRS"}]) {
    const {Items}=page(r);
    for(const item of Items) {
      const copy={...item,isPrimaryMeterRegion:false};
      const read=change=>retail.read(r,JSON.stringify(envelope([...Items,{...copy,...change}])),now);
      assert.equal(read({}).rate,3);
      for(const patch of [{productId:"Other"},{retailPrice:42,unitPrice:42},
        {effectiveStartDate:"2026-01-01T00:00:00Z"},{armRegionName:"westus"}]) {
        assert.throws(()=>read(patch));
      }
    }
  }
});

test("same storage account combines standalone and workflow Hot volume across both bands once",()=>{
  for(const rows of [[capacity,workflow],[workflow,capacity]]) {
    const [req]=retail.checkRequests(retail.makeRequests(rows));
    assert.equal(retail.makeRequests(rows).meters.length,1);
    const p=page(req);
    const entry=retail.select(req,envelope(p.Items.reverse()),checkedAt,now);
    const preview=e=>retail.preview(rows,{kind:retail.resultsKind,results:[e]},now);
    assert.equal(preview(entry).matched.length,1);
    const priced=retail.apply(rows,preview(entry).matched,now);
    const expected=100*(51200*3+460800*2+123);
    assert.equal(result(priced).total,expected);
    const [group]=result(priced).pricingGroups;
    assert.deepEqual([group.unit,group.service,group.units],["GB-month","Blob Storage","512123"]);
    assert.deepEqual(group.tiers.map(t=>t.usage),["51200","460800","123"]);
    assert.equal(priced[0].unit,rows[0].unit);
    const overlap=review.inspect(priced).items.find(i=>i.overlap);
    assert.equal(overlap.label,"Potential duplicate meter");
    const decided=review.apply(priced,[{id:overlap.row.id,label:overlap.label,reason:"Separate usage in one account"}]);
    assert.equal(review.inspect(decided).items.find(i=>i.overlap).state,"excluded");
    assert.equal(review.inspect([{...decided[0],usage:7},decided[1]]).items.find(i=>i.overlap).state,"open");
    roundTrip(decided);
    for(const bad of [{regionalItem:undefined},{regionalTiers:[]},{tiers:entry.tiers.slice(1)},
      {regionalTiers:[entry.regionalTiers[0],{...entry.regionalTiers[1],unitPrice:11}]}]) {
      assert.equal(preview({...entry,...bad}).failures.length,1);
    }
    for(const bad of [{region:"westus"},{matchedMeter:meterId.replace(/3$/,"4")},{bands:"51200=2 | 512000=5"}]) {
      assert.equal(result([priced[0],{...priced[1],...bad}]).total,null);
    }
  }
  const other={...workflow,sku:"Workflow blobs GPv2 Hot ZRS"};
  assert.equal(retail.makeRequests([capacity,other]).meters.length,2);
  assert.equal(result([price(capacity),price(other)]).total,null);
});

test("replication review reuses split operations and egress, retains legacy quote links and catches duplicate readings",()=>{
  const read=price(blob("read")), write=price(blob("write"));
  const migrate={...recovery,id:"migrate",service:"Azure Migrate",sku:"Extended server replication",region:"eastus"};
  const rows=[price(recovery),read,write,price(transfer)];
  const operations={id:recovery.id,label:"Replication transactions",links:[read.id,write.id]};
  const egress={id:recovery.id,label:"Replication egress",link:transfer.id};
  const linked=review.apply(rows,[operations,egress]);
  assert.equal(review.inspect(linked).linked,2);
  assert.equal(result(linked).total,100*(625+3.25*2+2.5)*3);
  roundTrip(linked);
  const cover={id:capacity.id,label:"Read operations",link:read.id};
  const shared=review.apply([price(capacity),...linked],[cover]);
  assert.equal(review.inspect(shared).linked,3);
  assert.equal(result(shared).total,result(linked).total+51000*300);
  for (const patch of [{region:"westus"},{sku:"GPv2 Cool LRS read"},{sku:"GPv2 Hot ZRS read"},{sku:"GPv2 Hot LRS write"}]) {
    assert.throws(()=>review.apply([price(capacity),{...read,...patch}],[cover]));
  }
  const separate=price({...read,id:"standalone",sku:"GPv2 Hot LRS",unit:"10K read operations"});
  const all=review.apply([migrate,...linked,separate],[{...operations,id:migrate.id,links:[separate.id,write.id]}]);
  const checks=review.inspect(all);
  assert.equal(checks.linked,3);
  assert.equal(checks.items.filter(i=>i.label==="Potential duplicate meter").length,1);
  assert.throws(()=>review.apply([migrate,price(capacity)],[{id:migrate.id,label:operations.label,link:capacity.id}]));
  for(const parent of [migrate,recovery]) {
    const old={...read,service:parent.service,sku:"Prior offer",matchedMeter:undefined,source:"manual",quoteRef:"Legacy quote"};
    assert.equal(review.inspect(review.apply([parent,old],[{id:parent.id,label:operations.label,link:old.id}])).linked,1);
  }
});
