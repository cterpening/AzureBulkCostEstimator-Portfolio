(()=>{
  'use strict';
  const {$,esc,qty,money,text,click,options,id,modal,dialog,error,toast,download,setPlan,current,active} = PlannerUI;
  const fields=Object.keys(PlanImport.fields);
  const progress=plan=>{
    const warning=PlannerUI.forecastWarning(plan);
    const gaps=qty(plan.missing)+(warning?' unpriced':' incomplete');
    return warning?gaps+' · '+warning:gaps;
  };
  const services=[...PlanServices.search(),"Custom meter"];
  let serial=0;
  const template=()=>download('resource-template.csv','\uFEFF'+PlanFiles.template());
  click('template',template);
  function choose(plan=false) {
    const picker=document.createElement('input');
    picker.type='file';picker.accept=plan?'.csv,.xlsx,.json,.gz':'.csv,.xlsx,.gz';
    picker.onchange=()=>{if (picker.files[0]) read(picker.files[0]);};
    picker.click();
  }
  click('open',()=>choose(true));
  click('drop',()=>choose());
  click('import',()=>choose());
  function guideList(names,region) {
    const guides=names.map(name=>region?{...PlanExamples[name],region}:PlanExamples[name]);
    const [first]=guides;
    const lines=guides.map(r=>[r.quantity+' '+r.service,r.region,r.sku,r.unit,
      ...(r.scope?['',r.scope]:[])].join(' | ')).join('\n');
    const advice={
      'Container Apps':'The CPU grant is assumed to be used elsewhere. Deduct eligible seconds only once per subscription.',
      'Red Hat OpenShift':'Three 8-vCPU workers for 100 hours use 600 blocks of 4 vCPU-hours. Price the infrastructure separately.',
      'Managed Grafana':'One X1 workspace uses two standard units. Check active users separately.',
      'Load Balancer':'This example prices one additional rule above the first five. Include the base bundle separately.'
    };
    const limit='Check related charges, eligibility and shared grants before using a total.';
    let hint;
    if(guides.length===1) {
      const rule=PlanRetail.pricingRule(first);
      const path=rule||PlanRetail.linux(first)?'Use Find retail rates after adding the row.':'Use a verified quote or exact meter ID.';
      const note=advice[first.service]||rule?.usageNote||PlanServices.services[first.service][3];
      hint=`${qty(first.quantity)} × ${qty(first.usage)} ${first.unit} each. ${note} ${path} ${limit}`;
    } else {
      const retail=guides.filter(r=>PlanRetail.linux(r)||PlanRetail.pricingRule(r)).length;
      hint=`${qty(guides.length)} separate starting charges. Retail lookup · ${retail}. Quote or meter ID · ${guides.length-retail}. Replace example groups and readings with your own. ${limit}`;
    }
    return {guides,lines,readings:guides.map(r=>r.usage),hint};
  }
  function paste(selection) {
    const custom=Array.isArray(selection?.names)?selection:null;
    let draft, page=0, choices=new Map();
    const size=12, groups=new Map(), selected=new Map();
    dialog('Build an import sheet',`<label>Start with<select id="paste-kind"><option value="list">A list of services and counts</option><option value="table">Spreadsheet rows with a header</option></select></label>
      <p id="paste-help"></p>
      <textarea id="pasted" aria-label="Resources to paste" maxlength="2000000"></textarea>
      <div id="list-examples">
        <label>Example inventory
          <select id="example-kind">
            <option value="mixed">Mixed Azure services</option>
            <option value="jobs">Container jobs and updates</option>
            <option value="logs">Shared log ingestion</option>
            <option value="months">Flow logs across two months and subscriptions</option>
            <option value="pushes">Notification Hubs</option>
            <option value="dns">DNS zones and queries</option>
            <option value="language">Language features sharing one price</option>
            <option value="vault">Key Vault operations and active keys</option>
            <option value="registry">Registry storage and builds</option>
            <option value="recovery">Recovery across two US regions</option>
            <option value="workflow">Workflow and shared blob storage</option>
            <option value="documents">Document extraction and model tokens</option>
            <option value="domain">Domain replica and load balancing</option>
            <option value="vpn">VPN gateways and extra connections</option>
            <option value="wan">Virtual WAN and ExpressRoute scale</option>
            <option value="hours">Policies and integration accounts</option>
            <option value="storage">NetApp hot and cool capacity</option>
            <option value="cassandra">Cassandra nodes and backups</option>
            <option value="database">DocumentDB with high availability</option>
            <option value="endpoint">ML training and online replicas</option>
            <option value="gateway">API Management scale and requests</option>
            <option value="sentinel">Sentinel retention and custom graphs</option>
            <option value="ledger">Ledger storage above the allowance</option>
            <option value="policy">DNS policy and domain lists</option>
            <option value="nodes">Automation across two accounts</option>
            <option value="desktop">Virtual Desktop and external access</option>
            <option value="fleet">5,000 VMs and disks across five regions</option>
            <option value="bulk">10,000 Service Bus rows</option>
            ${custom?'<option value="selection">Selected examples</option>':''}
            <optgroup label="One starting charge">
              ${Object.keys(PlanExamples).sort().map(name=>`<option value="guide/${esc(name)}">${esc(name)}</option>`).join('')}
            </optgroup>
          </select>
        </label>
        <button type="button" class="btn" id="try-list">Try an example list</button>
      </div>
      <div id="example-guide" class="help-box" hidden>
        <strong>Fictional inventory · prices left blank</strong>
        <p id="example-hint"></p>
        <div class="bar">
          <button type="button" class="btn" id="example-usage">Apply fictional usage</button>
          <button type="button" class="text-button" id="example-clear">Clear example</button>
        </div>
      </div>
      <small id="paste-example" hidden><a href="https://github.com/cterpening/AzureBulkCostEstimator-Portfolio/blob/main/QUOTE-SCENARIOS.md#try-the-inventory" target="_blank" rel="noopener noreferrer">Open a 16-row CSV example with fictional quotes</a> to see how to enter shared allowances, tiers and license costs.</small>
      <details id="find-types"><summary>Find a service or search ${qty(PlanSheet.typeCount)} resource types</summary>
        <input type="search" id="type-search" aria-label="Find Azure services and resource types" maxlength="128" placeholder="e.g. virtual network, OpenAI, Microsoft.Web">
        <small id="type-status" role="status"></small>
        <div id="type-results"></div>
        <button type="button" class="text-button" id="more-types" hidden>More results</button>
      </details>
      <label id="list-region-wrap">Default region for blank entries (optional)
        <input id="list-region" list="list-regions" placeholder="Search by region name or ARM code" maxlength="80" autocomplete="off">
        <datalist id="list-regions">${PlanRegions.options(false)}</datalist>
        <small id="list-region-note" role="status">Regions in your list take priority. Check billing locations on related charges separately.</small>
      </label>
      <div id="paste-preview" hidden>
        <details id="extras"><summary id="extras-summary"></summary>
          <p>Add one blank row per matching line. Skip charges already in the list. Count shared resources and allowances only once.</p>
          <div id="meter-options"></div>
        </details>
        <div class="sheet-ready bar">
          <div><strong id="sheet-size" role="status"></strong><small id="sheet-info"></small></div>
          <button class="btn primary" type="button" id="list-excel">Download Excel ↓</button>
        </div>
        <div class="bar review-bar"><strong id="match-count" role="status"></strong>
          <label class="inline"><input id="unmatched" type="checkbox">Only unresolved</label></div>
        <div id="list-search-wrap">
          <div class="list-progress"><strong id="list-ready" role="status"></strong>
            <progress id="list-progress" aria-labelledby="list-ready"></progress>
            <small>A line can need several fixes. Verify prices and related charges after import.</small>
          </div>
          <div class="form-grid">
            <label>Show lines<select id="list-step"></select></label>
            <label>Find lines<input id="list-search" type="search" placeholder="Service, region, SKU, unit or #42" maxlength="128" autocomplete="off"></label>
          </div>
          <small id="list-hits" role="status"></small>
        </div>
        <small id="match-guide">Review flagged counts before setting usage. Choose a region and SKU first when known. Use Custom meter to keep a name and fill its unit later, or finish unresolved lines in Excel.</small>
        <button class="text-button" type="button" id="custom-batch" hidden></button>
        <small id="list-offer-note" role="status"></small>
        <div id="match-list"></div>
        <div class="bar table-end" id="match-pages">
          <span id="match-range"></span><div class="row">
            <button type="button" id="match-prev" aria-label="Previous matches">‹</button>
            <button type="button" id="match-next" aria-label="Next matches">›</button>
          </div>
        </div>
      </div>`,'Add to plan',async()=>{
        if ($('paste-kind').value==='table') {
          if (PlanFocus.detects($('pasted').value)) return focusPreview($('pasted').value);
          const records=PlanImport.csv($('pasted').value,true);
          return mapSheet({sheets:['Clipboard'],read:async()=>records},'Clipboard',++serial);
        }
        const plan=current();
        const {rows}=buildList();
        setPlan({...plan,rows:plan.rows.concat(rows)},undefined,true);
      },true);
    click('list-excel',()=>{
      try {
        error();
        const sheet=PlanSheet.inventory(buildList());
        const data=PlanWorkbook.inventory(sheet,PlanServices.services,PlanGuide.guides,PlanRetail);
        if(data.length>25*1024*1024) throw Error('This workbook exceeds 25 MiB. Split your list to keep each workbook importable.');
        download('azure-import.xlsx',data,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        text('sheet-info','Edit Inventory, then import it here. Keep the row IDs to avoid duplicates.');
      } catch(e) {error(e.message);}
    });
    let fallbackRegion='';
    const resolved=i=>PlanSheet.resolve(draft,i,choices.get(draft.matches[i].number)?.service,fallbackRegion);
    $('list-region').oninput=()=>{
      const value=$('list-region').value.trim();
      fallbackRegion=PlanRegions.canonical(value);
      text('list-region-note',value?PlanRegions.note(value)+' Existing regions stay unchanged.':
        'Regions in your list take priority. Check billing locations on related charges separately.');
      if(draft && !$('paste-preview').hidden) {
        let cleared=0;
        draft.matches.forEach((m,i)=>{
          if (m.offer && !resolved(i).offered) {delete m.offer;cleared++;}
        });
        if(cleared) text('list-offer-note','Region changed. Choose a SKU again for '+qty(cleared)+' affected lines.');
        showMatches();
      }
    };
    const matchKey=i=>draft.matches[i].label.toLowerCase();
    // Generated charges may not have a SKU or region yet. Compare the
    // service and billing unit, but never merge rows on that evidence.
    const existing=new Map();
    const target=(service,unit)=>JSON.stringify([service,unit]);
    const overlap=document.createElement('div');
    overlap.id='extra-review';
    overlap.className='issues';
    overlap.setAttribute('role','status');
    $('extras').after(overlap);
    function sizePreview() {
      let extra=0;
      const additions=new Map();
      for(const [parent,{count,row,meters}] of groups) {
        const choices=selected.get(parent);
        if (!choices?.size) continue;
        for(const meter of meters) {
          if (!choices.has(meter.label)) continue;
          const service=meter.service||row.service;
          const key=target(service,meter.unit);
          if (!additions.has(key)) additions.set(key,{service,unit:meter.unit,count:0,parents:[]});
          const charge=additions.get(key);
          charge.count+=count;
          charge.parents.push(`${qty(count)} from ${parent}`);
          extra+=count;
        }
      }
      const warnings=[];
      for(const [key,charge] of additions) {
        const seen=existing.get(key);
        if (!seen && charge.count===1) continue;
        const parts=charge.parents;
        if (seen?.pasted) parts.push(qty(seen.pasted)+' already in the list');
        if (seen?.planned) parts.push(qty(seen.planned)+' already in the plan');
        warnings.push(`<p><strong>${esc(charge.service)} · ${esc(charge.unit)}</strong> — ${esc(parts.join(', '))}.
          ${seen?.included?'The plan already deducts included units. Check the allowance before applying it again.':''}</p>`);
      }
      overlap.hidden=!warnings.length;
      overlap.innerHTML=warnings.length?`<strong>Check for double counting</strong>
        <p>Keep separate rows for distinct usage. Remove any charges already covered by another row.</p>
        ${warnings.slice(0,3).join('')}
        ${warnings.length>3?`<details><summary>${qty(warnings.length-3)} more to review</summary>${warnings.slice(3).join('')}</details>`:''}`:'';
      const total=draft.rows.length+extra;
      const tooMany=total>10000;
      const combined=current().rows.length+total>10000;
      $('list-excel').disabled=tooMany;
      $('submit').disabled=combined || draft.matches.some(m=>m.unresolved&&!choices.has(m.number));
      text('sheet-size',`${qty(total)} Excel ${total===1?'row':'rows'}${extra?' · '+qty(extra)+' extra':''}`);
      text('sheet-info',tooMany?'Over 10,000 rows. Remove extra charges or split your list.':
        'Includes your original list on Review. Fill in blank units before pricing.');
      error(combined?'A plan supports 10,000 rows including extra charges. Split the list or remove charges.':'');
    }
    function showExtras() {
      existing.clear();
      function remember(row,source) {
        const key=target(row.service,row.unit);
        if (!existing.has(key)) existing.set(key,{pasted:0,planned:0,included:false});
        const seen=existing.get(key);
        seen[source]++;
        if (row.included>0) seen.included=true;
      }
      for (const row of current().rows) remember(row,'planned');
      groups.clear();
      for(let i=0;i<draft.rows.length;i++) {
        const {row,standard}=resolved(i);
        remember(row,'pasted');
        if (!standard) continue;
        const group=PlanReview.variantKey(row), meters=PlanReview.choices(row);
        if (!meters.length) continue;
        if (!groups.has(group)) groups.set(group,{row,meters,count:0,hint:PlanReview.alternative(row)?.hint||PlanChargeGuides[row.service]?.scope});
        groups.get(group).count++;
      }
      for(const key of selected.keys()) if(!groups.has(key)) selected.delete(key);
      $('extras').hidden=!groups.size;
      const serviceCount=new Set([...groups.values()].map(g=>g.row.service)).size;
      text('extras-summary',`Add related charges · ${serviceCount} ${serviceCount===1?'service':'services'}`);
      $('meter-options').innerHTML=Array.from(groups,([service,{count,row,meters,hint}])=>
        `<fieldset><legend>${esc(service)} · ${qty(count)} ${count===1?'line':'lines'}</legend>`+
        (hint?'<small>'+esc(hint)+'</small>':'')+
        meters.map((meter,index)=>{
          const billed=meter.service||row.service;
          const collision=existing.has(target(billed,meter.unit));
          return `<label class="inline"><input type="checkbox" data-parent="${esc(service)}" data-meter="${index}"
              ${selected.get(service)?.has(meter.label)?'checked':''}>
            <span>${esc(meter.label)} · ${esc(meter.unit)}
            ${collision?`<strong>Check for overlap with ${esc(billed)} in your list or plan.</strong>`:''}
            <small>${esc(meter.hint)}</small></span></label>`;
        }).join('')+'</fieldset>').join('');
      sizePreview();
    }
    $('meter-options').onchange=e=>{
      const input=e.target, service=input.dataset.parent;
      const {label}=groups.get(service).meters[input.dataset.meter];
      if (!selected.has(service)) selected.set(service,new Set());
      const list=selected.get(service);
      if (input.checked) list.add(label);
      else list.delete(label);
      sizePreview();
    };
    const findLines=$('list-search'), step=$('list-step');
    const filters={
      all:'All lines', count:'Billing count', region:'Missing region', unit:'Missing unit',
      usage:'Missing usage', pricing:'SKU, group or quote', ready:'Ready for lookup'
    };
    let reviewLines=[];
    // Check the same local input rules as a retail request. This never
    // contacts Microsoft or assumes that a SKU is available in a region.
    function lineChecks(i,pending) {
      if (pending) return {};
      const {row}=resolved(i);
      const issues={count:!row.quantity,region:!row.region,unit:!row.unit,usage:row.usage===null};
      if (row.region && row.unit) {
        try {
          PlanRetail.request(row);
          PlanRetail.checkScope(row);
        } catch(e) {
          issues.pricing=e.message;
        }
      }
      issues.ready=!Object.values(issues).some(Boolean);
      return issues;
    }
    function refreshSteps(indexes,pending) {
      reviewLines=indexes.map(i=>lineChecks(i,pending(i)));
      const selected=step.value;
      const counts={all:indexes.length};
      step.innerHTML=Object.entries(filters).map(([id,label])=>{
        if (id!=='all') counts[id]=reviewLines.reduce((n,r)=>n+Number(!!r[id]),0);
        return `<option value="${id}">${label} · ${qty(counts[id])}</option>`;
      }).join('');
      step.value=selected||'all';
      $('list-progress').max=counts.all;
      $('list-progress').value=counts.ready;
      text('list-ready',`${qty(counts.ready)} of ${qty(counts.all)} pasted ${counts.all===1?'line':'lines'} ready for a rate lookup`);
    }
    step.onchange=()=>{page=0;$('unmatched').checked=false;showMatches(true);};
    findLines.oninput=()=>{page=0;showMatches(true);};
    findLines.onkeydown=e=>{
      if (e.key==='Enter') {
        e.preventDefault();
        $('match-list').querySelector('select')?.focus();
      }
    };
    function showMatches(searchOnly=false) {
      const {matches,rows}=draft;
      // Changing the region or SKU invalidates the user's count decision,
      // even if they later switch back to the previous offer.
      let reset=0;
      for (const [i,m] of matches.entries()) {
        if (m.confirmed && !resolved(i).confirmedCount) {
          delete m.confirmed;
          delete m.reading;
          reset++;
        }
      }
      if (reset) text('list-offer-note',`Check the count and usage again on ${qty(reset)} changed ${reset===1?'line':'lines'}.`);
      $('example-usage').hidden=!example?.readings || matches.some(m=>m.reading);
      const pending=i=>matches[i].unresolved && !choices.has(matches[i].number);
      const indexes=rows.map((_,i)=>i);
      const unknown=indexes.filter(pending);
      const query=findLines.value.trim().toLowerCase();
      if (!searchOnly) refreshSteps(indexes,pending);
      const mode=step.value, filtered=mode!=='all';
      const batch=unknown.filter(i=>!matches[i].ambiguous);
      const canUndo=Array.from(choices.values()).some(c=>c.batch);
      $('custom-batch').hidden=!!query || filtered || (batch.length<2 && !canUndo);
      text('custom-batch',canUndo?'Undo bulk custom meters':`Keep ${qty(batch.length)} lines as custom meters`);
      click('custom-batch',()=>{
        if (canUndo) {
          for(const [number,c] of choices) if(c.batch) choices.delete(number);
        } else for (const i of batch) {
          const {number,original}=matches[i];
          choices.set(number,{original,service:'Custom meter',batch:true});
        }
        page=0;
        showMatches();
      });
      const filter=$('unmatched');
      if (!unknown.length) filter.checked=false;
      filter.disabled=!unknown.length;
      text('match-count',`${qty(rows.length)} ${rows.length===1?'line':'lines'} · ${unknown.length?qty(unknown.length)+' unresolved':'Ready to add'}`);
      const batches=new Map();
      for(const m of matches) if (m.reading) batches.set(m.reading,(batches.get(m.reading)||0)+1);
      for(const m of matches) if (m.offer) batches.set(m.offer,(batches.get(m.offer)||0)+1);
      for(const m of matches) if (m.confirmed) batches.set(m.confirmed,(batches.get(m.confirmed)||0)+1);
      const candidates=filter.checked?unknown:filtered?indexes.filter(i=>reviewLines[i][mode]):indexes;
      const words=query.split(/\s+/);
      const visible=query?candidates.filter(i=>{
        const {original,number}=matches[i];
        const {row}=resolved(i);
        const label=[original,row.service,row.region,row.sku,row.unit,row.scope,row.subscription,row.month].join(' ').toLowerCase();
        return words.every(word=>/^#\d+$/.test(word)?word==='#'+number:label.includes(word));
      }):candidates;
      text('list-hits',query||filtered?(visible.length?qty(visible.length)+(visible.length===1?' match':' matches'):'No matching lines')+
        '. Filters only change the preview. Batch actions, Excel and Add to plan use the full list.':'');
      page=Math.max(0,Math.min(page,Math.ceil(visible.length/size)-1));
      const first=page*size;
      $('match-pages').hidden=visible.length<=size;
      text('match-range',`${qty(first+1)}–${qty(Math.min(first+size,visible.length))} of ${qty(visible.length)}`);
      $('match-prev').disabled=!page;
      $('match-next').disabled=first+size>=visible.length;
      $('match-list').innerHTML=visible.slice(first,first+size).map(i=>{
        const {original,number,ambiguous,indexed,type,candidates,suggestions}=matches[i];
        const {row,check,needsUnit,offered,inputCount,confirmedCount}=resolved(i);
        const countSize=batches.get(matches[i].confirmed)||0;
        const offers=pending(i)?[]:PlanSheet.listOffers(row);
        const batchSize=batches.get(matches[i].offer)||0;
        const readingSize=batches.get(matches[i].reading)||0;
        const workspace=matchKey(i)==='workspace';
        const suggested=workspace?PlanImport.workspaceChoices:suggestions;
        const choicesForRow=[...new Set([...suggested,...services])];
        if (!pending(i) && !choicesForRow.includes(row.service)) choicesForRow.unshift(row.service);
        const repeated=!query && !filtered && !ambiguous && pending(i) && unknown.some(j=>i!==j && matchKey(i)===matchKey(j));
        const detail=workspace?'Which workspace is this? Choose the matching service and check its billing unit.':
          ambiguous?'Choose the billable service. '+(candidates||type):
          indexed?'Azure resource identified. Check the meter for '+(candidates||type)+'.':
          'Kept as entered in Excel. Add the billing unit from your quote.';
        return `<div class="match-line${pending(i)?' needs-choice':''}">
          <div><small>Line ${number}${row.region?' · '+esc(row.region):''}</small>${esc(original)}</div>
          <select data-index="${i}" aria-label="Service for line ${number}"><option value="" disabled ${pending(i)?'selected':''}>Choose service…</option>${options(choicesForRow,pending(i)?'':row.service)}</select>
          <div><small>Count</small>${qty(row.quantity)}</div><div><small>Unit</small>${needsUnit?'—':esc(row.unit)}</div>
          ${pending(i)||check?`<small class="${workspace?'workspace-help':'meter-help'}">${esc(pending(i)?detail:check)}</small>`:''}
          ${mode==='pricing'?`<small class="meter-help">${esc(reviewLines[i].pricing)}</small>`:''}
          ${offered?`<div class="list-sku"><strong>${esc(row.sku)}</strong>
            <button type="button" class="text-button" data-clear-offer="${i}" aria-label="Clear SKU for line ${number}">Clear SKU</button>
            ${batchSize>1?`<button type="button" class="text-button" data-undo-batch="${i}">Undo batch (${qty(batchSize)})</button>`:''}</div>`:
            offers.length?`<div class="list-sku"><button class="text-button" type="button" data-offer-line="${i}" aria-label="Choose SKU for line ${number}">Choose SKU</button>
              <small>${qty(offers.length)} ${offers.length===1?'option':'options'} for this unit · optional</small></div>`:''}
          ${!pending(i) && check && inputCount && row.unit?`<div class="list-sku">
            ${confirmedCount?`<strong>Count confirmed</strong>
              <button type="button" class="text-button" data-clear-count="${i}" aria-label="Clear count and usage for line ${number}">Clear count and usage</button>
              ${countSize>1?`<button type="button" class="text-button" data-undo-count="${i}">Undo counts and usage (${qty(countSize)})</button>`:''}`:
              `<button class="text-button" type="button" data-count-line="${i}" aria-label="Review count for line ${number}">Review count</button>
              <small>${qty(inputCount)} in source · billing count blank</small>`}
          </div>`:''}
          ${!pending(i) && row.quantity && row.unit?`<div class="list-sku">
            ${row.usage===null?`<button type="button" class="text-button" data-usage-line="${i}" aria-label="Set usage for line ${number}">Set usage</button>
              <small>Per resource or combined</small>`:`<strong>${qty(row.usage)} ${esc(row.unit)} · ${row.usageBasis==='combined'?'combined':'per resource'}</strong>
              <button type="button" class="text-button" data-clear-usage="${i}" aria-label="Clear usage for line ${number}">Clear usage</button>
              ${readingSize>1?`<button type="button" class="text-button" data-undo-usage="${i}">Undo usage (${qty(readingSize)})</button>`:''}`}
          </div>`:''}
          ${repeated?`<label class="inline"><input type="checkbox" id="repeat-${i}">Apply my choice to all unresolved “${esc(matches[i].label)}” lines</label>`:''}
        </div>`;
      }).join('');
      if (!searchOnly) showExtras();
    }
    function reviewCount(button,i) {
      $('list-offer-picker')?.remove();
      $('list-usage-picker')?.remove();
      $('list-count-picker')?.remove();
      const {row,check,inputCount}=resolved(i), number=draft.matches[i].number;
      const targets=PlanSheet.countTargets(draft,choices,fallbackRegion,i);
      if (!targets.length) return;
      const total=targets.reduce((sum,j)=>sum+draft.rows[j].quantity,0);
      const picker=document.createElement('section');
      picker.id='list-count-picker';
      picker.setAttribute('aria-label','Review billing count for line '+number);
      picker.innerHTML=`
        <div class="bar"><strong>${esc(row.service)} · Line ${number}<small>${esc([row.region,row.sku,row.unit,row.scope,row.subscription,row.month].filter(Boolean).join(' · '))}</small></strong>
          <button type="button" class="text-button" id="list-count-close">Close</button></div>
        <p>${esc(check)}</p>
        <label class="inline" ${targets.length>1?'':'hidden'}><input type="checkbox" id="list-count-all">
          <span>Use each line’s own count on ${qty(targets.length)} matching lines across all pages
          <small>Same service, billing unit, region, SKU, meter ID, pricing group, subscription and month.</small></span></label>
        <div class="preview-box" role="status" id="list-count-preview"></div>
        <small>Confirm only if these are billing quantities. Close to leave them blank for Excel. Extra charges keep separate counts.</small>
        <button type="button" class="btn" id="list-count-apply">Confirm billing count</button>`;
      button.closest('.match-line').after(picker);
      const all=$('list-count-all'), apply=$('list-count-apply');
      function preview() {
        const n=all.checked?targets.length:1;
        text('list-count-preview',qty(n)+(n===1?' line':' lines')+' · Billing count '+qty(all.checked?total:inputCount));
        text('list-count-apply',n===1?'Confirm billing count':'Confirm all '+qty(n)+' counts');
      }
      all.onchange=preview;
      function close(){picker.remove();button.focus();}
      click('list-count-close',close);
      picker.onkeydown=e=>{if (e.key==='Escape') {e.preventDefault();close();}};
      apply.onclick=()=>{
        try {
          const n=PlanSheet.confirmCounts(draft,choices,fallbackRegion,i,all.checked);
          text('list-offer-note',`Confirmed counts on ${qty(n)} ${n===1?'line':'lines'}. Set usage next or finish in Excel.`);
          showMatches();
          $('match-list').querySelector(`[data-usage-line="${i}"]`)?.focus();
        } catch(e) {error(e.message);}
      };
      preview();
      (targets.length>1?all:apply).focus();
    }
    function chooseUsage(button,i) {
      $('list-count-picker')?.remove();
      $('list-offer-picker')?.remove();
      $('list-usage-picker')?.remove();
      const {row}=resolved(i), number=draft.matches[i].number;
      const targets=PlanSheet.usageTargets(draft,choices,fallbackRegion,i);
      const quantity=targets.reduce((n,j)=>n+draft.rows[j].quantity,0);
      const picker=document.createElement('section');
      picker.id='list-usage-picker';
      picker.setAttribute('aria-label','Monthly usage for line '+number);
      picker.innerHTML=`
        <div class="bar"><strong>${esc(row.service)} · Line ${number}<small>${esc([row.region,row.sku,row.meterId,row.scope,row.subscription,row.month].filter(Boolean).join(' · '))}</small></strong>
          <button type="button" class="text-button" id="list-usage-close">Close</button></div>
        <div class="form-grid">
          <label>Monthly usage (${esc(row.unit)})
            <input type="text" inputmode="decimal" id="list-usage-value" autocomplete="off" maxlength="24"></label>
          <label>Usage basis<select id="list-usage-basis">
            <option value="">Choose how to count</option>
            <option value="each">Per resource</option>
            <option value="combined">Combined for each line</option>
          </select></label>
        </div>
        <label class="inline" ${targets.length>1?'':'hidden'}><input type="checkbox" id="list-usage-all">
          <span>Fill ${qty(targets.length)} blank readings across all pages
          <small>Same service, billing unit, region, SKU, meter ID, pricing group, subscription and month.</small></span></label>
        <small id="list-usage-preview" role="status"></small>
        <button type="button" class="btn" id="list-usage-apply" disabled>Set usage</button>`;
      button.closest('.match-line').after(picker);
      const value=$('list-usage-value'), basis=$('list-usage-basis'), all=$('list-usage-all');
      const apply=$('list-usage-apply');
      function preview() {
        const count=all.checked?targets.length:1, resources=all.checked?quantity:row.quantity;
        apply.disabled=true;
        try {
          const total=PlanSheet.usageTotal(value.value.trim(),basis.value,count,resources);
          const factor=basis.value==='each'?qty(resources)+(resources===1?' resource':' resources'):qty(count)+(count===1?' line':' lines');
          const unit=total!=='1' && ['hour','day','month'].includes(row.unit)?row.unit+'s':row.unit;
          text('list-usage-preview',`${qty(Number(value.value))} × ${factor} = ${total} ${unit} before allowances. `+
            (basis.value==='combined'?'The same total goes on each selected line.':'Each resource uses the entered amount.'));
          apply.disabled=false;
        } catch(e) {
          text('list-usage-preview',value.value.trim()?e.message:'Enter the monthly reading. Leave unknown usage blank.');
        }
      }
      function close() {picker.remove();button.focus();}
      click('list-usage-close',close);
      picker.onkeydown=e=>{
        if (e.key==='Escape') {e.preventDefault();close();}
        if (e.key==='Enter' && e.target===value) {e.preventDefault();basis.focus();}
      };
      apply.onclick=()=>{
        try {
          const n=PlanSheet.setUsage(draft,choices,fallbackRegion,i,value.value.trim(),basis.value,all.checked);
          text('list-offer-note',`Set monthly usage on ${qty(n)} ${n===1?'line':'lines'}. Prices remain blank.`);
          showMatches();
          $('match-list').querySelector(`[data-clear-usage="${i}"]`)?.focus();
        } catch(e) {error(e.message);}
      };
      value.oninput=basis.onchange=all.onchange=preview;
      preview();
      value.focus();
    }
    function selectSku(button,i) {
      $('list-count-picker')?.remove();
      $('list-usage-picker')?.remove();
      $('list-offer-picker')?.remove();
      const {row}=resolved(i);
      const rules=PlanSheet.listOffers(row);
      const count=PlanSheet.offerTargets(draft,choices,fallbackRegion,i).length;
      const picker=document.createElement('section');
      picker.id='list-offer-picker';
      picker.setAttribute('aria-label','Choose SKU for line '+draft.matches[i].number);
      picker.innerHTML=`
        <div class="bar"><strong>${esc(row.service)} · ${esc(row.region)}<small>${esc(row.unit)}</small></strong>
          <button type="button" class="text-button" id="list-offer-close">Close</button></div>
        <label>Find a SKU<input type="search" id="list-offer-search" placeholder="SKU, product or meter"></label>
        <label>Retail offer<select id="list-offer"></select></label>
        <small id="list-offer-details" role="status"></small>
        <label class="inline" ${count>1?'':'hidden'}><input type="checkbox" id="list-offer-all">
          <span>Use this SKU on all ${qty(count)} matching lines across pages.
            <small>Same service, unit, region, pricing group, subscription and month. Only blank SKUs without a meter ID.</small></span></label>
        <button type="button" class="btn" id="list-offer-apply">Set SKU</button>`;
      button.closest('.match-line').after(picker);
      const search=$('list-offer-search'), select=$('list-offer'), all=$('list-offer-all');
      function detail() {
        all.checked=false;
        const rule=rules.find(r=>r.sku===select.value);
        $('list-offer-apply').disabled=!rule;
        text('list-offer-details',rule?[
          rule.product+' · '+rule.meter+'.',rule.usageNote,
          rule.thresholds?'Confirm a pricing group before lookup.':'', 'Check regional availability when pricing.'].filter(Boolean).join(' '):
          select.disabled?'No matching offer. Try a different keyword.':'Only the SKU changes. Add usage and verify the price separately.');
      }
      function filter() {
        const words=search.value.toLowerCase().trim().split(/\s+/);
        const visible=rules.filter(r=>{
          const label=[r.sku,r.product,r.apiSku,r.meter].join(' ').toLowerCase();
          return words.every(word=>label.includes(word));
        });
        select.innerHTML='<option value="">Choose a SKU…</option>'+options(visible.map(r=>r.sku));
        select.disabled=!visible.length;
        detail();
      }
      function close() {picker.remove();button.focus();}
      picker.onkeydown=e=>{
        if (e.key==='Escape') {e.preventDefault();close();}
        if (e.key==='Enter' && e.target===search) {e.preventDefault();select.focus();}
      };
      click('list-offer-close',close);
      click('list-offer-apply',()=>{
        try {
          const n=PlanSheet.chooseOffer(draft,choices,fallbackRegion,i,select.value,all.checked);
          text('list-offer-note',`Set ${select.value} on ${qty(n)} ${n===1?'line':'lines'}. Prices remain blank.`);
          showMatches();
          $('match-list').querySelector(`[data-clear-offer="${i}"]`)?.focus();
        } catch(e) {error(e.message);}
      });
      search.oninput=filter;
      select.onchange=detail;
      filter();
      search.focus();
    }
    $('match-list').onclick=e=>{
      const button=e.target.closest('button');
      if(!button) return;
      if (button.hasAttribute('data-count-line')) reviewCount(button,Number(button.dataset.countLine));
      if (button.hasAttribute('data-clear-count') || button.hasAttribute('data-undo-count')) {
        const {clearCount,undoCount}=button.dataset, i=Number(clearCount??undoCount);
        const n=PlanSheet.undoCounts(draft,choices,fallbackRegion,i,undoCount!==undefined);
        text('list-offer-note',`Cleared counts and usage on ${qty(n)} ${n===1?'line':'lines'}. Original counts remain on Review.`);
        showMatches();
        $('match-list').querySelector(`[data-count-line="${i}"]`)?.focus();
      }
      if (button.hasAttribute('data-usage-line')) chooseUsage(button,Number(button.dataset.usageLine));
      if (button.hasAttribute('data-clear-usage') || button.hasAttribute('data-undo-usage')) {
        const {clearUsage,undoUsage}=button.dataset, i=Number(clearUsage??undoUsage);
        const batch=draft.matches[i].reading;
        const lines=undoUsage===undefined?[draft.matches[i]]:draft.matches.filter(m=>m.reading===batch);
        for (const m of lines) delete m.reading;
        text('list-offer-note','Cleared usage on '+qty(lines.length)+(lines.length===1?' line.':' lines.'));
        showMatches();
        $('match-list').querySelector(`[data-usage-line="${i}"]`)?.focus();
      }
      if (button.hasAttribute('data-offer-line')) selectSku(button,Number(button.dataset.offerLine));
      if (button.hasAttribute('data-undo-batch')) {
        const i=Number(button.dataset.undoBatch);
        const batch=draft.matches[i].offer;
        let n=0;
        for (const m of draft.matches) if (m.offer===batch) {delete m.offer;n++;}
        text('list-offer-note','Cleared the batch selection on '+qty(n)+' lines.');
        showMatches();
        $('match-list').querySelector(`[data-offer-line="${i}"]`)?.focus();
      }
      if (button.hasAttribute('data-clear-offer')) {
        const i=Number(button.dataset.clearOffer);
        delete draft.matches[i].offer;
        text('list-offer-note','Cleared the SKU on line '+draft.matches[i].number+'.');
        showMatches();
        $('match-list').querySelector(`[data-offer-line="${i}"]`)?.focus();
      }
    };
    $('match-list').onchange=e=>{
      if (!e.target.matches('select[data-index]')) return;
      const i=Number(e.target.dataset.index);
      delete draft.matches[i].offer;
      if (draft.matches[i].reading) {
        delete draft.matches[i].reading;
        text('list-offer-note','Service changed. Enter usage again on line '+draft.matches[i].number+'.');
      }
      const all=$('repeat-'+i)?.checked;
      draft.matches.forEach(({number,original,unresolved},j)=>{
        if (j===i || (all && unresolved && !choices.has(number) && matchKey(j)===matchKey(i)))
          choices.set(number,{original,service:e.target.value});
      });
      showMatches();
      const list=$('match-list');
      (list.querySelector(`[data-index="${i}"]`) || list.querySelector('select') || findLines).focus({preventScroll:true});
    };
    $('unmatched').onchange=()=>{page=0;step.value='all';showMatches(true);};
    click('match-prev',()=>{page--;showMatches();$('match-count').scrollIntoView({block:'nearest'});});
    click('match-next',()=>{page++;showMatches();$('match-count').scrollIntoView({block:'nearest'});});
    function review() {
      const table=$('paste-kind').value==='table';
      error();
      $('submit').disabled=!$('pasted').value.trim();
      text('submit',table?'Match columns':'Add to plan');
      text('paste-help',table?'Copy your column headings and data together. Match your columns next.':
        'One Azure service or resource type per line. Use count and service | region | SKU | billing unit | meter ID | pricing group | subscription | YYYY-MM. Only the service is required.');
      $('pasted').placeholder=table?'Name,Service,Quantity\nFront end,VMs,4':'4 VMs | eastus | Standard_D2s_v5 | hour\n4 managed disks\nAzure OpenAI\nMicrosoft.Web/sites';
      $('paste-preview').hidden=true;
      findLines.value='';
      step.value='all';
      $('unmatched').checked=false;
      text('list-offer-note','');
      $('paste-example').hidden=!table || !!$('pasted').value.trim();
      $('find-types').hidden=table;
      $('list-region-wrap').hidden=table;
      $('list-examples').hidden=table || !!$('pasted').value.trim();
      if (example && $('pasted').value!==example.lines) {
        // A pasted replacement is user input. Never attach preset related
        // charges or sample quantities from an earlier example to it.
        if (example.extras) selected.delete(example.extras[0]);
        for (const m of draft?.matches || []) {
          if (m.example) delete m.reading;
          delete m.confirmed;
        }
        example=null;
      }
      $('example-guide').hidden=table || !example;
      if(!$('pasted').value.trim()) {choices.clear();selected.clear();draft=null;}
      if(table || $('submit').disabled) return;
      try {
        const next=PlanSheet.prepare($('pasted').value);
        if(next.issues.length) throw Error('Check the count on line '+next.issues[0].number+'. Use whole numbers from 1 to 1,000,000.');
        const prior=new Map(draft?.matches.map(m=>[m.number,m]));
        for(const m of next.matches) {
          const old=prior.get(m.number);
          if (old?.original===m.original) { m.ids=old.ids; m.offer=old.offer; m.reading=old.reading; m.confirmed=old.confirmed; }
        }
        if (example) for (const m of next.matches) m.example=true;
        draft=next;
        const unchanged=draft.matches.filter(m=>choices.get(m.number)?.original===m.original);
        choices=new Map(unchanged.map(m=>[m.number,choices.get(m.number)]));
        page=0;
        $('paste-preview').hidden=false;
        showMatches();
      } catch(e) { $('submit').disabled=true;$('paste-preview').hidden=true;error(e.message); }
    }
    // Examples use the normal sheet parser, count checks and related-charge
    // links. Only an explicit second action applies fictional readings.
    const flows=[['Prod','2027-01'],['Prod','2027-01'],['Prod','2027-02'],['Prod','2027-02'],['Test','2027-02']]
      .map(([subscription,month])=>({...PlanExamples['Network Watcher'],subscription,month,scope:'Flow',usage:4}));
    const examples={
      months:{
        guides:flows,readings:flows.map(r=>r.usage),
        lines:flows.map(r=>[r.quantity+' '+r.service,r.region,r.sku,r.unit,'',r.scope,r.subscription,r.month].join(' | ')).join('\n'),
        hint:'Each line represents a different network with 4 GB of flow logs. With a 5 GB monthly allowance per eligible subscription, Prod bills 3 GB each month and Test bills zero. Add the rows and find retail rates, then open Billing details.'
      },
      mixed:{
        lines:'4 VMs\n4 managed disks\nSQL\nBlob Storage\n1 VM',
        hint:'Resolve SQL below, then review regional prices and usage for each line.'
      },
      jobs:{
        lines:'1500 Container Instances | eastus | Standard | vCPU-second\n10 Update Manager | Global | Arc after benefits | server-day',
        extras:['Container Instances','Container group memory'], readings:[300,14],
        hint:'Try 300 vCPU-seconds per group and 14 days per server. Memory is separate. For 2.2 GB over 150 seconds, enter 330 GB-seconds per group on the memory row.'
      },
      logs:{
        lines:['Application Insights','Monitor','Log Analytics'].map(s=>'1 '+s+' | eastus | Analytics Logs PAYG (billing account) | GB | | Example logs').join('\n'),
        readings:[4,8,13],
        hint:'Use 4, 8 and 13 distinct GB. One eligible 5 GB grant leaves 20 GB billable. Check that application telemetry is outside the workspace reading.'
      },
      pushes:{
        lines:'2 Notification Hubs | eastus | Basic base charge | namespace-month',
        extras:['Notification Hubs','Additional pushes'],
        hint:'Confirm two namespaces and one month each. Use one pricing group for the pushes. If the namespaces send 5 and 9 million, enter 14 as combined usage before the allowance.'
      },
      language:{
        lines:'1 AI Language | Global | Standard sentiment analysis | 1K text records | | Example text\n1 AI Language | Global | Standard key phrase extraction | 1K key phrase records | | Example text\n1 AI Language | Global | Standard language detection | 1K language detection records | | Example text\n1 AI Language | Global | Standard named entity recognition | 1K entity recognition records | | Example text\n1 AI Language | Global | Standard PII detection | 1K PII records | | Example text\n1 AI Language | Global | Standard summaries (input plus output) | 1K summarization records',
        readings:[200,150,100,100,50,20],
        hint:'The five Standard features share a billing group. Together they use 600,000 text records. The first 500,000 and the next 100,000 have different rates. The 20,000 summary records use a separate meter. Avoid adding an aggregate for the same work.'
      },
      vault:{
        lines:'1 Key Vault | eastus | Premium operations | 10K operations\n1 Key Vault | eastus | Premium advanced key operations | 10K advanced key operations\n1 Key Vault | eastus | Premium certificate renewals | renewal request\n1 Key Vault | eastus | Premium automated rotations | scheduled key rotation\n260 Key Vault | eastus | Premium HSM advanced | advanced key version-month | | Example keys',
        readings:[15,2.5,2,3,1],
        hint:'One Premium vault has 150,000 ordinary and 25,000 advanced key operations. Count two renewal requests and three scheduled rotations separately. Check each of 260 active HSM versions for one billing period. The first 250 and next 10 fall into different bands.'
      },
      workflow:{
        lines:'1 Logic Apps | eastus | Standard plan | vCPU-hour\n1 Logic Apps | eastus | Standard plan | GiB-hour\n1 Logic Apps | eastus | Workflow blobs GPv2 Hot LRS | GB-month of workflow storage | | Example capacity\n1 Logic Apps | eastus | Workflow blobs GPv2 Hot LRS write | 10K storage operations\n1 Blob Storage | eastus | GPv2 Hot LRS | GB-month | | Example capacity',
        readings:[720,2520,500,120,51000],
        links:[['Standard plan memory',1],['Workflow storage',2],['Storage operations',3]],
        hint:'One Standard plan uses 1 vCPU and 3.5 GiB for 720 hours. It writes 1.2 million times. Its 500 GB-months share one account with 51,000 GB-months of other data. The first 51,200 use one rate and 300 use the next. Check that the other reading excludes workflow data.'
      },
      documents:{
        lines:'1 AI Content Understanding | eastus | Basic document extraction | 1K pages\n1 AI Content Understanding | eastus | Standard contextualization | million context tokens\n1 AI Content Understanding | eastus | gpt-4.1-mini 2025-04-14 Global Standard | million model input tokens\n1 AI Content Understanding | eastus | gpt-4.1-mini 2025-04-14 Global Standard | million cached model input tokens\n1 AI Content Understanding | eastus | gpt-4.1-mini 2025-04-14 Global Standard | million model output tokens',
        readings:[1,1,3,1,0.5],
        links:[['Context processing',1],['Generative model input',2],['Cached model input',3],['Generative model output',4]],
        hint:'The analyzer processes 1,000 pages and one million context tokens. Of four million model input tokens, one million are cache reads. Enter three million uncached, one million cached and half a million output. Check for any existing OpenAI charges.'
      },
      domain:{
        lines:'1 Entra Domain Services | eastus | Standard | domain-hour\n1 Load Balancer | Global | Standard first 5 rules | rule bundle-hour\n1 Load Balancer | Global | Standard | GB processed',
        readings:[720,720,340],
        links:[['Standard load balancer bundle',1],['Load balancer traffic',2]],
        hint:'One replica set with two controllers runs for 720 hours. Its Standard balancer has three billable rules throughout the month, so count one bundle for 720 hours. Enter 340 GB of total processing. Check public IPs and outbound bandwidth separately.'
      },
      recovery:{
        lines:'1 Site Recovery | Global | VM replicated to Azure after its first 31 days | instance-month\n1 Blob Storage | eastus | GPv2 Hot LRS read | 10K replication operations\n1 Blob Storage | eastus | GPv2 Hot LRS write | 10K replication operations\n1 Bandwidth | eastus | Different region within the same continent | GB inter-region outbound',
        readings:[2.5,30,150,625],confirmRecovery:true,
        links:[['Replication transactions',1,2],['Replication egress',3]],
        hint:'One group has 2 paid VMs all month and a third for 15 of 30 days after its first 31 days. That averages 2.5 paid instances. Link 300,000 cache reads and 1,500,000 writes as split transactions. Link 625 compressed GB from East US to West US as egress. Check disks, snapshots and failover separately.'
      },
      registry:{
        lines:'1 Container Registry | Global | Standard | day\n1 Container Registry | Global | Excess registry storage | GB-day\n1 Container Registry | Global | Shared build tasks | CPU-second | | Example builds',
        readings:[30,45,12000],
        hint:'The Standard registry stores 115 GB for three days and stays under 100 GB on other days. Enter 15 × 3 = 45 excess GB-days. Four CPUs run for 3,000 seconds. Enter all 12,000 CPU-seconds and confirm eligibility for the 6,000-second band before using that rate.'
      },
      vpn:{
        lines:'3 VPN Gateway | eastus | VpnGw1AZ | gateway-hour\n3 VPN Gateway | eastus | VpnGw1AZ | S2S tunnel-hour\n3 VPN Gateway | eastus | VpnGw1AZ | P2S connection-hour',
        readings:[730,20,30],
        hint:'Each gateway runs for 730 hours. For 5 hours it has 14 site tunnels, so 4 above 10 gives 20 extra tunnel-hours. For 3 hours it has 138 user connections, so 10 above 128 gives 30 extra connection-hours. Other hours stay within both allowances. Check egress and public IPs separately.'
      },
      wan:{
        lines:'1 Virtual WAN | eastus | Standard virtual hub | hub-hour',
        extras:['Virtual WAN','Hub data processing','ExpressRoute gateway scale','ExpressRoute additional scale','ExpressRoute connections'],
        hint:'Confirm one Standard hub. For a gateway with eight scale units over ten hours, enter 50 base and 30 additional unit-hours. Check connection hours, processed GB and any circuit fees separately.'
      },
      dns:{
        lines:'20 DNS | Nonregional | Public zones (full month) | zone-month | | Example zones\n8 DNS | Nonregional | Public zones (full month) | zone-month | | Example zones\n1 DNS | Nonregional | Public queries | million queries | | Example queries',
        readings:[1,1,1200],
        hint:'28 public zones share one schedule for the full month. The first 25 and the remaining 3 have different rates. Link both zone checks to the one subscription query total of 1,200 million.'
      },
      hours:{
        lines:'3 Firewall Manager | Global | Policy Analytics | policy-hour\n2 Integration Accounts | eastus | Standard integration account | account-hour',
        readings:[137,365], confirmPolicies:true,
        hint:'Three policies at 137 hours each use 411 policy-hours. The two accounts together use 730 hours. Check shared policies and separately billed storage and workflow activity.'
      },
      storage:{
        lines:'1 NetApp Files | eastus | Standard capacity pool (730 h) | GiB-month',
        extras:['NetApp Files','Cool capacity','Cool tier transfers'],
        hint:'Confirm one 1 TiB pool for 730 hours. Enter 824 GiB-months of hot capacity and 200 of cool, totaling 1,024. Check 16 GiB of transfers separately. Use actual GiB-hours for a changing pool.'
      },
      cassandra:{
        lines:'3 Managed Instance for Apache Cassandra | eastus | D2s v4 | node-hour',
        extras:['Managed Instance for Apache Cassandra','Persistent disks','Extra backup storage'],
        hint:'Confirm 3 nodes at 720 hours each. With 4 P30 disks per node, choose P30 and enter 12 disks for one month. If a third copy stores 500 GB, use 500 GB-months of extra backup. Check outbound traffic.'
      },
      database:{
        lines:'6 DocumentDB | eastus | M30 | node-hour',
        extras:['DocumentDB','General purpose storage'],
        hint:'Three primary shards and three billed standbys give 6 nodes. Confirm 720 hours each. At 512 GiB per node, enter 6 storage quantities of 512 GiB-months each. Check regional replicas separately.'
      },
      endpoint:{
        lines:'2 Machine Learning | eastus | Standard_D2s_v5 | node-hour\n3 Machine Learning | eastus | Standard_D2ds_v5 | endpoint node-hour',
        readings:[80,720], confirmHosts:2,
        links:[['Online endpoint compute',1]],
        hint:'Confirm two training VMs running 80 hours each. Three separate replicas stay allocated for 720 hours each, including idle time. Count 160 training and 2,160 endpoint hours. Check quota, disks, storage and telemetry separately.'
      },
      gateway:{
        lines:'1 API Management | eastus | Standard v2 first unit only | gateway unit-hour\n2 API Management | eastus | Standard v2 additional units | additional gateway unit-hour\n1 API Management | eastus | Standard v2 calls (add gateway separately) | 10K gateway operations | | Example API',
        readings:[720,120,5400],
        links:[['Additional gateway units',1],['Gateway requests',2]],
        hint:'One Standard v2 service runs all month with two extra units for 120 hours each. Enter 54 million total operations as 5,400 packs. Apply the 50 million allowance once for this service, leaving 400 paid packs.'
      },
      sentinel:{
        lines:'1 Microsoft Sentinel | eastus | Analytics pay-as-you-go | GB\n1 Microsoft Sentinel | eastus | Analytics retention after 90 days | GB-month analytics retention\n1 Microsoft Sentinel | eastus | Custom graph build | graph build-second\n1 Microsoft Sentinel | eastus | Custom graph query | billed graph query-second',
        readings:[240,80,600,150],
        links:[['Extended analytics retention',1],['Custom graph build',2],['Custom graph query',3]],
        hint:'Simplified Analytics covers 240 billable GB including workspace ingestion. An older 80 GB stays online for a full month beyond day 90. A ten-minute build uses 600 seconds. Two queries lasting 20 and 90 seconds bill 60 + 90 seconds. The lookup applies the core counts.'
      },
      ledger:{
        lines:'1 Confidential Ledger | eastus | Ledger instance | instance-hour\n1 Confidential Ledger | eastus | Storage above 100 GB per ledger | GB-month',
        readings:[720,35],
        links:[['Additional ledger storage',1]],
        hint:'One three-node ledger holds 135 GB for a 30-day month. Enter 720 instance-hours and 35 GB-months above its included 100 GB. Check each ledger separately.'
      },
      policy:{
        lines:'1 DNS Security Policy | Zone 2 | Queries with rules configured | million queries\n1 DNS Security Policy | Zone 2 | Full 1K domain groups (full month) | 1K listed domains-month',
        readings:[2.5,4],
        links:[['Domain lists',1]],
        hint:'Use the verified billing zone for the policy. This example has 2.5 million evaluated queries and a list of 4,000 domains for the full month. Enter four groups. Check shared lists and ordinary zone hosting separately.'
      },
      nodes:{
        lines:'1 Automation | Global | Process automation | job minute | | Example jobs\n4 Automation | Global | Non-Azure nodes (full month) | registered node-month | | Example subscription\n3 Automation | Global | Non-Azure nodes (full month) | registered node-month | | Example subscription',
        readings:[760,1,1],
        links:[['Non-Azure configuration nodes',1,2]],
        hint:'One eligible subscription has 760 job minutes and seven full-month legacy configuration nodes across two accounts. The job and node grants apply separately. Check the subscription qualifies before counting only 260 paid minutes and two paid nodes.'
      },
      desktop:{
        lines:'4 Virtual Desktop | eastus | Windows 11 Standard_D2s_v5 | VM-hour\n60 Virtual Desktop | eastus | External users, desktops + apps | external user-month',
        readings:[180,1], confirmHosts:4,
        links:[['External access',1]],
        hint:'Confirm four Azure session hosts running 180 hours each. Sixty unique external users connect to desktops this month. Count each once, including anyone who also used apps. Confirm eligibility and check disks and profiles separately.'
      },
      fleet:{
        lines:()=>Array(1000).fill(['eastus','westeurope','japaneast','uksouth','australiaeast'].map(region=>
          `1 VMs | ${region} | Standard_D2s_v5 | hour\n1 Managed Disks | ${region} | P10 LRS | disk-month`).join('\n')).join('\n'),
        readings:[720,1,176,1,720,1,176,1,720,1],all:true,
        links:[['Managed disks',1]],pairs:true,
        hint:'Each region has 1,000 VMs and one P10 disk per VM. West Europe and UK South VMs run 176 hours each. The others run 720. Disks remain provisioned all month. Link each disk once and check licensing, backup, monitoring and traffic separately. Ten retail queries cover all 10,000 rows.'
      },
      bulk:{
        lines:()=>('1 Service Bus | eastus | Standard operations | million operations | | Example traffic\n').repeat(10000).trimEnd(),
        readings:[1],all:true,
        hint:'One million operations per line gives 10 billion across one subscription. Find retail rates can price this group with one request. Review the separate base fee.'
      }
    };
    let example=null;
    // Attach the example's known relationships only after the user chooses
    // its fictional usage. Separate charges selected by the user take priority.
    function buildList() {
      const list=PlanSheet.build(draft,choices,selected,id,$('list-region').value.trim());
      if (!example?.applied || !example.links || example.lines!==$('pasted').value ||
          list.rows.length!==draft.rows.length ||
          !list.rows.every((r,i)=>draft.matches[i].example && r.usage===example.readings[i%example.readings.length] &&
            r.usageBasis!=='combined' && ['quantity','service','sku','region','unit','scope'].every(k=>r[k]===draft.rows[i][k]))) return list;
      // Only the built-in fleet has an explicit VM/disk relationship
      // for every pair. Never infer links by adjacency on pasted input.
      const decisions=example.pairs ? Array.from({length:list.rows.length/2},(_,i)=>({
        id:list.rows[2*i].id,label:'Managed disks',link:list.rows[2*i+1].id
      })) : example.links.map(([label,...indices])=>{
        const targets=indices.map(i=>list.rows[i].id);
        return {id:list.rows[0].id,label,...(targets.length===1?{link:targets[0]}:{links:targets})};
      });
      return {...list,rows:PlanReview.apply(list.rows,decisions)};
    }
    click('try-list',()=>{
      if ($('pasted').value.trim() || $('paste-kind').value!=='list') return;
      const key=$('example-kind').value;
      const name=key.slice(6);
      const item=key==='selection' && custom?guideList(custom.names,custom.region):
        key.startsWith('guide/') && Object.hasOwn(PlanExamples,name)?guideList([name]):examples[key];
      if (!item) return;
      const lines=typeof item.lines==='function'?item.lines():item.lines;
      example={...item,lines};
      if (item.extras) selected.set(item.extras[0],new Set(item.extras.slice(1)));
      $('pasted').value=lines;
      text('example-hint',item.hint);
      text('example-usage',item.guides?'Confirm counts and apply fictional usage':item.confirmHosts?`Confirm ${item.confirmHosts} VMs, apply usage and link charges`:item.confirmRecovery?'Confirm 1 group, apply usage and link charges':
        item.links?'Apply fictional usage and link charges':item.confirmPolicies?'Confirm 3 policies and apply fictional usage':'Apply fictional usage');
      review();
      $('pasted').focus();
    });
    click('example-usage',()=>{
      if (!example?.readings || !draft || draft.matches.some(m=>m.reading)) return;
      try {
        // Apply atomically. A changed or unresolved line cannot leave half
        // of an example in the user's inventory.
        const next={...draft,matches:draft.matches.map(m=>({...m}))};
        let count=0;
        if (example.guides) {
          if ($('pasted').value!==example.lines || next.matches.length!==example.guides.length) throw Error('Review the changed list.');
          for(const [i,source] of example.guides.entries()) {
            const {row,check,inputCount,confirmedCount}=resolved(i);
            if(inputCount!==source.quantity || !next.matches[i].example ||
              ['service','sku','region','unit','scope','month','subscription'].some(k=>row[k]!==source[k])) {
              throw Error('Line '+(i+1)+' changed. Enter your own usage or clear and reload the example.');
            }
            if(check && !confirmedCount) PlanSheet.confirmCounts(next,choices,fallbackRegion,i);
          }
        }
        if (example.confirmHosts) {
          const {row,inputCount,confirmedCount}=resolved(0);
          if (!['Machine Learning','Virtual Desktop'].includes(row.service) || inputCount!==example.confirmHosts) throw Error('Check the VM count before setting usage.');
          if (!confirmedCount) PlanSheet.confirmCounts(next,choices,fallbackRegion,0);
        }
        if (example.confirmRecovery) {
          const {row,inputCount,confirmedCount}=resolved(0);
          if (row.service!=='Site Recovery' || row.unit!=='instance-month' || inputCount!==1) throw Error('Review the changed replication group before setting usage.');
          if (!confirmedCount) PlanSheet.confirmCounts(next,choices,fallbackRegion,0);
        }
        if (example.confirmPolicies) {
          const {row,inputCount,confirmedCount}=resolved(0);
          if (row.service!=='Firewall Manager' || row.unit!=='policy-hour' || inputCount!==3) throw Error('Review the changed policy line before setting usage.');
          if (!confirmedCount) PlanSheet.confirmCounts(next,choices,fallbackRegion,0);
        }
        for (const [i,amount] of example.readings.entries()) {
          count+=PlanSheet.setUsage(next,choices,fallbackRegion,i,String(amount),'each',example.all);
        }
        if (count!==next.matches.length) throw Error('Check the lines before setting usage.');
        draft=next;
        example.applied=true;
        showMatches();
        const note=example.links?' Related charges link only on the unchanged example.':'';
        text('list-offer-note','Fictional usage applied to '+qty(count)+(count===1?' line.':' lines.')+note+' Review before pricing.');
        $('list-excel').focus();
      } catch(e) { error(e.message); }
    });
    click('example-clear',()=>{
      if (!example || $('pasted').value!==example.lines) return;
      $('pasted').value='';
      review();
      $('example-kind').focus();
    });
    // Insert a long paste at once and reject oversize input instead of silently
    // keeping only the first two million characters of a spreadsheet.
    const input=$('pasted');
    const finder=$('type-search');
    let found=[],limit=6;
    function findTypes() {
      const term=finder.value.trim();
      found=PlanSheet.search(term);
      text('type-status',!term?'Search by name, abbreviation or resource type. Select a result to add a line.':
        found.length?`Showing ${qty(Math.min(limit,found.length))} of ${qty(found.length)} matches`:
        'No matches. You can still paste this name and specify its billing unit.');
      $('type-results').innerHTML=found.slice(0,limit).map(({title,note},i)=>
        `<button type="button" data-add="${i}"><span>${esc(title)}<small>${esc(note)}</small></span>＋</button>`).join('');
      $('more-types').hidden=found.length<=limit;
    }
    finder.oninput=()=>{limit=6;findTypes();};
    finder.onkeydown=e=>{
      if (e.key!=='Enter') return;
      e.preventDefault();
      $('type-results').querySelector('button')?.focus();
    };
    click('more-types',()=>{limit+=12;findTypes();});
    $('find-types').ontoggle=()=>{
      if ($('find-types').open) {findTypes();finder.focus();}
    };
    $('type-results').onclick=e=>{
      const button=e.target.closest('button');
      if (!button) return;
      const item=found[button.dataset.add];
      const line=(input.value && !input.value.endsWith('\n')?'\n':'')+item.value;
      if (line.length+input.value.length>input.maxLength || input.value.split('\n').filter(s=>s.trim()).length>=10000) {
        error('This list is full. Start a new sheet for additional lines.');
        return;
      }
      input.setRangeText(line,input.value.length,input.value.length,'end');
      input.scrollTop=input.scrollHeight;
      review();
      text('type-status',`Added ${item.title}. Choose another result or close search to continue.`);
    };
    input.onpaste=e=>{
      const content=e.clipboardData?.getData('text/plain');
      if(!content) return;
      const space=input.maxLength-input.value.length+input.selectionEnd-input.selectionStart;
      if(content.length>space) {
        e.preventDefault();
        $('submit').disabled=true;
        $('paste-preview').hidden=true;
        error('Paste up to 2 million characters or import the file instead. Nothing was pasted.');
      } else if(content.length>10000) {
        e.preventDefault();
        input.setRangeText(content,input.selectionStart,input.selectionEnd,'end');
        review();
      }
    };
    $('paste-kind').onchange=input.oninput=review;
    review();$('pasted').focus();
  }
  text('type-count',qty(PlanSheet.typeCount));
  click('paste',paste);
  click('paste-more',paste);
  function openExample(name,selection) {
    paste(selection);
    const menu=$('example-kind');
    // A link can select a bundled example only. Applying usage and
    // importing the draft remain explicit choices in the dialog.
    if (!Array.from(menu.options).some(o=>o.value===name)) return;
    menu.value=name;
    $('try-list').click();
    $('example-guide').scrollIntoView({block:'center'});
    ($('example-usage').hidden?$('list-excel'):$('example-usage')).focus({preventScroll:true});
  }
  globalThis.PlanGuideLists=Object.freeze({open(names,region){
    if(!names.length || names.some(n=>!Object.hasOwn(PlanExamples,n))) return;
    if(region && names.some(name=>PlanGuideRegions.status({...PlanExamples[name],region})!=='verified')) return;
    if(names.length===1 && !region) openExample('guide/'+names[0]);
    else openExample('selection',{names,region});
  }});
  click('try-fleet',()=>openExample('fleet'));
  const shortcut=/^#sheet\/([a-z]+)$/.exec(location.hash);
  if(shortcut) openExample(shortcut[1]);
  else if(location.hash.startsWith('#sheet/guide/')) {
    const name=Object.keys(PlanExamples).find(n=>'#sheet/guide/'+encodeURIComponent(n)===location.hash);
    if(name) openExample('guide/'+name);
    else paste();
  }
  else if(location.hash==='#sheet') paste();
  const drop=$('drop');
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('dragging');};
  drop.ondragleave=()=>drop.classList.remove('dragging');
  drop.ondrop=e=>{
    e.preventDefault();drop.classList.remove('dragging');
    const files=e.dataTransfer.files;
    if(files.length===1) read(files[0]);
    else toast('Choose a single CSV or XLSX file.');
  };
  function focusPreview(textData) {
    const {views,matched,seen}=PlanFocus.analyze(textData);
    const available=["meter","resource","type"].filter(k=>views[k]);
    const assigned=new Map(), batches=[];
    const labels={meter:"Resource and price ID",resource:"Resource",type:"Resource type"};
    const plan=current();
    const existing=plan.rows.some(row=>row.inventorySource);
    dialog('Build a forecast from FOCUS',`<p>Found <strong>${qty(matched)} Microsoft lines</strong> among ${qty(seen)} billing lines. Historical usage and prices stay out of the forecast.</p>
      <label>One row per<select id="focus-view">${available.map(k=>`<option value="${k}">${labels[k]} · ${qty(views[k].length)} rows</option>`).join('')}</select></label>
      ${available.length<3?'<small>Only groupings with 10,000 rows or fewer are shown. Split the source file for more detail.</small>':''}
      <div class="preview-box" id="focus-summary" role="status"></div>
      <p>Open a line to confirm its meter or edit the sheet in Excel. A Virtual Machines line can describe a disk. Check the charge and billing unit first.</p>
      <div class="bar focus-actions">
        <button class="btn" type="button" id="focus-excel">Download Excel</button>
        <button type="button" class="text-button" id="focus-csv">Download CSV</button>
      </div>
      <small>Source IDs and descriptions stay in these files and saved plans. Check them before sharing. Use one grouping per plan.</small>
      <div class="issues" id="focus-limit" hidden></div>
      <label>Find source lines<input id="focus-search" type="search" placeholder="ID, charge, resource type or region"></label>
      <div class="bar focus-actions">
        <label class="inline"><input id="focus-pending" type="checkbox">Only unconfirmed</label>
        <button class="text-button" type="button" id="focus-undo" hidden>Undo</button>
      </div>
      <small>Search filters the preview. Downloads and Add to plan use the entire grouping.</small>
      <div class="bar focus-actions"><strong>Source preview</strong><span id="focus-range"></span></div>
      <div id="focus-items"></div>
      <div class="bar focus-actions" id="focus-nav">
        <button type="button" class="text-button" id="focus-prev">Previous</button>
        <button type="button" class="text-button" id="focus-next">Next</button>
      </div>`,'Add to plan',()=>{
        setPlan({...plan,rows:plan.rows.concat(chosen())},undefined,true);
      },true);
    const view=$('focus-view');
    function chosen(){
      if (!assigned.has(view.value)) assigned.set(view.value,views[view.value].map(r=>({...r,id:'focus-'+id()})));
      return assigned.get(view.value);
    }
    let start=0;
    function preview(){
      error();
      const rows=chosen(), term=$('focus-search').value.trim().toLowerCase();
      const todo=$('focus-pending').checked;
      const visible=[];
      for (const [i,r] of rows.entries()) {
        if (todo && r.service!==PlanFocus.pending) continue;
        if (term && ![r.name,r.service,...Object.values(r.inventorySource)].some(v=>String(v).toLowerCase().includes(term))) continue;
        visible.push(i);
      }
      const mapped=rows.filter(r=>r.service!==PlanFocus.pending).length;
      $('focus-undo').hidden=view.value!=='meter'||!batches.length;
      if (batches.length) text('focus-undo','Undo last mapping ('+qty(batches.at(-1).length)+')');
      start=Math.min(start,Math.max(0,Math.floor((visible.length-1)/5)*5));
      const end=Math.min(visible.length,start+5);
      const missing=rows.filter(r=>!r.region).length;
      text('focus-summary',qty(rows.length)+' unpriced rows · '+qty(mapped)+' mapped · '+qty(missing)+' with missing or conflicting regions. '+
        (view.value==='meter'?'Check each price ID separately.':'A group can include several charges. Choose resource and price ID to separate them.'));
      const limit=existing?'This plan already contains a FOCUS inventory. Import returned answers by planner ID or start a separate plan.':
        plan.rows.length+rows.length>10000?'These rows would exceed 10,000. Download the inputs or start a separate plan.':'';
      $('focus-limit').hidden=!limit;
      $('submit').disabled=!!limit;
      text('focus-limit',limit);
      text('focus-range',end?qty(start+1)+'–'+qty(end)+' of '+qty(visible.length):'No matches');
      $('focus-nav').hidden=visible.length<=5;
      $('focus-prev').disabled=!start;
      $('focus-next').disabled=end===visible.length;
      $('focus-items').innerHTML=visible.slice(start,end).map(i=>{
        const {name,region,service,unit,inventorySource:s}=rows[i];
        return `<details class="source-info"><summary><strong>${esc(name)}</strong> · ${esc(s.type)}
        ${unit?`<strong> → ${esc(service)} · ${esc(unit)}</strong>`:'' }
        <small>${esc(s.service)} · ${esc(s.charge)} · ${esc(region||'Review region')}</small></summary>
        ${s.resource?`<p>${esc(s.resource)}</p>`:''}
        ${s.price?`<p>Price ID ${esc(s.price)} · ${esc(s.unit)}</p>`:''}
        <small>Regions ${esc(s.regions)} · ${qty(s.resources)} ${s.resources===1?'resource':'resources'} · ${qty(s.lines)} source ${s.lines===1?'line':'lines'}</small>
        ${!unit && s.view==='meter'?`<button type="button" class="text-button" data-focus-map="${i}">Confirm meter</button>`:''}</details>`;
      }).join('');
    }
    function mapSource(button) {
      const rows=chosen(), index=Number(button.dataset.focusMap);
      const matches=PlanFocus.targets(rows,index);
      if (!matches.length) return;
      $('focus-picker')?.remove();
      const box=document.createElement('div');
      box.id='focus-picker';
      box.className='help-box';
      box.innerHTML=`<label>Billable service<select id="focus-service">
          <option value="">Choose a service</option>${options(PlanServices.search(),'')}</select></label>
        <label>Billing unit<input id="focus-unit" maxlength="48" list="focus-units" placeholder="Choose a service first"></label>
        <datalist id="focus-units"></datalist>
        <small id="focus-unit-check"></small>
        <label class="inline" ${matches.length>1?'':'hidden'}><input type="checkbox" id="focus-all">
          <span>Also set matching unconfirmed meters across all pages</span></label>
        <div role="status" class="preview-box" id="focus-scope"></div>
        <small>Same price ID, type, service, charge, unit and region. Counts, usage and prices stay blank.</small>
        <div class="bar focus-actions"><button type="button" class="btn" id="focus-apply" disabled>Confirm meter</button>
          <button type="button" class="text-button" id="focus-cancel">Close</button></div>`;
      button.after(box);
      const service=$('focus-service'), unit=$('focus-unit'), all=$('focus-all');
      function refresh(){
        const n=all.checked?matches.length:1;
        text('focus-scope',qty(n)+(n===1?' row':' rows')+' · '+(service.value||'Choose a guide')+' · '+unit.value);
        const original=rows[index].inventorySource.unit;
        text('focus-unit-check',unit.value && unit.value!==original ?
          'Source unit '+original+' · Forecast unit '+unit.value+'. Check that this unit prices the selected charge. No conversion is applied.':'');
        $('focus-apply').disabled=!service.value || !unit.value.trim();
      }
      service.onchange=()=>{
        const name=service.value;
        unit.value=PlanServices.profiles[name]?.unit||'';
        const units=[unit.value,...PlanRetail.options(name).map(o=>o.unit),
          ...(PlanComponents[name]||[]).filter(m=>!m.service || m.service===name).map(m=>m.unit)];
        $('focus-units').innerHTML=options([...new Set(units.filter(Boolean))]);
        refresh();
      };
      all.onchange=unit.oninput=refresh;
      function close(){box.remove();button.focus();}
      click('focus-cancel',close);
      box.onkeydown=e=>{
        if(e.key==='Escape'){e.preventDefault();close();}
        if(e.key==='Enter' && e.target===unit){e.preventDefault();$('focus-apply').click();}
      };
      click('focus-apply',()=>{
        try {
          batches.push(PlanFocus.map(rows,index,service.value,unit.value,all.checked));
          preview();
          $('focus-undo').focus();
        } catch(e) {error(e.message);}
      });
      refresh();
      service.focus();
    }
    $('focus-items').onclick=e=>{
      const btn=e.target.closest('[data-focus-map]');
      if (btn) mapSource(btn);
    };
    click('focus-undo',()=>{
      for (const row of batches.pop()||[]) {
        row.service=PlanFocus.pending;
        row.unit='';
      }
      preview();
      if ($('focus-undo').hidden) $('focus-search').focus();
    });
    $('focus-search').oninput=()=>{start=0;preview();};
    $('focus-pending').onchange=()=>{start=0;preview();};
    view.onchange=()=>{start=0;$('focus-search').value='';$('focus-pending').checked=false;preview();};
    click('focus-prev',()=>{start-=5;preview();});
    click('focus-next',()=>{start+=5;preview();});
    for(const format of ['excel','csv']) click('focus-'+format,()=>{
      try {
        error();
        const sheet=PlanFiles.inventory({name:'FOCUS inventory',budget:null,rows:chosen()},false,true);
        if (format==='excel') {
          const bytes=PlanWorkbook.inventory(sheet,PlanServices.services,PlanGuide.guides,PlanRetail);
          if (bytes.length>25*1024*1024) throw Error('This workbook exceeds 25 MiB. Download CSV instead or split the inventory.');
          download('focus-inputs.xlsx',bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } else {
          const data=PlanFiles.csvTable(sheet.headers,sheet.records);
          if (new TextEncoder().encode(data).length>16*1024*1024) throw Error('Split the inventory to keep each CSV below 16 MiB.');
          download('focus-inputs.csv',data);
        }
      } catch(e) {error(e.message);}
    });
    preview();
    view.focus();
  }
  async function read(file) {
    const job=++serial;
    const valid=()=>job===serial && modal.open;
    dialog('Read inventory','<p>Reading the file in this browser…</p>');
    try {
      const ext=file.name.split('.').pop().toLowerCase();
      if (!['csv','xlsx','json','gz'].includes(ext)) throw Error('Choose a CSV, FOCUS CSV.gz, XLSX or saved plan JSON. Save older spreadsheets as .xlsx first.');
      const max={csv:96,xlsx:25,json:32,gz:16}[ext];
      if (!file.size || file.size>max*1024*1024) throw Error('Choose a non-empty file up to '+max+' MiB.');
      if (ext==='gz') {
        const data=await PlanFocus.decompress(file);
        if (valid()) focusPreview(data);
        return;
      }
      if (ext==='csv' && file.size>16*1024*1024 && !PlanFocus.detects(await file.slice(0,65536).text())) {
        throw Error('Choose a CSV up to 16 MiB, or a Microsoft FOCUS export up to 96 MiB.');
      }
      const buffer=await file.arrayBuffer();
      if (!valid()) return;
      if (ext==='xlsx') {
        const book=await ReadXlsx.open(buffer);
        if (valid()) await mapSheet({kind:'xlsx',sheets:book.sheets,read:name=>book.read(name)},book.sheets.includes('Inventory')?'Inventory':book.sheets.includes('Charges')?'Charges':book.sheets[0],job);
        return;
      }
      const content=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
      if (ext==='json') {
        const {project,baseline}=PlanFiles.open(content);
        const estimate=PlanModel.calculate(project);
        dialog('Open saved plan',`<p>${esc(project.name)} · ${qty(project.rows.length)} rows · ${progress(estimate)}${baseline?' · Includes baseline':''}</p>
          ${project.rows.some(row=>row.previousRate?.reason==='unverified')?'<p class="issues">Some saved price details are missing, changed or dated in the future. Check these prices again before using the estimate.</p>':''}
          ${active()?'<p>This will replace the current plan. Save it first if needed.</p>':''}`,'Open plan',()=>setPlan(project,baseline,true,false));
        return;
      }
      if (PlanFocus.detects(content)) return focusPreview(content);
      const records=PlanImport.csv(content,true);
      await mapSheet({sheets:['CSV'],read:async()=>records},'CSV',job);
    } catch (e) {
      if (!valid()) return;
      dialog('Could not read file',`<p>${esc(e.message)}</p><p>Use a UTF-8 CSV or an unencrypted, values-only XLSX workbook with no external links.</p>`,'Choose another file',()=>{modal.close();choose(true);});
    }
  }
  function bestHeader(records) {
    let best=0, found=-1;
    for(let i=0;i<Math.min(records.length,50);i++) {
      const n=Object.values(PlanImport.guess(records[i].cells)).filter(k=>k>=0).length;
      if (n>found) { best=i; found=n; }
    }
    return best;
  }
  const basisLabel=basis=>basis==='combined'?'combined':'each';
  function previewAnswers(header, records) {
    const plan=current();
    const before=new Map(plan.rows.map(row=>[row.id,row]));
    const result=PlanAnswers.review(plan.rows,header,records);
    const selected=new Set();
    const groups={
      conflicts:'Conflicting fields', updates:'Updated rows', additions:'New rows',
      absent:'Absent rows', unchanged:'Unchanged rows'
    };
    const first=Object.keys(groups).find(k=>result[k].length);
    const size=10;
    let offset=0;
    dialog('Review returned answers',`<p>Matched by planner row ID. Blank cells keep your answers, and absent rows stay in the plan. Clear an answer in the row editor. Your baseline stays in place.</p>
      <div class="return-summary">${Object.entries(groups).map(([k,label])=>
        `<button type="button" data-group="${k}" ${result[k].length?'':'disabled'}>${esc(label)}<strong>${qty(result[k].length)}</strong></button>`).join('')}</div>
      <div id="return-rule" class="issues" hidden>Choose which values to replace. Changes to a service or billing unit clear unconfirmed usage and reset the allowance to zero. Select the usage and included units only if they apply to the new meter. Joining a pricing group resets per-row allowances to zero. Check manual prices when changing subscriptions.</div>
      <div id="return-list"></div>
      <div class="bar table-end" id="return-pages">
        <span id="return-range"></span><div class="row">
          <button type="button" id="return-prev" aria-label="Previous results">‹</button>
          <button type="button" id="return-next" aria-label="Next results">›</button>
        </div>
      </div>
      ${result.heldSchedules?.size?`<p class="issues">${qty(result.heldSchedules.size)} returned starting rates are missing their tiers. Prices stay on hold. Supply the full schedule for the new offer or enter a verified flat price in the row editor.</p>`:''}
      ${result.heldQuotes.size?`<p class="issues">${qty(result.heldQuotes.size)} manual quotes have expired or have a future entry date. These returned prices will stay on hold. Check the deadline and source before replacing a price.</p>`:''}
      ${result.heldLookups.size?'<p class="issues">Copied lookup prices are on hold. Check the meter in Find retail rates or enter a current quote. Reopen the saved plan to retain its matching verified prices.</p>':''}
      <small>Changing a service, region, SKU, unit, pricing group or meter ID puts the old price on hold. For a new quote, clear the lookup details and set Rate source to manual, or enter the price in the plan.</small>
      ${result.sampleInputs.size?`<label class="inline issues"><input type="checkbox" id="confirm-samples">I verified the example inputs in ${qty(result.sampleInputs.size)} sample rows. Blank prices remove the sample label on new rows.</label>`:''}
      <div class="preview-box" id="apply-summary" role="status"></div>`,
      'Apply answers',()=>{
        if(!changes()) {modal.close();return;}
        const rows=PlanAnswers.apply(result,selected);
        for(const row of rows) {
          const old=before.get(row.id);
          if(old?.origin) row.origin=old.origin;
          else if(!old) row.origin='Returned row '+result.locations.get(row.id);
        }
        setPlan({...plan,rows},undefined,true);
        toast(`Answers applied · ${qty(rows.length)} rows in plan`);
      },true);
    if($('confirm-samples')) $('confirm-samples').onchange=summary;
    function changes() {return result.updates.length+result.additions.length+selected.size;}
    function summary() {
      const parts=[`${qty(result.updates.length)} updated`,`${qty(result.additions.length)} added`,`${qty(selected.size)} replacements`];
      text('apply-summary',changes()?parts.join(' · '):'No changes selected');
      text('submit',changes()?'Apply answers':'Done');
      $('submit').disabled=!!changes() && !!$('confirm-samples') && !$('confirm-samples').checked;
    }
    const value=v=>v==null||v===''?'Blank':typeof v==='number'?qty(v):esc(v);
    const reading=(field,v,basis,units)=>value(v)+(field==='usage' && v!=null?' '+basisLabel(basis):
      field==='rate' && units?' USD per '+qty(units)+' original units':'');
    const label=k=>esc(PlanImport.fields[k]||k);
    const terms=(ref,end)=>[ref && 'Quote '+esc(ref),end && 'Expires '+esc(end)].filter(Boolean).map(t=>'<small>'+t+'</small>').join('');
    const groupButtons=document.querySelectorAll('.return-summary button');
    let group=first;
    function render() {
      groupButtons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.group===group)));
      const conflict=group==='conflicts';
      $('return-rule').hidden=!conflict;
      const items=result[group];
      $('return-list').innerHTML=items.slice(offset,offset+size).map((row,i)=>{
        const index=i+offset;
        const name=`<strong>${esc(row.name)}</strong> ${result.sampleInputs.has(row.id)?'<span class="tag sample">Sample inputs</span>':''}<small>${esc(row.id)}</small>`;
        if (conflict) return `<div class="answer-line">${name}<label class="inline">
          <input type="checkbox" data-choice="${index}" ${selected.has(index)?'checked':''}>
          <span>Replace ${label(row.field)} · ${reading(row.field,row.before,row.beforeBasis,row.beforePriceUnits)} ${esc(row.beforeSource)} ${esc(row.beforeBands)}${terms(row.beforeQuoteRef,row.beforeQuoteUntil)} → <strong>${reading(row.field,row.after,row.afterBasis)} ${esc(row.afterSource)} ${esc(row.afterBands)}${terms(row.quoteRef,row.quoteUntil)}</strong>${row.confirmQuantity?'<small>Confirm this count applies to the selected meter.</small>':row.confirmRate?'<small>Confirm the quote applies to the selected meter.</small>':row.confirmUsage?'<small>Confirm the usage is in the new billing unit before restoring this value.</small>':row.billingConflict?'<small>Billing details differ. Confirm the selected service, region, SKU and unit match this answer.</small>':''}</span></label></div>`;
        const old=before.get(row.id);
        const detail=group==='updates'?
          (row.previousRate?.reason==='imported'?'Imported lookup held for review<br>':'')+
          fields.filter(k=>old[k]!==row[k]).map(k=>k==='usageBasis'?
            `${label(k)} · ${basisLabel(old[k])} → ${basisLabel(row[k])}`:
            `${label(k)} · ${reading(k,old[k],old.usageBasis,old.priceUnits)} → ${reading(k,row[k],row.usageBasis,row.priceUnits)}`).join('<br>'):
          `${esc(row.service)} · ${esc(row.region)} ${esc(row.sku)} ${esc(row.subscription)} ${esc(row.month)}<br>Count ${qty(row.quantity)} · ${qty(row.usage)} ${esc(row.unit)} ${basisLabel(row.usageBasis)} · ${qty(row.rate)} USD/${row.priceUnits?qty(row.priceUnits)+' units':'unit'} (${esc(row.source)}) · ${qty(row.included)} included${row.scope?'<br>Group '+esc(row.scope)+' · '+esc(row.bands||'no additional tiers'):''}`;
        return `<div class="answer-line">${name}<div>${detail}${terms(row.quoteRef,row.quoteUntil)}${row.previousRate?.source==='manual'?'<small>Manual price held for review</small>':''}</div></div>`;
      }).join('');
      $('return-pages').hidden=items.length<=size;
      $('return-prev').disabled=offset===0;
      $('return-next').disabled=offset+size>=items.length;
      text('return-range',`${qty(offset+1)}–${qty(Math.min(offset+size,items.length))} of ${qty(items.length)}`);
      summary();
    }
    groupButtons.forEach(b=>b.onclick=()=>{group=b.dataset.group;offset=0;render();});
    $('return-list').onchange=e=>{
      const index=Number(e.target.dataset.choice);
      if(e.target.checked) selected.add(index);else selected.delete(index);
      summary();
    };
    click('return-prev',()=>{offset-=size;render();});
    click('return-next',()=>{offset+=size;render();});
    render();
    $('dialog-title').scrollIntoView({block:'nearest'});
  }
  async function mapSheet(book,sheet,job) {
    dialog('Match your columns',`<div class="form-grid">
        <label ${book.sheets.length===1?'hidden':''}>Worksheet<select id="sheet">${options(book.sheets,sheet)}</select></label>
        <label>Header row<select id="header-row"></select></label>
        <label>Service for unlabeled rows<select id="fallback">${options(services,'Custom meter')}</select></label>
        ${active()?'<label>Import mode<select id="mode"><option value="append">Append to plan</option><option value="replace">Replace plan and baseline</option></select></label>':''}
      </div>
      <p id="reading">Reading rows…</p>
      <div id="mapped" hidden>
        <p>Choose which columns to use. Leave unknown fields unmapped. A missing rate or usage leaves the row open for review.</p>
        <div class="form-grid mapping" id="mapping"></div>
        <label class="inline" id="default-count"><input type="checkbox" id="single" checked> Count one resource per row when there is no quantity column</label>
        <small>A blank allowance means zero. Review inferred units and confirm prices are in USD.</small>
        <div id="usage-choice" class="preview-box" hidden>
          <label>How is monthly usage measured?
            <select id="import-basis" aria-describedby="import-basis-preview">
              <option value="">Choose a usage basis</option>
              <option value="each">Each resource</option>
              <option value="combined">Combined for the whole row</option>
            </select>
          </label>
          <div id="import-basis-preview" role="status"></div>
          <small>This choice applies where the sheet leaves the basis blank. For mixed readings, map a Usage basis column containing each or combined.</small>
        </div>
        <div id="import-review" role="status"></div>
      </div>`,'Import rows',()=>{
        if (!pending) return;
        const append=$('mode')?.value==='append';
        const project=append?current():{name:'Imported inventory',budget:null,rows:[]};
        const rows=project.rows.concat(pending.rows.map((r,i)=>({...r,id:id(),origin:pending.origins[i]})));
        setPlan({...project,rows},append?undefined:null,true);
        toast(`Imported ${qty(pending.rows.length)} ${pending.rows.length===1?'row':'rows'} from ${sheet}`);
      },true);
    const heading=$('header-row');
    let pending;
    const valid=()=>job===serial && modal.open && heading===$('header-row');
    $('submit').disabled=true;
    $('sheet').onchange=()=>mapSheet(book,$('sheet').value,job);
    try {
      const records=await book.read(sheet);
      if (!valid()) return;
      if (records.length<2) throw Error('Choose a sheet with a header and at least one data row.');
      const best=bestHeader(records);
      if (PlanFocus.detects(records[best].cells.join(","))) return focusPreview(records.slice(best));
      if(PlanAnswers.recognizes(records[best].cells)) {
        try {
          previewAnswers(records[best].cells,records.slice(best+1));
        } catch(e) {
          dialog('Check the returned sheet',`<p>${esc(e.message)}</p><p>Correct the input file and try again. Keep the original column headers and a unique planner row ID on each row. Your plan is unchanged.</p>`);
        }
        return;
      }
      $('reading').hidden=true;
      $('mapped').hidden=false;
      heading.innerHTML=records.slice(0,50).map(({number,cells},i)=>
        `<option value="${i}" ${i===best?'selected':''}>${number} · ${esc(cells.filter(Boolean).slice(0,3).join(' / ').slice(0,65))}</option>`).join('');
      function map() {
        $('import-basis').value='';
        $('usage-choice').hidden=true;
        const head=records[Number(heading.value)].cells;
        const guessed=PlanImport.guess(head);
        const width=records.reduce((max,r)=>Math.max(max,r.cells.length),0);
        $('mapping').innerHTML=fields.map(k=>`<label>${esc(PlanImport.fields[k])}<select id="map-${k}">
          <option value="-1">Unmapped</option>${Array.from({length:width},(_,i)=>`<option value="${i}" ${guessed[k]===i?'selected':''}>${i+1}. ${esc((head[i]||'Untitled').slice(0,64))}</option>`).join('')}</select></label>`).join('');
        preview();
      }
      function preview() {
        pending=null;
        error();
        $('import-review').replaceChildren();
        $('submit').disabled=true;
        text('submit','Import rows');
        const mapping=Object.fromEntries(fields.map(k=>[k,Number($('map-'+k).value)]));
        $('default-count').hidden=mapping.quantity>=0;
        try {
          if (mapping.name<0 && mapping.service<0 && mapping.sku<0) throw Error('Match at least one resource name, service or SKU column.');
          const offset=Number(heading.value);
          const header=records[offset].cells;
          const report=PlanImport.isReport(header);
          let data=records.slice(offset+1);
          if(report) data=data.filter(r=>r.cells[1]==='Item');
          const parsed=PlanImport.convert(data,mapping,{header,service:$('fallback').value,onePerRow:$('single').checked,
            usageBasis:$('import-basis').value});
          $('usage-choice').hidden=!parsed.usageReview;
          if (parsed.usageReview) {
            const {count,number,quantity,usage,unit,required}=parsed.usageReview;
            // Multiply in millionths, consistent with the model's six usage places.
            const each=quantity===null?null:Number(`${BigInt(usage.toFixed(6).replace('.',''))*BigInt(quantity)}e-6`);
            $('import-basis-preview').innerHTML=`
              <strong>${qty(count)} ${count===1?'row':'rows'} with no usage basis in the sheet</strong>
              <small>Row ${number} · Each resource · ${quantity===null?'Count pending':qty(quantity)} × ${qty(usage)}${each===null?'':' = '+qty(each)} ${esc(unit)}</small>
              <small>Row ${number} · Combined · ${qty(usage)} ${esc(unit)} across ${quantity===null?'all':qty(quantity)} resources</small>`;
            if (required) {
              text('submit','Choose a usage basis');
              return;
            }
          }
          const append=$('mode')?.value==='append';
          if (append && parsed.rows.length+current().rows.length>10000) throw Error('The combined plan would exceed 10,000 rows. Replace the plan or split the file.');
          const summary=PlanModel.calculate({name:'Import',budget:null,rows:parsed.rows});
          const list=summary.rows.slice(0,4);
          const problems=parsed.issues;
          const held=parsed.rows.filter(r=>r.previousRate).length;
          $('import-review').innerHTML=`
            <div class="preview-box">${qty(summary.rows.length)} rows · ${progress(summary)} · ${money(summary.known)} priced subtotal</div>
            ${held?`<p class="issues">${qty(held)} imported prices on hold. Use Find retail rates or enter verified quotes.</p>`:''}
            ${report?'<small>Only current item rows from this cost report will be imported as new rows. Use the editable input sheet to update existing IDs.</small>':''}
            ${problems.length?`<div class="issues"><strong>${qty(problems.length)} inputs need review.</strong>
            ${problems.slice(0,3).map(i=>`<small>Row ${i.number} · ${esc(i.message)}</small>`).join('')}
            <button type="button" class="text-button" id="issue-list">Download all issues</button></div>`:''}
            <div class="scroll"><table><thead><tr><th>First ${list.length} rows</th><th>Qty</th><th>Monthly usage before allowances</th><th>USD/unit</th></tr></thead>
            <tbody>${list.map(r=>`<tr><td>${esc(r.name)}<small>${esc(r.service)}</small></td><td>${qty(r.quantity)}</td>
              <td>${r.usageBasis==='combined'?`${qty(r.usage)} ${esc(r.unit)} combined`:
                r.gross==null?`${qty(r.usage)} ${esc(r.unit)} each`:`${qty(r.quantity)} × ${qty(r.usage)} = ${qty(r.gross)} ${esc(r.unit)}`}</td>
              <td>${qty(r.rate)}</td></tr>`).join('')}</tbody></table></div>`;
          if (problems.length) click('issue-list',()=>download('import-issues.csv','Row,Field,Issue\r\n'+problems.map(i=>`${i.number},${i.field},"${i.message.replaceAll('"','""')}"`).join('\r\n')));
          const source=book.kind==='xlsx'?'Excel '+sheet.slice(0,40):sheet;
          pending={...parsed,origins:data.map(record=>source+' row '+record.number)};
          $('submit').disabled=false;
          text('submit','Import '+qty(parsed.rows.length)+(parsed.rows.length===1?' row':' rows'));
        } catch(e) {error(e.message);}
      }
      heading.onchange=map;
      $('mapping').onchange=e=>{
        if (['map-usage','map-usageBasis','map-quantity'].includes(e.target.id)) $('import-basis').value='';
        preview();
      };
      $('import-basis').onchange=$('single').onchange=$('fallback').onchange=preview;
      if ($('mode')) $('mode').onchange=preview;
      map();
    } catch(e) {
      if(valid()){ $('reading').hidden=true;error(e.message); }
    }
  }
})();
