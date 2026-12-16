// Local Azure resource recognition and editable input sheets. No price data.
(()=>{
  'use strict';
  const catalog = globalThis.AzureNames || require('./azure-names.js');
  const {services, profiles, match} = globalThis.PlanServices || require('./plan-services.js');
  const importer = globalThis.PlanImport || require('./plan-import.js');
  const files = globalThis.PlanFiles || require('./plan-files.js');
  const model = globalThis.PlanModel || require('./plan-model.js');
  const locations = globalThis.PlanRegions || require('./plan-regions.js');
  const reviewApi = globalThis.PlanReview || require('./plan-review.js');
  const countChecks = globalThis.PlanCountChecks;
  const key = value => value.trim().toLowerCase().replace(/\s+/g,' ');
  const types = new Map(), labels = new Map();
  const products = new Map(catalog.services.map(name=>[key(name),name]));
  for (const [type, singular, plural, families] of catalog.types) {
    if (!types.has(key(type))) types.set(key(type),{type,singular,plural,families,aliases:[]});
    for (const label of [type,singular,plural]) {
      if (!label) continue;
      if (!labels.has(key(label))) labels.set(key(label),new Set());
      labels.get(key(label)).add(types.get(key(type)));
    }
  }
  // A family in the FinOps index isn't a billing meter. In particular a disk
  // can belong to the VM family without being billed in VM hours.
  for (const [alias, label] of Object.entries({
    vnet:'virtual network',nic:'network interface',nsg:'network security group'
  })) {
    const matches=labels.get(label);
    for (const suffix of ['','s']) {
      labels.set(alias+suffix,matches);
      for (const entry of matches) entry.aliases.push(alias+suffix);
    }
  }

  function identify(label) {
    const normalized = key(label);
    const entries = [...(labels.get(normalized) || [])];
    const families = new Set(entries.flatMap(item=>item.families));
    if (products.has(normalized)) families.add(products.get(normalized));
    // Use only exact, curated aliases for a unit. Display names that refer
    // to one resource type can use that type's own curated alias.
    const direct = match(label);
    const specific = entries.length===1 ? match(entries[0].type) : undefined;
    const storage = direct==='Blob Storage' && !/blob/i.test(label);
    const guide = storage ? undefined : direct || specific;
    const suggestions = storage ? ['Blob Storage','Azure Files','Queue Storage','Table Storage','Data Lake Storage'] :
      [...new Set([...families].map(match).filter(Boolean))];
    if (normalized==='sql') suggestions.push('SQL Database','SQL Managed Instance','SQL Elastic Pool');
    return {
      type:entries.map(item=>item.type).join(', '),
      candidates:storage ? suggestions.join(', ') : [...families].join(', '),
      indexed:!!entries.length || products.has(normalized),
      ambiguous:storage || normalized==='sql' || (!guide && (entries.length>1 || families.size>1)),
      guide, suggestions
    };
  }

  const compact=value=>key(value).replace(/[ ._/-]/g,'');
  const directory=[];
  function index(value,title,note,terms) {
    directory.push({value,title,note,words:[...new Set([value,title,...terms].map(compact).filter(Boolean))]});
  }
  for(const profile of Object.values(profiles)) {
    index(profile.name,profile.name,'Guide · '+profile.unit,
      profile.aliases.filter(alias=>!identify(alias).ambiguous));
  }
  for(const name of products.values()) {
    if (!match(name) || identify(name).ambiguous) index(name,name,'Service · confirm meter',[]);
  }
  for(const {type,singular,plural,families,aliases} of types.values()) {
    index(type,singular||type,singular?type:'Resource type · confirm meter',[plural,...families,...aliases]);
  }
  function search(query) {
    const full=key(query);
    const words=full.split(' ').map(compact).filter(Boolean);
    if (words.length>1 && words[0]==='azure') words.shift();
    if (!words.length) return [];
    const exact=words.join('');
    const groups=[[],[],[],[]];
    for (const item of directory) {
      const {value,title,note,words:terms}=item;
      if (!words.every(w=>terms.some(term=>term.includes(w)))) continue;
      const rank=key(value)===full || terms[0]===exact?0:terms.includes(exact)?1:terms[0].startsWith(exact)?2:3;
      groups[rank].push({value,title,note});
    }
    return groups.flat();
  }

  function prepare(text) {
    const draft = importer.roughList(text,true);
    for (const [i,m] of draft.matches.entries()) {
      const row=draft.rows[i];
      row.region=locations.canonical(row.region);
      const info=identify(m.label);
      Object.assign(m,info);
      m.unresolved=!info.guide && !m.suppliedUnit;
      if (info.guide) {
        row.service=info.guide;
        row.unit=m.suppliedUnit || services[info.guide][0];
      } else {
        // Keep exactly what the user called an unknown or multi-service
        // resource. Never leave a broad alias's original inferred unit here.
        row.service=m.label.length<=64?m.label:'Custom meter';
        row.unit=m.suppliedUnit || 'unit';
      }
      row.name=m.label.length<=64?`${m.label} ${m.number}`:m.label;
    }
    return draft;
  }

  function resolve(draft,i,choice,region="") {
    const base=draft.rows[i], m=draft.matches[i];
    const row=choice ? importer.resolveMatch(base,choice) : {...base};
    // Preserve a product without a guide as its own custom label when it fits.
    if (choice==='Custom meter' && !m.guide) row.service=base.service;
    if (m.suppliedUnit) row.unit=m.suppliedUnit;
    if (region && !row.region && !locations.fixedLocation(row)) row.region=region;
    // An offer chosen in this dialog belongs only to its original billing
    // dimensions. A new service or default location needs a new decision.
    const offered=!!m.offer && m.offer.key===offerKey(row);
    if (offered) row.sku=m.offer.sku;
    const standard=Object.hasOwn(services,row.service) &&
      (row.unit===services[row.service][0] || !!reviewApi.alternative(row));
    const check=standard && Object.hasOwn(countChecks,row.service) ? countChecks[row.service] : '';
    const needsUnit=!m.suppliedUnit && row.unit==='unit';
    if (needsUnit) row.unit='';
    if (check && row.quantity!==null) {
      const name=`${row.quantity} × ${m.label} · line ${m.number}`;
      if (name.length<=128) row.name=name;
      row.quantity=null;
    }
    if (m.reading && row.usage===null && row.quantity && m.reading.service===row.service && m.reading.unit===row.unit) {
      row.usage=m.reading.usage;
      if (m.reading.usageBasis==="combined") row.usageBasis="combined";
    }
    return {row,check,standard,needsUnit,offered};
  }

  function offerKey(row) {
    if (row.sku || row.meterId || !row.region || !row.unit || row.rate!==null) return null;
    return JSON.stringify([row.service,row.unit,row.region,row.scope||""]);
  }
  function listOffers(row) {
    if (!offerKey(row)) return [];
    const retail=globalThis.PlanRetail || require('./plan-retail.js');
    return retail.options(row.service,row.region).filter(rule=>{
      if (rule.unit!==row.unit) return false;
      try { retail.request({...row,sku:rule.sku}); return true; }
      catch { return false; }
    });
  }
  // Offer selection preserves the existing usage unit and reading. Even
  // when one offer matches, leave pricing groups and rates for review.
  function offerTargets(draft,choices,region,index) {
    const eligible=i=>{
      const match=draft.matches[i], choice=choices.get(match.number);
      if (match.unresolved && !choice) return null;
      return offerKey(resolve(draft,i,choice?.service,region).row);
    };
    const key=eligible(index);
    if (!key) return [];
    const lines=[];
    for(let i=0;i<draft.rows.length;i++) if (eligible(i)===key) lines.push(i);
    return lines;
  }
  function chooseOffer(draft,choices,region,index,sku,all=false) {
    const match=draft.matches[index];
    const {row}=resolve(draft,index,choices.get(match.number)?.service,region);
    const key=offerKey(row);
    if (!key || (match.unresolved && !choices.has(match.number)) ||
        !listOffers(row).some(rule=>rule.sku===sku)) throw Error("Review this line and choose a compatible SKU.");
    const targets=all ? offerTargets(draft,choices,region,index) : [index];
    // Share only this decision across the chosen lines. A later selection
    // of the same SKU is independent when undoing a batch.
    const offer=Object.freeze({key,sku});
    for (const i of targets) draft.matches[i].offer=offer;
    return targets.length;
  }

  // A reading always belongs to the service and unit that the user saw.
  // Price dimensions restrict a batch, while later pricing leaves usage intact.
  function usageTargets(draft,choices,region,index) {
    function identity(i) {
      const m=draft.matches[i], choice=choices.get(m.number);
      if (m.unresolved && !choice) return null;
      const {row}=resolve(draft,i,choice?.service,region);
      if (!Number.isInteger(row.quantity) || row.quantity<=0 || !row.unit || row.usage!==null) return null;
      return JSON.stringify([row.service,row.unit,row.region,row.sku,row.meterId,row.scope]);
    }
    const wanted=identity(index);
    if (!wanted) return [];
    const lines=[];
    for (let i=0;i<draft.rows.length;i++) if (identity(i)===wanted) lines.push(i);
    return lines;
  }

  function usageTotal(text,basis,count,quantity) {
    if (!["each","combined"].includes(basis)) throw Error("Choose how to count this reading.");
    if (typeof text!=="string" || !model.numericSyntax("usage",text) || Number(text)>1_000_000_000) {
      throw Error("Enter 0 to 1,000,000,000 with up to six decimal places.");
    }
    if (![count,quantity].every(n=>Number.isSafeInteger(n) && n>0)) {
      throw Error("Confirm a positive whole count before filling usage.");
    }
    // Keep six places through multiplication, even above the safe integer limit.
    const [whole,fraction=""]=text.split(".");
    const micros=BigInt(whole+fraction.padEnd(6,"0"))*BigInt(basis==="each"?quantity:count);
    const tail=String(micros%1000000n).padStart(6,"0").replace(/0+$/,"");
    return (micros/1000000n).toLocaleString("en-US")+(tail?"."+tail:"");
  }

  function setUsage(draft,choices,region,index,text,basis,all=false) {
    usageTotal(text,basis,1,1);
    const eligible=usageTargets(draft,choices,region,index);
    if (!eligible.length) throw Error("Confirm the service, billing unit and count on a line with blank usage.");
    const {service,unit}=resolve(draft,index,choices.get(draft.matches[index].number)?.service,region).row;
    const reading=Object.freeze({service,unit,usage:Number(text),usageBasis:basis});
    const lines=all?eligible:[index];
    for (const i of lines) draft.matches[i].reading=reading;
    return lines.length;
  }

  // IDs persist for as long as the same input line stays in the paste
  // dialog. Both 'Download Excel' and 'Add to plan' use these same IDs.
  function build(draft,choices,selected,id,defaultRegion="") {
    const region=defaultRegion?locations.destination(defaultRegion):"";
    const rows=[], review=[], links=[];
    function add(m,row,meter,hint,needsUnit=false) {
      if (rows.length>=10000) throw Error('Keep the list and extra charges within 10,000 rows. Deselect some charges or split the list.');
      m.ids ??= new Map();
      const token=meter ? row.service+'|'+meter : '';
      if (!m.ids.has(token)) m.ids.set(token,id());
      const name=m.example?'Example · '+row.name:row.name;
      const valid=model.validateRow({...row,name,id:m.ids.get(token)});
      rows.push({...valid,origin:`List line ${m.number}`});
      review.push({line:m.number,original:m.original,type:m.type,candidates:m.candidates,
        meter:meter || (needsUnit?'Confirm meter':row.unit),hint,needsUnit});
      return valid.id;
    }
    for (const [i,m] of draft.matches.entries()) {
      const {row,standard,check,needsUnit}=resolve(draft,i,choices.get(m.number)?.service,region);
      const hint=standard && row.service!=='Custom meter' ? reviewApi.alternative(row)?.hint ||
        globalThis.PlanChargeGuides[row.service]?.scope || services[row.service][3] :
        'Confirm the billable service and unit on the offer. Some resources have no separate charge.';
      const owner=add(m,row,'',[check,hint].filter(Boolean).join(' '),needsUnit);
      if (!standard) continue;
      const picked=selected.get(reviewApi.variantKey(row));
      if (!picked?.size) continue;
      for (const meter of reviewApi.choices(row)) {
        if (!picked.has(meter.label)) continue;
        const service=meter.service || row.service;
        const target=add(m,{
          name:`${meter.label} · ${row.service} · line ${m.number}`,service,
          parentService:row.service,...reviewApi.companionDefaults(row,meter),unit:meter.unit,quantity:null,
          usage:null,included:0,rate:null,source:'missing'
        },meter.label,meter.hint);
        links.push({id:owner,label:meter.label,link:target});
      }
    }
    return {rows:links.length?reviewApi.apply(rows,links):rows,review};
  }

  function inventory({rows,review}) {
    const sheet=files.inventory({rows,name:'List',budget:null},false,true);
    return {...sheet,review};
  }

  globalThis.PlanSheet=Object.freeze({prepare,resolve,build,inventory,identify,search,listOffers,offerTargets,chooseOffer,usageTargets,usageTotal,setUsage,typeCount:types.size});
  if (typeof module!=='undefined' && module.exports) module.exports=globalThis.PlanSheet;
})();
