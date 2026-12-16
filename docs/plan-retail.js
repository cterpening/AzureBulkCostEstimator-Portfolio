// Shared by the offline website and the opt-in local price helper.
(()=>{
  'use strict';
  const model=globalThis.PlanModel || require('./plan-model.js');
  const catalog=globalThis.PlanServices || require('./plan-services.js');
  const compute=globalThis.RetailCompute || require('./retail-compute.js');
  const rules=Object.freeze([
    ...compute.rules,
    ...(globalThis.RetailAllowances || require('./retail-allowances.js')),
    ...(globalThis.RetailIntelligence || require('./retail-intelligence.js')),
    ...(globalThis.RetailClusters || require('./retail-clusters.js')),
    ...(globalThis.RetailConnectivity || require('./retail-connectivity.js')),
    ...(globalThis.RetailSpecialty || require('./retail-specialty.js')),
    ...(globalThis.RetailInfrastructure || require('./retail-infrastructure.js')),
    ...(globalThis.RetailEdge || require('./retail-edge.js')),
    ...(globalThis.RetailPlatform || require('./retail-platform.js')),
    ...(globalThis.RetailAnalytics || require('./retail-analytics.js')),
    ...(globalThis.RetailDatabases || require('./retail-databases.js')),
    ...(globalThis.RetailIntegration || require('./retail-integration.js')),
    ...(globalThis.RetailOperations || require('./retail-operations.js')),
    ...(globalThis.RetailBands || require('./retail-bands.js')),
    ...(globalThis.RetailNetwork || require('./retail-network.js')),
    ...(globalThis.RetailData || require('./retail-data.js')),
    ...(globalThis.RetailApps || require('./retail-apps.js'))
  ]);
  const byName=new Map(), byKey=new Map(), regionalServices=new Set();
  const tuple=(...parts)=>JSON.stringify(parts);
  const key=r=>r.meterId?tuple(r.region,r.meterId):tuple(r.region,r.service,r.sku,r.unit);
  // Preserve exact input keys for editing. The transport can consolidate
  // only explicitly shared, identical API schedules for the same region.
  function requestKey(r) {
    const rule=!r.meterId && pricingRule(r);
    if (rule && rule.sku!==r.sku) return tuple(r.region,r.service,rule.sku,r.unit);
    return rule?.sharedVolume ? tuple(r.region,rule.sharedVolume,rule.apiService,
      rule.product,rule.productId,rule.apiSku,rule.meter,rule.apiUnit,rule.thresholds,rule.primaryProduct,rule.multiplier) : key(r);
  }
  const signature=r=>tuple(r.service,r.sku,r.unit);
  for(const rule of rules) {
    if (!catalog.profiles[rule.service] || byKey.has(signature(rule))) throw Error('Invalid or duplicate retail mapping '+signature(rule));
    byKey.set(signature(rule),rule);
    if (rule.regions) regionalServices.add(rule.service);
    if (!byName.has(rule.service)) byName.set(rule.service,[]);
    byName.get(rule.service).push(rule);
  }
  // Older plans include a quotation reminder in two first-unit SKUs.
  // Accept exactly those keys without listing duplicate offers or changing
  // row text, IDs, review decisions or the original price evidence.
  for (const [tier,limit] of [['Basic v2','10M'],['Standard v2','50M']]) {
    const sku=tier+' first unit only';
    const keyFor=label=>tuple('API Management',label,'gateway unit-hour');
    const rule=byKey.get(keyFor(sku));
    if (rule) byKey.set(keyFor(sku+' (quote requests above '+limit+'/month separately)'),rule);
  }
  function regional(rule,region) {
    return rule?.regions && Object.hasOwn(rule.regions,region)
      ? Object.freeze({...rule,...rule.regions[region]}) : rule;
  }
  const pricingRule=row=>regional(byKey.get(signature(row)),row.region);
  function options(service,region) {
    const offers=byName.get(service)||[];
    return region && regionalServices.has(service)?offers.map(rule=>regional(rule,region)):offers;
  }
  const linux=row=>Object.hasOwn(compute.linux,row.service) && compute.linux[row.service]===row.unit;
  // Keep the OS-qualified SKU in each request and its saved evidence.
  // Only the underlying Microsoft VM query and response use the bare ARM size.
  const desktopNote="Windows 10 and 11 Azure session hosts use Linux compute rates. Check access rights and external fees separately. Use a quote for Windows Server or Azure Local.";
  function desktopSize(sku) {
    return /^(?:(Windows (?:10|11)) )?(Standard_[A-Za-z0-9_]+)$/.exec(sku);
  }
  function vmSize({service,sku}) {
    if (typeof sku!=='string') throw Error('Enter an ARM VM size.');
    if (service!=='Virtual Desktop') return sku;
    const host=desktopSize(sku);
    if (!host?.[1]) throw Error('Specify the host OS and size, e.g. Windows 11 Standard_D2s_v5 or Windows 10 Standard_D2s_v5. Use a quote for other hosts.');
    return host[2];
  }
  // Pricing decisions for starting units that have no curated lookup.
  // Keep the reason visible beside the SKU, including when a different
  // charge for this service does have a retail match.
  const quoteNotes=Object.freeze({
    __proto__:null,
    "Azure Migrate":"Confirm which replication days exceed each machine’s included period. Use the applicable migration offer.",
    "Power BI Pro":"Check bundled seats and the subscription term. Use a monthly equivalent for each paid user.",
    "Entra ID":"Check the license commitment and bundled user rights. Count paid seats once.",
    "Entra Workload ID":"Check premium feature use, identity eligibility and tenant licensing terms.",
  });
  function quoteAdvice({service,unit,meterId,sku}) {
    if (!meterId && service==="NetApp Files" && unit==="GiB replicated") {
      return "Enter the per-GiB quote for the original destination and replication frequency. A GiB/hour API meter cannot verify the volume charge.";
    }
    if (!meterId && service==="Disk Snapshots" && unit==="source snapshot read transaction") {
      return "Use a verified source snapshot read quote. Divide an applicable 10,000-read rate by 10,000 once. Do not infer reads from transferred GB.";
    }
    if (!meterId && service==="Bandwidth" && unit==="GB inter-region outbound" &&
        sku!=="Different region within the same continent") {
      return "Confirm the source region and a destination on the same continent, or use a verified route quote. Keep Internet and peering charges separate.";
    }
    if (!meterId && service==="Table Storage") {
      if (unit==="GB-month" && sku==="Account Encrypted RA-GRS") return "The API and public pricing table disagree on account-key RA-GRS storage. Use a verified quote.";
      if (unit==="10K transactions" && /RA-GZRS (batch )?write$/.test(sku)) return "The API lacks a named RA-GZRS write meter in checked regions. Use a verified quote.";
    }
    if (!meterId && service==="PostgreSQL Flexible Server" && unit==="GiB-month of backup") {
      return "An existing GiB reading needs a verified GiB quote. The live LRS offer uses billed GB-months. Verify the unit before changing the reading.";
    }
    if (!meterId && service==="VPN Gateway" && ["S2S tunnel-hour","P2S connection-hour"].includes(unit) &&
        ["VpnGw4AZ","VpnGw5AZ"].includes(sku)) {
      return "Use a verified "+sku+" quote for excess connection-hours. The public connection records for the non-AZ sizes cannot establish this price.";
    }
    if (meterId || !quoteNotes[service] || unit!==catalog.profiles[service].unit) return "";
    return "For "+unit+", use a verified USD quote or an exact meter ID. "+quoteNotes[service];
  }
  const requestsKind='azure-retail-requests-v1', resultsKind='azure-retail-results-v1';
  function validateRegion(region) {
    (globalThis.PlanRegions || require('./plan-regions.js')).requireCommercial(region);
    if (typeof region!=='string' || (region!=='Global' && (!/^[a-z][a-z0-9]{1,31}$/.test(region) || region==='global'))) {
      throw Error('Enter the exact ARM region. Use Global only for a global offer.');
    }
  }
  // Requests contain only the public lookup dimensions. The local program
  // reconstructs the HTTPS URL from these fields, never a supplied URL.
  function request(row) {
    const {region,service,sku,unit,meterId}=row;
    if (service?.toLowerCase()==="confirm meter") throw Error("Confirm the billing meter and service before looking up a price.");
    if (meterId) {
      validateRegion(region);
      if(!unit || !sku) throw Error('Enter the exact retail SKU name and billing unit for this meter ID.');
      return {region,meterId:model.meterId(meterId)};
    }
    const rule=pricingRule(row);
    if (!rule && !linux(row)) {
      if (service==='DNS' && unit==='zone-month') throw Error('Choose Public or Private zones for a full month in Nonregional. Use a verified daily quote for partial months.');
      if (service==='DNS' && unit==='million queries') throw Error('Choose Public queries for a public zone. Private queries need a quote because the retail response lacks a published band.');
      const advice=quoteAdvice(row);
      if (advice) throw Error(advice);
      if (!options(service).length) throw Error('Use a quote or an exact meter ID.');
      throw Error('Choose a supported SKU and unit, or use a quote.');
    }
    if (rule?.global===true && region!=='Global') throw Error('This offer requires the explicit Global billing region.');
    if (rule?.zone) {
      if (rule.zones ? !rule.zones.includes(region) : region!==rule.zone) {
        throw Error('Confirm the billing zone. This offer requires '+(rule.zones?.join(', ') || rule.zone)+'.');
      }
    } else validateRegion(region);
    // A primary price can exist in a preview location or disagree with
    // Microsoft's public table. Require an independently checked location
    // for the guides that record these exceptions.
    if (rule?.allowedRegions && !rule.allowedRegions.includes(region)) {
      if (service==='Confidential Ledger') throw Error('No verified ledger pricing for this region. Check availability and use an authorized quote.');
      throw Error('No verified public price for this source region. Use a verified quote for the route.');
    }
    if (rule?.blockedRegions && !(region==='Global' && rule.global==='also')) {
      const loc=(globalThis.PlanRegions || require('./plan-regions.js')).find(region);
      if (!loc || loc.code!==region || rule.blockedRegions.includes(region)) {
        throw Error('No verified public price for this offer in that region. Check availability and use a verified quote.');
      }
    }
    if (linux(row)) {
      catalog.query(region,vmSize(row));
    }
    else if (!rule.global && region==='Global') throw Error('Use the exact ARM region for this regional price.');
    return {region,service,sku,unit};
  }
  function url(req) {
    if (req?.meterId || !byKey.get(signature(req||{}))?.zone) validateRegion(req?.region);
    // Some primary DNS meters use an explicitly empty API region.
    // Only the curated Nonregional label can request that exact value.
    const fields={armRegionName:req.region==='Nonregional'?'':req.region,priceType:'Consumption'};
    let regionalPair=false, partner='Global', sharedSku, primaryProduct;
    if (req.meterId) fields.meterId=model.meterId(req.meterId);
    else {
      const target=request(req);
      if (linux(target)) return catalog.query(target.region,vmSize(target));
      const rule=pricingRule(target);
      // The request and inventory retain the source ARM location even
      // when Microsoft publishes the transfer price by billing zone.
      if (rule.billingZone) fields.armRegionName=rule.billingZone;
      regionalPair=rule.regionalPair===true;
      partner=rule.pairRegion||partner;
      sharedSku=rule.sharedSku;
      primaryProduct=rule.primaryProduct;
      Object.assign(fields,{serviceName:rule.apiService,productName:rule.product,skuName:rule.apiSku,meterName:rule.meter});
      if (rule.apiService==="Virtual Machines" && rule.armSkuName) fields.armSkuName=rule.armSkuName;
    }
    const out=new URL('https://prices.azure.com/api/retail/prices');
    out.searchParams.set('api-version','2023-01-01-preview');
    out.searchParams.set('currencyCode',"'USD'");
    if (!regionalPair && !primaryProduct) out.searchParams.set('meterRegion',"'primary'");
    out.searchParams.set('$filter',Object.entries(fields).map(([k,v])=>{
      const clause=`${k} eq '${v.replaceAll("'","''")}'`;
      if (primaryProduct && k==='productName') return "("+clause+" or productName eq '"+primaryProduct.name.replaceAll("'","''")+"')";
      if (sharedSku && k==='armRegionName') return "("+clause+" or armRegionName eq 'Global')";
      if (sharedSku && k==='skuName') {
        return "(("+clause+" and armRegionName eq '"+req.region+"') or (skuName eq '"+sharedSku+"' and isPrimaryMeterRegion eq true))";
      }
      return regionalPair && k==='armRegionName' && partner!==req.region?"("+clause+" or armRegionName eq '"+partner+"')":clause;
    }).join(' and '));
    return out.href;
  }
  // Consumption compute has different active/idle meters but one free
  // allocation per resource and subscription. A flat API price does not
  // determine eligibility or which state consumed the free seconds.
  // https://learn.microsoft.com/en-us/azure/container-apps/billing
  function containerLimit(rule) {
    if (rule?.service!=='Container Apps' || rule.apiSku!=='Standard') return;
    if (rule.unit==='vCPU-second' && /^Standard vCPU (Active|Idle) Usage$/.test(rule.meter)) return 180000;
    if (rule.unit==='GiB-second' && /^Standard Memory (Active|Idle) Usage$/.test(rule.meter)) return 360000;
  }
  function allowance(rule) {
    const limit=containerLimit(rule);
    if (limit) return 'This flat price has no automatic deduction. Share up to '+limit.toLocaleString('en-US')+
      ' '+rule.unit+' per eligible subscription per month across active and idle usage. Verify the split before entering included units.';
    if (!rule?.freeFirst) return '';
    const where=rule.publishedGrant?'Microsoft pricing guide':'Retail API';
    if (rule.maxUsage) return rule.usageNote;
    return where+' · First '+rule.thresholds[0].toLocaleString('en-US')+' '+rule.unit+
      ' free per month for '+rule.allowanceScope+'. Use gross usage and one group. Check eligibility.';
  }
  function checkScope(row) {
    const rule=!row.meterId && pricingRule(row);
    if (rule?.service==='Functions' && rule.apiSku==='Always Ready' && row.included) {
      throw Error('Flex Always Ready has no free grant. Set included units to zero.');
    }
    if (rule?.priceUnits===31 && ["user-day","job-day"].includes(row.unit) && (row.included || row.usage!=null && (!Number.isInteger(row.usage) || row.usage<1))) {
      throw Error("Enter whole paid user-days or job-days after entitlements. Leave included units at zero.");
    }
    if (rule?.service==="DNS Security Policy" && rule.unit==="1K listed domains-month" &&
        row.usage!=null && !Number.isInteger(row.usage)) {
      throw Error("Use complete groups of 1,000 listed domains held all month. Verify fractional groups and hourly proration with a quote.");
    }
    if (rule && model.shortGraphQuery(row)) {
      throw Error("Use at least 60 billed seconds per graph query. Apply the one-minute minimum to each query before combining durations.");
    }
    if (rule && model.netOnly(row) && row.included) throw Error("Enter only billed usage and leave included units at zero.");
    if (rule?.sharedSku && rule.service==="VPN Gateway" && row.included) throw Error("Enter excess connection-hours only. Leave included units at zero.");
    if (rule?.service==="Defender for Cloud" && row.included) {
      throw Error("Use billable Defender usage after any trial and allowances. Leave included units at zero.");
    }
    if (rule?.fullMonth && !model.fullMonth(row)) {
      if (rule.service==="Virtual Desktop") throw Error("Count each eligible external user once per calendar month. Enter one month each or combined usage equal to the user count.");
      if (rule.service==="Automation") throw Error("Use one full month for each registered non-Azure node. For hourly changes, use a verified quote.");
      if (rule.service==="Key Vault") throw Error("Use one complete period per active HSM key version and leave included units at zero.");
      if (rule.service!=="DNS") {
        throw Error('Use one full period per item or combined usage equal to the count. Leave included units at zero. For changing quantities use actual hours, days or a quote.');
      }
      throw Error('A full-month zone rate requires 1 month per zone or combined usage equal to the count. Use a verified daily quote for changing populations.');
    }
    if (rule?.thresholds && (!row.scope?.trim() || row.included)) {
      throw Error('Name the monthly pricing group and leave included units at zero for this graduated offer. '+allowance(rule));
    }
  }
  // A pricing group only consumes a grant if its entire schedule is active,
  // its members agree and there is positive gross usage. Check these inputs
  // on both project rows and calculated rows, without changing any prices.
  // A null clock is reserved for closed baselines, whose evidence does
  // not age with the active plan. It must still describe a valid period.
  function usesAllowance(members,rule,now) {
    const first=members[0], manual=first.source==='manual';
    if (first.rate!==0 || !first.bands || (!manual && (first.source!=='lookup' || !rule?.freeFirst || first.meterId))) return false;
    let schedule, units;
    try {
      schedule=model.tierText(first.bands);
      const bands=schedule.split(' | ').map(band=>band.split('=').map(Number));
      // A quote can include multiple initial zero-rate tiers. A wholly
      // free schedule has no finite grant that another group could repeat.
      units=bands.find(([,rate])=>rate>0)?.[0];
      if (!units) return false;
      if (manual) {
        if (first.matchedMeter!==undefined || first.primaryRegion!==undefined) return false;
        if (first.meterId) model.meterId(first.meterId);
      } else {
        request(first);
        model.meterId(first.matchedMeter);
        if (first.primaryRegion!==undefined && (!rule.regionalPair || first.primaryRegion!=='Global')) return false;
        if (bands.length!==rule.thresholds.length || bands.some(([start,rate],i)=>
          start!==rule.thresholds[i] || rate<=0)) return false;
      }
    } catch { return false; }
    let gross=0;
    for (const row of members) {
      const start=manual && row.checkedAt===undefined ? -Infinity : Date.parse(row.checkedAt);
      const end=model.expiry(row);
      if (row.scopeIssue || row.source!==first.source || row.rate!==0 || row.included!==0 || row.meterId!==first.meterId ||
          model.meterService(row)!==model.meterService(first) || row.sku!==first.sku || row.unit!==first.unit || row.region!==first.region ||
          row.matchedMeter!==first.matchedMeter || row.primaryRegion!==first.primaryRegion || row.bands!==first.bands ||
          row.quoteRef!==first.quoteRef || row.quoteUntil!==first.quoteUntil || row.previousRate!==undefined ||
          (manual ? row.validUntil!==undefined : row.quoteRef!==undefined || row.quoteUntil!==undefined) ||
          !(now===null ? start<end : start<=now && end>now) ||
          !Number.isInteger(row.quantity) || row.quantity<1 || !Number.isFinite(row.usage) || row.usage<0) return false;
      // Compare the volume cap in millionths, matching the planner's reading precision.
      gross+=Math.round(row.usage*1e6)*(row.usageBasis==='combined'?1:row.quantity);
      if (!manual && rule.maxUsage && gross>rule.maxUsage*1e6) return false;
    }
    return gross>0 && {units,schedule};
  }
  // Group names are local labels. Multiple groups might be legitimate
  // independent accounts, so report a review risk and never merge them.
  function allowanceRisks(rows,now=Date.now()) {
    const groups=new Map(), grants=new Map(), limits=new Map(), custom=new Map();
    for (const row of rows) {
      const scope=typeof row.scope==='string' && model.scopeKey(row);
      if (!scope) continue;
      if (!groups.has(scope)) groups.set(scope,[]);
      groups.get(scope).push(row);
    }
    function record(members,rule,grant) {
      const first=members[0];
      // Internet egress can draw on one allowance across routes and regions.
      // A quote can change the paid tiers without changing this entitlement.
      // Custom schedules are compared exactly before a separate check for
      // similarly sized grants on distinct, referenced quotes.
      const {sku,unit,meterId,region}=first, service=model.meterService(first);
      const known=!meterId && rule?.freeFirst && grant.units===rule.thresholds[0];
      const shared=known && service==='Bandwidth' && rule.meter==='Standard Data Transfer Out';
      // A subscription boundary cannot establish another billing-account,
      // organization or cross-subscription grant. Keep those in one review.
      const broad=/billing account|across subscriptions|organization|entire eligible/.test(rule?.allowanceScope||'');
      const boundary=broad ? first.month||'' : model.billingKey(first);
      const identify=value=>first.month || (!broad && first.subscription) ? tuple(boundary,value) : value;
      const key=identify(known ? tuple(service,shared?'*':sku,unit) : tuple(service,sku,unit,region,meterId,grant.schedule));
      const scopeLabel=known ? rule.allowanceScope : 'the quoted monthly billing scope';
      if (!grants.has(key)) grants.set(key,{key,service,meters:[],scopes:[],
        units:grant.units,unit,scopeLabel,rowIds:[]});
      const risk=grants.get(key);
      const meter=sku || meterId || unit;
      if (!risk.meters.includes(meter)) risk.meters.push(meter);
      if (first.scope) risk.scopes.push(first.scope.trim());
      else (risk.individualIds??=[]).push(first.id);
      for (const row of members) risk.rowIds.push(row.id);

      // One claim per group, or one per individual deduction. Track
      // partial claims against a documented grant even when their paid
      // rates differ. Do not infer an entitlement from a custom meter.
      if (meterId) return;
      if (!rule) {
        // Equal free amounts on distinct custom offers are a review signal
        // only. Never combine prices or assume that the contract is shared.
        if (first.source==='manual' && first.quoteRef) {
          const tag=tuple('custom',boundary,unit,grant.units);
          if (!custom.has(tag)) custom.set(tag,{keys:new Set(),meters:new Set(),unit,units:grant.units});
          const candidate=custom.get(tag);
          candidate.keys.add(key);
          candidate.meters.add(tuple(service,sku));
        }
        return;
      }
      const container=containerLimit(rule);
      const limit=container || (rule.freeFirst && rule.thresholds[0]);
      if (!limit || !Number.isFinite(grant.units)) return;
      const acrossSkus=!!container || service==='Bandwidth' && rule.meter==='Standard Data Transfer Out';
      const identity=identify(tuple(service,acrossSkus?'*':sku,unit));
      if (!limits.has(identity)) limits.set(identity,{service,unit,limit,keys:new Set(),claimed:0n,
        scopeLabel:container?'one Consumption subscription across active and idle usage':rule.allowanceScope});
      const entry=limits.get(identity);
      entry.keys.add(key);
      entry.claimed+=BigInt(Math.round(grant.units*1e6));
    }
    for (const members of groups.values()) {
      const rule=pricingRule(members[0]);
      const grant=usesAllowance(members,rule,now);
      if (grant) record(members,rule,grant);
    }
    // A positive flat rate with included units describes the same free
    // band as a zero first rate followed by the quoted price. Index both
    // representations together, without changing any of the inputs.
    for (const row of rows) {
      if (row.scope || row.bands || !(row.included>0 && row.rate>0 && row.quantity>0 && row.usage>0) ||
          (row.source!=='manual' && row.source!=='lookup')) continue;
      const start=row.source==='manual' && !row.checkedAt ? -Infinity : Date.parse(row.checkedAt);
      const end=model.expiry(row);
      if (!(now===null ? start<end : start<=now && now<end)) continue;
      const schedule=model.decimalText(row.included)+'='+model.decimalText(row.rate);
      record([row],pricingRule(row),{units:row.included,schedule});
    }
    // Keep an existing same-schedule decision intact. When several
    // schedules exceed the same grant, review the whole set once. This
    // never reallocates usage, pools distinct prices or changes a row.
    for (const [key,{keys,claimed,limit,service,unit,scopeLabel}] of limits) {
      if (keys.size<2 || claimed<=BigInt(Math.round(limit*1e6))) continue;
      const fraction=String(claimed%1000000n).padStart(6,'0').replace(/0+$/,'');
      const assigned=(claimed/1000000n).toLocaleString('en-US')+(fraction?'.'+fraction:'');
      const combined={key,service,unit,units:limit,scopeLabel,assigned,meters:[],scopes:[],rowIds:[]};
      for (const id of keys) {
        const part=grants.get(id);
        for (const name of part.meters) if (!combined.meters.includes(name)) combined.meters.push(name);
        combined.scopes.push(...part.scopes);
        combined.rowIds.push(...part.rowIds);
        if (part.individualIds) (combined.individualIds??=[]).push(...part.individualIds);
        grants.delete(id);
      }
      grants.set(key,combined);
    }
    for (const [key,{keys,meters,unit,units}] of custom) {
      if (keys.size<2 || meters.size<2) continue;
      const combined={key,service:'Custom quotes',unit,units,custom:true,scopes:[],rowIds:[],
        scopeLabel:'the quoted monthly billing scope',meters:[]};
      for(const id of keys) {
        const part=grants.get(id);
        combined.scopes.push(...part.scopes);
        combined.rowIds.push(...part.rowIds);
        if (part.individualIds) (combined.individualIds??=[]).push(...part.individualIds);
        grants.delete(id);
      }
      combined.meters=[...meters].slice(0,5).map(pair=>JSON.parse(pair).filter(Boolean).join(' · '));
      grants.set(key,combined);
    }
    const result=[...grants.values()].filter(risk=>risk.scopes.length+(risk.individualIds?.length||0)>1);
    if (result.length && rows.some(r=>r.month||r.subscription)) {
      const byId=new Map(rows.map(row=>[row.id,row]));
      for(const risk of result) {
        const members=risk.rowIds.map(id=>byId.get(id));
        risk.scopeKeys=[...new Set(members.filter(r=>r.scope).map(model.scopeKey))];
        if (new Set(members.map(model.billingKey)).size>1) risk.crossSubscription=true;
      }
    }
    return result;
  }
  function groups(rows) {
    const found=new Map(), unsupported=new Map();
    let priced=0;
    for (const row of rows) {
      if (row.rate!==null) {priced++;continue;}
      try {
        checkScope(row);
        const req=request(row), token=requestKey(req);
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
  // A repeated draft SKU can be resolved in one step, without converting
  // usage, replacing evidence or implicitly moving charges to another region.
  const canAssign=row=>row.rate===null && row.source==='missing' && !row.previousRate &&
    !row.scope && !row.meterId && !row.matchedMeter;
  function alternatives(row) {
    if (!canAssign(row) || !row.unit || !row.region || linux(row)) return [];
    const offers=options(row.service,row.region).filter(rule=>rule.unit===row.unit);
    const sku=pricingRule(row)?.sku;
    const existing=offers.find(rule=>rule.sku===sku);
    return offers.filter(rule=>{
      // An exact tiered SKU can still be missing its billing group.
      if (existing && (rule!==existing || !rule.thresholds)) return false;
      try { request({...row,sku:rule.sku}); return true; }
      catch { return false; }
    });
  }
  function assignOffer(rows,originals,sku,group='') {
    const first=originals[0];
    const rule=first && alternatives(first).find(option=>option.sku===sku);
    if (!rule) throw Error('Choose a compatible retail offer.');
    if (!rule.thresholds && group) throw Error('Use Bulk edit to group a flat price.');
    const scope=rule.thresholds?model.safeText(group,'Monthly pricing group',64):'';
    const meter=requestKey({...first,sku});
    const scopes=new Set(scope ? originals.map(r=>model.scopeKey({...r,scope})) : []);
    const ids=new Set(originals.map(row=>row.id));
    if (ids.size!==originals.length) throw Error('Duplicate selected row ID.');
    const seen=new Set();
    const updated=rows.map(row=>{
      if (seen.has(row.id)) throw Error('Duplicate planner row ID.');
      seen.add(row.id);
      if (!ids.delete(row.id)) {
        if (scope && scopes.has(model.scopeKey(row)) && requestKey(row)!==meter) {
          throw Error('This pricing group already contains a different meter or region. Choose a different name.');
        }
        return row;
      }
      if (!canAssign(row) || key(row)!==key(first)) throw Error('The plan changed. Review the rows again.');
      const next={...row,sku,...(scope?{scope}:{})};
      checkScope(next);
      request(next);
      return next;
    });
    if (ids.size) throw Error('The selected rows are no longer in this plan.');
    return updated;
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
      seen.set(requestKey(clean),clean);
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
  // Convert API packs and per-vCore compute to the selected offer exactly,
  // rejecting unrepresentable rates instead of rounding them to zero.
  function scale(rate,multiplier=1) {
    if (!Number.isFinite(rate) || rate<=0 || ![1,2,4,6,8,10,12,14,16,18,20,24,30,32,40,48,49,64,80,96,128,256,512,730,744,1000,1024,2048,3600,100000].includes(multiplier)) throw Error('Expected a positive retail price and a supported unit scale.');
    const [whole,fraction='']=model.decimalText(rate).split('.');
    const digits=BigInt(whole+fraction)*BigInt(multiplier);
    const units=10n**BigInt(fraction.length);
    if (digits*1000000000n%units || digits>1000000n*units) throw Error('Price is outside the supported nine-decimal precision or range.');
    return Number(digits*1000000000n/units)/1e9;
  }
  // The retail API assigns different SKU IDs to some regional copies.
  // Match the billing meter, product, named SKU and all price dimensions.
  const pairFields=['meterId','type','currencyCode','reservationTerm','tierMinimumUnits',
    'serviceFamily','armSkuName','serviceId','productId','retailPrice','unitPrice',
    'effectiveStartDate','effectiveEndDate',...dimensions];
  function validateItem(req,item,checkedAt,now=Date.now(),minimum=0,regionalItem) {
    url(req);
    const fetched=utc(checkedAt);
    if (fetched>now || now-fetched>=86400000) throw Error('Refresh the lookup. Results must be less than 24 hours old.');
    const paired=regionalItem!==undefined, rule=!req.meterId && pricingRule(req);
    const shared=paired && rule?.sharedSku;
    const alias=paired && rule?.primaryProduct;
    // Some GPv2 operations share a primary with the Blob Storage product in
    // the same location. Pin both product identities and every other field.
    if (alias) {
      if (regionalItem?.armRegionName!==req.region || regionalItem.isPrimaryMeterRegion!==false ||
          regionalItem.productName!==rule.product || regionalItem.productId!==rule.productId ||
          pairFields.some(k=>k!=='productName' && k!=='productId' && regionalItem[k]!==item?.[k])) {
        throw Error('The requested product must match the shared primary meter, price, region and validity period.');
      }
      return primaryPrice(req,item,req.region,checkedAt,fetched,now,minimum,undefined,alias);
    }
    if (paired && (!rule?.regionalPair ||
        regionalItem?.armRegionName!==req.region || regionalItem.isPrimaryMeterRegion!==false ||
        (shared && regionalItem.skuName!==rule.apiSku) ||
        pairFields.some(k=>!(shared && k==='skuName') && regionalItem[k]!==item?.[k]))) {
      throw Error('The regional record must match the Global or designated primary meter, price and validity period.');
    }
    const partner=rule?.pairRegion||'Global';
    const region=paired?(shared && item?.armRegionName===req.region?req.region:partner):req.region==='Nonregional'?'':rule?.billingZone||req.region;
    if (paired && region===req.region && !shared) throw Error('The primary location cannot be paired with itself.');
    const quote=primaryPrice(req,item,region,checkedAt,fetched,now,minimum,shared);
    if (paired && region!==req.region) quote.primaryRegion=region;
    return quote;
  }
  function primaryPrice(req,item,region,checkedAt,fetched,now,minimum,shared,alias) {
    if (!item || item.armRegionName!==region || item.type!=='Consumption' ||
        item.currencyCode!=='USD' || item.isPrimaryMeterRegion!==true || item.reservationTerm!=null ||
        item.tierMinimumUnits!==minimum || item.retailPrice!==item.unitPrice ||
        dimensions.some(k=>typeof item[k]!=='string' || !item[k].trim() || item[k].length>256)) {
      throw Error('Expected a primary USD consumption meter with the exact region, price and tier.');
    }
    if (['serviceFamily','armSkuName','serviceId','productId'].some(k=>item[k]!==undefined &&
        (typeof item[k]!=='string' || item[k].length>256))) throw Error('Unexpected price dimensions.');
    const matchedMeter=model.meterId(item.meterId);
    if (utc(item.effectiveStartDate)>fetched || (item.effectiveEndDate!==undefined && utc(item.effectiveEndDate)<=now)) {
      throw Error('The offer is inactive. Refresh the lookup.');
    }
    const rule=pricingRule(req);
    if (req.meterId) {
      if (matchedMeter!==req.meterId) throw Error('The returned meter ID does not match.');
    } else if (linux(req)) {
      // Use the same positive Linux PAYG match as the individual VM editor.
      catalog.readQuote(JSON.stringify(envelope(item)),req.region,vmSize(req),fetched);
    } else if(rule.service==="Machine Learning" && item.serviceFamily!=="Compute" ||
      item.serviceName!==rule.apiService || item.productName!==(alias?.name || rule.product) ||
      item.skuName!==(shared || rule.apiSku) || item.meterName!==rule.meter || item.unitOfMeasure!==rule.apiUnit ||
      (rule.productId && (alias?.id || rule.productId)!==item.productId) || (rule.armSkuName && rule.armSkuName!==item.armSkuName)) {
      throw Error('Product, SKU, meter or billing unit differs from the requested offer.');
    }
    // The explicitly free measurement offer still requires both matching
    // retail prices and its exact product, SKU, unit and primary region.
    // Meter-ID requests can never opt in to this exception.
    const freeMeter=!req.meterId && rule?.freeMeter===true;
    if (freeMeter && item.retailPrice!==0) throw Error('The published free meter has changed. Verify the new charge.');
    const zero=minimum===0 && (freeMeter || rule?.freeFirst && !rule.publishedGrant);
    if (zero && item.retailPrice!==0) throw Error('Expected a free first tier. Check the scope and offer.');
    const quote={rate:zero?0:scale(item.retailPrice,rule?.multiplier),source:'lookup',checkedAt,matchedMeter};
    if (rule?.priceUnits) quote.priceUnits=rule.priceUnits;
    if (item.effectiveEndDate) quote.validUntil=item.effectiveEndDate;
    return quote;
  }
  // Never infer graduation just from the number of API rows. Only paired
  // schedules with reviewed units and exact breakpoints are eligible.
  // An API may start billing at zero on usage already net of a documented
  // allowance. Keep the API breakpoints distinct from gross planner units.
  function apiStarts(rule) {
    if (!rule?.thresholds) return [];
    return rule.publishedGrant ? rule.thresholds.slice(1).map(n=>n-rule.thresholds[0]) : rule.thresholds;
  }
  function validateSchedule(req,item,tiers,checkedAt,now,regionalItem,regionalTiers) {
    const rule = req.meterId ? null : pricingRule(req);
    const thresholds = rule?.thresholds;
    const first = validateItem(req,item,checkedAt,now,0,regionalItem);
    const starts=apiStarts(rule);
    if (regionalItem && starts.length) {
      if (!Array.isArray(regionalTiers) || regionalTiers.length!==starts.length) {
        throw Error('Incomplete or unexpected regional price tiers.');
      }
    } else if (regionalTiers!==undefined) throw Error('Unexpected regional tiers.');
    if (!thresholds) {
      if (tiers !== undefined) throw Error('Unexpected additional bands on a flat meter.');
      return first;
    }
    if (!starts.length && tiers!==undefined) throw Error('The offer now has tiers. Recheck the published allowance.');
    if (starts.length && (!Array.isArray(tiers) || tiers.length !== starts.length)) throw Error('Incomplete or unexpected price tiers.');
    const bands=(tiers||[]).map((next,i) => {
      // A million operations is ten API packs of 100K. Convert both the
      // price AND the threshold. The planning schedule stays in row units.
      const minimum=starts[i]*(rule.multiplier||1);
      const quote=validateItem(req,next,checkedAt,now,minimum,regionalTiers?.[i]);
      if (quote.primaryRegion!==first.primaryRegion) throw Error('All tiers must confirm the same billing region.');
      if (quote.matchedMeter!==first.matchedMeter || next.effectiveStartDate!==item.effectiveStartDate ||
          quote.validUntil!==first.validUntil) throw Error('Price tiers have different meter IDs or validity periods.');
      return thresholds[i+(rule.publishedGrant?1:0)]+'='+model.decimalText(quote.rate);
    });
    if (rule.publishedGrant) {
      bands.unshift(thresholds[0]+'='+model.decimalText(first.rate));
      first.rate=0;
    }
    first.bands=model.tierText(bands.join(' | '));
    return first;
  }
  function envelope(item) {
    return {Items:[item],Count:1,NextPageLink:null,BillingCurrency:'USD',CustomerEntityType:'Retail',CustomerEntityId:'Default'};
  }
  function select(req,page,checkedAt,now=Date.now()) {
    if (page?.BillingCurrency!=='USD' || page.CustomerEntityType!=='Retail' || page.CustomerEntityId!=='Default' ||
        page.NextPageLink!==null || !Array.isArray(page.Items) || page.Items.length!==page.Count) {
      throw Error('Use one complete page of public USD retail prices.');
    }
    let item, tiers, regionalItem, regionalTiers;
    const schedule=!req.meterId && pricingRule(req);
    // Even a primary-only SQL query can return a nonprimary copy of the
    // same meter. Only the primary is billable. Do not discard conflicting
    // dimensions, another ID, a missing flag or an unpaired price tier.
    // These exact offers can have a separate monthly Service Bus or
    // per-second Container Instances record under the same meter name.
    // The API has no documented unit filter. Require distinct meter IDs.
    const records=schedule?.siblingUnit ? page.Items.filter(row=>{
      if (row?.unitOfMeasure!==schedule.siblingUnit) return true;
      const id=model.meterId(row.meterId);
      if (!id || row.type!=='Consumption' || row.currencyCode!=='USD' ||
          (row.armRegionName!==req.region && !(schedule.regionalPair && row.armRegionName==='Global')) ||
          row.serviceName!==schedule.apiService || row.productName!==schedule.product ||
          row.skuName!==schedule.apiSku || row.meterName!==schedule.meter ||
          page.Items.some(other=>other?.unitOfMeasure===schedule.apiUnit && model.meterId(other.meterId)===id)) {
        throw Error('Conflicting billing units for this meter.');
      }
      return false;
    }) : page.Items;
    let candidates=records.filter(row=>row?.isPrimaryMeterRegion!==false);
    if (schedule?.primaryProduct) {
      const local=records.filter(r=>r?.productName===schedule.product);
      const primary=records.filter(r=>r?.productName===schedule.primaryProduct.name);
      const count=1+apiStarts(schedule).length;
      if (local.length!==count || local.length+primary.length!==records.length ||
          primary.length && primary.length!==count) {
        throw Error('Expected a complete requested product and a single matching primary schedule.');
      }
      if (primary.length) {
        local.sort((a,b)=>a.tierMinimumUnits-b.tierMinimumUnits);
        regionalItem=local[0];
        if (count>1) regionalTiers=local.slice(1);
        candidates=primary;
      } else candidates=local;
    } else if (schedule?.sharedSku && records.some(r=>r?.skuName===schedule.sharedSku)) {
      // The AZ connection record points to a shared primary meter. Some
      // regions also return an unrelated Global primary. Check it before
      // accepting the single primary for the selected gateway's ID.
      const local=records.filter(r=>r?.skuName===schedule.apiSku);
      const primaries=records.filter(r=>r?.skuName===schedule.sharedSku);
      if (local.length!==1 || records.length!==primaries.length+1 ||
          new Set(primaries.map(r=>r.armRegionName)).size!==primaries.length) {
        throw Error('Expected one selected SKU record and distinct primary regions.');
      }
      regionalItem=local[0];
      for (const p of primaries) {
        if (![req.region,'Global'].includes(p.armRegionName)) throw Error('Unexpected shared meter region.');
        primaryPrice(req,p,p.armRegionName,checkedAt,utc(checkedAt),now,0,schedule.sharedSku);
      }
      candidates=primaries.filter(p=>model.meterId(p.meterId)===model.meterId(regionalItem.meterId));
      if (candidates.length!==1 || primaries.some(p=>p.armRegionName===req.region && p!==candidates[0])) {
        throw Error('Expected one matching shared primary meter.');
      }
    } else if (schedule?.regionalPair) {
      const partner=schedule.pairRegion||'Global';
      const local=records.filter(row=>row?.armRegionName===req.region);
      const global=partner===req.region ? [] : records.filter(row=>row?.armRegionName===partner);
      const starts=[0,...apiStarts(schedule)];
      if (local.length!==starts.length || (global.length && global.length!==starts.length) ||
          local.length+global.length!==records.length) {
        throw Error('Expected one complete schedule for the requested region and at most one Global primary schedule.');
      }
      const ascending=(a,b)=>a.tierMinimumUnits-b.tierMinimumUnits;
      local.sort(ascending);
      global.sort(ascending);
      if (local[0].isPrimaryMeterRegion===false) {
        if (!global.length) throw Error('Missing '+partner+' primary for the regional billing record.');
        regionalItem=local[0];
        if (starts.length>1) regionalTiers=local.slice(1);
        candidates=global;
      } else {
        // A distinct Global price can coexist with a direct regional one.
        // Check its identity before discarding the entire unused schedule.
        for (const [i,other] of global.entries()) {
          const price=primaryPrice(req,other,partner,checkedAt,utc(checkedAt),now,starts[i]);
          if (price.matchedMeter===model.meterId(local[0].meterId) ||
              price.matchedMeter!==model.meterId(global[0].meterId) ||
              other.effectiveStartDate!==global[0].effectiveStartDate ||
              other.effectiveEndDate!==global[0].effectiveEndDate) {
            throw Error('Conflicting primary regions, tiers or dates for one meter.');
          }
        }
        candidates=local;
      }
    } else if (!linux(req) && candidates.length!==records.length) {
      // The SQL primary can supersede a differently priced secondary.
      // Storage copies must also agree on price, product IDs and dates.
      const same=schedule?.apiService==='Storage' ? ['armRegionName',...pairFields] :
        ['meterId','armRegionName','armSkuName','type','currencyCode','reservationTerm',
        'tierMinimumUnits',...dimensions];
      for (const row of records) {
        if (row?.isPrimaryMeterRegion===false && !candidates.some(primary=>
          primary?.isPrimaryMeterRegion===true && same.every(key=>row[key]===primary[key]))) {
          throw Error('Nonprimary record has no matching primary meter and tier.');
        }
      }
    }
    if (apiStarts(schedule).length) {
      [item,...tiers]=candidates.sort((a,b)=>a.tierMinimumUnits-b.tierMinimumUnits);
    } else if(linux(req)) {
      catalog.readQuote(JSON.stringify(page),req.region,vmSize(req),utc(checkedAt));
      // The page has exactly one conforming VM and may also contain Spot,
      // low-priority and Windows prices.
      item=page.Items.find(candidate=>{
        try {validateItem(req,candidate,checkedAt,now);return true;} catch {return false;}
      });
    } else {
      if (candidates.length!==1) throw Error('No single flat rate. Check availability, tiers and multiple offers.');
      [item]=candidates;
    }
    validateSchedule(req,item,tiers,checkedAt,now,regionalItem,regionalTiers);
    // Only retain the matching offer's validation fields, never the raw response.
    const keys=[...dimensions,'armRegionName','type','currencyCode','isPrimaryMeterRegion','tierMinimumUnits',
      'retailPrice','unitPrice','meterId','effectiveStartDate','effectiveEndDate','serviceFamily','armSkuName'];
    if (regionalItem) keys.push('serviceId','productId');
    else if (schedule?.productId) keys.push('productId');
    const retain=m=>Object.fromEntries(keys.filter(k=>m[k]!==undefined).map(k=>[k,m[k]]));
    const result={request:req,checkedAt,item:retain(item)};
    if(regionalItem) result.regionalItem=retain(regionalItem);
    if(regionalTiers) result.regionalTiers=regionalTiers.map(retain);
    if(tiers) result.tiers=tiers.map(retain);
    return result;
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
    checkScope(row);
    const req=request(row);
    if (linux(req) && page?.schema===1) return catalog.readQuote(text,req.region,vmSize(req),now);
    const checkedAt=new Date(now).toISOString();
    const {item,tiers,regionalItem,regionalTiers}=select(req,page,checkedAt,now);
    verifyRow(row,item);
    return validateSchedule(req,item,tiers,checkedAt,now,regionalItem,regionalTiers);
  }
  function preview(rows,results,now=Date.now()) {
    if(results?.kind!==resultsKind || !Array.isArray(results.results) || !results.results.length ||
       results.results.length>10000) throw Error('Choose the result file from the local retail helper.');
    const {ready,priced,unsupported}=groups(rows);
    const lookup=new Map(ready.map(group=>[requestKey(group.req),group]));
    const seen=new Set(), matched=[], failures=[];
    for(const entry of results.results) {
      const req=entry?.request;
      if(!req) throw Error('Missing price request.');
      const token=requestKey(req);
      if(seen.has(token)) throw Error('Duplicate retail result. Use one result per request.');
      seen.add(token);
      const group=lookup.get(token);
      if (!group) throw Error('A returned request has no matching unpriced row in this plan. Download a fresh request file.');
      try {
        if (entry.error) throw Error(String(entry.error).slice(0,240));
        const quote=validateSchedule(group.req,entry.item,entry.tiers,entry.checkedAt,now,entry.regionalItem,entry.regionalTiers);
        for(const row of group.rows) verifyRow(row,entry.item);
        matched.push({...group,quote,item:entry.item,tiers:entry.tiers,regionalItem:entry.regionalItem,regionalTiers:entry.regionalTiers});
      } catch(err) { failures.push({...group,reason:err.message}); }
    }
    for(const group of ready) if(!seen.has(requestKey(group.req))) failures.push({...group,reason:'No result returned.'});
    return {matched,failures,unsupported,priced};
  }
  function apply(rows,selected,now=Date.now()) {
    const byId=new Map(rows.map(row=>[row.id,row]));
    if (byId.size!==rows.length) throw Error('Duplicate planner row ID.');
    const changed=new Set();
    for(const group of selected) {
      const quote=validateSchedule(group.req,group.item,group.tiers,group.quote.checkedAt,now,group.regionalItem,group.regionalTiers);
      for(const original of group.rows) {
        const row=byId.get(original.id);
        if (!row || row.rate!==null || row.scope!==original.scope || model.billingKey(row)!==model.billingKey(original) || changed.has(row.id) || key(row)!==key(original) || requestKey(request(row))!==requestKey(group.req)) {
          throw Error('The plan changed or a row was selected twice. Review the lookup again.');
        }
        checkScope(row);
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
  globalThis.PlanRetail=Object.freeze({rules,linuxUnits:compute.linux,linux,desktopNote,desktopSize,options,pricingRule,request,url,groups,makeRequests,
    alternatives,assignOffer,canAssign,quoteAdvice,allowance,allowanceRisks,checkRequests,checkScope,select,preview,apply,read,scale,resultsKind});
  if(typeof module!=='undefined' && module.exports) module.exports=globalThis.PlanRetail;
})();
