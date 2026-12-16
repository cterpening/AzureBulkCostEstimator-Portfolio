'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const names=require('./docs/azure-names.js');
const {services,profiles}=require('./docs/plan-services.js');
const sheet=require('./docs/plan-sheet.js');
const components=require('./docs/plan-components.js');
const model=require('./docs/plan-model.js');
const {review,apply}=require('./docs/plan-answers.js');
const {guides,questions}=require('./docs/plan-guide.js');
const workbook=require('./docs/plan-workbook.js');
const files=require('./docs/plan-files.js');

function make(text,selected=new Map(),choices=new Map()) {
  return sheet.build(sheet.prepare(text),choices,selected,randomUUID);
}
function returned(input,rows=[]) {
  return review(rows,input.headers,input.records.map((cells,i)=>({number:i+6,cells})));
}

test('alternate starting units retain count checks and the appropriate linked charges on paste',()=>{
  const extras=new Map(['Cosmos DB','Relay'].map(name=>[name,new Set([components[name][0].label])]));
  const {rows,review}=make('3 Cosmos DB | eastus | Serverless | million RUs\n2 Relay | Global | | listener-hour',extras);
  assert.equal(rows.length,4);
  for (const i of [0,2]) {
    assert.equal(rows[i].quantity,null);
    assert.equal(rows[i].checks[0].link,rows[i+1].id);
    assert.equal(rows[i+1].parentService,rows[i].service);
  }
  assert.match(review[0].hint,/2,500,000/);
  assert.match(review[2].hint,/whole hours/);
  assert.equal(make('Cosmos DB | eastus | | GB-month of data',extras).rows.length,1);
});

test('all Microsoft service, ARM, singular and plural labels can be pasted in one workbook',()=>{
  assert.equal(new Set(names.types.map(([type])=>type.toLowerCase())).size,2082);
  assert.equal(names.services.length,160);
  const lines=[...names.services,...names.types.flatMap(t=>t.slice(0,3).filter(Boolean))];
  const draft=sheet.prepare(lines.join('\r\n'));
  assert.equal(draft.rows.length,6280);
  assert.ok(draft.matches.every(m=>m.indexed));
  const result=sheet.build(draft,new Map(),new Map(),randomUUID);
  const input=sheet.inventory(result);
  assert.equal(input.records.length,lines.length);
  for (const [i,r] of input.records.entries()) {
    assert.equal(input.review[i].original,lines[i]);
    assert.equal(input.review[i].line,i+1);
    for (const col of [4,6,8]) assert.equal(r[col],null);
  }
  const imported=apply(returned(input),[]);
  assert.equal(imported.length,lines.length);
  assert.equal(returned(input,imported).unchanged.length,lines.length);
  assert.equal(model.calculate({name:'All types',budget:null,rows:imported}).total,null);
  assert.ok(workbook.inventory(input,services,guides).length<25*1024*1024);
});

test('directory search offers exact ARM types, catalog names, common abbreviations and curated guides',()=>{
  for (const [term,value] of [['Azure OpenAI','OpenAI'],['AKS','Kubernetes Service'],
    ['vnet','microsoft.network/virtualnetworks'],['NIC','microsoft.network/networkinterfaces'],
    ['NSG','microsoft.network/networksecuritygroups'],['azure quantum','Azure Quantum'],
    ['Microsoft.Web/sites','microsoft.web/sites']]) {
    assert.equal(sheet.search(term)[0].value,value,term);
  }
  const workspaces=sheet.search('workspace').slice(0,3);
  assert.equal(new Set(workspaces.map(r=>r.value)).size,3);
  assert.ok(workspaces.every(r=>r.title==='Workspace'));
});

test('ambiguous and unlisted items can return incomplete but cannot take even a zero price without a unit',()=>{
  const text='2 Microsoft.Web/sites\nAzure Storage Accounts\nWorkspace\nAzure Quantum\n1ES Example\n4 New Azure service\nconstructor\n'+('Z'.repeat(128));
  const draft=sheet.prepare(text);
  assert.equal(draft.matches[0].ambiguous,true);
  assert.deepEqual(draft.matches[0].suggestions,['App Service','Functions']);
  assert.ok(draft.matches[1].suggestions.includes('Azure Files'));
  assert.equal(draft.matches[2].type.split(', ').length,3);
  assert.equal(draft.matches[3].indexed,true);
  assert.equal(draft.matches[5].indexed,false);
  const chosen=make(text,new Map(),new Map([[6,{service:'Custom meter'}]]));
  assert.equal(chosen.rows[5].service,'New Azure service');
  assert.equal(chosen.rows[5].unit,'');
  const result=sheet.inventory(make(text));
  assert.ok(result.records.every(r=>r[5]===''));
  const rows=apply(returned(result),[]);
  assert.equal(rows[4].quantity,null);
  assert.equal(rows[5].service,'New Azure service');
  assert.equal(rows.at(-1).name,'Z'.repeat(128));
  assert.equal(questions(rows,services).filter(q=>q.field==='unit').length,8);
  result.records[5][8]=0;
  assert.throws(()=>returned(result,rows),/Row 11.*Unit/);
  result.records[5][5]='GB-hour';
  result.records[5][6]=0;
  const confirmed=apply(returned(result,rows),[]);
  assert.equal(confirmed[5].unit,'GB-hour');
  assert.equal(confirmed[5].rate,0);
  assert.equal(confirmed[5].source,'manual');
});

test('region, SKU and explicit units stay on their own lines, and broad service families do not infer prices',()=>{
  const text='2 VMs | westus | Standard_D2s_v5 | hour\n\n3 Microsoft.Compute/disks | eastus | 0005\n2 VNETs\nUnknown service | | SKU | 1K calls\nMicrosoft.Security/pricings';
  const {rows,review}=make(text);
  assert.deepEqual(rows.map(r=>[r.service,r.quantity,r.region,r.sku,r.unit]),[
    ['Virtual Machines',2,'westus','Standard_D2s_v5','hour'],
    ['Managed Disks',3,'eastus','0005','disk-month'],
    ['VNETs',2,'','',''],
    ['Unknown service',null,'','SKU','1K calls'],
    ['Microsoft.Security/pricings',null,'','','']
  ]);
  assert.equal(review[1].line,3);
  assert.match(review[2].type,/virtualnetworks/i);
  assert.equal(review[4].candidates.split(', ').length,5);
  assert.equal(rows[4].rate,null);
  for(const input of ['2 VMs | =evil','VMs||+bad','VMs|||@bad','VMs|a|b|c|bad-meter-id','VMs\n| eastus','VMs\n3.5 VMs']) {
    assert.throws(()=>sheet.prepare(input));
  }
});

test('resource counts that need capacity conversion stay visible but cannot multiply usage by accident',()=>{
  const {rows,review}=make('2 Cosmos DB\n3 Load Balancers\n4 VMs\n2 Azure AI Search\n4 AKS');
  assert.deepEqual(rows.map(r=>r.quantity),[null,null,4,null,4]);
  assert.match(rows[0].name,/2 × Cosmos DB/);
  assert.match(review[0].hint,/100 RU/);
  assert.match(review[1].hint,/rules/);
  assert.match(review[3].hint,/replica/i);
});

test('each optional charge remains separate, unpriced and linked to its input with stable IDs',()=>{
  const selected=new Map(Object.entries(components).map(([k,v])=>[k,new Set(v.map(c=>c.label))]));
  const draft=sheet.prepare(Object.keys(profiles).map(name=>'2 '+name+' | eastus | 000123').join('\n'));
  const first=sheet.build(draft,new Map(),selected,randomUUID);
  const count=135+Object.values(components).flat().length;
  assert.equal(first.rows.length,count);
  const repeated=sheet.build(draft,new Map(),selected,randomUUID);
  assert.equal(repeated.rows.length,count);
  assert.deepEqual(repeated.rows,first.rows);
  assert.equal(new Set(first.rows.map(r=>r.id)).size,count);
  for(const [i,r] of first.rows.entries()) {
    assert.equal(r.origin,'List line '+first.review[i].line);
    if(!r.name.includes(' · line ') || r.name.includes(' × ')) continue;
    const sku=r.parentService==='Entra Domain Services' && r.service==='Load Balancer'?
      {'rule bundle-hour':'Standard first 5 rules','rule-hour':'Standard additional rules only','GB processed':'Standard'}[r.unit]:
      r.parentService==='Entra Workload ID' && r.service==='Entra ID'?'P2':
      r.parentService==='Communication Services'?({"recorded participant-minute":"Unmixed audio",
        "caption minute":"Closed captions","chat message sent":"Basic chat messages",
        "email sent":"Email sends","MB of email data":"Email transfer"}[r.unit]||""):'';
    assert.deepEqual([r.quantity,r.usage,r.rate,r.sku],[null,null,null,sku]);
  }
  const base=sheet.build(draft,new Map(),new Map(),randomUUID);
  assert.equal(base.rows.length,135);
  assert.ok(base.rows.every(r=>first.rows.some(x=>x.id===r.id)));
  const input=sheet.inventory(first);
  assert.equal(returned(input,first.rows).unchanged.length,count);
  for(const [i,record] of input.records.entries()) record[0]='Renamed '+i;
  const detached=apply(returned(input,[]),[]);
  assert.equal(detached.filter(r=>r.parentService).length,count-135);
  assert.deepEqual(detached.map(r=>r.parentService),first.rows.map(r=>r.parentService));
  const saved=files.save({name:'Renamed',budget:null,rows:detached});
  assert.deepEqual(files.open(saved).project.rows,detached);
});

test('multi-meter fictional example separates input, cached input and output, with no duplicate costs',()=>{
  const selected=new Map([['OpenAI',new Set(['Output tokens','Cached input tokens'])]]);
  const result=make('1 Azure OpenAI | eastus | fictional',selected);
  const input=sheet.inventory(result);
  // 12 million input tokens of which 2 million hit cache, and 3 million output tokens.
  for(const [i,[usage,price]] of [[10,2],[3,5],[2,0.5]].entries()) {
    input.records[i][4]=1;
    input.records[i][6]=usage;
    input.records[i][8]=price;
  }
  const rows=apply(returned(input,result.rows),[]);
  assert.equal(model.calculate({name:'AI',budget:null,rows}).total,3600);
  assert.equal(returned(input,rows).unchanged.length,3);
});

test('10,000 inputs round trip and optional charges respect the same combined cap',()=>{
  const draft=sheet.prepare('1 VM | eastus | Standard_D2s_v5\n'.repeat(10000));
  const result=sheet.build(draft,new Map(),new Map(),randomUUID);
  const input=sheet.inventory(result);
  assert.equal(returned(input,result.rows).unchanged.length,10000);
  assert.ok(workbook.inventory(input,services,guides).length<25*1024*1024);
  const selected=new Map([['Virtual Machines',new Set(['Managed disks'])]]);
  assert.throws(()=>sheet.build(draft,new Map(),selected,randomUUID),/10,000/);
});

test('saved lookup evidence expires at the earlier deadline and leaves the baseline intact',()=>{
  const row={...make('1 VM | eastus | Standard_D2s_v5').rows[0],rate:0.123456,usage:5,source:'lookup',
    checkedAt:'2026-03-01T00:00:00Z',validUntil:'2026-03-01T01:00:00Z'};
  const project={name:'Time',budget:null,rows:[row]};
  const data=files.save(project,project);
  assert.deepEqual(files.open(data,Date.parse(row.validUntil)-1).project,project);
  for(const at of [Date.parse(row.validUntil),Date.parse(row.checkedAt)-1]) {
    const opened=files.open(data,at);
    assert.equal(opened.project.rows[0].rate,null);
    assert.deepEqual(opened.project.rows[0].previousRate,{rate:row.rate,source:'lookup',reason:'expired',checkedAt:row.checkedAt,validUntil:row.validUntil});
    assert.deepEqual(opened.baseline,project);
    assert.equal(model.calculate(opened.project).total,null);
  }
});

test('choosing a retail SKU in the list updates only blank compatible lines and links the right regional storage',()=>{
  const retail=require('./docs/plan-retail.js'), decisions=require('./docs/plan-review.js');
  const lines=['5 Cosmos DB','1 Cosmos DB | East US','Cosmos DB | West US',
    'Cosmos DB | eastus | My quote','Cosmos DB | eastus | | million RUs',
    'Cosmos DB | eastus | | 100 RU/s-hour | | My group','Cosmos DB | chinaeast3',
    'Cosmos DB | eastus | | 100 RU/s-hour | aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee','DocumentDB | eastus | M30'];
  const draft=sheet.prepare(lines.join('\n')), choices=new Map();
  const sku='Manual throughput, multiple write regions';
  const selected=new Map([['Cosmos DB',new Set(['Transactional storage'])],['DocumentDB',new Set(['General purpose storage'])]]);
  const build=()=>sheet.build(draft,choices,selected,randomUUID,'eastus');
  const before=build();
  assert.deepEqual(sheet.offerTargets(draft,choices,'eastus',0),[0,1]);
  assert.throws(()=>sheet.chooseOffer(draft,choices,'eastus',0,'Serverless',true));
  assert.throws(()=>sheet.chooseOffer(draft,choices,'eastus',6,sku,true));
  assert.equal(sheet.chooseOffer(draft,choices,'eastus',0,sku,true),2);
  assert.throws(()=>sheet.chooseOffer(draft,choices,'eastus',0,sku,true));
  const {rows,review}=build();
  assert.deepEqual(rows.map(r=>r.id),before.rows.map(r=>r.id));
  assert.deepEqual(review.map(r=>r.original),before.review.map(r=>r.original));
  assert.ok(rows.every(r=>r.rate===null && r.usage===null));
  assert.deepEqual(rows.slice(0,4).map(r=>r.sku),[sku,'Transactional storage',sku,'Transactional storage']);
  assert.equal(rows.at(-1).sku,'General Purpose Storage');
  assert.deepEqual(rows.slice(4),before.rows.slice(4));
  assert.equal(retail.makeRequests(rows.slice(0,4)).meters.length,2);
  assert.equal(decisions.inspect(rows).linked,lines.length);
  assert.equal(decisions.inspect(rows.map((r,i)=>i===1||i===rows.length-1?{...r,region:'westus'}:r)).linked,lines.length-2);
  const change=sheet.build(draft,choices,selected,randomUUID,'westeurope');
  assert.equal(change.rows[0].sku,'');
  assert.equal(change.rows[2].sku,sku);
  assert.ok(!sheet.listOffers(change.rows[2]).length);
});

test('each curated SKU can be selected on a blank pasted line with its exact unit and billing scope',()=>{
  const retail=require('./docs/plan-retail.js');
  const lines=retail.rules.map(r=>[r.service,r.zone||(r.global===true?'Global':'eastus'),'',r.unit].join(' | '));
  const draft=sheet.prepare(lines.join('\n')), choices=new Map();
  for (const [i,rule] of retail.rules.entries()) {
    assert.equal(sheet.chooseOffer(draft,choices,'',i,rule.sku),1,lines[i]);
  }
  const {rows}=sheet.build(draft,choices,new Map(),randomUUID);
  for (const [i,row] of rows.entries()) {
    const expected=retail.rules[i];
    assert.equal(row.sku,expected.sku);
    assert.equal(row.unit,expected.unit);
    assert.equal(row.service,expected.service);
    assert.equal(row.rate,null);
    assert.equal(row.usage,null);
    assert.ok(retail.request(row));
  }
});
