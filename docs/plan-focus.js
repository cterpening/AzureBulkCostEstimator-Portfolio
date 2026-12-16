// A FOCUS billing line describes a past charge. Extract only the inventory
// dimensions. Neither a SkuPriceId nor a resource type is a retail meter.
(()=>{
  "use strict";
  const model=globalThis.PlanModel || require("./plan-model.js");
  const importer=globalThis.PlanImport || require("./plan-import.js");
  const pending="Confirm meter";
  const titles={type:"Resource type",resource:"Resource",meter:"Resource and price ID"};
  const fields=Object.freeze({
    view:"Source grouping",resource:"Source resource ID",price:"Source price ID",
    type:"Source resource type",service:"Source service",charge:"Source charge",
    unit:"Source pricing unit",regions:"Source regions",resources:"Source resource count",lines:"Source rows"
  });
  const limits={view:12,resource:1024,price:256,type:160,service:160,charge:400,unit:96,regions:2048};
  function validate(value) {
    if (!value || !Object.hasOwn(titles,value.view)) throw Error("Keep the original source grouping.");
    const source={};
    for (const k of Object.keys(fields)) {
      const v=value[k];
      if (k==="resources" || k==="lines") {
        if (!/^[1-9]\d{0,5}$/.test(String(v)) || Number(v)>100000) throw Error("Check "+fields[k]+".");
        source[k]=Number(v);
      } else {
        const optional=(k==="resource" && value.view==="type") || (k==="price" && value.view!=="meter");
        // Azure also uses literal negative integer price IDs (e.g. -2).
        // The CSV writer guards them and XLSX writes them as text.
        source[k]=k==="price" && typeof v==="string" && /^-\d{1,30}$/.test(v)?v:
          model.safeText(v??"",fields[k],limits[k],optional);
        if (optional && source[k]) throw Error("Source IDs disagree with the chosen grouping.");
      }
    }
    if (source.resources>source.lines || (source.view!=="type" && source.resources!==1))
      throw Error("Check the source row and resource counts.");
    return Object.freeze(source);
  }
  function key(s) {
    return JSON.stringify(s.view==="type"?[s.type]:[s.resource.toLowerCase(),s.price]);
  }
  function check(row) {
    if (row.rate===null) return;
    if (row.service==="Custom meter")
      throw Error("Confirm the billable service and unit for this source before entering a price.");
    if (!row.region) throw Error("Choose the billing region before pricing a source row.");
  }
  function detects(text) {
    const first=text.trimStart().split(/[\r\n]/,1)[0].toLowerCase();
    return first.includes("resourceid") && first.includes("skupriceid") && first.includes("providername");
  }
  const required=["providername","resourceid","skupriceid","resourcetype","servicename","chargedescription","pricingunit","regionid"];
  function analyze(text) {
    const regions=globalThis.PlanRegions || require("./plan-regions.js");
    const resourceCases=new Map();
    const groups={type:new Map(),resource:new Map(),meter:new Map()};
    let header,seen=0,matched=0,period;
    function visit(cells,n){
      if (!header) {
        const names=cells.map(v=>v.trim().toLowerCase());
        const at={};
        for (const k of [...required,"resourcename","billingperiodstart","billingaccountid"]) {
          const i=names.indexOf(k);
          if (i<0 && required.includes(k)) throw Error("Missing FOCUS column "+k+".");
          if (i!==names.lastIndexOf(k)) throw Error("Repeated FOCUS column "+k+".");
          at[k]=i;
        }
        header={at,width:names.length};
        return;
      }
      if (++seen>100000) throw Error("Split the FOCUS file into at most 100,000 billing lines per import.");
      if (cells.length!==header.width) throw Error("Row "+n+". Check the number of FOCUS fields.");
      const read=k=>cells[header.at[k]]?.trim() || "";
      if (read("providername").toLowerCase()!=="microsoft") return;
      const slice=JSON.stringify([read("billingperiodstart"),read("billingaccountid")]);
      if (matched && slice!==period) throw Error("Use a single Microsoft billing account and billing period per inventory.");
      period=slice;
      const resource=read("resourceid"), price=read("skupriceid").replace(/^'(?=-\d{1,30}$)/,""), type=read("resourcetype"),
        service=read("servicename"),charge=read("chargedescription"),unit=read("pricingunit");
      const name=read("resourcename"),region=read("regionid")||"Unknown";
      if (![resource,price,type,service,charge,unit].every(Boolean))
        throw Error("Row "+n+". Missing resource, price ID, type, service, charge or unit. Separate incomplete records before importing.");
      const normalized=resource.toLowerCase();
      if (resourceCases.has(normalized) && resourceCases.get(normalized)!==resource)
        throw Error("Row "+n+". This resource ID appears with different capitalization. Check the original ID before importing.");
      resourceCases.set(normalized,resource);
      const dimensions={type,service,charge,unit};
      for (const [view,id] of [["type",type],["resource",resource],["meter",JSON.stringify([resource,price])]]) {
        const map=groups[view];
        if (map.size>10000) continue;
        let g=map.get(id);
        if (!g) {
          g={view,resource:view==="type"?"":resource,price:view==="meter"?price:"",
            ...dimensions,name,regions:new Set(),resources:new Set(),lines:0};
          map.set(id,g);
        }
        if (g.name!==name) g.name="";
        for (const k in dimensions) if (g[k]!==dimensions[k]) {
          if (view==="meter") throw Error("Row "+n+". One resource and price ID has conflicting meter details. Separate these lines before importing.");
          g[k]="Multiple";
        }
        g.regions.add(region);
        g.resources.add(resource);
        g.lines++;
      }
      matched++;
    }
    if (Array.isArray(text)) {
      for (const {cells,number} of text) visit(cells.map(v=>String(v??"")),number);
    } else importer.visitCsv(text,visit,true);
    if (!matched) throw Error("No Microsoft FOCUS lines found. Check ProviderName.");
    const views={};
    for (const [view,map] of Object.entries(groups)) {
      if (map.size>10000) continue;
      const rows=[];
      for (const g of map.values()) {
        const src=validate({...g,regions:[...g.regions].sort().join(" | "),resources:g.resources.size});
        const fallback=g.type.slice(0,80)+" "+(rows.length+1);
        const label=(view!=="type" && g.name && g.name.length<=128) ? g.name : fallback;
        const name=model.safeText(label,"Resource name",128);
        // Keep unknown and conflicting locations as local references only.
        const region=g.regions.size===1 ? regions.find(src.regions)?.code ||
          regions.billing.find(b=>b.toLowerCase()===src.regions.toLowerCase()) || "" : "";
        rows.push({service:pending,name,region,sku:"",unit:"",quantity:null,usage:null,included:0,rate:null,source:"missing",inventorySource:src});
      }
      views[view]=rows;
    }
    if (!Object.keys(views).length) throw Error("Split this inventory into groups of 10,000 rows or fewer.");
    return {seen,matched,views};
  }
  function targets(rows,index) {
    const row=rows[index];
    const eligible=r=>r?.inventorySource?.view==="meter" && r.service===pending && !r.unit &&
      !r.sku && !r.meterId && r.usage===null && r.quantity===null && r.rate===null;
    if (!eligible(row)) return [];
    const fields=["price","type","service","charge","unit","regions"];
    return rows.filter(r=>eligible(r) && r.region===row.region &&
      fields.every(k=>r.inventorySource[k]===row.inventorySource[k]));
  }
  function map(rows,index,service,unit,all=false) {
    const guide=globalThis.PlanServices || require("./plan-services.js");
    if (!Object.hasOwn(guide.profiles,service)) throw Error("Choose a service guide first.");
    const confirmed=model.safeText(unit,"Billing unit",48);
    const matching=targets(rows,index);
    if (!matching.length) throw Error("Choose an unconfirmed source meter.");
    const changed=all?matching:[rows[index]];
    for (const row of changed) {
      row.service=service;
      row.unit=confirmed;
    }
    return changed;
  }
  async function decompress(file) {
    if (typeof DecompressionStream!=="function") throw Error("Extract the FOCUS CSV locally before importing in this browser.");
    const reader=file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let size=0;
    const parts=[];
    try {
      for (;;) {
        const {done,value}=await reader.read();
        if (done) break;
        size+=value.byteLength;
        if (size>96*1024*1024) throw Error("Use a FOCUS file up to 96 MiB uncompressed.");
        parts.push(decoder.decode(value,{stream:true}));
      }
      parts.push(decoder.decode());
      return parts.join("");
    } finally {await reader.cancel().catch(()=>{});}
  }
  globalThis.PlanFocus=Object.freeze({pending,titles:Object.freeze(titles),fields,validate,key,check,detects,analyze,decompress,targets,map});
  if (typeof module!=="undefined" && module.exports) module.exports=globalThis.PlanFocus;
})();
