// Review records describe the coverage of entered charges. They never add
// amounts to the estimate. A linked row is still priced exactly once by ID.
(() => {
  "use strict";
  const parts = globalThis.PlanComponents || require("./plan-components.js");
  const {services} = globalThis.PlanServices || require("./plan-services.js");
  const model = globalThis.PlanModel || require("./plan-model.js");
  const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;
  const validId = id => typeof id === "string" && idPattern.test(id);
  const validStamp = s => typeof s === "string" && /^[0-9a-f]{16}$/.test(s);
  // These alternative starting meters share their guide's related costs.
  // Other units can describe add-ons or plans that already include them.
  const serverless = Object.freeze({
    quantity:"Serverless accounts", usage:"Million RUs per account",
    hint:"Divide the monthly request units consumed by each account by 1,000,000. Enter 2.5 for 2,500,000 RUs.",
    combinedHint:"Add the monthly request units consumed across all accounts on this row and divide by 1,000,000 once.",
    caution:"Check the account count. Serverless replaces provisioned throughput. Check storage charges separately."
  });
  // https://azure.microsoft.com/en-us/pricing/details/service-bus/
  const hourlyRelay = Object.freeze({
    quantity:"Connected listeners", usage:"Hours per listener",
    hint:"Enter billed whole hours for each Hybrid Connections listener. Count running listener instances separately.",
    combinedHint:"Sum the billed whole hours across all Hybrid Connections listeners on this row for the month.",
    caution:"Check how the included 5 GB applies across listeners. Enter only excess GB on the transfer row and leave Included per row at zero."
  });
  const alternative = ({service,unit}) =>
    service==="Cosmos DB" && unit==="million RUs" ? serverless :
    service==="Relay" && unit==="listener-hour" ? hourlyRelay : null;
  const choices = row => Object.hasOwn(parts,row.service) &&
    (services[row.service][0]===row.unit || alternative(row)) ? parts[row.service] : [];

  // Compact change detector for a local review, not proof of authenticity.
  // Prices, readings and display names can change without changing coverage.
  function stamp(row, label) {
    const text = JSON.stringify([row.id, label, row.service, row.unit, row.region, row.sku,
      row.meterId, row.quantity, row.scope]);
    let a = 2166136261, b = 5381;
    for (let i=0; i<text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 16777619);
      b = Math.imul(b, 33) ^ text.charCodeAt(i);
    }
    return [a,b].map(v => (v>>>0).toString(16).padStart(8,"0")).join("");
  }

  function validate(records, id) {
    if (!Array.isArray(records) || !records.length || records.length>32) throw Error("Invalid related decisions.");
    const labels = new Set();
    return Array.from(records, record => {
      if (!record || typeof record !== "object" || Array.isArray(record) ||
          !validStamp(record.owner)) throw Error("Invalid related decision. Use Review charges.");
      const label = model.safeText(record.label, "Charge label", 100);
      if (labels.has(label)) throw Error("Repeated decision for " + label + ".");
      labels.add(label);
      const result = {label, owner:record.owner};
      if (record.link !== undefined) {
        if (!validId(record.link) || record.link===id || !validStamp(record.target)) {
          throw Error("Invalid linked row for " + label + ".");
        }
        result.link = record.link;
        result.target = record.target;
      } else result.reason = model.safeText(record.reason,"Exclusion reason",160);
      if (Object.keys(record).some(k=>!Object.hasOwn(result,k))) throw Error("Unexpected related decision field.");
      return result;
    });
  }

  const matches = (item, row) => !!row && !item.retired && item.row.id!==row.id &&
    item.service===row.service && item.unit===row.unit;

  function inspect(rows) {
    const byId = new Map(rows.map(r=>[r.id,r]));
    const result = {items:[], open:0, linked:0, excluded:0, total:0};
    for (const row of rows) {
      const list = choices(row);
      for (const meter of list) {
        const {label,unit,hint} = meter;
        const item = {row, label, unit, service:meter.service||row.service, hint,
          state:"open", detail:"Confirm whether this charge applies."};
        const check = row.checks?.find(c=>c.label===label);
        if (check) {
          if (check.link) item.link=check.link;
          else item.reason=check.reason;
          const target = byId.get(check.link);
          if (check.owner!==stamp(row,label)) item.detail="The original quantity or billing details changed. Review again.";
          else if (check.reason) {
            item.state="excluded";
            item.detail=check.reason;
          } else if (!target) item.detail="The linked row is missing. Choose a replacement.";
          else if (!matches(item,target) || check.target!==stamp(target,label)) {
            item.detail="The linked meter or quantity changed. Check the coverage again.";
          } else {
            item.state="linked";
            item.detail=target.name;
          }
        }
        result.items.push(item);
        result[item.state]++;
      }
      // Never reuse a decision after switching to an unrelated guide.
      for (const record of row.checks||[]) {
        if (list.some(c=>c.label===record.label)) continue;
        result.items.push({row,label:record.label,unit:"",service:"",retired:true,
          link:record.link,reason:record.reason,state:"open",hint:"Clear this old decision. Review any existing charge separately.",
          detail:"This charge is no longer in the selected guide."});
        result.open++;
      }
    }
    result.total=result.items.length;
    return result;
  }

  // Build new records on copies. An invalid change aborts a batch without
  // partially applying it. Targets are original rows, never implicit matches.
  function apply(rows,changes) {
    const byId = new Map(rows.map(r=>[r.id,r]));
    if (byId.size!==rows.length) throw Error("Duplicate row IDs.");
    const changed = new Map(), added = [], seen = new Set();
    const ids = new Set(byId.keys());
    for (const change of changes) {
      const {id,label,link,reason,add,reset}=change;
      const row=byId.get(id);
      if (!row) throw Error("The original row is missing. Reopen the review.");
      const key=JSON.stringify([id,label]);
      if (seen.has(key)) throw Error("Repeated related charge decision.");
      seen.add(key);
      if ([link,reason,add,reset].filter(v=>v!==undefined).length!==1 || (reset!==undefined && reset!==true)) {
        throw Error("Choose one action for this charge.");
      }
      const meter=choices(row).find(m=>m.label===label);
      const prior=changed.get(id)||row;
      const checks=(prior.checks||[]).filter(c=>c.label!==label);
      if (reset) {
        if (!prior.checks?.some(c=>c.label===label)) throw Error("No existing decision to clear.");
      } else {
        if (!meter) throw Error("Choose a related charge from the current guide.");
        const record={label,owner:stamp(row,label)};
        if (reason!==undefined) record.reason=reason;
        else {
          const service=meter.service||row.service, unit=meter.unit;
          let target=byId.get(link);
          if (add!==undefined) {
            if (ids.size>=10000) throw Error("A plan supports at most 10,000 rows. Link an existing charge or split the inventory.");
            if (!validId(add) || ids.has(add)) throw Error("Choose a new row ID for the draft.");
            ids.add(add);
            target=model.validateRow({id:add,name:(label+" · "+row.name).slice(0,128).replace(/[\uD800-\uDBFF]$/u,""),
              service, unit, parentService:row.service, region:meter.service?"":row.region, sku:"",
              quantity:null,usage:null,included:0,rate:null,source:"missing"});
            added.push(target);
          }
          if (!matches({service,unit,row},target)) throw Error("Choose another row with the expected service and billing unit.");
          record.link=target.id;
          record.target=stamp(target,label);
        }
        checks.push(record);
      }
      const next={...prior};
      if (checks.length) next.checks=validate(checks,id);
      else delete next.checks;
      changed.set(id,next);
    }
    return rows.map(r=>changed.get(r.id)||r).concat(added);
  }

  globalThis.PlanReview=Object.freeze({inspect,apply,matches,validate,choices,alternative});
  if (typeof module!=="undefined" && module.exports) module.exports=globalThis.PlanReview;
})();
