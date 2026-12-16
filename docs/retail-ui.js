(()=>{
  'use strict';
  const {$,esc,qty,money,text,dialog,error,toast,click,download,current,modal,commitRows}=PlannerUI;
  const api=PlanRetail;
  const name=({service,unit,sku,region})=>[service,sku||'No SKU',region||'No region',unit||'No unit'].join(' · ');
  const label=g=>`${qty(g.rows.length)} ${g.rows.length===1?'row':'rows'} · ${g.rows[0].name}`;
  // One price can serve several text features or storage guides. Expose the
  // complete selection both before opening Microsoft and before applying it.
  function sharedFeatures(group) {
    if (group.reason) return;
    const offer=api.pricingRule(group.rows[0]);
    if (!offer?.sharedVolume) return;
    const blob=offer.product==="General Block Blob v2";
    const counts=new Map(), scopes=new Set();
    for (const row of group.rows) {
      counts.set(row.sku,(counts.get(row.sku)||0)+1);
      if (row.scope) scopes.add(row.scope.toLowerCase());
    }
    if (counts.size<2) return;
    const features=[...counts].map(([sku,n])=>esc(sku)+" ("+qty(n)+")").join(" · ");
    return {
      title:(blob?"Blob Storage · GPv2 "+offer.apiSku:"AI Language · Standard text records")+" · "+group.rows[0].region,
      unit:blob?"GB-month":"1K text records",
      notes:`<small data-shared-features>${features}</small><small>One query covers these rows. The bands apply separately to ${qty(scopes.size)} monthly pricing ${scopes.size===1?"group":"groups"}. Check for duplicate pooled totals.</small>`
    };
  }
  function chooseOffer(group) {
    const rows=group.rows.filter(api.canAssign);
    const choices=api.alternatives(rows[0]);
    const selected=new Set(rows);
    const size=6;
    let offset=0;
    dialog('Choose a retail offer',`<div class="retail-group">
      <strong>${esc(name(rows[0]))}</strong>
      <p>Set the SKU for selected unpriced rows. Region, units, quantities and usage stay the same. Check sizing, licenses and allowances. A new SKU reopens related charges for review.</p>
      ${choices.length>6?`<label>Filter offers<input id="offer-search" type="search" autocomplete="off"
        placeholder="Model, SKU, product, meter or unit" maxlength="256" enterkeyhint="next"
        aria-controls="offer-choice" aria-describedby="offer-count"></label>
        <div class="bar"><small id="offer-count" role="status"></small>
          <button type="button" id="offer-clear" class="text-button">Clear search</button>
        </div>`:''}
      <label>New SKU<select id="offer-choice" required></select></label>
      <p id="offer-detail"></p>
      <div class="help-box" id="offer-group" hidden>
        <label>Monthly pricing group<input id="offer-scope" maxlength="64" placeholder="e.g. March · subscription A · jobs"></label>
        <small id="offer-allowance"></small>
        <small>Use one name for rows billed together. A separate group starts the tiers again. This name stays local.</small>
        <button type="button" class="text-button" id="offer-exclude" hidden>Uncheck rows with existing allowances</button>
      </div>
      <label class="inline"><input id="offer-all" type="checkbox" checked>Select all ${qty(rows.length)} eligible rows across pages</label>
      <div id="offer-rows"></div>
      <div class="bar table-end" ${rows.length<=size?'hidden':''}>
        <span id="offer-range"></span><div class="row">
          <button class="btn" id="offer-prev" type="button">Previous</button>
          <button class="btn" id="offer-next" type="button">Next</button>
        </div>
      </div>
      <div class="preview-box" role="status" id="offer-preview"></div>
      <label class="inline"><input id="offer-confirm" type="checkbox" required>I checked that this offer fits every selected row.</label>
      <button class="text-button" type="button" id="offer-back">Back to requests</button>
      </div>`,'Set SKU',()=>{
        const next=api.assignOffer(current().rows,[...selected],$('offer-choice').value,$('offer-scope').disabled?'':$('offer-scope').value.trim());
        commitRows(next);
        openRetail();
        toast(`Set SKU for ${qty(selected.size)} rows. Review the price lookup next.`);
      },true);
    function preview() {
      const rule=choices.find(c=>c.sku===$('offer-choice').value);
      text('offer-detail',rule?`${rule.product} · ${rule.meter} · ${rule.apiUnit}${rule.multiplier?' × '+qty(rule.multiplier):''} per ${rule.priceUnits?qty(rule.priceUnits)+' '+rule.unit+'s':rule.unit}`:'');
      if (rule?.usageNote) $('offer-detail').append(' · '+rule.usageNote);
      const scoped=!!rule?.thresholds;
      const noGrant=rule?.service==='Functions' && rule.apiSku==='Always Ready';
      $('offer-group').hidden=!scoped && !noGrant;
      $('offer-scope').closest('label').hidden=!scoped;
      $('offer-scope').required=scoped;
      $('offer-scope').disabled=!scoped;
      text('offer-allowance',noGrant?'Always Ready has no free grant. Use zero included units.':api.allowance(rule) || 'Enter gross usage and leave included units at zero for graduated prices.');
      const conflict=(scoped || noGrant) && [...selected].some(row=>row.included>0);
      $('offer-exclude').hidden=!conflict;
      text('offer-preview',conflict?'Some rows already deduct included units. Check their usage and exclude them before sharing a price.':
        `${rule?rule.sku+' · ':''}${qty(selected.size)} of ${qty(group.rows.length)} rows selected. Prices stay blank until you verify a match.`);
      $('offer-confirm').disabled=!rule;
      $('offer-all').checked=selected.size===rows.length;
      $('offer-all').indeterminate=selected.size>0 && selected.size<rows.length;
      $('submit').disabled=!rule || !selected.size || conflict || (scoped && !$('offer-scope').value.trim()) || !$('offer-confirm').checked;
    }
    function render() {
      $('offer-rows').innerHTML=rows.slice(offset,offset+size).map((row,i)=>
        `<label class="inline"><input type="checkbox" data-row="${offset+i}" ${selected.has(row)?'checked':''}>
          <span>${esc(row.name)}<small>${esc(row.id)} · Qty ${row.quantity??'—'} · ${row.usage===null?'Missing usage':qty(row.usage)+' '+esc(row.unit)+(row.usageBasis==='combined'?' combined':' each')}${row.included?' · '+qty(row.included)+' included':''}</small></span>
        </label>`).join('');
      text('offer-range',`${qty(offset+1)}–${qty(Math.min(rows.length,offset+size))} of ${qty(rows.length)}`);
      $('offer-prev').disabled=!offset;
      $('offer-next').disabled=offset+size>=rows.length;
      preview();
    }
    function reset() { $('offer-confirm').checked=false;preview(); }
    const search=$('offer-search'), choice=$('offer-choice');
    function filterOffers() {
      const previous=choice.value;
      const terms=(search?.value||'').toLowerCase().split(/\s+/).filter(Boolean);
      const matches=terms.length?choices.filter(rule=>{
        const details=[rule.sku,rule.apiSku,rule.product,rule.meter,rule.unit,rule.apiUnit].join(' ').toLowerCase();
        return terms.every(term=>details.includes(term));
      }):choices;
      choice.innerHTML=`<option value="">${matches.length?'Choose an offer…':'No matching offers'}</option>`+
        matches.map(rule=>`<option value="${esc(rule.sku)}">${esc(rule.sku)}</option>`).join('');
      // Never substitute the first result for a filtered-out choice.
      choice.disabled=!matches.length;
      if (previous && matches.some(rule=>rule.sku===previous)) choice.value=previous;
      else $('offer-scope').value='';
      if (search) {
        text('offer-count',`${qty(matches.length)} of ${qty(choices.length)} offers${matches.length?'':' · Try another term.'}`);
        $('offer-clear').disabled=!search.value;
      }
      reset();
    }
    if (search) {
      const clear=()=>{ search.value='';filterOffers();search.focus(); };
      click('offer-clear',clear);
      search.oninput=filterOffers;
      search.onkeydown=e=>{
        if (e.isComposing) return;
        if (e.key==='Escape' && search.value) { e.preventDefault();clear(); }
        if (e.key==='Enter') { e.preventDefault();if (!choice.disabled) choice.focus(); }
      };
      search.focus({preventScroll:true});
    }
    choice.onchange=()=>{ $('offer-scope').value='';reset(); };
    $('offer-scope').oninput=reset;
    click('offer-exclude',()=>{
      for(const row of selected) if (row.included>0) selected.delete(row);
      reset();render();
    });
    $('offer-confirm').onchange=preview;
    $('offer-rows').onchange=e=>{
      const row=rows[Number(e.target.dataset.row)];
      if (e.target.checked) selected.add(row); else selected.delete(row);
      reset();
    };
    $('offer-all').onchange=e=>{
      selected.clear();
      if(e.target.checked) for(const row of rows) selected.add(row);
      reset();render();
    };
    click('offer-next',()=>{offset+=size;render();});
    click('offer-prev',()=>{offset-=size;render();});
    click('offer-back',openRetail);
    filterOffers();
    render();
  }
  function openRetail() {
    const plan=current();
    const {ready,unsupported,priced}=api.groups(plan.rows);
    const total=ready.reduce((n,g)=>n+g.rows.length,0);
    let offset=0, results, tab=ready.length?'ready':'missing';
    const selected=new Set(), limit=6;
    const index=new WeakMap(), pasted=new Map();
    let visible=[], selectionSummary='';
    function searchText(group) {
      if (!index.has(group)) {
        const labels=group.rows.map(row=>[name(row),row.id,row.name,row.scope,row.meterId].join(' '));
        const {item,reason}=group;
        labels.push(PlanRegions.find(group.rows[0].region)?.name,item?.productName,item?.meterName,item?.meterId,reason);
        if (group.quote?.primaryRegion) labels.push(PlannerUI.pairedLookup(group.quote,group.req.region));
        index.set(group,labels.join(' ').toLowerCase());
      }
      return index.get(group);
    }
    dialog('Find retail rates',`<p class="retail-intro">Primary USD consumption prices for unpriced rows across the plan.</p>
      <div class="retail-stats">
        <span><strong>${qty(ready.length)}</strong> ${ready.length===1?'query':'queries'} for ${qty(total)} ${total===1?'row':'rows'}</span>
        <span><strong>${qty(plan.rows.length-total-priced)}</strong> missing details or quote</span>
        <span><strong>${qty(priced)}</strong> priced rows skipped</span>
      </div>
      <button id="retail-missing" type="button" class="text-button">Review missing details and choose offers in bulk →</button>
      <div class="bar review-bar">
        <label>Show<select id="retail-tab"></select></label>
        <button id="retail-reset" type="button" class="text-button" hidden>Back to requests</button>
      </div>
      <div id="retail-filters" hidden>
        <label>Filter price groups<input type="search" id="retail-search" autocomplete="off" maxlength="160"
          placeholder="Service, region, SKU, unit, name or ID" aria-controls="retail-list" aria-describedby="retail-count"></label>
        <div class="bar review-bar"><small id="retail-count" role="status"></small>
          <button id="retail-clear" type="button" class="text-button">Clear search</button></div>
        <small id="retail-hint" hidden>Each match includes every row sharing the query.</small>
      </div>
      <div id="retail-start" ${ready.length?'':'hidden'}>
        <div class="row">
          <button type="button" id="retail-requests" class="btn sheet-action">Download requests ↓</button>
          <button type="button" id="retail-load" class="btn">Load results</button>
          <input type="file" id="retail-file" accept=".json,application/json" hidden>
        </div>
        <details><summary>How to look up one price or a batch</summary>
          <p>Expand each group you need. Open Microsoft and paste its complete response into that group. Review one price or all pasted prices together. For many queries, use the local helper.</p>
          <p>For graduated rates, name the pricing group in the editor or Bulk edit. Check discounts, free grants and extra charges separately.</p>
          <ol>
            <li>Download your requests and the <a href="https://github.com/cterpening/AzureBulkCostEstimator-Portfolio/archive/refs/heads/main.zip" target="_blank" rel="noopener noreferrer">estimator code</a>. Extract it, then put the requests file next to <code>lookup-prices.js</code>.</li>
            <li>In that folder with Node.js 22 or later, run <code>node lookup-prices.js azure-requests.json</code>.</li>
            <li>Use <strong>Load results</strong> to open <code>.price-cache/azure-results.json</code>. Review matches before applying. The helper spaces out queries and stops on a rate limit.</li>
          </ol>
          <small>Requests contain region and offer identifiers. Resource names, planner IDs, usage, quantities and prices stay out of the request. Only the query link or local helper contacts Microsoft. Keep your files private.</small>
        </details>
      </div>
      <label class="inline" id="retail-all-wrap" hidden><input type="checkbox" id="retail-all">Select all matching prices across pages, including VM compute offers</label>
      <button class="text-button" type="button" id="retail-none" hidden>Clear all selections</button>
      <small id="retail-paste-hint" hidden>Paste into two or more groups to review prices together. Each response stays with its query across pages and filters.</small>
      <div id="retail-list"></div>
      <div id="retail-pages" class="bar table-end">
        <span id="retail-range"></span><div class="row">
          <button type="button" id="retail-prev" aria-label="Previous price groups">‹</button>
          <button type="button" id="retail-next" aria-label="Next price groups">›</button>
        </div>
      </div>
      <button type="button" class="btn sheet-action" id="retail-pasted" hidden aria-describedby="retail-summary"></button>
      <div class="preview-box" id="retail-summary" role="status"></div>`,
      'Apply rates',()=>{
        const rows=api.apply(current().rows,[...selected]);
        const count=Array.from(selected).reduce((n,g)=>n+g.rows.length,0);
        commitRows(rows);
        toast(`Applied retail prices to ${qty(count)} rows`);
      },true,summary);
    function pasteStatus() {
      const readyToPaste=tab==='ready' && ready.length>1;
      $('retail-paste-hint').hidden=!readyToPaste;
      $('retail-pasted').hidden=!readyToPaste || pasted.size<2;
      if (!readyToPaste || !pasted.size) return;
      text('retail-pasted',`Review ${qty(pasted.size)} pasted prices`);
      const outside=visible===ready?0:pasted.size-visible.filter(g=>pasted.has(g)).length;
      const hidden=outside?` · ${qty(outside)} outside this filter`:'';
      text('retail-summary',`${qty(pasted.size)} of ${qty(ready.length)} responses entered across all pages${hidden}. Check each match before applying.`);
    }
    function summary(recalculate=true) {
      const matches=tab==='matched'?visible.filter(g=>selected.has(g)):[];
      $('retail-all').disabled=!visible.length;
      $('retail-all').checked=!!visible.length && matches.length===visible.length;
      $('retail-all').indeterminate=!!matches.length && !$('retail-all').checked;
      $('retail-none').hidden=!selected.size;
      if (recalculate) {
        $('submit').disabled=!selected.size;
        const count=[...selected].reduce((n,g)=>n+g.rows.length,0);
        text('submit',count?`Apply to ${qty(count)} ${count===1?'row':'rows'}`:'Apply rates');
      }
      if (!results) {
        text('retail-summary',ready.length?'Lookup results are valid for up to 24 hours. Open only fresh responses.':'Choose an offer for matching rows, edit a charge or enter a quote. No prices will be added without review.');
      }
      pasteStatus();
      if (!results) return;
      if (!selected.size) {
        const remaining=results.failures.length?` ${qty(results.failures.length)} ${results.failures.length===1?'query needs':'queries need'} review.`:'';
        text('retail-summary',results.matched.length?'Select the exact offers you verified. Other rows stay unchanged.'+remaining:'No verified matches. Review the messages above.');
        return;
      }
      // Searching and paging change visibility only. Reprice on a selection
      // or clock change and always validate again before applying.
      if (recalculate) {
        try {
          const rows=api.apply(current().rows,[...selected]);
          const next=PlanModel.calculate({...current(),rows});
          const count=[...selected].reduce((n,g)=>n+g.rows.length,0);
          selectionSummary=`${qty(count)} rows selected · ${money(next.known)} priced subtotal · ${qty(next.missing)} incomplete`;
        } catch(e) {
          $('submit').disabled=true;
          selectionSummary=e.message;
        }
      }
      const shown=new Set(matches);
      const outside=[...selected].reduce((n,g)=>shown.has(g)?n:n+g.rows.length,0);
      const hidden=outside?`${qty(outside)} selected ${outside===1?'row':'rows'} outside this filter`:'';
      text('retail-summary',selectionSummary+(hidden?' · '+hidden:''));
      text('retail-none',(hidden?hidden+' · ':'')+'Clear all selections');
    }
    const list=()=>({ready,missing:unsupported,matched:results?.matched,failed:results?.failures})[tab]||[];
    function render(recalculate=true) {
      const groups=list(), terms=$('retail-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const items=visible=terms.length?groups.filter(g=>terms.every(term=>searchText(g).includes(term))):groups;
      const count=items.reduce((n,g)=>n+g.rows.length,0);
      $('retail-filters').hidden=groups.length<=limit;
      $('retail-hint').hidden=!terms.length;
      $('retail-clear').disabled=!$('retail-search').value;
      text('retail-count',`${qty(items.length)} of ${qty(groups.length)} groups · ${qty(count)} rows`);
      $('retail-start').hidden=tab!=='ready' || !ready.length;
      $('retail-requests').disabled=!items.length;
      text('retail-requests',terms.length?`Download ${qty(items.length)} ${items.length===1?'query':'queries'} ↓`:'Download requests ↓');
      $('retail-missing').hidden=!!results || !unsupported.length || tab==='missing';
      $('retail-all-wrap').hidden=tab!=='matched';
      $('retail-pages').hidden=items.length<=limit;
      text('retail-range',`${qty(offset+1)}–${qty(Math.min(items.length,offset+limit))} of ${qty(items.length)}`);
      $('retail-prev').disabled=!offset;
      $('retail-next').disabled=offset+limit>=items.length;
      $('retail-list').innerHTML=items.slice(offset,offset+limit).map((group,i)=>{
        const pos=offset+i;
        const shared=sharedFeatures(group);
        const title=`<strong>${esc(shared?.title||name(group.rows[0]))}</strong><small>${esc(label(group))}</small>`;
        if (group.reason) {
          const first=group.rows.find(api.canAssign);
          const choose=!results && first && api.alternatives(first).length;
          const row=group.rows[0];
          const info=api.quoteAdvice(row) && (globalThis.PlanChargeGuides?.[row.service]?.source || PlanServices.profiles[row.service].url);
          return `<div class="retail-group">${title}<p>${esc(group.reason)}</p>
            ${info?`<p><a href="${esc(info)}" target="_blank" rel="noopener noreferrer">Microsoft guidance for ${esc(row.service)} ↗</a></p>`:''}
            ${choose?`<button type="button" class="btn" data-choose="${pos}">Choose offer · ${qty(group.rows.filter(api.canAssign).length)} eligible</button> `:''}
            ${results?.matched.length?'':`<button class="text-button" type="button" data-fix="${pos}">Edit first row →</button>`}</div>`;
        }
        const vm=api.linux(group.req);
        const rule=group.req.meterId?null:api.options(group.req.service,group.req.region).find(r=>
          r.sku===group.req.sku && r.unit===group.req.unit);
        const note=vm && group.req.service==='Virtual Desktop'?api.desktopNote:rule?.usageNote || api.allowance(rule);
        const notice=shared?.notes || (note?'<small>'+esc(note)+'</small>':'');
        if(!results) return `<details class="retail-group"><summary>${title}<small data-paste-note${pasted.has(group)?'':' hidden'}>Response entered</small></summary>${notice}
          <p>${vm?'On-demand VM compute only. ':''}Open the exact offer query. Only the public meter filters are sent.</p>
          ${rule?.regionalPair?'<small>'+esc(PlannerUI.pairGuidance)+'</small>':''}
          <a href="${esc(api.url(group.req))}" target="_blank" rel="noopener noreferrer">Open Microsoft price query ↗</a>
          <textarea aria-label="Price response for group ${pos+1}" id="retail-answer-${pos}" data-answer="${pos}" maxlength="262144" placeholder="Paste a fresh JSON response"></textarea>
          <button class="btn" type="button" data-read="${pos}">Review this price</button></details>`;
        const {quote,item}=group;
        return `<label class="inline retail-group"><input type="checkbox" data-price="${pos}" ${selected.has(group)?'checked':''}>
          <span>${title}${notice}<b>${esc(PlannerUI.priceLabel(quote,shared?.unit||group.rows[0].unit))}${quote.bands?' · first tier':''}</b>
          ${quote.bands?'<small>Later start=price · '+esc(quote.bands)+' · '+new Set(group.rows.map(r=>r.scope.toLowerCase())).size+' pricing groups</small>':''}
          <small>${vm?'Linux compute rate · ':''}${esc(item.productName)} · ${esc(item.meterName)} · $${qty(item.retailPrice)} per ${esc(item.unitOfMeasure)}</small>
          ${quote.primaryRegion?'<small>'+esc(PlannerUI.pairedLookup(quote,group.req.region))+'</small>':''}
          <small>${esc(quote.matchedMeter)} · checked ${esc(quote.checkedAt)}</small></span></label>`;
      }).join('')||'<p>No groups in this view.</p>';
      for(const box of $('retail-list').querySelectorAll('[data-answer]')) {
        box.value=pasted.get(items[Number(box.dataset.answer)])?.value||'';
      }
      summary(recalculate);
    }
    function update(data) {
      results=data;
      selected.clear();
      $('retail-search').value='';
      offset=0;
      const tabs=results?[['matched','Matched',results.matched],['failed','Needs review',results.failures]]:[['ready','Ready for lookup',ready]];
      tabs.push(['missing','Missing details or quote',unsupported]);
      tab=tabs.find(t=>t[2].length)?.[0]||'missing';
      $('retail-tab').innerHTML=tabs.map(([key,title,items])=>`<option value="${key}">${title} (${qty(items.length)})</option>`).join('');
      $('retail-tab').value=tab;
      $('retail-reset').hidden=!results;
      $('submit').hidden=!results?.matched.length;
      text('cancel',$('submit').hidden?'Close':'Cancel');
      error();
      render();
    }
    click('retail-requests',()=>{
      if (tab!=='ready' || !visible.length) return;
      const scoped=visible.flatMap(group=>group.rows);
      download('azure-requests.json',JSON.stringify(api.makeRequests(scoped),null,2),'application/json');
      text('retail-summary','Run the local helper, then load azure-results.json. See the steps above.');
    });
    click('retail-load',()=>$('retail-file').click());
    $('retail-file').onchange=async e=>{
      const field=e.target, file=field.files[0];
      if(!file) return;
      try {
        if(!file.size || file.size>16*1024*1024) throw Error('Choose a result file up to 16 MiB.');
        const content=await file.text();
        if(!modal.open || field!==$('retail-file') || file!==field.files[0]) return;
        update(api.preview(current().rows,JSON.parse(content)));
      } catch(err) {
        if(field===$('retail-file')) error(err instanceof SyntaxError?'Use the JSON result file from the helper.':err.message);
      } finally {field.value='';}
    };
    $('retail-list').oninput=e=>{
      if (e.target.dataset.answer===undefined) return;
      const group=visible[Number(e.target.dataset.answer)];
      const value=e.target.value;
      // Browsing, editing and rechecking a response cannot restart its expiry.
      if (value.trim()) pasted.set(group,{value,checkedAt:pasted.get(group)?.checkedAt||new Date().toISOString()});
      else pasted.delete(group);
      e.target.closest('details').querySelector('[data-paste-note]').hidden=!pasted.has(group);
      error();
      summary(false);
    };
    function readPrice(group) {
      const {value,checkedAt}=pasted.get(group)||{};
      if(!value || value.length>262144) throw Error('Paste a complete Microsoft price response up to 256 KiB.');
      let page;
      try {page=JSON.parse(value);}
      catch {throw Error('Paste the complete JSON from the Microsoft query.');}
      return api.select(group.req,page,checkedAt);
    }
    function reviewPrices(entries) {
      update(api.preview(current().rows,{kind:api.resultsKind,results:entries}));
      $('retail-tab').focus();
    }
    click('retail-pasted',()=>{
      if(tab!=='ready' || pasted.size<2) return;
      // Preserve plan order, including answers on other pages and outside the current filter.
      const entries=[];
      for(const group of ready) if(pasted.has(group)) {
        try {entries.push(readPrice(group));}
        catch(err) {entries.push({request:group.req,error:err.message});}
      }
      try {reviewPrices(entries);} catch(err) {error(err.message);}
    });
    $('retail-list').onclick=e=>{
      const {fix,read,choose}=e.target.dataset;
      if(choose!==undefined) return chooseOffer(visible[Number(choose)]);
      if(fix!==undefined) return PlanEntry.show(visible[Number(fix)].rows[0].id);
      if(read===undefined) return;
      try {reviewPrices([readPrice(visible[Number(read)])]);}
      catch(err) {error(err.message);}
    };
    $('retail-list').onchange=e=>{
      const i=e.target.dataset.price;
      if(i===undefined) return;
      const group=visible[Number(i)];
      if(e.target.checked) selected.add(group); else selected.delete(group);
      summary();
    };
    $('retail-all').onchange=e=>{
      if (tab!=='matched') return;
      for(const group of visible) {
        if(e.target.checked) selected.add(group); else selected.delete(group);
      }
      render();
    };
    click('retail-none',()=>{selected.clear();render();});
    const search=$('retail-search');
    function filter() {offset=0;error();render(false);}
    function clear() {search.value='';filter();search.focus();}
    search.oninput=filter;
    search.onkeydown=e=>{
      if (e.isComposing) return;
      if (e.key==='Escape' && search.value) {e.preventDefault();clear();}
      if (e.key==='Enter') e.preventDefault();
    };
    click('retail-clear',clear);
    $('retail-tab').onchange=e=>{tab=e.target.value;search.value='';filter();};
    click('retail-prev',()=>{offset-=limit;render(false);$('retail-tab').focus();});
    click('retail-next',()=>{offset+=limit;render(false);$('retail-tab').focus();});
    click('retail-reset',()=>update(null));
    click('retail-missing',()=>{
      $('retail-tab').value=tab='missing';
      search.value='';
      filter();
      $('retail-tab').focus();
    });
    update(null);
  }
  click('retail',openRetail);
})();
