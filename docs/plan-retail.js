// Shared by the offline website and the opt-in local price helper.
(()=>{
  'use strict';
  const model=globalThis.PlanModel || require('./plan-model.js');
  const catalog=globalThis.PlanServices || require('./plan-services.js');
  const compute=globalThis.RetailCompute || require('./retail-compute.js');
  const rules=Object.freeze([
    ...compute.rules,
    ...(globalThis.RetailNetwork || require('./retail-network.js')),
    ...(globalThis.RetailData || require('./retail-data.js')),
    ...(globalThis.RetailApps || require('./retail-apps.js'))
  ]);
  const byName=new Map(), byKey=new Map();
  const tuple=(...parts)=>JSON.stringify(parts);
  const key=r=>r.meterId?tuple(r.region,r.meterId):tuple(r.region,r.service,r.sku,r.unit);
  const signature=r=>tuple(r.service,r.sku,r.unit);
  for(const rule of rules) {
    if (!catalog.profiles[rule.service] || byKey.has(signature(rule))) throw Error('Invalid or duplicate retail mapping '+signature(rule));
    byKey.set(signature(rule),rule);
    if (!byName.has(rule.service)) byName.set(rule.service,[]);
    byName.get(rule.service).push(rule);
  }
  const options=service=>byName.get(service)||[];
  const linux=row=>Object.hasOwn(compute.linux,row.service) && compute.linux[row.service]===row.unit;
  const requestsKind='azure-retail-requests-v1', resultsKind='azure-retail-results-v1';
  function validateRegion(region) {
    if (typeof region!=='string' || (region!=='Global' && (!/^[a-z][a-z0-9]{1,31}$/.test(region) || region==='global'))) {
      throw Error('Enter the exact ARM region. Use Global only for a global offer.');
    }
  }
  // Requests contain only the public lookup dimensions. The local program
  // reconstructs the HTTPS URL from these fields, never a supplied URL.
  function request(row) {
    const {region,service,sku,unit,meterId}=row;
    if (meterId) {
      validateRegion(region);
      if(!unit || !sku) throw Error('Enter the exact retail SKU name and billing unit for this meter ID.');
      return {region,meterId:model.meterId(meterId)};
    }
    const rule=byKey.get(signature(row));
    if (!rule && !linux(row)) {
      if (!options(service).length) throw Error('Use a quote or an exact meter ID.');
      throw Error('Choose a supported SKU and unit, or use a quote.');
    }
    if (rule?.global===true && region!=='Global') throw Error('This offer requires the explicit Global billing region.');
    validateRegion(region);
    if (linux(row)) {
      if(typeof sku!=='string') throw Error('Enter an ARM VM size.');
      catalog.query(region,sku);
    }
    else if (!rule.global && region==='Global') throw Error('Use the exact ARM region for this regional price.');
    return {region,service,sku,unit};
  }
  function url(req) {
    validateRegion(req?.region);
    const fields={armRegionName:req.region,priceType:'Consumption'};
    if (req.meterId) fields.meterId=model.meterId(req.meterId);
    else {
      const target=request(req);
      if (linux(target)) return catalog.query(target.region,target.sku);
      const rule=byKey.get(signature(target));
      Object.assign(fields,{serviceName:rule.apiService,productName:rule.product,skuName:rule.apiSku,meterName:rule.meter});
    }
    const out=new URL('https://prices.azure.com/api/retail/prices');
    out.searchParams.set('api-version','2023-01-01-preview');
    out.searchParams.set('currencyCode',"'USD'");
    out.searchParams.set('meterRegion',"'primary'");
    out.searchParams.set('$filter',Object.entries(fields).map(([k,v])=>`${k} eq '${v.replaceAll("'","''")}'`).join(' and '));
    return out.href;
  }
  function groups(rows) {
    const found=new Map(), unsupported=new Map();
    let priced=0;
    for (const row of rows) {
      if (row.rate!==null) {priced++;continue;}
      try {
        const req=request(row), token=key(req);
        if (!found.has(token)) found.set(token,{req,rows:[]});
        found.get(token).rows.push(row);
      } catch (error) {
        const token=tuple(row.service,row.region,row.sku,row.unit,row.meterId);
        if (!unsupported.has(token)) unsupported.set(token,{reason:error.message,rows:[]});
        unsupported.get(token).rows.push(row);
      }
    }
    return {ready:[...found.values()],unsupported:[...unsupported.values()],priced};
  }
  function makeRequests(rows) {
    const meters=groups(rows).ready.map(group=>group.req);
    if (!meters.length) throw Error('No unpriced meters have enough details for a lookup.');
    return {kind:requestsKind,meters};
  }
  function checkRequests(input) {
    if (input?.kind!==requestsKind || !Array.isArray(input.meters) || !input.meters.length ||
        input.meters.length>10000) throw Error('Expected 1 to 10,000 retail requests from the planner.');
    const seen=new Map();
    for (const req of input.meters) {
      url(req);
      const clean=req.meterId?{region:req.region,meterId:model.meterId(req.meterId)}:request(req);
      if (Object.keys(clean).length!==Object.keys(req).length || Object.keys(clean).some(k=>req[k]!==clean[k])) {
        throw Error('Unexpected request fields. Download a fresh request file.');
      }
      seen.set(key(clean),clean);
    }
    return [...seen.values()];
  }
  const utc=value=>{
    if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,19)!==value.slice(0,19)) {
      throw Error('Expected a valid UTC price date.');
    }
    return Date.parse(value);
  };
  const dimensions=['serviceName','productName','skuName','meterName','unitOfMeasure'];
  // Public rates can be quoted per pack. Move decimal places exactly,
  // rejecting unrepresentable rates instead of rounding them to zero.
  function scale(rate,multiplier=1) {
    if (!Number.isFinite(rate) || rate<=0 || ![1,1000,100000].includes(multiplier)) throw Error('Expected a positive retail price and a supported unit scale.');
    const [whole,fraction='']=model.decimalText(rate).split('.');
    const digits=BigInt(whole+fraction)*BigInt(multiplier);
    const units=10n**BigInt(fraction.length);
    if (digits*1000000000n%units || digits>1000000n*units) throw Error('Price is outside the supported nine-decimal precision or range.');
    return Number(digits*1000000000n/units)/1e9;
  }
  function validateItem(req,item,checkedAt,now=Date.now()) {
    url(req);
    const fetched=utc(checkedAt);
    if (fetched>now || now-fetched>=86400000) throw Error('Refresh the lookup. Results must be less than 24 hours old.');
    if (!item || item.armRegionName!==req.region || item.type!=='Consumption' ||
        item.currencyCode!=='USD' || item.isPrimaryMeterRegion!==true || item.reservationTerm!=null ||
        item.tierMinimumUnits!==0 || item.retailPrice!==item.unitPrice ||
        dimensions.some(k=>typeof item[k]!=='string' || !item[k].trim() || item[k].length>256)) {
      throw Error('Expected a primary, flat USD consumption meter in this exact region.');
    }
    if (['serviceFamily','armSkuName'].some(k=>item[k]!==undefined &&
        (typeof item[k]!=='string' || item[k].length>256))) throw Error('Unexpected price dimensions.');
    const matchedMeter=model.meterId(item.meterId);
    if (utc(item.effectiveStartDate)>fetched || (item.effectiveEndDate!==undefined && utc(item.effectiveEndDate)<=now)) {
      throw Error('The offer is inactive. Refresh the lookup.');
    }
    const rule=byKey.get(signature(req));
    if (req.meterId) {
      if (matchedMeter!==req.meterId) throw Error('The returned meter ID does not match.');
    } else if (linux(req)) {
      // Use the same positive Linux PAYG match as the individual VM editor.
      catalog.readQuote(JSON.stringify(envelope(item)),req.region,req.sku,fetched);
    } else if(item.serviceName!==rule.apiService || item.productName!==rule.product ||
      item.skuName!==rule.apiSku || item.meterName!==rule.meter || item.unitOfMeasure!==rule.apiUnit) {
      throw Error('Product, SKU, meter or billing unit differs from the requested offer.');
    }
    const quote={rate:scale(item.retailPrice,rule?.multiplier),source:'lookup',checkedAt,matchedMeter};
    if (item.effectiveEndDate) quote.validUntil=item.effectiveEndDate;
    return quote;
  }
  function envelope(item) {
    return {Items:[item],Count:1,NextPageLink:null,BillingCurrency:'USD',CustomerEntityType:'Retail',CustomerEntityId:'Default'};
  }
  function select(req,page,checkedAt,now=Date.now()) {
    if (page?.BillingCurrency!=='USD' || page.CustomerEntityType!=='Retail' || page.CustomerEntityId!=='Default' ||
        page.NextPageLink!==null || !Array.isArray(page.Items) || page.Items.length!==page.Count) {
      throw Error('Use one complete page of public USD retail prices.');
    }
    let item;
    if(linux(req)) {
      catalog.readQuote(JSON.stringify(page),req.region,req.sku,utc(checkedAt));
      // The page has exactly one conforming VM and may also contain Spot,
      // low-priority and Windows prices.
      item=page.Items.find(candidate=>{
        try {validateItem(req,candidate,checkedAt,now);return true;} catch {return false;}
      });
    } else {
      if (page.Items.length!==1) throw Error('No single flat rate. Check availability, tiers and multiple offers.');
      [item]=page.Items;
    }
    validateItem(req,item,checkedAt,now);
    // Only retain the matching offer's validation fields, never the raw response.
    const keys=[...dimensions,'armRegionName','type','currencyCode','isPrimaryMeterRegion','tierMinimumUnits',
      'retailPrice','unitPrice','meterId','effectiveStartDate','effectiveEndDate','serviceFamily','armSkuName'];
    return {request:req,checkedAt,item:Object.fromEntries(keys.filter(k=>item[k]!==undefined).map(k=>[k,item[k]]))};
  }
  function verifyRow(row,item) {
    if (!row.meterId) return;
    // A GUID is precise but can still have been copied from a different SKU.
    if (item.skuName!==row.sku || item.unitOfMeasure!==row.unit ||
        (item.serviceName!==row.service && catalog.match(item.serviceName)!==row.service)) {
      throw Error('Meter ID found, but the exact service, SKU name or API unit differs. Review the row.');
    }
  }
  function read(row,text,now=Date.now()) {
    if(!text || text.length>262144) throw Error('Paste one complete Microsoft response up to 256 KiB.');
    let page;
    try {page=JSON.parse(text);} catch {throw Error('Paste the JSON response from the price query.');}
    const req=request(row);
    if (linux(req) && page?.schema===1) return catalog.readQuote(text,req.region,req.sku,now);
    const checkedAt=new Date(now).toISOString();
    const {item}=select(req,page,checkedAt,now);
    verifyRow(row,item);
    return validateItem(req,item,checkedAt,now);
  }
  function preview(rows,results,now=Date.now()) {
    if(results?.kind!==resultsKind || !Array.isArray(results.results) || !results.results.length ||
       results.results.length>10000) throw Error('Choose the result file from the local retail helper.');
    const {ready,priced,unsupported}=groups(rows);
    const lookup=new Map(ready.map(group=>[key(group.req),group]));
    const seen=new Set(), matched=[], failures=[];
    for(const entry of results.results) {
      const req=entry?.request;
      if(!req) throw Error('Missing price request.');
      const token=key(req);
      if(seen.has(token)) throw Error('Duplicate retail result. Use one result per request.');
      seen.add(token);
      const group=lookup.get(token);
      if (!group) throw Error('A returned request has no matching unpriced row in this plan. Download a fresh request file.');
      try {
        if (entry.error) throw Error(String(entry.error).slice(0,240));
        const quote=validateItem(group.req,entry.item,entry.checkedAt,now);
        for(const row of group.rows) verifyRow(row,entry.item);
        matched.push({...group,quote,item:entry.item});
      } catch(err) { failures.push({...group,reason:err.message}); }
    }
    for(const group of ready) if(!seen.has(key(group.req))) failures.push({...group,reason:'No result returned.'});
    return {matched,failures,unsupported,priced};
  }
  function apply(rows,selected,now=Date.now()) {
    const byId=new Map(rows.map(row=>[row.id,row]));
    if (byId.size!==rows.length) throw Error('Duplicate planner row ID.');
    const changed=new Set();
    for(const group of selected) {
      const quote=validateItem(group.req,group.item,group.quote.checkedAt,now);
      for(const original of group.rows) {
        const row=byId.get(original.id);
        if (!row || row.rate!==null || changed.has(row.id) || key(request(row))!==key(group.req)) {
          throw Error('The plan changed or a row was selected twice. Review the lookup again.');
        }
        verifyRow(row,group.item);
        const {previousRate,...rest}=row;
        const updated=model.validateRow({...rest,...quote});
        byId.set(row.id,row.origin?{...updated,origin:row.origin}:updated);
        changed.add(row.id);
      }
    }
    const next=[...byId.values()];
    model.calculate({name:'Price preview',budget:null,rows:next});
    return next;
  }
  globalThis.PlanRetail=Object.freeze({rules,linuxUnits:compute.linux,linux,options,request,url,groups,makeRequests,
    checkRequests,select,preview,apply,read,scale,resultsKind});
  if(typeof module!=='undefined' && module.exports) module.exports=globalThis.PlanRetail;
})();
