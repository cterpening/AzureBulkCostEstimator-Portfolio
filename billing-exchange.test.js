"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const files = require("./docs/plan-files.js");
const model = require("./docs/plan-model.js");
const importer = require("./docs/plan-import.js");
const answers = require("./docs/plan-answers.js");
const workbook = require("./docs/plan-workbook.js");
const { Draft } = require("./docs/plan-grid.js");

const now = Date.parse("2027-02-01T00:00:00Z");
const plan = rows => ({name:"Example forecast",budget:10,rows});
const example = {
  id:"a", name:"Workload", service:"Custom meter", unit:"GB", sku:"Quoted", region:"eastus",
  quantity:1, usage:4, included:0, source:"manual", rate:0, bands:"5=2", scope:"Storage",
  quoteRef:"Fictional", quoteUntil:"2030-01-01T00:00:00Z", checkedAt:"2027-01-31T00:00:00Z"
};
const first = {...example,subscription:"Dev",month:"2027-02"};
const second = {...first,id:"b"};
const third = {...first,id:"c",month:"2027-03"};
const fourth = {...first,id:"d",subscription:"Prod"};
const read = text => {
  const [header,...body] = importer.csv(text);
  return importer.convert(body, importer.guess(header.cells));
};
function returned(row,changes={},priced=true) {
  const {headers,records:[cells]}=files.inventory(plan([row]),priced,true);
  for (const [label,value] of Object.entries(changes)) {
    assert.ok(headers.includes(label));
    cells[headers.indexOf(label)] = value;
  }
  return answers.review([row],headers,[{number:6,cells}],now);
}
function apply(result,...fields) {
  const indices=fields.map(field=>result.conflicts.findIndex(c=>c.field===field));
  assert.ok(indices.every(i=>i>=0),JSON.stringify(result.conflicts));
  return answers.apply(result,indices,now)[0];
}
function report(project,baseline=null) {
  const [header,...body]=importer.csv(files.exportCSV(project,baseline,now));
  return body.map(({cells})=>Object.fromEntries(header.cells.map((key,i)=>[key,cells[i]])));
}

test("rough list, shared template, legacy CSV and explicitly mapped dates use the same forecast dimensions",()=>{
  const list=importer.roughList("2 VMs | East US | Standard_D2s_v5 | hour | | Hosts | 0002 | 2027-01");
  assert.equal(list.rows[0].month,"2027-01");
  assert.equal(list.rows[0].subscription,"0002");
  const header="Name,Service,Region,SKU,Unit,Quantity,Usage each,Included,RateUSD,Source";
  const item="Web,Virtual Machines,eastus,Demo,hour,2,10,0,1,manual";
  const text=header+',Subscription,Billing month\n'+item+',"Label, with comma",2027-02';
  const [row]=files.parseCSV(text);
  assert.equal(row.subscription,"Label, with comma");
  assert.equal(row.month,"2027-02");
  assert.deepEqual(read(text).rows,[{...row,id:"row-2"}]);
  assert.equal(read("Service,Subscription ID,Forecast month\nVM,0003,2027-04").rows[0].subscription,"0003");
  const legacy=files.parseCSV(header+"\n"+item)[0];
  assert.ok(!("month" in legacy || "subscription" in legacy));
  assert.match(files.template(),/Subscription,Billing month\r\n/);
  assert.throws(()=>read(text.replace("2027-02","2027-13")),/Row 2.*YYYY-MM/);
  assert.throws(()=>read("Service,Billing month,Billing month\nVM,2027-01,2027-02"),/Duplicate/);
  assert.throws(()=>read(text.replace("Label, with comma","=new")),/formula/);
  assert.throws(()=>read(text.replace("Label, with comma","x".repeat(65))),/64/);
});

test("blank cells preserve existing dimensions, and a month change preserves current quote terms",()=>{
  const same=returned(first,{"Billing month":"",Subscription:""});
  assert.deepEqual(same.unchanged,[first]);
  assert.deepEqual(apply(same),first);
  const later=returned(first,{"Billing month":"2027-03"});
  assert.deepEqual(later.conflicts.map(c=>c.field),["month"]);
  assert.deepEqual(apply(later),first);
  assert.deepEqual(apply(later,"month"),{...first,month:"2027-03"});
  assert.deepEqual(apply(returned(first,{Subscription:"DEV"})),first);
  assert.deepEqual(apply(returned(example,{"Billing month":"2027-01"})),{...example,month:"2027-01"});
  assert.throws(()=>returned(first,{"Billing month":"03/2027"}),/Row 6.*YYYY-MM/);
});

test("returned aliases retain billing boundaries, reject duplicates and still allow legacy sheets",()=>{
  const rows=[first,second,third,fourth];
  const {headers,records}=files.inventory(plan(rows),true,true);
  const body=records.map((cells,i)=>({number:i+2,cells}));
  for (const [account,date] of [["Subscription ID","BillingMonth"],["subscription_name","Forecast month"]]) {
    const alternate=headers.map(name=>name==="Subscription"?account:name==="Billing month"?date:name);
    const restored=answers.apply(answers.review([],alternate,body,now),[],now);
    assert.deepEqual(restored,rows);
    assert.equal(model.calculate(plan(restored)).total,600);
    for (const extra of [account,date]) assert.throws(()=>answers.review(rows,[...headers,extra],body,now),/Duplicate column/);
  }
  const omit=name=>!["Subscription","Billing month"].includes(name);
  const legacy=body.map(({cells,number})=>({number,cells:cells.filter((_,i)=>omit(headers[i]))}));
  assert.deepEqual(answers.review(rows,headers.filter(omit),legacy,now).unchanged,rows);
});

test("moving an already held manual quote in the grid prevents reusing the old tiers on a later renewal",()=>{
  const renewal={"USD per unit":"0","Rate source":"manual","Quote expires UTC":"2031-01-01T00:00:00Z"};
  for (const reason of ["expired","unverified"]) {
    const held=model.holdPrice({...first,quoteUntil:"2027-01-31T12:00:00Z"},reason);
    const draft=new Draft(plan([held]),[held]);
    draft.paste(0,"subscription","DEV\t2027-03");
    const [same]=draft.preview(now).rows;
    assert.equal(same.previousRate.reason,reason);
    assert.equal(apply(returned(same,renewal),"rate").bands,first.bands);
    draft.paste(0,"subscription","Prod");
    const [moved]=draft.preview(now).rows;
    assert.deepEqual(moved.previousRate,{...held.previousRate,reason:"meter"});
    assert.equal(held.previousRate.reason,reason);
    const returnedPrice=returned(moved,renewal);
    assert.ok(returnedPrice.heldSchedules.has(first.id));
    assert.deepEqual(apply(returnedPrice),moved);
  }
});

test("new and changed subscriptions require explicit price consent and preserve a withheld tier schedule",()=>{
  for (const row of [example,first]) {
    const updated=returned(row,{Subscription:"Prod"});
    assert.deepEqual(apply(updated),row);
    assert.throws(()=>apply(updated,"rate"),/matching Subscription/);
    const withheld=apply(updated,"subscription");
    assert.equal(withheld.subscription,"Prod");
    assert.equal(withheld.rate,null);
    assert.equal(withheld.previousRate.bands,row.bands);
    assert.equal(withheld.previousRate.quoteRef,row.quoteRef);
    assert.deepEqual(apply(updated,"subscription","rate"),{...row,subscription:"Prod"});
    assert.deepEqual(apply(returned(row,{Subscription:"Prod"},false),"subscription"),withheld);
    const again=returned(withheld,{"USD per unit":"0","Rate source":"manual"});
    assert.ok(again.heldSchedules.has(row.id));
    assert.deepEqual(apply(again),withheld);
  }
  const both=returned(first,{Subscription:"Prod","Billing month":"2027-03"});
  assert.throws(()=>apply(both,"month"),/matching Subscription/);
  assert.throws(()=>apply(both,"subscription"),/matching Billing month/);
});

test("forecast dimensions never replace verified public evidence or give a detached lookup new authority",()=>{
  const row={id:"host",name:"Host",service:"Virtual Machines",region:"eastus",sku:"Standard_D2s_v5",
    unit:"hour",quantity:2,usage:100,included:0,rate:0.11,source:"lookup",checkedAt:"2027-01-31T23:00:00Z",
    month:"2027-02",subscription:"Team A"};
  const preview=returned(row,{Subscription:"Team B","Billing month":"2027-03"});
  assert.equal(preview.heldLookups.size,0);
  const moved=apply(preview,"month","subscription");
  assert.deepEqual(moved,{...row,month:"2027-03",subscription:"Team B"});
  const saved=files.save(plan([moved]),plan([row]));
  assert.deepEqual(files.open(saved,now),{project:plan([moved]),baseline:plan([row])});
  const {headers,records:[cells]}=files.inventory(plan([moved]),true,true);
  const detached=answers.apply(answers.review([],headers,[{number:2,cells}],now),[],now)[0];
  assert.deepEqual(detached,model.holdPrice(moved,"imported"));
});

test("month totals and comparisons retain exact cents without projecting dated estimates for a full year",()=>{
  const data=plan([first,second,third,fourth]);
  const original=plan([first,{...second,month:"2027-03"}]);
  const reportRows=report(data,original);
  assert.deepEqual(reportRows.filter(r=>r.Record==="Month subtotal").map(r=>
    [r.BillingMonth,r.PlanUSD,r.BudgetUSD,r.BudgetRemainingUSD]),
    [["2027-02","6.00","10.00","4.00"],["2027-03","0.00","10.00","10.00"]]);
  assert.equal(reportRows.at(-1).BudgetUSD,"");
  assert.equal(reportRows.at(-1).PlanUSD,"6.00");
  assert.equal(reportRows.at(-1).PlanDeltaUSD,"6.00");
  assert.equal(reportRows[1].BaselineBillingMonth,"2027-03");
  assert.equal(reportRows[1].BillingMonth,"2027-02");
  assert.equal(reportRows[3].Subscription,"Prod");
  assert.ok(!Object.keys(reportRows[0]).some(key=>/Annual/.test(key)));
  const xlsx=Buffer.from(workbook.build(data,original,now)).toString("utf8");
  assert.match(xlsx,/sheet name="Billing months"/);
  assert.match(xlsx,/Baseline billing month/);
  assert.doesNotMatch(xlsx,/Entered annual USD|>Annual USD</);
  const mixed=report(plan([first,{...second,month:undefined}]));
  assert.equal(mixed.at(-1).Status,"Incomplete");
  assert.equal(mixed.at(-1).PlanUSD,"");
  assert.equal(mixed.find(r=>r.Status==="Assign month").BudgetUSD,"");
  assert.equal(report(plan([example])).at(-1).AnnualUSD,"0.00");
});

test("10,000 dated CSV rows preserve 2,500 independent groups across reversed returns and saved plans",()=>{
  const rows=Array.from({length:10000},(_,i)=>({...first,id:"r"+i,subscription:"Team "+Math.floor(i/8),
    month:i%8<4?"2027-02":"2027-03"}));
  const {headers,records}=files.inventory(plan(rows),true,true);
  const [head,...body]=importer.csv(files.csvTable(headers,records.reverse()));
  const imported=answers.apply(answers.review([],head.cells,body,now),[],now);
  const restored=files.open(files.save(plan(imported)),now).project;
  assert.deepEqual(restored.rows,[...rows].reverse());
  const repeat=answers.review(restored.rows,head.cells,body.reverse(),now);
  assert.equal(repeat.unchanged.length,10000);
  assert.equal(repeat.conflicts.length,0);
  const calc=model.calculate(restored);
  assert.equal(calc.pricingGroups.length,2500);
  // Each subscription and month uses 4 × 4 GB. Deduct 5 GB once at $2 per paid GB.
  assert.equal(calc.total,2500*11*200);
  assert.deepEqual(calc.periods.map(p=>p.total),[1250*11*200,1250*11*200]);
});
