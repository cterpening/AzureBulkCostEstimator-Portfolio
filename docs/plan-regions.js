// Location identifiers only. See check_regions.py for the Microsoft sources.
// A listed region says nothing about a particular subscription, SKU or rate.
(() => {
  "use strict";
  const publicNames = [
    "Australia Central", "Australia Central 2", "Australia East", "Australia Southeast",
    "Austria East", "Belgium Central", "Brazil South", "Brazil Southeast",
    "Canada Central", "Canada East", "Central India", "Central US", "Chile Central",
    "Denmark East", "East Asia", "East US", "East US 2", "France Central", "France South",
    "Germany North", "Germany West Central", "India South Central", "Indonesia Central",
    "Israel Central", "Italy North", "Japan East", "Japan West", "Korea Central", "Korea South",
    "Malaysia West", "Mexico Central", "New Zealand North", "North Central US", "North Europe",
    "Norway East", "Norway West", "Poland Central", "Qatar Central", "Saudi Arabia East",
    "South Africa North", "South Africa West", "South Central US", "South India",
    "Southeast Asia", "Southeast Asia 3", "Spain Central", "Sweden Central",
    "Switzerland North", "Switzerland West", "Taiwan North", "UAE Central", "UAE North",
    "UK South", "UK West", "West Central US", "West Europe", "West India", "West US",
    "West US 2", "West US 3"
  ];
  const restricted = new Set(["australiacentral2","brazilsoutheast","francesouth","germanynorth",
    "norwaywest","southafricawest","switzerlandwest","uaecentral","chinaeast3"]);
  const previews = new Set(["saudiarabiaeast","southeastasia3"]);
  function entry(name, cloud="Public") {
    const code=name.toLowerCase().replaceAll(" ","");
    const status=restricted.has(code)?"Restricted":previews.has(code)?"Preview":cloud==="US DoD"?"Reserved":"";
    return Object.freeze({name,code,cloud,status});
  }
  const entries=Object.freeze([
    ...publicNames.map(name=>entry(name)),
    ...["US Gov Arizona","US Gov Texas","US Gov Virginia"].map(name=>entry(name,"US Government")),
    ...["US DoD Central","US DoD East"].map(name=>entry(name,"US DoD")),
    ...["China East","China East 2","China East 3","China North","China North 2","China North 3"].map(name=>entry(name,"China"))
  ]);
  const billing=Object.freeze(["Global","Zone 1","Zone 2","Zone 3","Zone 4","Nonregional"]);
  const names=new Map();
  for (const loc of entries) {
    names.set(loc.code,loc);
    names.set(loc.name.toLowerCase(),loc);
  }
  const find=value=>typeof value==="string" ? names.get(value.trim().replace(/ +/g," ").toLowerCase()) : undefined;
  const canonical=value=>find(value)?.code || value;
  // Microsoft Retail Prices API, armRegionName. Noncommercial clouds
  // use separate price lists, even if a disk SKU or a VM size matches.
  function requireCommercial(value) {
    const location=find(value);
    if ((location && location.cloud!=="Public") || /^(usgov|usdod|china)/i.test(value)) {
      throw Error("Microsoft’s retail API covers Commercial Cloud only. Use an authorized USD quote for this region.");
    }
  }
  function note(value) {
    const loc=find(value);
    if (loc) {
      const title=[loc.name,loc.code,loc.cloud,loc.status].filter(Boolean).join(" · ");
      return title + (loc.cloud==="Public" ? ". Check SKU availability and access." : ". Verify pricing for this cloud with an authorized quote.");
    }
    if (billing.includes(value)) return "Billing location only. Use it only for an offer with this exact billing scope.";
    return value ? "Unlisted location. Check the exact region code and quote before pricing." :
      "Type a region name or ARM code. Leave it blank if unknown.";
  }
  // All option values and labels come from the fixed catalog above.
  function options(includeBilling=true) {
    const locations=entries.map(r=>`<option value="${r.code}" label="${[r.name,r.cloud,r.status].filter(Boolean).join(' · ')}"></option>`);
    if (includeBilling) for (const b of billing) locations.push(`<option value="${b}" label="Billing location"></option>`);
    return locations.join("");
  }
  function fixedLocation(row) {
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    if (billing.some(b=>b.toLowerCase()===row.region?.toLowerCase())) return true;
    return !row.meterId && retail.options(row.service).some(rule=>rule.sku===row.sku && rule.unit===row.unit &&
      (rule.global===true || rule.zone));
  }
  function destination(value) {
    const model=globalThis.PlanModel || require("./plan-model.js");
    const code=canonical(model.safeText(value,"Region",80));
    if (billing.some(b=>b.toLowerCase()===code.toLowerCase())) throw Error("Set billing locations on the individual offer.");
    return code;
  }
  function move(rows,ids,value) {
    const model=globalThis.PlanModel || require("./plan-model.js");
    const region=destination(value);
    const groups=new Map(), touched=new Set();
    let held=0, changed=0, skipped=0;
    const updated=rows.map(row=>{
      let next=row;
      const scope=model.scopeKey(row);
      if (ids.has(row.id) && row.region!==region) {
        if (fixedLocation(row)) skipped++;
        else {
          next={...model.holdPrice(row,"meter"),region};
          if (row.rate!==null) held++;
          if (scope) touched.add(scope);
          changed++;
        }
      }
      if (scope) {
        if (!groups.has(scope)) groups.set(scope,new Set());
        groups.get(scope).add(next.region);
      }
      return next;
    });
    for (const name of touched) {
      if (groups.get(name).size!==1) throw Error("This would split pricing group “"+name.split("\u001f").at(-1)+"”. Include every member or review the group first.");
    }
    return {rows:updated,held,changed,skipped};
  }
  function breakdown(plan, review) {
    const groups=new Map();
    for (const row of plan.rows) {
      const region=row.region||"";
      if (!groups.has(region)) groups.set(region,{region,count:0,missing:0,known:0,open:0,samples:0});
      const group=groups.get(region);
      group.count++;
      if (row.cost===null) group.missing++;
      else group.known+=row.cost;
      if (row.source==="sample") group.samples++;
    }
    const checks=review || (globalThis.PlanReview || require("./plan-review.js")).inspect(plan.rows);
    for (const item of checks.items) {
      if (item.state==="open") groups.get(item.row.region||"").open++;
    }
    return Array.from(groups.values()).sort((a,b)=>b.known-a.known || a.region.localeCompare(b.region));
  }
  globalThis.PlanRegions=Object.freeze({entries,billing,find,canonical,requireCommercial,note,options,fixedLocation,destination,move,breakdown});
  if (typeof module!=="undefined" && module.exports) module.exports=globalThis.PlanRegions;
})();
