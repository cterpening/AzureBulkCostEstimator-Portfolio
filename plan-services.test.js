const test = require('node:test');
const assert = require('node:assert/strict');
const {calculate} = require('./docs/plan-model.js');
const {templates, query, readVM, services} = require('./docs/plan-services.js');
const {guides} = require('./docs/plan-guide.js');
const {template} = require('./docs/plan-workbook.js');

test('every example is complete, fictional and editable',()=>{
  for (const project of templates) {
    const result=calculate({...project,rows:project.rows.map((r,i)=>({...r,id:'row-'+i}))});
    assert.equal(result.samples,result.rows.length);
    assert.ok(result.total>0);
    assert.ok(result.services.length>1);
  }
  const book=template(Object.keys(services),services,guides);
  const data=Buffer.from(book).toString('utf8');
  assert.match(data,/name="Inventory"/);
  assert.match(data,/name="Guidance"/);
  assert.match(data,/USD per unit/);
  assert.doesNotMatch(data,/<f>/);
});

const region='eastus', sku='Standard_D2s_v5';
const time=Date.parse('2026-02-02T00:00:00Z');
const item={serviceName:'Virtual Machines',serviceFamily:'Compute',type:'Consumption',armRegionName:region,
  tierMinimumUnits:0,armSkuName:sku,skuName:'D2s v5',meterName:'D2s v5',unitOfMeasure:'1 Hour',
  productName:'Virtual Machines Dsv5 Series',currencyCode:'USD',retailPrice:5.678,unitPrice:5.678,
  effectiveStartDate:'2026-01-01T00:00:00Z',isPrimaryMeterRegion:true};
const doc={BillingCurrency:'USD',CustomerEntityId:'Default',CustomerEntityType:'Retail',NextPageLink:null,
  Count:2,Items:[item,{...item,productName:item.productName+' Windows'}]};

test('VM lookup matches a single hourly offer and rejects incomplete or ambiguous results',()=>{
  const fetchPrice=(patch={})=>readVM(JSON.stringify({...doc,...patch}),region,sku,time);
  assert.equal(fetchPrice(),5.678);
  assert.throws(()=>fetchPrice({NextPageLink:'more'}));
  assert.throws(()=>fetchPrice({Items:[item,item]}));
  for(const change of [{unitPrice:2},{tierMinimumUnits:10},{currencyCode:'GBP'},{isPrimaryMeterRegion:false},
    {productName:'Windows'},{armRegionName:'eastus2'},{meterName:'Spot'},{type:'Reservation'},
    {effectiveEndDate:'2026-01-01T00:00:00Z'},{effectiveStartDate:'2026-02-31T00:00:00Z'}]) {
    assert.throws(()=>fetchPrice({Count:1,Items:[{...item,...change}]}));
  }
});

test('a file must be fresh and match both VM inputs',()=>{
  const entry={schema:1,region,sku,currency:'USD',compute:5.678,fetchedAt:'2026-02-01T22:00:00Z'};
  const file=JSON.stringify(entry);
  assert.equal(readVM(file,region,sku,time),5.678);
  assert.throws(()=>readVM(file,'westus2',sku,time));
  assert.throws(()=>readVM(file,region,'Standard_D4s_v5',time));
  assert.throws(()=>readVM(file,region,sku,time+22*3600000));
  assert.throws(()=>readVM(file,region,sku,time-3*3600000));
  assert.throws(()=>query("eastus' or '",sku));
  assert.throws(()=>query(region,''));
  const u=new URL(query(region,sku));
  assert.equal(u.origin,'https://prices.azure.com');
  assert.match(u.searchParams.get('$filter'),/armSkuName eq 'Standard_D2s_v5'/);
});
