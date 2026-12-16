"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const retail = require("./docs/plan-retail.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");
const review = require("./docs/plan-review.js");
const {csv} = require("./docs/plan-import.js");

const service="AI Content Understanding";
const roles=["million model input tokens","million cached model input tokens","million model output tokens"];
const openRoles=["million uncached input tokens","million cached input tokens","million output tokens"];
const offers=retail.options(service).filter(r=>roles.includes(r.unit));
const skus=[...new Set(offers.map(r=>r.sku))];
const at=Date.parse("2026-12-01T00:00:00Z");
const plan=rows=>({name:"Linked",budget:null,rows});
function row(sku,index,asOpen=false) {
  return {id:(asOpen?"open-":"model-")+index,name:"Example",region:"eastus",sku,
    service:asOpen?"OpenAI":service,unit:(asOpen?openRoles:roles)[index],
    quantity:1,usage:[3,1,0.5][index],included:0,rate:null,source:"missing"};
}
function quote(sku,index,changes={}) {
  const draft=row(sku,index);
  const rule=retail.pricingRule(draft);
  const rate=[2,0.5,6][index]/(rule.multiplier||1);
  const offer={armRegionName:"eastus",serviceName:"Foundry Models",productName:rule.product,
    productId:rule.productId,skuName:rule.apiSku,meterName:rule.meter,unitOfMeasure:rule.apiUnit,
    meterId:"00000000-0000-4000-8000-00000000001"+index,isPrimaryMeterRegion:true,
    type:"Consumption",currencyCode:"USD",retailPrice:rate,unitPrice:rate,tierMinimumUnits:0,
    effectiveStartDate:"2026-01-01T00:00:00Z",...changes};
  return {...draft,...retail.read(draft,JSON.stringify({Items:[offer],Count:1,NextPageLink:null,
    CustomerEntityType:"Retail",CustomerEntityId:"Default",BillingCurrency:"USD"}),at)};
}

test("linked Global Standard roles require an eligible deployment region, exact model and correct token pack",()=>{
  assert.equal(offers.length,12);
  assert.equal(skus.length,4);
  for (const sku of skus) {
    const rows=roles.map((unit,i)=>{
      const linked=retail.pricingRule(row(sku,i));
      const separate=retail.pricingRule(row(sku,i,true));
      assert.equal(linked.unit,unit);
      for(const key of ["product","apiSku","meter","apiUnit","multiplier"]) assert.equal(linked[key],separate[key]);
      const other=retail.pricingRule(row(sku,(i+1)%3));
      for(const bad of [{productId:undefined},{productId:"different"},{skuName:other.apiSku,meterName:other.meter},
        {unitOfMeasure:linked.apiUnit==="1M"?"1K":"1M"},{armRegionName:"Global"},{isPrimaryMeterRegion:false}]) {
        assert.throws(()=>quote(sku,i,bad));
      }
      for(const region of ["Global","westus2","northeurope","usgovvirginia","unknown"]) {
        assert.throws(()=>retail.request({...row(sku,i),region}));
      }
      return quote(sku,i);
    });
    const priced=plan(rows);
    // Four million prompt tokens include one million cache hits.
    assert.equal(model.calculate(priced).total,950);
    const {headers,records}=files.inventory(priced,true,true);
    const [head,...body]=csv(files.csvTable(headers,records.reverse()));
    const saved=files.open(files.save(priced),at).project;
    const returned=answers.review(saved.rows,head.cells,body,at);
    assert.equal(returned.unchanged.length,3);
    assert.deepEqual(answers.apply(returned,[],at),rows);
  }
});

test("matching OpenAI and analyzer usage is flagged once, different roles and regions stay separate",()=>{
  const alerts=rows=>review.inspect(rows).items.filter(item=>item.label==="Potential duplicate meter");
  for (const sku of skus) {
    for(const i of [0,1,2]) {
      const linked=row(sku,i), open=row(sku,i,true);
      assert.equal(alerts([linked,open]).length,1);
      assert.equal(alerts([open,linked]).length,1);
      assert.equal(alerts([linked,{...open,region:"eastus2"}]).length,0);
      assert.equal(alerts([linked,row(sku,(i+1)%3,true)]).length,0);
      assert.equal(alerts([linked,row(skus.find(other=>other!==sku),i,true)]).length,0);
      assert.equal(alerts([linked,{...open,usage:0}]).length,0);
    }
  }
});

test("existing OpenAI charges can cover the corresponding role only, with links rechecked on edits",()=>{
  for(const sku of skus) {
    const parent={...row(sku,0),id:"analyzer",sku:"Standard document extraction",unit:"1K pages"};
    const open=roles.map((_,i)=>row(sku,i,true));
    const items=review.inspect([parent,...open]).items.filter(item=>item.row===parent);
    const changes=roles.map((unit,i)=>{
      const item=items.find(it=>it.unit===unit);
      assert.ok(review.matches(item,open[i]));
      assert.ok(!review.matches(item,open[(i+1)%3]));
      assert.ok(!review.matches(item,{...open[i],region:"eastus2"}));
      assert.ok(!review.matches(item,{...open[i],sku:"Deployment"}));
      assert.ok(!review.matches(item,{...open[i],meterId:"00000000-0000-4000-8000-000000000099"}));
      return {id:parent.id,label:item.label,link:open[i].id};
    });
    const linked=review.apply([parent,...open],changes);
    assert.equal(review.inspect(linked).linked,3);
    const edited=linked.map(r=>r.id===open[1].id?{...r,region:"westus2"}:r);
    assert.equal(review.inspect(edited).linked,2);
    const reverse=review.inspect(open).items.find(it=>it.unit===openRoles[2]);
    assert.ok(review.matches(reverse,row(sku,2)));
    assert.ok(!review.matches(reverse,row(skus.find(other=>other!==sku),2)));
    assert.ok(!review.matches(reverse,row(sku,1)));
  }
});
