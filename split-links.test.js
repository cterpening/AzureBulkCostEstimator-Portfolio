"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const review = require("./docs/plan-review.js");
const model = require("./docs/plan-model.js");
const files = require("./docs/plan-files.js");
const {profiles} = require("./docs/plan-services.js");

const plan = rows => ({name:"Fictional split charges",budget:null,rows});
const cost = rows => model.calculate(plan(rows)).total;
const row = (id,service,rate=1) => Object.freeze({
  id,name:"Example "+id,service,sku:"Example",unit:profiles[service].unit,region:"eastus",
  quantity:1,usage:1,included:0,source:"manual",rate
});
const vm = row("vm","Virtual Machines");
const disks = ["disk-2","disk-10","Disk-2"].map((id,i)=>row(id,"Managed Disks",i+2));
const rows = Object.freeze([vm,...disks]);
const ids = ["Disk-2","disk-10","disk-2"];
const choice = {id:vm.id,label:"Managed disks"};
const split = {...choice,links:Object.freeze(disks.map(r=>r.id))};
const item = (rows,id=vm.id) => review.inspect(rows).items.find(i=>i.row.id===id && i.label===choice.label);

test("split coverage is one decision with exact row IDs and independent evidence",()=>{
  const linked = review.apply(rows,[split]);
  const [record] = linked[0].checks;
  assert.deepEqual(Object.keys(record),["label","owner","links"]);
  assert.deepEqual(review.linkIds(record),ids);
  for (const {link,target} of record.links) {
    const [single] = review.apply(rows,[{...choice,link}]);
    assert.deepEqual(single.checks,[{label:choice.label,owner:record.owner,link,target}]);
  }
  assert.deepEqual(review.apply(rows,[{...choice,links:ids}]),linked);
  const reordered = [{...record,links:[...record.links].reverse()}];
  assert.deepEqual(review.validate(reordered,vm.id),[record]);
  assert.deepEqual(reordered[0].links,[...record.links].reverse());
  const inspected = item(linked.slice().reverse());
  assert.equal(inspected.state,"linked");
  assert.equal(inspected.link,undefined);
  assert.deepEqual(inspected.links,ids);
  assert.deepEqual(review.linkIds(inspected),ids);
  assert.equal(review.inspect(linked).linked,1);
  assert.equal(review.inspect(linked).total,review.inspect(rows).total);
  assert.equal(cost(linked),1000);
  assert.deepEqual(files.open(files.save(plan(linked))).project.rows,linked);
  assert.deepEqual(review.apply(linked,[{...choice,reset:true}]),rows);
  assert.deepEqual(review.linkIds(item(rows)),[]);
});

test("overlapping splits, single links, exclusions and resets never add or remove priced rows",()=>{
  const other = row("vm2",vm.service,2);
  const second = {...choice,id:other.id,links:ids.slice(1)};
  const linked = review.apply([...rows,other],[split,second]);
  assert.equal(linked.length,5);
  assert.equal(cost(linked),1200);
  assert.equal(review.inspect(linked).linked,2);
  const single = review.apply(linked,[{...choice,link:ids[1]}]);
  assert.equal(item(single).links,undefined);
  assert.deepEqual(review.linkIds(item(single)),[ids[1]]);
  const excluded = review.apply(single,[{...choice,reason:"Billed to a different plan"}]);
  assert.deepEqual(review.linkIds(item(excluded)),[]);
  assert.equal(item(excluded).state,"excluded");
  const reset = review.apply(excluded,[{...choice,reset:true}]);
  assert.equal(item(reset).state,"open");
  for (const changed of [single,excluded,reset]) {
    assert.equal(cost(changed),1200);
    assert.deepEqual(item(changed,other.id).links,second.links);
    assert.equal(item(changed,other.id).state,"linked");
  }
  const missing = linked.filter(r=>r.id!==ids[0]);
  assert.equal(item(missing).state,"open");
  assert.equal(item(missing,other.id).state,"linked");
});

test("any missing, changed or incompatible member reopens the whole split with the affected ID",()=>{
  const linked = review.apply(rows,[split]);
  for (const id of ids) {
    for (const patch of [null,{sku:"Another size"},{scope:"Different group"},{quantity:2},
      {region:"westus"},{unit:"GB-month"},{service:"Other"},
      {meterId:"11111111-1111-4111-8111-000000000001"}]) {
      const changed = patch ? linked.map(r=>r.id===id?{...r,...patch}:r) : linked.filter(r=>r.id!==id);
      const pending = item(changed);
      assert.equal(pending.state,"open");
      assert.ok(pending.detail.includes(id));
      assert.deepEqual(pending.links,ids);
      assert.equal(review.inspect(changed).linked,0);
      if (!patch || patch.service || patch.unit) assert.throws(()=>review.apply(changed,[split]));
      else assert.equal(item(review.apply(changed,[split])).state,"linked");
    }
  }
  const changedOwner = [{...linked[0],quantity:2},...disks];
  assert.equal(item(changedOwner).state,"open");
  assert.deepEqual(item(changedOwner).links,ids);
  const retired = [{...linked[0],unit:"other"},...disks];
  assert.equal(item(retired).retired,true);
  assert.deepEqual(item(retired).links,ids);
  assert.equal(item(review.apply(retired,[{...choice,reset:true}])),undefined);
  const revised = linked.map(r=>({...r,name:"Renamed",rate:2,usage:9,usageBasis:"combined"}));
  assert.equal(item(revised).state,"linked");
  const pending = revised.map(r=>r.id===ids[0]?model.holdPrice(r,"expired"):r);
  assert.equal(item(pending).state,"linked");
  assert.equal(cost(pending),null);
});

test("all members must be original compatible charges and an invalid action aborts the batch",()=>{
  const draft = {id:vm.id,label:"Log ingestion",add:"logs"};
  for (const links of [null,{},ids.join(","),[],[ids[0]],new Array(2),[ids[0],ids[0]],
    [ids[0],vm.id],[ids[0],"unknown"],[ids[0],1],[ids[0],{link:ids[1]}]]) {
    assert.throws(()=>review.apply(rows,[draft,{...choice,links}]));
  }
  for (const patch of [{link:ids[0]},{reset:true},{reason:"Included"},{add:"new"},{extra:true}]) {
    assert.throws(()=>review.apply(rows,[draft,{...split,...patch}]));
  }
  assert.throws(()=>review.apply(rows,[split,split]));
  assert.throws(()=>review.apply([...rows,row("other",vm.service)],[
    {...choice,add:"new"},{...choice,id:"other",links:[ids[0],"new"]}
  ]));
  assert.ok(rows.every(r=>!r.checks));
  const cpu = {...row("cpu","Container Instances"),unit:"vCPU-hour",sku:"Standard"};
  const memory = {...cpu,id:"memory",unit:"GB-hour"};
  const wrong = {...memory,id:"wrong",region:"westus"};
  assert.throws(()=>review.apply([cpu,memory,wrong],[
    {id:cpu.id,label:"Hourly container memory",links:[memory.id,wrong.id]}
  ]),/billing region/);
});

test("malformed or mixed saved decisions cannot count as split coverage",()=>{
  const [owner] = review.apply(rows,[split]);
  const [record] = owner.checks;
  const [first,second] = record.links;
  const invalid = [null,{},[],[first],[first,first],[first,null],[first,second.link],
    ...[{link:vm.id},{link:"bad id"},{link:5},{target:null},{target:"wrong"},{extra:"unknown"}]
      .map(patch=>[first,{...second,...patch}])];
  for (const patch of [...invalid.map(links=>({links})),{reason:"Duplicate"},{link:first.link},
    {target:first.target},{owner:"bad"},{unknown:1}]) {
    assert.throws(()=>model.validateRow({...owner,checks:[{...record,...patch}]}));
  }
  const corrupt = structuredClone(owner);
  corrupt.checks[0].links[1].target=first.target;
  assert.equal(item([corrupt,...disks]).state,"open");
  assert.ok(item([corrupt,...disks]).detail.includes(second.link));
});

test("the complete decisions cell fits exactly 32,767 characters, with no partial save on overflow",()=>{
  const targets = Array.from({length:665},(_,i)=>row("disk-"+String(i).padStart(4,"0"),"Managed Disks"));
  const many = {...choice,links:targets.map(r=>r.id)};
  const reason = {id:vm.id,label:"Software licensing",reason:"x".repeat(48)};
  const full = review.apply([vm,...targets],[many,reason]);
  assert.equal(JSON.stringify(full[0].checks).length,32767);
  assert.equal(item(full).links.length,665);
  assert.deepEqual(files.open(files.save(plan(full))).project.rows[0],full[0]);
  const longer = {...reason,reason:reason.reason+"x"};
  assert.throws(()=>review.apply(full,[longer]),/32,767/);
  const oversized = structuredClone(full[0]);
  oversized.checks[1].reason=longer.reason;
  assert.throws(()=>model.validateRow(oversized),/32,767/);
  const reset = {...choice,reset:true};
  assert.deepEqual(review.apply(full,[longer,reset]),review.apply(full,[reset,longer]));
  assert.equal(JSON.stringify(full[0].checks).length,32767);
});

test("10,000 rows can share two targets with each ID charged only once",()=>{
  const fleet = Array.from({length:9998},(_,i)=>({...vm,id:"vm-"+i}));
  const inventory = [...fleet,...disks.slice(0,2)];
  const changes = fleet.map(({id})=>({...choice,id,links:ids.slice(1)}));
  const linked = review.apply(inventory,changes);
  assert.equal(linked.length,10000);
  assert.equal(review.inspect(linked).linked,9998);
  assert.equal(cost(linked),(9998+2+3)*100);
  const cleared = review.apply(linked,fleet.map(({id})=>({...choice,id,reset:true})));
  assert.deepEqual(cleared,inventory);
});
