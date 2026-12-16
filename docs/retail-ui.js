(()=>{
  'use strict';
  const {$,esc,qty,money,text,dialog,error,toast,click,download,current,modal,commitRows}=PlannerUI;
  const api=PlanRetail;
  const name=({service,unit,sku,region})=>[service,sku||'No SKU',region||'No region',unit||'No unit'].join(' · ');
  const label=g=>`${qty(g.rows.length)} ${g.rows.length===1?'row':'rows'} · ${g.rows[0].name}`;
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
        const next=api.assignOffer(current().rows,[...selected],$('offer-choice').value,$('offer-group').hidden?'':$('offer-scope').value.trim());
        commitRows(next);
        openRetail();
        toast(`Set SKU for ${qty(selected.size)} rows. Review the price lookup next.`);
      },true);
    function preview() {
      const rule=choices.find(c=>c.sku===$('offer-choice').value);
      text('offer-detail',rule?`${rule.product} · ${rule.meter} · ${rule.apiUnit}${rule.multiplier?' × '+qty(rule.multiplier):''} per ${rule.unit}`:'');
      const scoped=!!rule?.thresholds;
      $('offer-group').hidden=!scoped;
      $('offer-scope').required=scoped;
      $('offer-scope').disabled=!scoped;
      text('offer-allowance',api.allowance(rule) || 'Enter gross usage and leave included units at zero for graduated prices.');
      const conflict=scoped && [...selected].some(row=>row.included>0);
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
    dialog('Find retail rates',`<p>Match unpriced rows across the whole plan. Use primary USD consumption prices. For graduated rates, name the pricing group in the editor or Bulk edit. Check discounts, free grants and extra charges separately.</p>
      <div class="retail-stats">
        <span><strong>${qty(ready.length)}</strong> ${ready.length===1?'query':'queries'} for ${qty(total)} ${total===1?'row':'rows'}</span>
        <span><strong>${qty(plan.rows.length-total-priced)}</strong> missing details or quote</span>
        <span><strong>${qty(priced)}</strong> priced rows skipped</span>
      </div>
      <button id="retail-missing" type="button" class="text-button">Review missing details and choose offers in bulk →</button>
      <div id="retail-start" ${ready.length?'':'hidden'}>
        <p>For one query, open Microsoft below and paste its complete response. For many, use the local helper.</p>
        <div class="row">
          <button type="button" id="retail-requests" class="btn sheet-action">Download requests ↓</button>
          <button type="button" id="retail-load" class="btn">Load results</button>
          <input type="file" id="retail-file" accept=".json,application/json" hidden>
        </div>
        <details><summary>How to run the bulk lookup</summary>
          <ol>
            <li>Download your requests and the <a href="https://github.com/cterpening/AzureBulkCostEstimator-Portfolio/archive/refs/heads/main.zip" target="_blank" rel="noopener noreferrer">estimator code</a>. Extract it, then put the requests file next to <code>lookup-prices.js</code>.</li>
            <li>In that folder with Node.js 22 or later, run <code>node lookup-prices.js azure-requests.json</code>.</li>
            <li>Use <strong>Load results</strong> to open <code>.price-cache/azure-results.json</code>. Review matches before applying. The helper spaces out queries and stops on a rate limit.</li>
          </ol>
          <small>Requests contain region and offer identifiers. Resource names, planner IDs, usage, quantities and prices stay out of the request. Only the query link or local helper contacts Microsoft. Keep your files private.</small>
        </details>
      </div>
      <div class="bar review-bar">
        <label>Show<select id="retail-tab"></select></label>
        <button id="retail-reset" type="button" class="text-button" hidden>Back to requests</button>
      </div>
      <label class="inline" id="retail-all-wrap" hidden><input type="checkbox" id="retail-all">Select all matched prices across pages, including Linux VM offers</label>
      <div id="retail-list"></div>
      <div id="retail-pages" class="bar table-end">
        <span id="retail-range"></span><div class="row">
          <button type="button" id="retail-prev" aria-label="Previous price groups">‹</button>
          <button type="button" id="retail-next" aria-label="Next price groups">›</button>
        </div>
      </div>
      <div class="preview-box" id="retail-summary" role="status"></div>`,
      'Apply rates',()=>{
        const rows=api.apply(current().rows,[...selected]);
        const count=Array.from(selected).reduce((n,g)=>n+g.rows.length,0);
        commitRows(rows);
        toast(`Applied retail prices to ${qty(count)} rows`);
      },true,summary);
    function summary() {
      $('submit').disabled=!selected.size;
      $('retail-all').checked=!!selected.size && selected.size===results?.matched.length;
      $('retail-all').indeterminate=!!selected.size && !$('retail-all').checked;
      if (!results) {
        text('retail-summary',ready.length?'Lookup results are valid for up to 24 hours. Open only fresh responses.':'Choose an offer for matching rows, edit a charge or enter a quote. No prices will be added without review.');
        return;
      }
      if (!selected.size) {
        text('retail-summary',results.matched.length?'Select the exact offers you verified. Other rows stay unchanged.':'No verified matches. Review the messages above.');
        return;
      }
      try {
        const rows=api.apply(current().rows,[...selected]);
        const next=PlanModel.calculate({...current(),rows});
        const count=[...selected].reduce((n,g)=>n+g.rows.length,0);
        text('retail-summary',`${qty(count)} rows selected · ${money(next.known)} priced subtotal · ${qty(next.missing)} incomplete`);
      } catch(e) {
        $('submit').disabled=true;
        text('retail-summary',e.message);
      }
    }
    const list=()=>({ready,missing:unsupported,matched:results?.matched,failed:results?.failures})[tab]||[];
    function render() {
      const items=list();
      $('retail-missing').hidden=!!results || !unsupported.length || tab==='missing';
      $('retail-all-wrap').hidden=tab!=='matched';
      $('retail-pages').hidden=items.length<=limit;
      text('retail-range',`${qty(offset+1)}–${qty(Math.min(items.length,offset+limit))} of ${qty(items.length)}`);
      $('retail-prev').disabled=!offset;
      $('retail-next').disabled=offset+limit>=items.length;
      $('retail-list').innerHTML=items.slice(offset,offset+limit).map((group,i)=>{
        const pos=offset+i;
        const title=`<strong>${esc(name(group.rows[0]))}</strong><small>${esc(label(group))}</small>`;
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
        const grant=group.req.meterId?'':api.allowance(api.options(group.req.service).find(rule=>
          rule.sku===group.req.sku && rule.unit===group.req.unit));
        const notice=grant?'<small>'+esc(grant)+'</small>':'';
        if(!results) return `<details class="retail-group"><summary>${title}</summary>${notice}
          <p>${vm?'Linux on-demand VM compute only. ':''}Open the exact offer query. Only the public meter filters are sent.</p>
          <a href="${esc(api.url(group.req))}" target="_blank" rel="noopener noreferrer">Open Microsoft price query ↗</a>
          <textarea aria-label="Price response for group ${pos+1}" id="retail-answer-${pos}" placeholder="Paste a fresh JSON response"></textarea>
          <button class="btn" type="button" data-read="${pos}">Review this price</button></details>`;
        const {quote,item}=group;
        return `<label class="inline retail-group"><input type="checkbox" data-price="${pos}" ${selected.has(group)?'checked':''}>
          <span>${title}${notice}<b>$${qty(quote.rate)} per ${esc(group.rows[0].unit)}${quote.bands?' · first tier':''}</b>
          ${quote.bands?'<small>Later start=price · '+esc(quote.bands)+' · '+new Set(group.rows.map(r=>r.scope.toLowerCase())).size+' pricing groups</small>':''}
          <small>${vm?'Linux on demand · ':''}${esc(item.productName)} · ${esc(item.meterName)} · $${qty(item.retailPrice)} per ${esc(item.unitOfMeasure)}</small>
          <small>${esc(quote.matchedMeter)} · checked ${esc(quote.checkedAt)}</small></span></label>`;
      }).join('')||'<p>No groups in this view.</p>';
      summary();
    }
    function update(data) {
      results=data;
      selected.clear();
      offset=0;
      const tabs=results?[['matched','Matched',results.matched],['failed','Needs review',results.failures]]:[['ready','Ready for lookup',ready]];
      tabs.push(['missing','Missing details or quote',unsupported]);
      tab=tabs.find(t=>t[2].length)?.[0]||'missing';
      $('retail-tab').innerHTML=tabs.map(([key,title,items])=>`<option value="${key}">${title} (${qty(items.length)})</option>`).join('');
      $('retail-tab').value=tab;
      $('retail-start').hidden=!!results || !ready.length;
      $('retail-reset').hidden=!results;
      $('submit').hidden=!results?.matched.length;
      text('cancel',$('submit').hidden?'Close':'Cancel');
      error();
      render();
    }
    click('retail-requests',()=>{
      download('azure-requests.json',JSON.stringify(api.makeRequests(current().rows),null,2),'application/json');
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
    $('retail-list').onclick=e=>{
      const {fix,read,choose}=e.target.dataset;
      if(choose!==undefined) return chooseOffer(list()[Number(choose)]);
      if(fix!==undefined) return PlanEntry.show(list()[Number(fix)].rows[0].id);
      if(read===undefined) return;
      try {
        const text=$('retail-answer-'+read).value;
        if(!text || text.length>262144) throw Error('Paste a complete Microsoft price response up to 256 KiB.');
        const result=api.select(ready[Number(read)].req,JSON.parse(text),new Date().toISOString());
        update(api.preview(current().rows,{kind:api.resultsKind,results:[result]}));
      } catch(err) {error(err instanceof SyntaxError?'Paste the complete JSON from the Microsoft query.':err.message);}
    };
    $('retail-list').onchange=e=>{
      const i=e.target.dataset.price;
      if(i===undefined) return;
      const group=results.matched[Number(i)];
      if(e.target.checked) selected.add(group); else selected.delete(group);
      summary();
    };
    $('retail-all').onchange=e=>{
      selected.clear();
      if(e.target.checked) for(const group of results.matched) selected.add(group);
      render();
    };
    $('retail-tab').onchange=e=>{tab=e.target.value;offset=0;render();};
    click('retail-prev',()=>{offset-=limit;render();$('retail-tab').focus();});
    click('retail-next',()=>{offset+=limit;render();$('retail-tab').focus();});
    click('retail-reset',()=>update(null));
    click('retail-missing',()=>{
      $('retail-tab').value=tab='missing';
      offset=0;
      render();
      $('retail-tab').focus();
    });
    update(null);
  }
  click('retail',openRetail);
})();
