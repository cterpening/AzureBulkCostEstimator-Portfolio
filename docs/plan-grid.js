// Edit a snapshot of the filtered IDs, in the same order as the inventory.
// Pasting and filling cells change only a local draft. Apply prices and inspect
// group effects across the whole plan before committing one complete revision.
(() => {
  "use strict";
  const model = globalThis.PlanModel || require("./plan-model.js");
  const regions = globalThis.PlanRegions || require("./plan-regions.js");
  const retail = globalThis.PlanRetail || require("./plan-retail.js");
  const review = globalThis.PlanReview || require("./plan-review.js");

  const labels = Object.freeze({
    quantity: "Quantity", usage: "Monthly usage", rate: "USD per unit", usageBasis: "Usage basis",
    included: "Included units", subscription: "Subscription", month: "Billing month",
    scope: "Pricing group", region: "Region", sku: "SKU"
  });
  const keys = Object.keys(labels);
  const numeric = new Set(["quantity","usage","included","rate"]);
  const basis = row => row.usageBasis || "each";
  const folded = name => name?.toLowerCase() || "";
  const amount = (row,key) => key==="usageBasis" ? basis(row) : row[key];
  const display = value => typeof value==="number" ? model.decimalText(value) : value ?? "";
  const position = (index, message) => Error("Row "+(index+1)+". "+message);

  function protectedRate(row) {
    // Prices with evidence or marginal bands need their dedicated editor.
    // Never present a multi-unit pack as an editable USD per-unit price.
    return !!(row.previousRate || row.quoteRef || row.quoteUntil || row.bands || row.priceUnits ||
      row.source==="lookup" || row.source==="sample");
  }

  function parse(key, raw) {
    const value=model.safeText(raw,labels[key],key==="region" || key==="sku"?80:64);
    if (numeric.has(key)) {
      const n=Number(value);
      if (!model.numericSyntax(key,value) || !Number.isFinite(n))
        throw Error(labels[key]+" needs "+(key==="quantity"?"a whole number.":"a nonnegative decimal number. Use a point for decimals and omit currency symbols and separators."));
      if (key==="quantity" && (n<1 || n>1000000)) throw Error("Quantity must be between 1 and 1,000,000.");
      if (n>(key==="rate"?1000000:1000000000)) throw Error(labels[key]+" exceeds its limit.");
      return n;
    }
    if (key==="usageBasis") {
      if (!["each","combined"].includes(folded(value))) throw Error("Usage basis must be each or combined.");
      return folded(value);
    }
    if (key==="month") return model.billingFields({month:value}).month;
    if (key==="region") return regions.canonical(value);
    return value;
  }

  // Text from a spreadsheet is tab-separated. Do not detect commas (SKU
  // punctuation), skip empty rows (row shift), or silently clip a rectangle.
  function rectangle(text, maxRows, maxCols) {
    if (typeof text!=="string" || text.length>16*1024*1024) throw Error("Paste at most 16 MiB.");
    const lines=text.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").replace(/\n$/,"").split("\n",maxRows+1);
    if (lines.length>maxRows) throw Error("The paste extends past the last filtered row. No cells changed.");
    return lines.map((line,i)=>{
      const cells=line.split("\t",maxCols+1);
      if (cells.length>maxCols) throw Error("The paste extends past the last editable column. No cells changed.");
      // A blank row is a placeholder, not a missing row. Reject malformed
      // quoting, including embedded line breaks and tabs in one text cell.
      return cells.map(cell=>{
        if (!cell.startsWith('"')) return cell;
        if (!/^"(?:[^"]|"")*"$/.test(cell)) throw Error("Invalid spreadsheet text on pasted line "+(i+1)+". Use one line per resource.");
        return cell.slice(1,-1).replaceAll('""','"');
      });
    });
  }

  function updated(row, cells, now) {
    const patch={};
    for (const [key,raw] of Object.entries(cells)) {
      const value=parse(key,raw);
      if (value!==amount(row,key)) patch[key]=value;
    }
    if (!Object.keys(patch).length) return row;
    if (patch.region && regions.fixedLocation(row)) throw Error("Check this fixed billing location in the individual editor.");
    if (patch.sku && row.meterId) throw Error("Review the exact retail meter ID and SKU together in the individual editor.");
    const subscription=patch.subscription && folded(patch.subscription)!==folded(row.subscription);
    const meter=patch.region || patch.sku || (patch.scope && folded(patch.scope)!==folded(row.scope));
    const hold=meter || (subscription && row.source==="manual");
    if ("rate" in patch && protectedRate(row)) throw Error("Use the charge editor for a protected price or a quote with terms.");
    if ("rate" in patch && row.rate!==null && hold) throw Error("Apply the new billing details before entering a replacement price.");
    let next={...(hold?model.holdPrice(row,"meter"):row),...patch};
    // An already expired quote cannot lend its tiers to another agreement.
    if ((meter && next.previousRate?.bands) || (subscription && next.previousRate?.source==="manual")) {
      next.previousRate={...next.previousRate,reason:"meter"};
    }
    if ("rate" in patch) {
      next.source="manual";
      next.checkedAt=new Date(now).toISOString();
    }
    if (next.usageBasis==="each") delete next.usageBasis;
    if (next.source==="lookup" && next.included) {
      try { retail.checkScope(next); }
      catch { next=model.holdPrice(next,"unverified"); }
    }
    const valid=model.validateRow(next);
    if (row.origin!==undefined) valid.origin=row.origin;
    return valid;
  }

  function risks(rows, modified, now) {
    const checks=review.inspect(rows,now);
    const overlaps=checks.items.filter(c=>c.state==="open" && (c.allowance || c.overlap)).length;
    // Include hidden rows. Two linked rows can represent the same charge
    // even when their parents differ, or one is an independent meter.
    const readings=new Map();
    for (const row of rows) {
      if (!row.usage) continue;
      const key=JSON.stringify([model.billingKey(row),row.service,row.unit,row.sku,row.region,row.meterId,row.usage]);
      let entry=readings.get(key);
      if (!entry) {
        entry={count:0};
        readings.set(key,entry);
      }
      entry.count++;
      if (row.parentService || row.usageBasis==="combined") entry.sensitive=true;
      if (modified.has(row.id)) entry.changed=true;
    }
    let repeated=0;
    for (const entry of readings.values()) {
      if (entry.changed && entry.sensitive && entry.count>1) repeated+=entry.count;
    }
    return {open:checks.open,overlaps,repeated};
  }

  class Draft {
    constructor(project, matches) {
      this.ids=matches.map(row=>row.id);
      if (!this.ids.length || this.ids.length>10000 || new Set(this.ids).size!==this.ids.length)
        throw Error("Choose between 1 and 10,000 distinct rows.");
      this.edits=new Map();
      this.undoStack=[];
      this.rebase(project);
    }

    rebase(project) {
      const source=new Map(project.rows.map(row=>[row.id,row]));
      if (source.size!==project.rows.length || this.ids.some(id=>!source.has(id)))
        throw Error("The inventory changed. Reopen the table.");
      this.project=project;
      this.rows=this.ids.map(id=>source.get(id));
    }

    cell(i,key) {
      return this.edits.get(i)?.[key] ?? display(amount(this.rows[i],key));
    }

    // A history entry contains only the affected rows' previous edits.
    // Keep a bounded history, even for repeated 10,000-row pastes.
    stage(changes, typing=false) {
      const previous=new Map();
      for (const [i,key,raw] of changes) {
        const row=this.rows[i];
        if (!row || !Object.hasOwn(labels,key)) throw Error("Choose a cell in this table.");
        if (key==="rate" && protectedRate(row)) throw position(i,"Price protected. Use the charge editor for this price or leave the pasted cell blank.");
        if (!typing) {
          try { parse(key,raw); }
          catch (e) { throw position(i,e.message); }
        }
      }
      for (const [i,key,raw] of changes) {
        const value=raw.trim();
        if (!previous.has(i)) previous.set(i,this.edits.get(i));
        const fields={...this.edits.get(i)};
        if (!value || value===display(amount(this.rows[i],key))) delete fields[key];
        else fields[key]=value;
        if (Object.keys(fields).length) this.edits.set(i,fields);
        else this.edits.delete(i);
      }
      if (!previous.size) return;
      const cell=typing ? changes[0][0]+"."+changes[0][1] : null;
      if (!cell || cell!==this.undoStack.at(-1)?.cell) this.undoStack.push({previous,cell});
      while (this.undoStack.length>30 || this.undoStack.reduce((n,a)=>n+a.previous.size,0)>40000) this.undoStack.shift();
    }

    undo() {
      const step=this.undoStack.pop();
      if (!step) return;
      for (const [i,fields] of step.previous) {
        if (fields) this.edits.set(i,fields);
        else this.edits.delete(i);
      }
    }

    paste(i,key,text) {
      const col=keys.indexOf(key);
      if (col<0 || !this.rows[i]) throw Error("Choose a cell in this table.");
      const cells=rectangle(text,this.rows.length-i,keys.length-col);
      const changes=[];
      cells.forEach((line,r)=>line.forEach((raw,c)=>{
        if (raw.trim()) changes.push([i+r,keys[col+c],raw]);
      }));
      this.stage(changes);
      return changes.length;
    }

    fill(i,key,through,blanks) {
      const source=this.rows[i], raw=this.cell(i,key);
      if (!source || !raw.trim()) throw Error("Choose a cell with a value to fill down.");
      if (!Number.isInteger(through) || through<=i+1 || through>this.rows.length)
        throw Error("Enter a last row below the selected cell, up to "+this.rows.length+".");
      const changes=[];
      for (let j=i+1;j<through;j++) {
        const row=this.rows[j], prior=this.cell(j,key);
        if (raw===prior || (blanks && prior)) continue;
        if (["rate","usage","included"].includes(key) && row.unit!==source.unit)
          throw position(j,"Billing units differ. Filter to one unit or paste separate readings.");
        if (key==="usage" && folded(this.cell(i,"usageBasis"))!==folded(this.cell(j,"usageBasis")))
          throw position(j,"Usage bases differ. Check per-resource and combined amounts first.");
        if (key==="rate" && (protectedRate(source) || source.service!==row.service || source.meterId!==row.meterId ||
            ["region","sku","subscription","scope"].some(k=>this.cell(i,k)!==this.cell(j,k))))
          throw position(j,"Fill only ordinary manual prices for the same service, region, SKU, meter, subscription and group.");
        changes.push([j,key,raw]);
      }
      this.stage(changes);
      return changes.length;
    }

    preview(now=Date.now()) {
      const active=model.reviewPrices(this.project,now);
      if (active!==this.project) throw Error("A price expired. Reopen the table to review it.");
      const before=model.calculate(active);
      const changed=new Map(), protectedGroups=new Set();
      const modified=new Set();
      const changes=[];
      let held=0, rates=0, basisChanges=0;
      for (const i of [...this.edits.keys()].sort((a,b)=>a-b)) {
        const row=this.rows[i];
        let next;
        try { next=updated(row,this.edits.get(i),now); }
        catch (e) { throw position(i,e.message); }
        if (next===row) continue;
        const fields=keys.filter(key=>amount(row,key)!==amount(next,key));
        if (fields.includes("rate")) {
          if (next.rate===null) held++;
          else rates++;
        }
        if (fields.includes("usageBasis")) basisChanges++;
        if (fields.some(k=>["usage","usageBasis","quantity","subscription","month","sku","region","scope"].includes(k))) modified.add(row.id);
        if (row.region!==next.region && next.scope) protectedGroups.add(model.scopeKey(next));
        changed.set(row.id,next);
        changes.push({index:i,row,next,fields});
      }
      if (!changes.length) throw Error("Change at least one value before previewing.");
      const rows=active.rows.map(row=>changed.get(row.id)||row);
      const locations=new Map();
      for (const row of rows) {
        const key=model.scopeKey(row);
        if (!protectedGroups.has(key)) continue;
        if (locations.has(key) && locations.get(key)!==row.region)
          throw Error("The region edit would split pricing group “"+row.scope+"”. Include every member or review the group first.");
        locations.set(key,row.region);
      }
      const after=model.calculate({...active,rows});
      const outside=after.rows.filter((row,i)=>!changed.has(row.id) && before.rows[i].cost!==row.cost).length;
      const {open,overlaps,repeated}=risks(after.rows,modified,now);
      return {rows,changes,held,rates,basisChanges,outside,open,overlaps,repeated,before,after};
    }
  }
  function show(matches) {
    const {$,dialog,current,commitRows,esc,text,click,qty,money,error,toast,priceLabel,modal}=PlannerUI;
    const draft=new Draft(current(),matches);
    const count=draft.rows.length;
    const size=20;
    let page=0, previewPage=0, i=0, field="quantity", preview=null;
    dialog("Edit as table",`
      <div id="grid-editor">
        <p>Select a cell and paste a block from Excel. Edits follow the filtered order across pages. Blank cells keep the original value. <strong>${qty(count)} of ${qty(current().rows.length)} rows</strong></p>
        <div class="grid-tools">
          <div class="grid-location"><strong id="grid-focus"></strong><select id="grid-column" aria-label="Go to column">${keys.map(k=>`<option value="${k}">${labels[k]}</option>`).join("")}</select></div>
          <label for="grid-through">Through row</label>
          <input id="grid-through" inputmode="numeric" value="${count}" autocomplete="off">
          <label class="inline"><input id="grid-blanks" type="checkbox">Only blanks</label>
          <button type="button" class="btn" id="grid-fill">Fill down</button>
          <button type="button" class="text-button" id="grid-undo">Undo</button>
        </div>
        <small id="grid-note"></small>
        <div id="grid-scroll">
          <table id="grid-table" aria-label="Filtered resources in inventory order">
            <thead><tr><th scope="col">Resource · unit</th>${keys.map(k=>`<th scope="col" class="grid-${k}">${labels[k]}</th>`).join("")}</tr></thead>
            <tbody id="grid-cells"></tbody>
          </table>
        </div>
        <div class="grid-nav">
          <span id="grid-range"></span>
          <button type="button" id="grid-prev" class="btn" aria-label="Previous rows">‹</button>
          <button type="button" id="grid-next" class="btn" aria-label="Next rows">›</button>
          <label for="grid-jump">Row</label><input id="grid-jump" inputmode="numeric" value="1" autocomplete="off">
          <button type="button" class="text-button" id="grid-go">Go</button>
        </div>
        <small id="grid-status" role="status"></small>
        <datalist id="grid-bases"><option value="each"></option><option value="combined"></option></datalist>
        <datalist id="grid-locations">${regions.options()}</datalist>
      </div>
      <div id="grid-preview" hidden></div>`,"Preview changes",submit,true,refresh);
    const cells=$("grid-cells");
    const sheet=$("grid-scroll");

    function status(note="") {
      $("grid-undo").disabled=!draft.undoStack.length;
      $("submit").disabled=!draft.edits.size;
      text("grid-status",note+qty(draft.edits.size)+(draft.edits.size===1?" row edited":" rows edited")+" · Review before applying.");
    }

    function focusInfo() {
      const row=draft.rows[i];
      const locked=field==="rate" && protectedRate(row);
      text("grid-focus","Row "+(i+1));
      $("grid-column").value=field;
      const notes={
        quantity:"Enter a whole count. Review totals when usage is measured per resource.",
        usage:"Enter monthly units. Check whether this reading applies to each resource or all resources combined.",
        rate:locked?"This price is protected. Use the charge editor to review the source, price units and terms.":
          "Enter an authorized manual USD price per unit. Zero is an explicit free rate.",
        usageBasis:"Use each for per-resource readings or combined for the full row. Check for repeated totals.",
        included:"Only deduct an allowance once. Use zero for shared pricing groups.",
        subscription:"Use a consistent subscription label. Changing it puts a manual rate on hold.",
        month:"Use YYYY-MM for a forecast month. Monthly grants reset between periods.",
        scope:"Use a separate pricing group for each independent allowance. A change puts the price on hold.",
        region:"Use an Azure region or billing location. A region change puts the price on hold.",
        sku:"Check the billing unit. Changing the SKU puts the price on hold."
      };
      text("grid-note",notes[field]);
      $("grid-fill").disabled=locked || i===count-1;
    }

    function rowHtml(row,index) {
      const label=esc(row.name)+" · "+esc(row.service)+" · "+esc(row.unit);
      return `<tr><th scope="row" title="${label} · ${esc(row.id)}"><span>${index+1} · ${esc(row.name)}</span>
        <small>${esc(row.unit)||"Check unit"} · ${esc(row.service)}</small></th>`+
        keys.map(key=>{
          const value=draft.cell(index,key);
          const locked=key==="rate" && protectedRate(row);
          const label=locked && row.priceUnits ? priceLabel(row,row.unit) : value;
          const detail=locked ? row.previousRate?"Price on hold":row.source+" · protected" : key==="month"?"YYYY-MM":"";
          const attrs=key==="usageBasis"?'list="grid-bases"':key==="region"?'list="grid-locations"':
            numeric.has(key)?'inputmode="'+(key==="quantity"?"numeric":"decimal")+'"':"";
          return `<td><input type="text" spellcheck="false" autocomplete="off" aria-label="${labels[key]}, row ${index+1}"
            data-grid-row="${index}" data-grid-field="${key}" value="${esc(label)}" ${attrs} placeholder="${esc(detail)}"
            title="${esc(locked?[detail,label,row.quoteRef].filter(Boolean).join(" · "):value)}"
            ${draft.edits.get(index)?.[key]!==undefined?'class="grid-changed"':""} ${locked?'readonly':""}></td>`;
        }).join("")+"</tr>";
    }

    function render() {
      const start=page*size;
      cells.innerHTML=draft.rows.slice(start,start+size).map((r,n)=>rowHtml(r,start+n)).join("");
      $("grid-prev").disabled=page===0;
      $("grid-next").disabled=start+size>=count;
      text("grid-range",qty(start+1)+"–"+qty(Math.min(start+size,count))+" of "+qty(count));
      $("grid-jump").value=String(i+1);
      focusInfo();
      status();
    }

    function activate(index,key) {
      if (index<0 || index>=count) return;
      i=index;
      field=key;
      if (page!==Math.floor(i/size)) {
        page=Math.floor(i/size);
        render();
      }
      const target=cells.querySelector('[data-grid-row="'+i+'"][data-grid-field="'+field+'"]');
      target.focus({preventScroll:true});
      target.select();
      const box=target.getBoundingClientRect(), bounds=sheet.getBoundingClientRect();
      const edge=bounds.left+target.closest("tr").firstElementChild.offsetWidth;
      if (box.left<edge || box.right>bounds.right) sheet.scrollLeft+=box.left-edge-2;
      const head=bounds.top+$("grid-table").tHead.offsetHeight;
      if (box.top<head || box.bottom>bounds.bottom) sheet.scrollTop+=box.top-head-2;
    }
    function selectCell(target) {
      if (!target.matches("input")) return;
      i=Number(target.dataset.gridRow);
      field=target.dataset.gridField;
      $("grid-jump").value=String(i+1);
      focusInfo();
    }
    cells.addEventListener("focusin",e=>selectCell(e.target));
    cells.addEventListener("focusout",e=>{
      if (e.target.matches("input:not([readonly])")) {
        e.target.value=draft.cell(Number(e.target.dataset.gridRow),e.target.dataset.gridField);
        e.target.title=e.target.value;
      }
    });
    cells.oninput=e=>{
      const target=e.target;
      if (target.readOnly) return;
      selectCell(target);
      const index=Number(target.dataset.gridRow),key=target.dataset.gridField;
      error();
      draft.stage([[index,key,target.value]],true);
      target.classList.toggle("grid-changed",draft.edits.get(index)?.[key]!==undefined);
      status();
    };
    cells.onkeydown=e=>{
      if (e.key==="Enter" && !e.isComposing) {
        e.preventDefault();
        activate(i+(e.shiftKey?-1:1),field);
      }
    };
    cells.onpaste=e=>{
      const text=e.clipboardData?.getData("text/plain");
      if (!text || !/[\r\n\t]/.test(text)) return;
      e.preventDefault();
      try {
        error();
        selectCell(e.target);
        const n=draft.paste(i,field,text);
        render();
        activate(i,field);
        status(qty(n)+" nonblank cells pasted. ");
      } catch (err) { error(err.message); }
    };
    click("grid-undo",()=>{
      error();
      draft.undo();
      render();
      activate(i,field);
    });
    click("grid-fill",()=>{
      try {
        error();
        const n=draft.fill(i,field,Number($("grid-through").value),$("grid-blanks").checked);
        render();
        activate(i,field);
        status(qty(n)+" cells filled. ");
      } catch (err) { error(err.message); }
    });
    function jump() {
      const number=Number($("grid-jump").value);
      if (!Number.isInteger(number) || number<1 || number>count) return error("Choose a row from 1 to "+count+".");
      error();
      activate(number-1,field);
    }
    $("grid-column").onchange=()=>activate(i,$("grid-column").value);
    click("grid-go",jump);
    $("grid-jump").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();jump();}};
    $("grid-through").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();$("grid-fill").click();}};
    click("grid-prev",()=>activate((page-1)*size,field));
    click("grid-next",()=>activate((page+1)*size,field));

    function listChanges() {
      const changes=preview.changes;
      const start=previewPage*size;
      const val=(r,k)=>k==="rate" && r.priceUnits ? priceLabel(r,r.unit) : display(amount(r,k)) || "blank";
      $("grid-updates").innerHTML=changes.slice(start,start+size).map(({index,row,next,fields})=>
        `<div><strong>${index+1} · ${esc(row.name)}</strong><small>${esc(row.service)} · ${esc(row.unit)} · ${esc(row.id)}</small>
        ${fields.map(key=>`<span>${labels[key]} · ${esc(val(row,key))} → <b>${esc(val(next,key))}</b></span>`).join("")}
        ${row.rate!==null && next.rate===null?'<strong>Price on hold</strong>':""}</div>`
      ).join("");
      $("grid-updates").scrollTop=0;
      text("grid-updated-range",qty(start+1)+"–"+qty(Math.min(start+size,changes.length))+" of "+qty(changes.length));
      $("grid-earlier").disabled=!previewPage;
      $("grid-later").disabled=start+size>=changes.length;
    }

    function editing() {
      preview=null;
      $("grid-preview").hidden=true;
      $("grid-editor").hidden=false;
      text("submit","Preview changes");
      error();
      render();
      activate(i,field);
    }

    function refresh() {
      draft.rebase(current());
      editing();
      error("A price changed or expired. Check the updated table and preview your edits again.");
    }

    function submit() {
      error();
      if (draft.project!==current()) return refresh();
      if (preview) {
        if (!$("grid-confirm").checked) throw Error("Review the changes and confirm before applying.");
        commitRows(preview.rows);
        toast("Updated "+qty(preview.changes.length)+" rows");
        return;
      }
      preview=draft.preview();
      const {before,after,changes,rates,held,basisChanges,open,overlaps,repeated,outside}=preview;
      const warnings=[];
      const info=plan=>money(plan.known)+" · "+qty(plan.missing)+" incomplete";
      if (rates) warnings.push(qty(rates)+" manual USD rates will be set. Confirm that the prices apply to these units.");
      if (held) warnings.push(qty(held)+" prices will be held for review.");
      if (basisChanges) warnings.push("Usage basis changes on "+qty(basisChanges)+" rows. Check per-resource and combined totals.");
      if (outside) warnings.push("Shared pricing also changes costs on "+qty(outside)+" unedited rows. Their inputs stay unchanged.");
      if (repeated) warnings.push(qty(repeated)+" matching rows share a reading. Count each combined or related charge only once.");
      if (overlaps) warnings.push(qty(overlaps)+" potential overlaps or repeated allowances need review across the plan.");
      if (after.periods?.some(period=>!period.month)) warnings.push("The subtotal includes rows without an assigned billing month.");
      $("grid-preview").innerHTML=`
        <div class="bar"><strong>${qty(changes.length)} rows to update</strong>
          <button class="text-button" type="button" id="grid-back">Back to edits</button></div>
        <div class="preview-box">
          <strong>Plan subtotal · entered costs only</strong>
          <small>Before · ${info(before)}</small>
          <small>After · ${info(after)} · ${qty(open)} open checks</small>
        </div>
        ${warnings.length?`<div class="issues" id="grid-warnings">${warnings.map(w=>`<div>${esc(w)}</div>`).join("")}</div>`:""}
        <div id="grid-updates" tabindex="0" aria-label="Proposed changes"></div>
        <div class="grid-nav" ${changes.length<=size?"hidden":""}>
          <span id="grid-updated-range"></span>
          <button type="button" class="btn" id="grid-earlier" aria-label="Previous changes">‹</button>
          <button type="button" class="btn" id="grid-later" aria-label="Next changes">›</button>
        </div>
        <label class="inline"><input type="checkbox" id="grid-confirm">I reviewed the changes, billing units and possible duplicates.</label>`;
      $("grid-editor").hidden=true;
      $("grid-preview").hidden=false;
      previewPage=0;
      listChanges();
      modal.scrollTop=0;
      click("grid-earlier",()=>{previewPage--;listChanges();});
      click("grid-later",()=>{previewPage++;listChanges();});
      click("grid-back",editing);
      text("submit","Apply changes");
      $("submit").disabled=true;
      $("grid-confirm").onchange=()=>{$("submit").disabled=!$("grid-confirm").checked;};
      $("grid-back").focus({preventScroll:true});
    }

    render();
    activate(0,field);
  }

  globalThis.PlanGrid=Object.freeze({Draft,labels,show});
  if (typeof module!=="undefined" && module.exports) module.exports=globalThis.PlanGrid;
})();
