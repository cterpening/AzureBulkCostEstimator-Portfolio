// Offline XLSX reports and editable inventory sheets.
(function () {
  "use strict";
  const model = globalThis.PlanModel || require("./plan-model.js");

  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value;
  });

  // ZIP "store" mode. The small, fixed set of ASCII part names and the planner's
  // row cap keep every size and offset comfortably inside the ZIP32 limits.
  function zip(parts) {
    const utf8 = new TextEncoder();
    const entries = Object.entries(parts).map(([path, xml]) => {
      const name = utf8.encode(path), data = utf8.encode(xml);
      let crc = -1;
      for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
      return { name, data, crc: ~crc };
    });
    const size = entries.reduce((n, e) => n + 76 + 2 * e.name.length + e.data.length, 22);
    const out = new Uint8Array(size), view = new DataView(out.buffer);
    let pos = 0;
    function u16(n) { view.setUint16(pos, n, true); pos += 2; }
    function u32(n) { view.setUint32(pos, n, true); pos += 4; }
    function write(bytes) { out.set(bytes, pos); pos += bytes.length; }
    function header(e) {
      u16(20); u16(0); u16(0); u16(0); u16(33); // v2, flags, store, 1980-01-01
      u32(e.crc); u32(e.data.length); u32(e.data.length); u16(e.name.length); u16(0);
    }
    for (const e of entries) {
      e.offset = pos;
      u32(0x04034b50); header(e); write(e.name); write(e.data);
    }
    const directory = pos;
    for (const e of entries) {
      u32(0x02014b50); u16(20); header(e);
      u16(0); u16(0); u16(0); u32(0); u32(e.offset); write(e.name);
    }
    const length = pos - directory;
    u32(0x06054b50); u16(0); u16(0); u16(entries.length); u16(entries.length);
    u32(length); u32(directory); u16(0);
    return out;
  }

  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pkg = "http://schemas.openxmlformats.org/package/2006";
  const navy = "10213D", blue = "254CD5";
  function font(rgb, bold = false, size = 10) {
    return `<font>${bold ? "<b/>" : ""}<sz val="${size}"/><color rgb="FF${rgb}"/><name val="Helvetica Neue"/></font>`;
  }
  function format(fontId, fillId = 0, numFmtId = 0, align = "general", borderId = 0, wrap = 0) {
    return `<xf xfId="0" fontId="${fontId}" fillId="${fillId}" numFmtId="${numFmtId}" borderId="${borderId}"
      applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">
      <alignment vertical="center" horizontal="${align}" wrapText="${wrap}"/></xf>`;
  }
  const formats = {
    body: format(0), title: format(1, 0, 0, "left", 1), note: format(2),
    header: format(3, 2, 0, "center", 2), subhead: format(3, 3, 0, "center", 2),
    amount: format(0, 0, 164, "right"), rate: format(0, 0, 165, "right"),
    total: format(4, 4, 164, "right"), count: format(0, 0, 3, "right"),
    warning: format(5, 5, 164, "right"), empty: format(2, 0, 0, "right"),
    label: format(0, 0, 0, "left", 0, 1),
    text: format(0, 0, 49, "left", 0, 1), // Excel text format preserves leading zeros on edit
    attention: format(5, 5, 0, "left", 0, 1)
  };
  const styleIds = Object.fromEntries(Object.keys(formats).map((key, i) => [key, i]));
  const styles = `<styleSheet xmlns="${main}">
    <numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;(&quot;$&quot;#,##0.00)"/>
      <numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.000000###"/></numFmts>
    <fonts count="6">${font(navy)}${font(navy, true, 14)}${font("49617C")}${font("FFFFFF", true)}${font(navy, true)}${font("993408", true)}</fonts>
    <fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      ${[navy, blue, "EAF0FF", "FFF1DF"].map(rgb => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/></patternFill></fill>`).join("")}</fills>
    <borders count="3"><border/><border><bottom style="thin"><color rgb="FF${blue}"/></bottom></border>
      <border><right style="thin"><color rgb="FFFFFFFF"/></right></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="${Object.keys(formats).length}">${Object.values(formats).join("")}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    <dxfs count="2">
      <dxf><fill><patternFill><bgColor rgb="FFFFE4A3"/></patternFill></fill></dxf>
      <dxf><fill><patternFill><bgColor rgb="FFEAF0FF"/></patternFill></fill></dxf>
    </dxfs>
  </styleSheet>`;

  // Only actual numbers use <v>. Even formula-like input is literal inline
  // text. Escape Excel's own _xNNNN_ notation before escaping XML.
  function literal(value) {
    return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
      .replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  // The first data column is B. Full evidence plus pricing groups can pass Z.
  function column(index) {
    let value = index + 2, text = "";
    while (value > 0) {
      value--;
      text = String.fromCharCode(65 + value % 26) + text;
      value = Math.floor(value / 26);
    }
    return text;
  }
  function cell(ref, entry) {
    const [value, style] = Array.isArray(entry) ? entry : [entry, typeof entry === "string" ? "label" : "body"];
    const attrs = `r="${ref}" s="${styleIds[style]}"`;
    if (value == null) return `<c ${attrs}/>`;
    if (Number.isFinite(value)) return `<c ${attrs}><v>${value}</v></c>`;
    return `<c ${attrs} t="inlineStr"><is><t xml:space="preserve">${literal(value)}</t></is></c>`;
  }
  function sheet(name, title, note, widths, rows, filter = false, rules = "") {
    const last = column(widths.length - 1);
    const data = [widths.map((_, i) => [i ? null : title, "title"]), [name, [note, "note"]], [], ...rows];
    const pane = filter ? '<pane xSplit="2" ySplit="5" topLeftCell="C6" activePane="bottomRight" state="frozen"/>' : "";
    const cols = [2.83203125, ...widths].map((w, i) =>
      `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
    const body = data.map((row, i) => {
      const lines = Math.max(1, ...row.map((entry, j) => {
        const v = Array.isArray(entry) && entry[1] === "text" ? entry[0] : entry;
        if (typeof v !== "string") return 1;
        const wrap = line => Math.ceil(line.length / (widths[j] - 3));
        return v.includes("\n") ? v.split("\n").reduce((n,line) => n + wrap(line), 0) : wrap(v);
      }));
      // Preserve the original list text even when it exceeds Excel's maximum display height.
      const height = Math.min(lines * 14, 409);
      return `<row r="${i + 2}" ht="${i ? height : 24}" customHeight="1">` +
        row.map((v, j) => cell(column(j) + (i + 2), v)).join("") + "</row>";
    });
    return `<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
      <sheetViews><sheetView workbookViewId="0" showGridLines="0">${pane}</sheetView></sheetViews>
      <cols>${cols.join("")}</cols><sheetData>${body.join("")}</sheetData>
      ${filter && rows.length > 1 ? `<autoFilter ref="B5:${last}${rows.length + 4}"/>` : ""}
      ${rules}
      <pageMargins left="0.25" right="0.25" top="0.25" bottom="0.25" header="0" footer="0"/>
      <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }

  const headings = (labels, style = "header") => labels.map(label => [label, style]);
  const money = (cents, style = "amount") => cents == null ? ["Incomplete", "warning"] : [cents / 100, style];
  const billingLabels=["Subscription","Billing month"];
  const hasBilling = rows => rows.some(row=>row.subscription || row.month);
  const billingValues = row => [row?.subscription || null,row?.month || null];

  function summary(plan, comparison, review, previous) {
    const noBudget = ["Not set", "empty"];
    const rows = [
      headings(plan.periods ? ["Entered plan USD", "Billing months", "Monthly budget USD", "Unassigned rows"] :
        ["Entered monthly USD", "Entered annual USD", "Monthly budget USD", "Budget less entered USD"]),
      [money(plan.total, "total"), plan.periods ? plan.periods.filter(p=>p.month).length : money(plan.annual, "total"),
        plan.budget == null ? noBudget : [plan.budget, "total"],
        plan.periods ? plan.periods.find(p=>!p.month)?.count || 0 :
          plan.budget == null ? noBudget : money(plan.budgetDelta, plan.budgetDelta < 0 ? "warning" : "total")],
      [],
      headings(["Entered charges", "Sample rates", "Incomplete charges", "Priced subtotal USD"], "subhead"),
      [plan.rows.length, plan.samples, plan.missing, money(plan.missing===plan.rows.length ? null : plan.known)]
    ];
    if (plan.periods) rows.push([["See Billing months for each monthly budget. Assign every month before using the plan total.", "note"]]);
    if (plan.missing) rows.push([["Check unfinished pricing groups and missing quantities, usage or rates.", "note"]]);
    if (review.items.some(i=>i.allowance && i.state==="open")) {
      const perRow=review.items.some(i=>i.allowance?.individualIds && i.state==="open");
      rows.push([[perRow?"Check repeated included units on Charges before using the subtotal.":"Check for repeated free units on Pricing groups before using the subtotal.", "attention"]]);
    }
    if (plan.samples || comparison?.before.samples) {
      rows.push([["Sample rates are fictional. Replace them before budgeting.", "note"]]);
    }
    if (comparison && (plan.periods || comparison.before.periods)) {
      rows.push([], headings(["Baseline plan USD", "Plan change USD"]),
        [money(comparison.before.total), money(comparison.delta)]);
    } else if (comparison) {
      rows.push([], headings(["Baseline monthly cost", "Monthly change", "Baseline annual cost", "Annual change"]),
        [money(comparison.before.total), money(comparison.delta), money(comparison.before.annual), money(comparison.annualDelta)]);
    }
    function coverage(result, prefix) {
      const status = result.open ? "Review pending" : result.total ? "All checks decided" : "No listed checks";
      return [[prefix + status, result.open ? "attention" : "label"], result.open, result.linked, result.excluded];
    }
    rows.push([], headings(["Related charge review", "Open checks", "Linked checks", "Excluded checks"], "subhead"),
      coverage(review, comparison ? "Current · " : ""));
    if (previous) rows.push(coverage(previous, "Baseline · "));
    if (review.total || previous?.total) rows.push([["See Related charges for decisions. Linked charges count only on their own rows.", "note"]]);
    rows.push([], headings(["Service", "Priced subtotal USD", "Incomplete charges", ...(plan.periods ? [] : ["Entered annual USD"])], "subhead"));
    const priced=new Set(plan.rows.filter(r=>r.cost!==null).map(r=>r.service));
    for (const s of plan.services) rows.push([s.service, money(priced.has(s.service)?s.known:null), s.missing, ...(plan.periods ? [] : [money(s.missing ? null : s.known * 12)])]);
    const note = review.open ? "Entered charges only. Open checks on Related charges may change costs." :
      "Entered charges only. Update the plan and export again to recalculate.";
    return sheet("Summary", plan.name, note, [36, 24, 24, 28], rows);
  }
  function billingMonths(plan,comparison,review,previous) {
    const rows=[headings(["Plan","Billing month","Charges","Incomplete","Open checks","Priced subtotal USD",
      "Entered total USD","Monthly budget USD","Budget less entered USD"])];
    function add(snapshot,label,coverage) {
      const open=new Map();
      for (const item of coverage.items) {
        if(item.state!=="open") continue;
        const key=item.row.month||"";
        open.set(key,(open.get(key)||0)+1);
      }
      for (const period of snapshot.periods) {
        const {month,count,missing,total,known,budgetDelta}=period;
        rows.push([label,month||["Unassigned","attention"],count,missing,open.get(month)||0,
          money(missing===count?null:known),money(total),!month||snapshot.budget===null?null:[snapshot.budget,"amount"],
          budgetDelta===null?null:money(budgetDelta,budgetDelta<0?"warning":"amount")]);
      }
    }
    if (plan.periods) add(plan,"Current",review);
    if (comparison?.before.periods) add(comparison.before,"Baseline",previous);
    return sheet("Billing months","Forecast by billing month",
      "Each month has a separate allowance and budget. Entered totals require a month and complete prices. Open checks may add charges.",
      [22,23,15,17,17,24,24,24,29],rows,true);
  }

  function charges(plan,grants) {
    const billing=hasBilling(plan.rows);
    const scoped=plan.rows.some(r=>r.scope);
    const related=plan.rows.some(r=>r.parentService);
    const withBasis=plan.rows.some(r=>r.usageBasis);
    const evidence=plan.rows.some(r=>r.meterId || r.matchedMeter || r.checkedAt);
    const paired=plan.rows.some(r=>r.primaryRegion);
    const packed=plan.rows.some(r=>r.priceUnits);
    const quoted=plan.rows.some(r=>r.quoteRef || r.quoteUntil);
    const rows = [headings(["Charge", "Service", "Region", "SKU", "Rate source", "Monthly USD", ...(plan.periods?[]:["Annual USD"]),
      "Unit", "Quantity", withBasis ? "Monthly usage" : "Usage each", "Gross units", "Included units", "Billed units", "USD per unit", "Status", "Charge ID",
      ...(evidence?["Retail meter ID","Matched meter ID","Price checked UTC","Offer ends UTC"]:[]),...(paired?["Primary meter region"]:[]),...(packed?["Lookup price USD","Units per price"]:[]),...(related?["Parent service"]:[]),...(scoped?["Pricing group","Additional tiers"]:[]),...(withBasis?["Usage basis"]:[]),...(quoted?["Quote reference","Quote expires UTC"]:[]),...(grants.byId.size?["Allowance review"]:[]),...(billing?billingLabels:[])])];
    for (const r of plan.rows) {
      rows.push([r.name, r.service, r.region, r.sku, [r.source, r.rate == null ? "warning" : "body"],
        r.cost == null ? null : money(r.cost), ...(plan.periods?[]:[r.cost == null ? null : money(r.cost * 12)]), r.unit, [r.quantity, "count"],
        r.usage, r.gross, r.included, r.billed, [r.priceUnits ? null : r.rate, "rate"],
        r.cost == null ? [r.previousRate?"Price held ("+r.previousRate.reason+")":r.scopeIssue||"Incomplete", "warning"] : r.scope ? "Group share" : "Priced", r.id,
        ...(evidence?[r.meterId||null,r.matchedMeter||null,r.checkedAt||null,r.validUntil||null]:[]),...(paired?[r.primaryRegion||null]:[]),
        ...(packed?[[r.priceUnits ? r.rate : null,"rate"],r.priceUnits??null]:[]),...(related?[r.parentService||null]:[]),...(scoped?[r.scope||null,r.bands||null]:[]),...(withBasis?[r.usageBasis||"each"]:[]),...(quoted?[r.quoteRef||null,r.quoteUntil||null]:[]),...(grants.byId.size?[grants.byId.get(r.id)||null]:[]),...(billing?billingValues(r):[])]);
    }
    const note = scoped ? "Group shares use total monthly volume. USD per unit is the first price. Additional tiers show start=price." :
      "Each charge receives its included units once per month.";
    return sheet("Charges", "Monthly usage and costs", note +
      (packed ? " Where Units per price is shown, divide billed units by that count before applying Lookup price USD." : ""),
      [34, 28, 22, 28, 18, 23, ...(plan.periods?[]:[23]), 21, 15, 18, 23, 20, 23, 21, 18, 42, ...(evidence?[42,42,32,32]:[]),...(paired?[24]:[]),...(packed?[24,20]:[]),...(related?[30]:[]),...(scoped?[30,54]:[]),...(withBasis?[20]:[]),...(quoted?[36,32]:[]),...(grants.byId.size?[38]:[]),...(billing?[32,22]:[])], rows, true);
  }
  function changes(comparison,grants,prior) {
    const marked=grants.byId.size || prior.byId.size;
    const packed=comparison.before.rows.some(row=>row.priceUnits);
    const billing=hasBilling(comparison.before.rows) || hasBilling(comparison.after.rows);
    const rows = [headings(["Charge", "Status", "Baseline USD", "Current USD", "Change USD", "Charge ID",
      ...(marked?["Baseline allowance review","Current allowance review"]:[]),
      ...(packed?["Baseline lookup price USD","Baseline units per price","Baseline unit"]:[]),
      ...(billing?["Baseline subscription","Baseline billing month",...billingLabels]:[])])];
    const before = new Map(comparison.before.rows.map(row => [row.id,row]));
    const after = new Map(comparison.after.rows.map(row => [row.id,row]));
    for (const c of comparison.changes) {
      const status = !before.has(c.id) ? "Added" : !after.has(c.id) ? "Removed" :
        c.delta == null ? "Incomplete" : c.delta === 0 ? "Same cost" : c.delta > 0 ? "Higher" : "Lower";
      const original=before.get(c.id);
      rows.push([c.name, status, money(c.before), money(c.after), money(c.delta), c.id,
        ...(marked?[prior.byId.get(c.id)||null,grants.byId.get(c.id)||null]:[]),
        ...(packed ? original?.priceUnits ? [[original.rate,"rate"],original.priceUnits,original.unit] : [null,null,null] : []),
        ...(billing?[...billingValues(original),...billingValues(after.get(c.id))]:[])]);
    }
    return sheet("Comparison", comparison.before.periods||comparison.after.periods?"Plan change from baseline":"Monthly change from baseline", `Baseline plan “${comparison.before.name}”`,
      [38, 20, 24, 24, 24, 42,...(marked?[38,38]:[]),...(packed?[30,30,25]:[]),...(billing?[32,26,32,22]:[])], rows, true);
  }

  function pricingGroups(groups,grants) {
    const packed=groups.some(group=>group.priceUnits);
    const billing=hasBilling(groups);
    const blanks=packed?[null,null]:[];
    const rows=[headings(["Pricing group","Status","Rows","Service","Source","Billing unit",
      "Tier start","Units in tier","USD per unit",packed?"Tier USD":"Tier USD (exact)","Free units","Billed units","Monthly group USD",
      ...(packed?["Lookup price USD","Units per price"]:[]),...(grants.byScope.size?["Allowance review"]:[]),...(billing?billingLabels:[])])];
    for (const group of groups) {
      const reviewColumn=grants.byScope.size?[grants.byScope.get(model.scopeKey(group))||null]:[];
      if (billing) reviewColumn.push(...billingValues(group));
      if (group.issue) {
        rows.push([group.scope,group.issue,group.count,...Array(10).fill(null),...blanks,...reviewColumn]);
        continue;
      }
      for (const tier of group.tiers) {
        rows.push([group.scope,"Tier",null,group.service,group.source,group.unit,
          ...[tier.start,tier.usage,group.priceUnits ? null : tier.rate,tier.usd].map(value=>[value,"text"]),null,null,null,
          ...(group.priceUnits ? [[tier.rate,"text"],group.priceUnits] : blanks),...reviewColumn]);
      }
      rows.push([group.scope,"Group total",group.count,group.service,group.source,group.unit,
        null,[group.units,"text"],null,null,[group.free,"text"],[group.billed,"text"],money(group.cost,"total"),
        ...blanks,...reviewColumn]);
    }
    return sheet("Pricing groups","Monthly price breakdown",
      packed ? "Lookup price USD covers the stated Units per price. Those groups show Tier USD rounded once to cents. Charges includes the allocated costs." :
        "Tier values use exact decimal text. Round each group once. Charges already includes these costs allocated by usage.",
      [30,45,11,30,14,28,20,24,21,34,21,21,25,...(packed?[24,20]:[]),...(grants.byScope.size?[38]:[]),...(billing?[32,22]:[])],rows,true);
  }

  // Uncompressed ZIP entries can exceed the reader's size limit if five
  // separate checks repeat the same owner across a 10,000-resource report.
  function compactChecks(rows, items, snapshot, linkIds) {
    const owners = new Map();
    for (const item of items) {
      const {row,label,state,service,unit,reason,detail}=item;
      const link=linkIds(item).join(", ");
      if (!owners.has(row.id)) owners.set(row.id, {row,open:[],linked:[],excluded:[]});
      const meter = service === row.service ? unit : [service,unit].filter(Boolean).join(" · ");
      const charge = label + (meter ? " (" + meter + ")" : "");
      const reference = link ? " → " + link : "";
      // Reopened decisions retain both the original reason and why it needs review.
      const explanation = [reason, detail === reason ? null : detail].filter(Boolean);
      owners.get(row.id)[state].push([charge + reference,...explanation].join(" · "));
    }
    for (const {row,open,linked,excluded} of owners.values()) {
      rows.push([row.name, row.id, row.service, open.length,
        open.join("\n") || null, linked.join("\n") || null, excluded.join("\n") || null, ...snapshot]);
    }
  }

  function relatedCharges(review, previous, linkIds) {
    const compact = review.total + (previous?.total || 0) > 10000;
    const columns = compact ?
      ["Resource", "Planner row ID", "Service", "Open checks", "Open charges and meters",
        "Linked charges and row IDs", "Excluded charges and reasons"] :
      ["Resource", "Planner row ID", "Related charge", "State", "Expected service",
        "Billing unit", "Linked row ID", "Exclusion reason", "Details", "When to include"];
    const widths = compact ? [34,42,30,16,80,80,80] : [34,42,36,18,32,30,42,56,53,65];
    if (previous) { columns.push("Plan"); widths.push(18); }
    const rows = [headings(columns)];
    const states = {open:["Open","attention"], linked:"Linked", excluded:"Excluded"};
    function include({items}, snapshot) {
      if (compact) return compactChecks(rows, items, snapshot, linkIds);
      for (const item of items) {
        rows.push([item.row.name, item.row.id, item.label, states[item.state], item.service, item.unit,
          linkIds(item).join(", ") || null, item.reason || null, item.detail === item.reason ? null : item.detail, item.hint, ...snapshot]);
      }
    }
    include(review, previous ? ["Current"] : []);
    if (previous) include(previous, ["Baseline"]);
    const note = compact ? "Each line is one check. Filter Open checks above zero for unresolved charges. Edit decisions in the planner." :
      "Filter State for open checks. Match current IDs with Charge ID on Charges. Edit decisions in the planner.";
    return sheet("Related charges", "Related charge decisions", note, widths, rows, true);
  }

  function regionalCosts(groups,dated) {
    const rows = [headings(["Region", "Entered rows", "Incomplete rows", "Open checks", "Sample rates", dated?"Plan subtotal USD":"Monthly subtotal USD"])];
    for (const {region, count, missing, open, samples, known} of groups) {
      rows.push([region || ["Unassigned", "attention"], [count, "count"], [missing, "count"],
        [open, "count"], [samples, "count"], money(count===missing ? null : known, missing || open || samples ? "warning" : "amount")]);
    }
    return sheet("Regional costs", "Current plan by region",
      "Subtotals omit incomplete rows. Open checks may add costs. Sample rates are fictional.",
      [32, 18, 21, 17, 18, 26], rows, true);
  }

  function build(project, baseline = null, now = Date.now()) {
    project = model.reviewPrices(project, now);
    const comparison = baseline == null ? null : model.compare(baseline, project);
    const plan = comparison ? comparison.after : model.calculate(project);
    const {inspect, linkIds, grantReview} = globalThis.PlanReview || require("./plan-review.js");
    const review = inspect(plan.rows, now);
    const previous = comparison && inspect(comparison.before.rows, null);
    const grants=grantReview(review.items);
    const sheets = { Summary: summary(plan, comparison, review, previous), Charges: charges(plan,grants) };
    if (plan.pricingGroups) sheets["Pricing groups"]=pricingGroups(plan.pricingGroups,grants);
    if (comparison) sheets.Comparison = changes(comparison,grants,grantReview(previous.items));
    if (review.total || previous?.total) sheets["Related charges"] = relatedCharges(review, previous, linkIds);
    const groups = locations().breakdown(plan, review);
    if (groups.length > 1) sheets["Regional costs"] = regionalCosts(groups,!!plan.periods);
    if (plan.periods || comparison?.before.periods) sheets["Billing months"]=billingMonths(plan,comparison,review,previous);
    return assemble(sheets);
  }

  // These rows describe possible lookups, never charges to import or prices.
  function offerSheet(sheets,names,retail) {
    if (!retail) return;
    const rows=[headings(["Service","SKU","Billing unit","Billing region","Offer to verify","API unit"])];
    for (const service of new Set(names)) {
      if (Object.hasOwn(retail.linuxUnits,service)) {
        const host=service==="Virtual Desktop";
        rows.push([service,host?"Windows 11 Standard_D2s_v5":"Enter the ARM VM size",retail.linuxUnits[service],"Exact ARM region",
          host?"Enter Windows 10 or Windows 11 followed by the ARM size. "+retail.desktopNote:
            "Linux VM compute only. Check licenses, storage and any service fees separately.","1 Hour"]);
      }
      for (const rule of retail.options(service)) {
        const where=rule.zones?rule.zones.join(", "):rule.zone?rule.zone:rule.global===true?"Global":rule.global?"ARM region or Global":"Exact ARM region";
        rows.push([service,rule.sku,rule.unit,where,
          rule.product+" · "+rule.meter+(rule.regionNote?" · "+rule.regionNote:rule.usageNote?" · "+rule.usageNote:rule.freeFirst?" · "+retail.allowance(rule):
            rule.thresholds?" · Pricing group required. Breaks at "+rule.thresholds.join(", "):""),rule.apiUnit+(rule.multiplier?" × "+rule.multiplier:"")+
          (rule.priceUnits?(rule.multiplier?" per ":" = ")+rule.priceUnits+" "+rule.unit:"")]);
      }
    }
    if (rows.length>1) sheets["Retail offers"]=sheet("Retail offers","Retail offers to check",
      "Copy only the applicable SKU and unit to Inventory. Check the region. Do not add every row. Use Find retail rates in the planner.",
      [34,48,34,26,63,21],rows,true);
  }

  function chargeSheet(sheets,names,records=[],headers=[]) {
    const parentIndex=headers.indexOf("Parent service");
    const byService=new Map();
    for (const record of records) {
      // A Standard CPU charge drafted from a Consumption guide is already
      // reviewed by its owner. Only a standalone plan opens its own checks.
      const service=record[1];
      if (service==="Logic Apps" && record[parentIndex]===service && record[5]==="vCPU-hour") continue;
      if (!byService.has(service)) byService.set(service,new Set());
      byService.get(service).add(record[5]);
    }
    const rows=[headings(["Starting service","Charge to check","Billable service","Billing unit","When to include","Microsoft reference"])];
    for (const parent of new Set(names)) {
      if (!Object.hasOwn(globalThis.PlanServices?.profiles||{},parent)) continue;
      const note=globalThis.PlanChargeGuides?.[parent];
      const profile=globalThis.PlanServices.profiles[parent];
      const source=note?.source||profile.url;
      rows.push([parent,"Starting meter",parent,profile.unit,note?.scope||profile.check,source]);
      const extras = new Map();
      const add = extra => extras.set(JSON.stringify([extra.label,extra.unit]),extra);
      const units = byService.get(parent) || new Set();
      const alts = [...units].map(unit=>globalThis.PlanReview?.alternative({service:parent,unit})).filter(a=>a?.extras);
      if (!alts.length || units.has(profile.unit)) (globalThis.PlanComponents?.[parent]||[]).forEach(add);
      for (const alt of alts) {
        rows.push([parent,globalThis.PlanReview.capacityGuides[parent]?"Capacity meter":"Alternate meter",parent,alt.unit,alt.hint+" "+alt.caution,source]);
        alt.extras.forEach(add);
      }
      for (const extra of extras.values()) {
        rows.push([parent,extra.label,extra.service||parent,extra.unit,extra.hint,source]);
      }
    }
    if (rows.length>1) sheets["Cost checks"]=sheet("Cost checks","Review possible charges",
      "Confirm which charges apply. Add only missing meters to Inventory. Check bundled usage and shared allowances before pricing.",
      [32,36,32,30,72,48],rows,true);
  }

  const locations = () => globalThis.PlanRegions || require("./plan-regions.js");
  function regionSheet(sheets) {
    const {entries,billing}=locations();
    const rows=[headings(["Region code","Display name","Cloud","Access","What to verify"])];
    for (const r of entries) rows.push([r.code,r.name,r.cloud,r.status||"Check offer",
      r.cloud==="Public" ? "Confirm service availability, billing region and SKU." : "Use an authorized USD quote. Microsoft retail lookups cover Commercial Cloud only."]);
    for (const code of billing) rows.push([code,code,"Billing only","Offer-specific","Use only for a meter requiring this billing location."]);
    sheets.Regions=sheet("Regions","Azure region codes",
      "Choose an ARM region in Inventory. Availability depends on service, subscription and offer. The last entries are billing locations.",
      [28,30,24,20,64],rows,true);
  }

  function regionValidation() {
    return `<dataValidation type="list" allowBlank="1" showErrorMessage="0" showInputMessage="1" promptTitle="Azure region" prompt="Select a code or type another location. Check the offer and subscription." sqref="D6:D10005">
      <formula1>RegionCodes</formula1></dataValidation>`;
  }

  function basisValidation(letter, last) {
    return `<dataValidation type="list" allowBlank="0" showErrorMessage="1" errorTitle="Usage basis" error="Select each or combined." sqref="${letter}6:${letter}${last}">
      <formula1>"each,combined"</formula1></dataValidation>`;
  }

  function priceHelp(name,services,retail) {
    const advice=retail?.quoteAdvice?.({service:name,unit:services[name][0]});
    return [services[name][3],advice].filter(Boolean).join(" ");
  }

  function template(names, services, guides, retail) {
    const input = [headings(["Resource name", "Service", "Region", "SKU", "Quantity", "Billing unit", retail?"Monthly usage":"Usage each", "Included units", "USD per unit", ...(retail?["Retail meter ID","Pricing group","Additional tiers","Usage basis","Quote reference","Quote expires UTC",...billingLabels]:[])])];
    const help = [headings(["Service", "What to count", "Usage per resource", "How to estimate it", "Checks"])];
    for (const name of names) {
      const guide = guides[name];
      input.push([null, name, null, null, null, services[name][0], null, null, null, ...(retail?[null,null,null,"each",null,null,[null,"text"],[null,"text"]]:[])]);
      help.push([name, guide.quantity, guide.usage, guide.hint, priceHelp(name,services,retail)]);
    }
    const sheets = {
      Inventory: sheet("Inventory", "Monthly inventory", retail ? "Copy a row per SKU and forecast month. Enter Billing month as YYYY-MM on every row or leave it blank throughout." :
        "Copy a row for each SKU. Delete unused rows. See Guidance for help.",
        [33, 29, 18, 26, 14, 24, 18, 18, 18, ...(retail?[42,30,48,20,36,32,32,22]:[])], input, true,
        retail && names.length ? `<dataValidations count="2">${regionValidation()}${basisValidation(column(input[0].findIndex(([label])=>label==="Usage basis")),names.length+5)}</dataValidations>` : ""),
      Guidance: sheet("Guidance", "How to fill in your inventory", retail?"Choose each for usage per resource or combined for a row total. Use one consistent subscription label and YYYY-MM per billing group. Leave unknown values blank.":"Use monthly usage for one resource. Leave unknown amounts or rates blank.",
        [29, 26, 30, 56, 55], help, true)
    };
    offerSheet(sheets,names,retail);
    if (retail) { chargeSheet(sheets,names); regionSheet(sheets); }
    return assemble(sheets);
  }

  function inventoryRules(count, basisIndex, withRegions, lookupIndex) {
    if (!count) return "";
    const last = count + 5;
    const packed=lookupIndex>=0;
    const required = ["B", "C", "F", "G", "H", ...(packed ? [] : ["J"]), "L"].map(c => `${c}6:${c}${last}`).join(" ");
    // A copied pack amount deliberately leaves the per-unit rate blank.
    // Highlight rows that have neither a manual rate nor both lookup fields.
    const priceCheck=packed ? `<conditionalFormatting sqref="J6:J${last}">
        <cfRule type="expression" dxfId="0" priority="3"><formula>AND(LEN(TRIM(J6))=0,OR(LEN(TRIM(${column(lookupIndex)}6))=0,LEN(TRIM(${column(lookupIndex+1)}6))=0))</formula></cfRule>
      </conditionalFormatting>` : "";
    // Blank checks are relative to the first cell. Zero usage and free rates are valid answers.
    return `<conditionalFormatting sqref="${required}">
        <cfRule type="containsBlanks" dxfId="0" priority="1"><formula>LEN(TRIM(B6))=0</formula></cfRule>
      </conditionalFormatting>
      <conditionalFormatting sqref="B6:L${last}">
        <cfRule type="expression" dxfId="1" priority="2"><formula>$K6="sample"</formula></cfRule>
      </conditionalFormatting>
      ${priceCheck}<dataValidations count="${3 + Number(basisIndex >= 0) + Number(withRegions)}">
        ${withRegions ? regionValidation() : ""}
        <dataValidation type="whole" operator="between" allowBlank="1" showErrorMessage="1" sqref="F6:F${last}">
          <formula1>1</formula1><formula2>1000000</formula2></dataValidation>
        <dataValidation type="decimal" operator="between" allowBlank="1" showErrorMessage="1" sqref="H6:I${last}">
          <formula1>0</formula1><formula2>1000000000</formula2></dataValidation>
        <dataValidation type="decimal" operator="between" allowBlank="1" showErrorMessage="1" sqref="J6:J${last}">
          <formula1>0</formula1><formula2>1000000</formula2></dataValidation>
        ${basisIndex >= 0 ? basisValidation(column(basisIndex), last) : ""}
      </dataValidations>`;
  }

  function reviewSheet(records, review) {
    if (!Array.isArray(review) || review.length !== records.length) {
      throw new Error("Provide one review entry per inventory row.");
    }
    const rows = [headings(["Inventory row", "Planner row ID", "Source line", "Original",
      "Azure resource type", "Service candidates", "Meter", "What to verify"])];
    for (const [i, entry] of review.entries()) {
      const id = records[i][10];
      if (!id || !Number.isSafeInteger(entry?.line) || entry.line < 1) {
        throw new Error(`Inventory row ${i + 6} needs a planner row ID and source line.`);
      }
      const text = value => {
        if (typeof value !== "string" || value.length > 32767) {
          throw new Error(`Review row ${i + 6} needs text of up to 32,767 characters per cell.`);
        }
        return [value || null, "text"];
      };
      // Keep the source and suggestions as text, separate from editable answers.
      rows.push([i + 6, text(id), entry.line, text(entry.original), text(entry.type),
        text(entry.candidates), text(entry.meter), text(entry.hint)]);
    }
    return sheet("Review", "Review service matches",
      "Edit Inventory only. Row numbers show the original order. Match by Planner row ID after sorting.",
      [19, 42, 16, 38, 46, 42, 30, 60], rows, true);
  }

  // The CSV writer, preview and workbook share the same rate-redacted inputs.
  function inventory({ headers, records, review }, services, guides, retail) {
    const input = [headings(headers)], names = new Set(), alternatives = new Map();
    const columnStyles = ["text", "text", "text", "text", "count", "text", "body", "body", "rate", "text", "text", "text"];
    const lookupIndex=headers.indexOf("Lookup price USD");
    if (lookupIndex>=0) {
      columnStyles[lookupIndex]="rate";
      columnStyles[headers.indexOf("Units per price")]="count";
    }
    for (const record of records) {
      input.push(record.map((value, i) => [value === "" ? null : value, columnStyles[i] || "text"]));
      const service = record[1], unit = record[5];
      const generated=service==="Logic Apps" && record[headers.indexOf("Parent service")]===service;
      const alt=retail && !generated && globalThis.PlanReview?.alternative({service,unit});
      if (alt) {
        alternatives.set(service,[service+" · "+unit,alt.quantity+". "+alt.hint,alt.usage+". "+alt.caution]);
        continue;
      }
      // Custom names and nonstandard billing units need the generic prompts.
      names.add(Object.hasOwn(services, service) && services[service][0] === unit ? service : "Custom meter");
    }
    const fields = [
      ["Name the resource or group.", "Group only resources with the same billing details."],
      ["Enter the service that incurs the charge.", "See the counting and usage prompts below."],
      ["Enter the Azure region if known.", "Check the billing location on the quote. A known region does not guarantee access to a SKU."],
      ["Enter the size, tier or product code if known.", "Use a separate row for each SKU."],
      ["Count matching resources.", "Enter a whole number from 1 to 1,000,000."],
      ["Copy the billing unit from the quote.", "Use the same unit for usage, allowance and price."],
      ["Enter monthly usage for one resource.", "The planner multiplies this by quantity. Enter 0 for no usage."],
      ["Enter the monthly allowance for the whole row.", "Apply a shared allowance only once."],
      ["Enter the price in USD for one billing unit.", "Leave unknown or withheld rates blank. Enter 0 only for a confirmed free rate."],
      ["Use manual for a new price. Keep lookup for a retrieved price.", "Sample rates are omitted. Verify all other sample values before using them."],
      ["Keep existing IDs unchanged. Give each new row a distinct ID.", "Use 1 to 64 letters, digits, underscores or hyphens."]
    ];
    const basisIndex = headers.indexOf("Usage basis");
    if (basisIndex >= 0) fields[6] = ["Enter the monthly amount in the billing unit.", "Choose each for one item or combined for the row total. Enter 0 only for confirmed zero usage."];
    if (headers.includes("Retail meter ID")) fields.push(["Keep the exact Microsoft meter GUID.", "Use the matching region, SKU name and billing unit from the offer."]);
    if (headers.includes("Matched meter ID")) fields.push(
      ["Original Microsoft meter from the lookup.", "Reference only. Use the original plan to retain verified prices."],
      ["Time the price was checked.", "To replace a lookup, clear matched meter, lookup time and offer expiration. Set Rate source to manual."],
      ["Offer expiration if supplied.", "Use a current offer even if this field is blank."]);
    if (headers.includes("Primary meter region")) fields.push(
      ["A Global primary was verified against the named region.", "Keep Region as the deployment region. Clear this field with the other lookup details for a manual rate."]);
    if (lookupIndex>=0) fields.push(
      ["Original retail price for the number of billing units in Units per price.", "Leave USD per unit blank for these lookups. Clear both price fields and all lookup evidence before entering a manual price."],
      ["Number of billing units covered by one lookup price.", "Keep usage in Billing unit. For example, one hourly price covers 3,600 seconds. Reopen the original plan to retain verified evidence."]);
    if (headers.includes("Manual entry UTC")) fields.push(
      ["Time a manual price was entered, if known.", "Use UTC text ending in Z. Clear this entry time for a new rate. Use Quote expires UTC for any deadline."]);
    if (headers.includes("Parent service")) fields.push(
      ["Keep the service that suggested this charge.", "Check for shared usage before pricing similar rows."]);
    if (headers.includes("Pricing group")) fields.push(
      ["Use a distinct name for each monthly meter and billing scope.", "Repeat the name on every row sharing tiers. Use the same unit, SKU, region and price schedule. Set included units to zero."],
      ["Optional. Use start=price for later bands, separated by |.", "Enter the first price in USD per unit. A zero first price with 100=0.1 | 500=0.08 covers 100 free units across the group."]);
    if (headers.includes("Quote reference")) fields.push(
      ["Optional reference for a manual USD quote.", "Use a short non-sensitive label. Confirm the reference and expiry whenever you change a price."],
      ["Optional exact UTC deadline for this quote.", "Use text like 2030-06-01T00:00:00Z. The price goes on hold at this time. A blank cell keeps existing terms on return."]);
    if (basisIndex >= 0) fields.push(
      ["Use each or combined. Keep the original quantity.", "Four VMs at 176 hours each and four VMs at 704 combined hours both use 704 hours."]);
    if (headers.includes("Subscription")) fields.push(
      ["Enter a short billing scope label, up to 64 characters.", "Use the same non-sensitive label for all rows sharing an allowance. A new subscription requires confirmation of manual quotes."]);
    if (headers.includes("Billing month")) fields.push(
      ["Enter a forecast month as YYYY-MM, for example 2027-03.", "Allowances reset each month. Supply every month for a dated plan. A blank keeps the current value on return. Lookups use current rates."]);
    if (headers.includes("Related decisions")) fields.push(
      ["Keep the JSON text unchanged. Edit decisions in the planner.", "Includes linked row IDs and the reasons you entered for exclusions. Check those details before sharing."]);
    if (headers.includes("Source grouping")) {
      const focus=globalThis.PlanFocus || require("./plan-focus.js");
      for (const field of Object.values(focus.fields)) fields.push([
        "Keep this Microsoft FOCUS reference with its original Planner row ID.",
        field==="Source price ID"?"A source price ID is not a retail meter ID.":
        "Confirm the billable service, region, unit and forecast inputs separately. Historical quantities and prices are excluded."]);
    }
    const help = [
      headings(["Field", "What to enter", "Checks"]),
      ...fields.map((details, i) => [headers[i], ...details]),
      [],
      headings(["Service", "What to count", "Monthly usage per resource"], "subhead")
    ];
    for (const name of names) {
      const guide = guides[name];
      help.push([name, guide.quantity + ". " + guide.hint, guide.usage + ". " + priceHelp(name,services,retail)]);
    }
    help.push(...alternatives.values());
    const note = headers.includes("Source grouping") ? "Keep the source columns unchanged. Replace Confirm meter with a verified service. Enter its region, unit and forecast inputs." : lookupIndex>=0
      ? "Keep USD per unit blank where Lookup price USD and Units per price are filled. Use Guidance before replacing a price."
      : review === undefined ? "Fill amber cells when known. Blue rows marked sample may contain fictional data. See Guidance."
      : "Edit Inventory only. See Review for hints. Confirm services, quantities, usage and prices. Fill in blank billing units and verify existing ones.";
    const sheets = {
      Inventory: sheet("Inventory", "Monthly plan inputs", note,
        [34, 29, 22, 28, 16, 24, 21, 21, 21, 18, 42, ...headers.slice(11).map(field=>field==="Additional tiers"?48:field.includes("meter ID")?42:32)], input, true, inventoryRules(records.length, basisIndex, !!retail, lookupIndex)),
      Guidance: sheet("Guidance", "How to update the plan",
        "Edit Inventory using values only. Blanks preserve existing answers on reimport. Use up to six decimals for usage and nine for rates.",
        [32, 56, 70], help)
    };
    if (review !== undefined) sheets.Review = reviewSheet(records, review);
    if (retail) {
      const servicesInPlan=records.map(record=>record[1]);
      offerSheet(sheets,servicesInPlan,retail);
      chargeSheet(sheets,servicesInPlan,records,headers);
      regionSheet(sheets);
    }
    return assemble(sheets);
  }

  function assemble(sheets) {
    const parts = {}, tabs = [], relationships = [], types = [];
    function part(path, type, content) {
      const id = "rId" + (relationships.length + 1);
      relationships.push(`<Relationship Id="${id}" Type="${rel}/${type}" Target="${path}"/>`);
      types.push(`<Override PartName="/xl/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`);
      parts["xl/" + path] = content;
      return id;
    }
    for (const [name, xml] of Object.entries(sheets)) {
      const number = tabs.length + 1;
      const id = part(`worksheets/sheet${number}.xml`, "worksheet", xml);
      tabs.push(`<sheet name="${name}" sheetId="${number}" r:id="${id}"/>`);
    }
    part("styles.xml", "styles", styles);
    const names=sheets.Regions ? `<definedNames><definedName name="RegionCodes">Regions!$B$6:$B$${5+locations().entries.length+locations().billing.length}</definedName></definedNames>` : "";
    parts["xl/workbook.xml"] = `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${tabs.join("")}</sheets>${names}</workbook>`;
    parts["xl/_rels/workbook.xml.rels"] = `<Relationships xmlns="${pkg}/relationships">${relationships.join("")}</Relationships>`;
    parts["_rels/.rels"] = `<Relationships xmlns="${pkg}/relationships">
      <Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    parts["[Content_Types].xml"] = `<Types xmlns="${pkg}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      ${types.join("")}</Types>`;
    return zip(parts);
  }

  globalThis.PlanWorkbook = Object.freeze({ build, template, inventory });
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.PlanWorkbook;
})();
