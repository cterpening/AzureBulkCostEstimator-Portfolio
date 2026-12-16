// Local Azure resource recognition and editable input sheets. No price data.
(()=>{
  'use strict';
  const catalog = globalThis.AzureNames || require('./azure-names.js');
  const {services, profiles, match} = globalThis.PlanServices || require('./plan-services.js');
  const importer = globalThis.PlanImport || require('./plan-import.js');
  const components = globalThis.PlanComponents || require('./plan-components.js');
  const files = globalThis.PlanFiles || require('./plan-files.js');
  const model = globalThis.PlanModel || require('./plan-model.js');
  const countChecks = globalThis.PlanCountChecks;
  const locations = globalThis.PlanRegions || require('./plan-regions.js');
  const reviewApi = globalThis.PlanReview || require('./plan-review.js');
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
    return {row,check,standard,needsUnit};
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
      const valid=model.validateRow({...row,id:m.ids.get(token)});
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
      if (!standard || !Object.hasOwn(components,row.service)) continue;
      for (const meter of components[row.service]) {
        if (!selected.get(row.service)?.has(meter.label)) continue;
        const service=meter.service || row.service;
        const target=add(m,{
          name:`${meter.label} · ${row.service} · line ${m.number}`,service,
          parentService:row.service,region:meter.service?'':row.region,sku:'',unit:meter.unit,quantity:null,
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

  globalThis.PlanSheet=Object.freeze({prepare,resolve,build,inventory,identify,search,typeCount:types.size});
  if (typeof module!=='undefined' && module.exports) module.exports=globalThis.PlanSheet;
})();
