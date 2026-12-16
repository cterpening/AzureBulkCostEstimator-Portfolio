// One decision at a time. Only the explicit batch action may update other owners.
(()=>{
  'use strict';
  const {$,esc,qty,money,options,text,click,dialog,error,modal,current,commitRows,id,issues}=PlannerUI;
  const api=PlanReview;
  const targetLimit=80;
  const hasDecision=item=>!!(item.link || item.links || item.reason || item.retired);
  const describe=row=>[row.name,row.subscription,row.month,row.region,row.sku,row.id].filter(Boolean).join(' · ');
  const terms=input=>$(input).value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const reference=row=>[row.service,row.unit,row.subscription,row.month,row.region,row.sku,row.origin,row.id].filter(Boolean).join(' · ');

  function show() {
    let review, filtered, selected, position=0, targets, batch, regional, references, byID, split, grantGroups;
    const initial=api.inspect(current().rows);
    function present(data,filters,anchor,message='') {
      review=data;
      const rows=current().rows;
      byID=new Map(rows.map(row=>[row.id,row]));
      references=new Map();
      const services=new Set();
      for (const item of review.items) {
        services.add(item.row.service);
        for (const key of api.linkIds(item)) {
          if (!references.has(key)) references.set(key,[]);
          references.get(key).push(item);
        }
      }
      dialog('Review related charges',`
        <div id="charge-review">
          <div id="review-status" role="status">
            <strong>${qty(review.open)} pending</strong>
            <span>${qty(review.linked)} linked</span>
            <span>${qty(review.excluded)} excluded</span>
            <span>${qty(rows.length)} plan rows</span>
          </div>
          <small>Review each suggested charge once. A linked row still needs its own usage and price.</small>
          <div class="form-grid review-filters">
            <label>Show<select id="review-filter">
              <option value="pending">Pending</option><option value="all">All reviews</option>
            </select></label>
            <label>Service<select id="review-service"><option value="">All services</option>${
              [...services].sort().map(name=>`<option>${esc(name)}</option>`).join('')
            }</select></label>
            <label>Find a review<input type="search" id="review-search" placeholder="Resource, row ID or charge"></label>
          </div>
          <small id="review-saved" role="status" ${message?'':'hidden'}>${esc(message)}</small>
          <div id="review-nav" class="bar">
            <button class="btn" type="button" id="review-prev">‹ Previous</button>
            <div><input id="review-index" type="number" min="1" step="1" aria-label="Review number"> <span id="review-range"></span></div>
            <button class="btn" type="button" id="review-next">Next ›</button>
          </div>
          <div id="review-detail"></div>
        </div>`, 'Save decision',save,true,refreshPrices);
      text('cancel','Close');
      $('review-filter').value=filters.mode;
      $('review-service').value=filters.service;
      $('review-search').value=filters.search;
      $('review-search').oninput=$('review-filter').onchange=$('review-service').onchange=()=>filter();
      $('review-search').onkeydown=e=>{if(e.key==='Enter') e.preventDefault();};
      click('review-prev',()=>move(position-1));
      click('review-next',()=>move(position+1));
      $('review-index').onchange=jump;
      $('review-index').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump();}};
      filter(anchor);
      function jump() {
        const n=$('review-index').valueAsNumber;
        if (Number.isInteger(n) && n>0 && n<=filtered.length) move(n-1);
        else $('review-index').value=position+1;
      }
    }

    function filter(anchor) {
      const service=$('review-service').value;
      const pending=$('review-filter').value==='pending';
      const query=terms('review-search');
      filtered=review.items.filter(item=>{
        if (pending && item.state!=='open' || service && item.row.service!==service) return false;
        if (!query.length) return true;
        const haystack=[describe(item.row),item.row.service,item.row.origin,item.row.scope,item.label,item.service,item.unit,...(item.allowance?.scopes||[]),...api.linkIds(item)].join(' ').toLowerCase();
        if (query.every(word=>haystack.includes(word))) return true;
        return item.licenseIds?.some(key=>{
          const member=byID.get(key);
          const details=(describe(member)+' '+(member.parentService||'')).toLowerCase();
          return query.every(word=>haystack.includes(word) || details.includes(word));
        });
      });
      const index=anchor && filtered.findIndex(i=>i.row.id===anchor.row.id && i.label===anchor.label);
      move(index>=0?index:0,!!anchor);
    }

    function move(index,afterSave=false) {
      error();
      if (!afterSave) $('review-saved').hidden=true;
      position=index;
      selected=filtered[position];
      split=null;
      $('review-nav').hidden=!selected;
      $('review-prev').disabled=position===0;
      $('review-next').disabled=position+1>=filtered.length;
      $('review-index').max=filtered.length;
      $('review-index').value=position+1;
      text('review-range','of '+qty(filtered.length));
      $('submit').hidden=!selected;
      $('submit').disabled=true;
      text('submit','Save decision');
      if (!selected) {
        const empty=review.total?'No matching reviews. Try All reviews or clear the filters.':'No suggested charges for these rows.';
        $('review-detail').innerHTML=`<p class="help-box">${empty}</p>`;
        return;
      }
      if (selected.allowance) return showGrant();
      const {row,label,unit,service,hint,state,detail,reason}=selected;
      targets=selected.retired || selected.overlap?[]:current().rows.filter(r=>api.matches(selected,r));
      // A changed meter can reopen a previous decision. Keep that evidence
      // for individual review even when the rest of a batch is excluded.
      batch=hasDecision(selected) || selected.overlap?[]:filtered.filter(i=>i.state==='open' && !hasDecision(i) &&
        i.row.service===row.service && i.label===label);
      regional=batch.filter(i=>i.row.region===row.region);
      const sharedLabel=qty(regional.length)+' matching '+row.service+' rows '+(row.region?'in '+row.region:'with no region');
      const atLimit=current().rows.length>=10000;
      const sourceSummary=selected.overlap && label==='FOCUS charge coverage';
      const volume=selected.overlap && label==='DNS volume bands';
      const status={open:'Pending',linked:'Linked',excluded:sourceSummary?'Coverage confirmed':volume?'Separate scopes confirmed':selected.overlap?'Distinct usage confirmed':'Excluded'}[state];
      const source=globalThis.PlanChargeGuides?.[row.service]?.source || PlanServices.profiles[row.service]?.url;
      $('review-detail').innerHTML=`
        <div class="review-owner">
          <strong>${esc(row.name)}</strong>
          <small>${esc(reference(row))}</small>
        </div>
        <div class="help-box">
          <strong id="review-label">${esc(label)}</strong>
          ${selected.retired?'':`<small>${esc(service)} · ${esc(unit)}</small>`}
          <p>${esc(hint)}</p>
          ${selected.licenseIds?'<details id="license-members"><summary>Review license rows</summary></details>':''}
          ${source?`<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">Microsoft pricing guidance ↗</a>`:''}
        </div>
        <div id="review-current" class="${state==='open' && hasDecision(selected)?'issues':''}">
          <strong>${status}</strong> · ${esc(detail)}
          ${reason && state!=='excluded'?`<small>Recorded reason · ${esc(reason)}</small>`:''}
          <div id="review-reference"></div>
        </div>
        <small id="review-overlap">${sourceSummary?'This decision records which charges you reviewed. Add missing charges before confirming.':selected.overlap?'This review does not remove usage or change the total. Edit any overlapping rows first.':selected.retired?'The starting meter changed. Clear this previous decision to finish reviewing it.':targets.length?
          `${qty(targets.length)} compatible ${targets.length===1?'row':'rows'}. Check existing coverage before adding a charge.`:
          'No existing row matches the service and unit.'}</small>
        ${atLimit && !selected.retired && !selected.overlap?'<small class="issues">The plan has reached 10,000 rows. Link an existing charge or make space before adding a draft.</small>':''}
        <label>Decision<select id="review-action">
          <option value="">Choose an action…</option>
          ${sourceSummary?'<option value="exclude">Confirm charge coverage</option>':volume?'<option value="exclude">Confirm independent billing scopes</option>':selected.overlap?'<option value="exclude">Confirm distinct usage</option>':selected.retired?'':`<option value="link" ${targets.length?'':'disabled'}>Link an existing row</option>
          <option value="split" ${targets.length>=2?'':'disabled'}>Link multiple existing rows</option>
          <option value="draft" ${atLimit?'disabled':''}>Add a linked draft</option>
          <option value="exclude">Exclude with a reason</option>`}
          ${hasDecision(selected)?'<option value="reset">Clear this decision</option>':''}
        </select></label>
        <div id="review-link" hidden>
          <label>Find a compatible row<input type="search" id="review-target-search" placeholder="Name, region, SKU or planner ID"></label>
          <label>Row to link<select id="review-target"></select></label>
          <small id="review-results" role="status"></small>
          <div id="review-selected"></div>
          <small>Verify the resource, region and usage. Linking leaves the plan at ${qty(current().rows.length)} rows and counts the target cost once.</small>
          <label class="inline" ${regional.length>1?'':'hidden'}><input type="checkbox" id="review-share">
            <span>This one charge covers all ${esc(sharedLabel)} in the current review. Link them to this row.</span>
          </label>
        </div>
        <div id="review-split" hidden></div>
        <div id="review-draft" hidden>
          <small>Add one unpriced row for ${esc(service)} in ${esc(unit)}. Enter quantity, usage and price in the plan.</small>
          <label class="inline issues" ${targets.length?'':'hidden'}><input type="checkbox" id="review-duplicate">I checked the compatible rows and need a separate charge.</label>
          <label class="inline" ${regional.length>1?'':'hidden'}><input type="checkbox" id="review-many" ${regional.length+current().rows.length>10000?'disabled':''}>
            <span>Add a separate draft for each of the ${esc(sharedLabel)} in this review.
            ${regional.length+current().rows.length>10000?'This would exceed 10,000 rows. Narrow the filters.':'Use this only for separate usage.'}</span>
          </label>
        </div>
        <div id="review-exclude" hidden>
          <label>${sourceSummary?'Which charges are covered or excluded?':volume?'Why do these bands apply separately?':selected.overlap?'How are these readings separate?':'Why does this charge not apply?'}<input type="text" maxlength="160" id="review-reason" placeholder="${sourceSummary?'e.g. Disk operations on a separate row':volume?'e.g. Separate subscriptions':selected.overlap?'e.g. Separate workloads':'e.g. Included in our agreement'}" value="${esc(reason||'')}"></label>
          <small>Reasons appear in input sheets and reports. Leave out confidential details.</small>
          <label class="inline" ${batch.length>1?'':'hidden'}><input type="checkbox" id="review-batch">
            <span>Use this reason for all ${qty(batch.length)} undecided “${esc(label)}” reviews for ${esc(row.service)} matching these filters, including this one.</span>
          </label>
        </div>
        <small id="review-retained" hidden>Changing this decision keeps all existing charge rows, including any earlier draft. Review them separately.</small>`;
      $('review-action').onchange=actionChanged;
      $('review-target-search').oninput=searchTargets;
      $('review-target-search').onkeydown=e=>{if(e.key==='Enter') e.preventDefault();};
      $('review-target').onchange=()=>{$('review-share').checked=false;validate();};
      $('review-duplicate').onchange=$('review-batch').onchange=$('review-share').onchange=$('review-many').onchange=validate;
      $('review-reason').oninput=()=>{$('review-batch').checked=false;validate();};
      if (selected.licenseIds) showLicenses(selected.licenseIds);
      refreshPrices();
    }

    // Review the entire family, including rows outside the current filter.
    // Page only the visible entries, retaining planner IDs through sorting.
    function showLicenses(ids) {
      $('license-members').insertAdjacentHTML('beforeend',`
        <label>Find a license row<input type="search" id="license-search" placeholder="Name, SKU, guide or planner ID"></label>
        <div class="bar">
          <button type="button" class="btn" id="license-prev">Previous</button>
          <small id="license-range" role="status"></small>
          <button type="button" class="btn" id="license-next">Next</button>
        </div>
        <div id="license-rows"></div>
        <small>Confirmation covers all ${qty(ids.length)} rows, including hidden matches.</small>`);
      const size=5;
      let offset=0, matches=ids;
      function render() {
        const end=Math.min(matches.length,offset+size);
        text('license-range',end?qty(offset+1)+'–'+qty(end)+' of '+qty(matches.length):'No matches');
        $('license-prev').disabled=!offset;
        $('license-next').disabled=end===matches.length;
        $('license-rows').innerHTML=matches.slice(offset,end).map(id=>{
          const row=byID.get(id);
          const reading=row.usageBasis==='combined'?qty(row.usage)+' combined':
            (row.quantity==null?'?':qty(row.quantity))+' × '+qty(row.usage);
          return `<p><strong>${esc(describe(row))}</strong><small>${esc(row.parentService||row.service)} · ${reading} ${esc(row.unit)}${row.included?' · '+qty(row.included)+' included':''}${row.quoteRef?' · '+esc(row.quoteRef):''}</small></p>`;
        }).join('');
      }
      $('license-search').onkeydown=e=>{if (e.key==='Enter') e.preventDefault();};
      $('license-search').oninput=()=>{
        const query=terms('license-search');
        matches=ids.filter(key=>{
          const row=byID.get(key);
          const entry=[describe(row),row.parentService,row.service,row.quoteRef].join(' ').toLowerCase();
          return query.every(word=>entry.includes(word));
        });
        offset=0;
        render();
      };
      $('license-prev').onclick=()=>{offset-=size;render();};
      $('license-next').onclick=()=>{offset+=size;render();};
      render();
    }

    function showGrant() {
      const {allowance,detail,state,reason}=selected;
      const labels=options(allowance.scopes);
      const status=state==='open'?'Pending':'Excluded as a duplicate risk';
      const plan=PlanModel.calculate(current());
      grantGroups=new Map((plan.pricingGroups||[]).map(g=>[PlanModel.scopeKey(g),g]));
      const individuals=allowance.individualIds || [];
      const memberIds=new Set(individuals);
      const entries=allowance.scopes.map((name,i)=>({name,scopeKey:allowance.scopeKeys?.[i]||name.toLowerCase()})).concat(
        plan.rows.filter(r=>memberIds.has(r.id)).map(row=>({name:row.name,row})));
      const canPool=!allowance.custom && !allowance.crossSubscription && !allowance.assigned && individuals.length && !allowance.scopes.length && entries.every(e=>e.row.source==='manual');
      const nouns=individuals.length?'entries':'groups';
      const examples=new Map(plan.rows.filter(r=>r.scope).map(r=>[PlanModel.scopeKey(r),r]));
      $('review-detail').innerHTML=`
        <div class="help-box">
          <strong id="review-label">${esc(selected.label)}</strong>
          <small>${esc(allowance.service)} · ${esc(allowance.meters.join(' · '))}</small>
          <p>${esc(selected.hint)}</p>
        </div>
        <label ${entries.length>5?'':'hidden'}>Find ${nouns}<input type="search" id="grant-search" placeholder="Name, row ID, region or SKU"></label>
        <div id="grant-groups"></div>
        <div class="bar" id="grant-pages" hidden>
          <button type="button" class="text-button" id="grant-prev">Previous</button>
          <small id="grant-range" role="status"></small>
          <button type="button" class="text-button" id="grant-next">Next</button>
        </div>
        <div id="review-current"><strong>${status}</strong> · ${esc(detail)}</div>
        <label>Decision<select id="review-action">
          <option value="">Choose an action…</option>
          ${canPool?'<option value="pool">Share one allowance across these rows</option>':
            !allowance.custom && !allowance.crossSubscription && !allowance.assigned && !individuals.length?'<option value="merge">Combine two pricing groups</option>':''}
          <option value="exclude">Confirm independent allowances</option>
          ${reason?'<option value="reset">Clear this decision</option>':''}
        </select></label>
        <div id="review-merge" hidden>
          <label ${individuals.length?'hidden':''}>Move all charges from<select id="grant-from">${labels}</select></label>
          <label ${individuals.length?'hidden':''}>Into pricing group<select id="grant-to">${labels}</select></label>
          <label ${canPool?'':'hidden'}>New pricing group<input id="grant-name" maxlength="64" placeholder="e.g. March traffic" autocomplete="off"></label>
          <p class="help-box" id="grant-preview" role="status"></p>
          <label class="inline"><input type="checkbox" id="grant-confirm">
            <span>These charges share one allowance for the same billing month. ${canPool?'Replace individual deductions with a single free tier and keep the same quoted price above it.':'Combine the groups and recalculate.'}</span></label>
        </div>
        <div id="review-exclude" hidden>
          <label>Why does each ${individuals.length?'entry':'group'} qualify separately?<input id="review-reason" maxlength="160"
            value="${esc(reason||'')}" placeholder="e.g. Separate eligible accounts"></label>
          <small>Confirm all ${qty(entries.length)} ${nouns}, including those outside the current search. Reasons are included in exports. Leave out confidential details.</small>
        </div>`;
      let matches=entries, offset=0;
      function showGroups() {
        $('grant-groups').innerHTML=matches.slice(offset,offset+5).map(({name:label,row:single,scopeKey})=>{
          const row=single||examples.get(scopeKey), group=grantGroups.get(scopeKey);
          const context=[row.month,row.subscription].filter(Boolean).map(esc).join(' · ');
          const title=esc(label)+(context?' · '+context:'');
          if (single) return `<div><strong>${title}</strong><b>${money(row.cost)}</b>
            <small>${esc(row.id)} · ${esc(row.region)} · ${esc(row.sku)} · ${esc(row.source)}</small>
            <small>${qty(row.gross)} ${esc(row.unit)} total · ${qty(row.included)} included · ${qty(row.billed)} billed</small></div>`;
          return `<div><strong>${title}</strong><b>${money(group.cost)}</b>
            <small>${esc(row.region)} · ${esc(row.sku)} · ${esc(row.source)} · ${qty(group.count)} ${group.count===1?'row':'rows'}</small>
            <small>${group.units} ${esc(group.unit)} total − ${group.free} free = ${group.billed} billed</small></div>`;
        }).join('')||'<small>No matching pricing group.</small>';
        $('grant-pages').hidden=matches.length<=5;
        text('grant-range',qty(offset+1)+'–'+qty(Math.min(offset+5,matches.length))+' of '+qty(matches.length));
        $('grant-prev').disabled=!offset;
        $('grant-next').disabled=offset+5>=matches.length;
      }
      $('grant-search').oninput=()=>{
        const words=terms('grant-search');
        matches=entries.filter(({name,row:single,scopeKey})=>{
          const row=single||examples.get(scopeKey);
          const text=[name,row.id,row.region,row.sku,row.subscription,row.month].join(' ').toLowerCase();
          return words.every(word=>text.includes(word));
        });
        offset=0;
        showGroups();
      };
      $('grant-search').onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
      click('grant-prev',()=>{offset-=5;showGroups();});
      click('grant-next',()=>{offset+=5;showGroups();});
      showGroups();
      $('grant-to').selectedIndex=1;
      $('grant-name').oninput=previewGrant;
      $('grant-name').onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
      $('review-action').onchange=$('grant-from').onchange=$('grant-to').onchange=previewGrant;
      $('grant-confirm').onchange=$('review-reason').oninput=validate;
      validate();
    }
    function mergedRows() {
      return api.mergeAllowance(current().rows,selected.allowance.key,$('grant-from').value,$('grant-to').value);
    }
    function previewGrant() {
      const action=$('review-action').value;
      $('review-merge').hidden=action!=='merge' && action!=='pool';
      $('review-exclude').hidden=action!=='exclude';
      $('grant-confirm').checked=false;
      $('grant-confirm').disabled=true;
      if (action==='pool') {
        try {
          const scope=$('grant-name').value.trim();
          if (!scope) throw Error('Name the shared monthly pricing group.');
          const {group}=api.poolIncluded(current().rows,selected.token,scope);
          const members=new Set(selected.allowance.individualIds);
          const prior=PlanModel.calculate(current()).rows.reduce((n,r)=>members.has(r.id)?n+r.cost:n,0);
          text('grant-preview',`${qty(group.count)} rows. ${group.units} ${group.unit} total − ${group.free} free = ${group.billed} billed. Monthly cost changes from ${money(prior)} to ${money(group.cost)}. Row IDs, usage and quote details stay the same.`);
          $('grant-confirm').disabled=false;
        } catch(e) { text('grant-preview',e.message); }
      } else if (action==='merge') {
        try {
          const groupKey=field=>PlanModel.scopeKey({...selected.row,scope:$(field).value});
          const rows=mergedRows(), scope=groupKey('grant-to');
          const plan=PlanModel.calculate({...current(),rows});
          const prior=grantGroups.get(scope).cost+grantGroups.get(groupKey('grant-from')).cost;
          const group=plan.pricingGroups.find(g=>PlanModel.scopeKey(g)===scope);
          const row=rows.find(r=>PlanModel.scopeKey(r)===scope);
          text('grant-preview',`${row.region} · ${row.sku} · ${qty(group.count)} rows. ${group.units} ${group.unit} total − ${group.free} free = ${group.billed} billed. Monthly cost changes from ${money(prior)} to ${money(group.cost)}. Row IDs and usage stay the same.`);
          $('grant-confirm').disabled=false;
        } catch(e) { text('grant-preview',e.message); }
      }
      validate();
    }
    function saveGrant() {
      const action=$('review-action').value;
      const change=action==='exclude'?{reason:$('review-reason').value.trim()}:{reset:true};
      const rows=action==='pool'?api.poolIncluded(current().rows,selected.token,$('grant-name').value.trim()).rows:
        action==='merge'?mergedRows():api.apply(current().rows,[{id:selected.row.id,label:selected.label,...change}]);
      const filters={mode:$('review-filter').value,service:$('review-service').value,search:$('review-search').value};
      commitRows(rows);
      const message=action==='pool'?'Applied one shared allowance to the quoted rows.':
        action==='merge'?'Combined two groups. Each row keeps its share of the new cost.':
        action==='exclude'?'Confirmed separate allowances for these groups.':'Cleared this decision.';
      present(api.inspect(current().rows),filters,selected,message);
      (selected?$('review-action'):$('review-filter')).focus({preventScroll:true});
    }

    function describeTarget(row) {
      const others=(references.get(row.id)||[]).filter(i=>i!==selected);
      const note=others.length?
        `<small class="issues">Also referenced by ${qty(others.length)} other ${others.length===1?'review':'reviews'}, including ${esc(others[0].row.name)} · ${esc(others[0].row.id)}. Confirm this row covers the shared usage once.</small>`:'';
      return `<small>${esc(row.service)} · quantity ${qty(row.quantity)} · ${qty(row.usage)} ${esc(row.unit)} ${row.usageBasis==='combined'?'combined':'each'} · ${issues(row).length?'Inputs pending':'Rate entered'}</small>`+note;
    }

    function refreshPrices() {
      if (!selected) return;
      if (selected.allowance) return previewGrant();
      byID=new Map(current().rows.map(row=>[row.id,row]));
      $('review-reference').innerHTML=api.linkIds(selected).map(key=>{
        const row=byID.get(key);
        if (!row) return `<small>Row reference · ${esc(key)} · unavailable</small>`;
        const note=selected.retired || api.matches(selected,row)?'':' · incompatible';
        return `<div><small>Row reference · ${esc(describe(row))}${note}</small>${describeTarget(row)}</div>`;
      }).join('');
      if (split && !$('review-split').hidden) split.render();
      previewTarget();
    }

    function previewTarget() {
      const chosen=byID.get($('review-target').value);
      $('review-selected').innerHTML=chosen?
        `<strong>${esc(describe(chosen))}</strong>`+describeTarget(chosen):'';
    }

    function searchTargets() {
      $('review-share').checked=false;
      const query=terms('review-target-search');
      const matches=query.length?targets.filter(row=>{
        const haystack=describe(row).toLowerCase();
        return query.every(word=>haystack.includes(word));
      }):targets;
      const shown=matches.slice(0,targetLimit);
      const exact=byID.get($('review-target-search').value.trim());
      if (exact && !shown.includes(exact) && api.matches(selected,exact)) shown.unshift(exact);
      $('review-target').innerHTML='<option value="">Select a row…</option>'+shown.map(row=>
        `<option value="${esc(row.id)}">${esc(describe(row))}</option>`).join('');
      text('review-results',matches.length>shown.length?
        `Showing ${qty(shown.length)} of ${qty(matches.length)} matches. Refine the search or paste the exact ID.`:
        matches.length?`${qty(matches.length)} matching ${matches.length===1?'row':'rows'}`:'No matches. Try a different row name or ID.');
      validate();
    }

    // Keep selections by planner ID. Only the current page needs DOM nodes.
    function splitPicker() {
      const index=new Map(targets.map(row=>{
        const region=PlanRegions.find(row.region)?.name || '';
        return [row.id,(describe(row)+' '+region).toLowerCase()];
      }));
      const previous=api.linkIds(selected);
      const chosen=new Set(previous.filter(key=>index.has(key)));
      const lost=previous.length-chosen.size;
      const size=6;
      let matches, page=[], offset=0, reviewing=false;
      $('review-split').innerHTML=`
        <small>Choose at least two rows that together cover this charge. Each row keeps its own inputs and counts once in the plan.</small>
        ${lost?`<small class="issues">${qty(lost)} previous ${lost===1?'row is':'rows are'} unavailable or incompatible. Only compatible rows are selected.</small>`:''}
        <label id="split-find">Find compatible rows<input type="search" id="split-search" placeholder="Name, region, SKU or planner ID"></label>
        <div class="bar split-tools">
          <strong id="split-count" role="status"></strong>
          <button type="button" class="text-button" id="split-review">Review selected</button>
          <button type="button" class="text-button" id="split-clear">Clear selection</button>
        </div>
        <div id="split-list" role="group" aria-label="Compatible rows"></div>
        <div class="bar split-tools">
          <button type="button" class="btn" id="split-prev">‹ Previous</button>
          <small id="split-range" role="status"></small>
          <button type="button" class="btn" id="split-next">Next ›</button>
        </div>
        <small class="issues" id="split-warning" hidden></small>
        <label class="inline"><input type="checkbox" id="split-confirm">
          <span>I checked all selected rows, including those on other pages, for missing or overlapping usage.</span>
        </label>`;

      function count() {
        const hidden=chosen.size-page.filter(key=>chosen.has(key)).length;
        text('split-count',qty(chosen.size)+' selected'+(hidden?' · '+qty(hidden)+' outside this page':''));
        $('split-clear').disabled=$('split-review').disabled=!chosen.size;
      }
      function render() {
        offset=Math.max(0,Math.min(offset,(Math.ceil(matches.length/size)-1)*size));
        page=matches.slice(offset,offset+size);
        $('split-list').innerHTML=page.map(key=>{
          const row=byID.get(key);
          return `<label class="inline"><input type="checkbox" value="${esc(key)}" ${chosen.has(key)?'checked':''}>
            <span><strong>${esc(describe(row))}</strong>${describeTarget(row)}</span></label>`;
        }).join('') || '<small>No compatible rows match. Try another name or ID.</small>';
        $('split-list').scrollTop=0;
        text('split-range',page.length?`${qty(offset+1)}–${qty(offset+page.length)} of ${qty(matches.length)}`:'0 matches');
        $('split-prev').disabled=!offset;
        $('split-next').disabled=offset+size>=matches.length;
        count();
      }
      function search() {
        offset=0;
        $('split-find').hidden=reviewing;
        text('split-review',reviewing?'Back to matches':'Review selected');
        if (reviewing) matches=[...chosen];
        else {
          const query=terms('split-search'), exact=$('split-search').value.trim();
          matches=[];
          if (index.has(exact)) matches.push(exact);
          for (const [key,value] of index) {
            if (key!==exact && query.every(word=>value.includes(word))) matches.push(key);
          }
        }
        render();
      }
      function changed() {
        $('split-confirm').checked=false;
        let message='';
        if (selected.state==='linked' && chosen.size===previous.length && previous.every(key=>chosen.has(key))) {
          message='These rows are already linked. Change the selection to update this decision.';
        } else if (chosen.size>=2) {
          // Check the exact serialized decision limit against this owner and
          // its targets without copying the entire inventory on every click.
          const links=[...chosen];
          try {
            api.apply([selected.row,...links.map(key=>byID.get(key))],
              [{id:selected.row.id,label:selected.label,links}]);
          } catch (e) { message=e.message; }
        }
        $('split-confirm').disabled=chosen.size<2 || !!message;
        $('split-warning').hidden=!message;
        text('split-warning',message);
        count();
        validate();
      }
      $('split-list').onchange=e=>{
        const {value,checked}=e.target;
        if (checked) chosen.add(value);
        else chosen.delete(value);
        if (reviewing) {
          if (!chosen.size) {reviewing=false;search();}
          else {matches=[...chosen];render();}
          $(reviewing?'split-review':'split-search').focus();
        }
        changed();
      };
      $('split-search').oninput=search;
      $('split-search').onkeydown=e=>{if(e.key==='Enter') e.preventDefault();};
      $('split-confirm').onchange=validate;
      click('split-prev',()=>{offset-=size;render();});
      click('split-next',()=>{offset+=size;render();});
      click('split-review',()=>{reviewing=!reviewing;search();});
      click('split-clear',()=>{
        chosen.clear();
        reviewing=false;
        $('split-search').value='';
        search();
        changed();
        $('split-search').focus();
      });
      search();
      changed();
      return {chosen,render};
    }

    function actionChanged() {
      const action=$('review-action').value;
      for (const choice of ['link','split','draft','exclude']) $('review-'+choice).hidden=choice!==action;
      $('review-retained').hidden=!action || !api.linkIds(selected).length && action!=='reset';
      $('review-batch').checked=$('review-duplicate').checked=$('review-share').checked=$('review-many').checked=false;
      if (action==='split') {
        if (split) split.render();
        else split=splitPicker();
        $('split-confirm').checked=false;
      }
      if (action==='link') searchTargets();
      else validate();
    }

    function validate() {
      error();
      const action=$('review-action').value;
      if (selected.allowance) {
        const reason=$('review-reason').value.trim();
        const ready=action==='merge'||action==='pool'?$('grant-confirm').checked && !$('grant-confirm').disabled:
          action==='exclude'?!!reason && (selected.state!=='excluded'||reason!==selected.reason):action==='reset';
        text('submit',action==='pool'?'Share allowance':action==='merge'?'Combine groups':action==='exclude'?'Confirm allowances':action==='reset'?'Clear decision':'Save decision');
        $('submit').disabled=!ready;
        return;
      }
      let ready=false, title='Save decision';
      if (action==='link') {
        title=$('review-share').checked?'Link '+qty(regional.length)+' rows':'Link row';
        const link=$('review-target').value;
        $('review-share').disabled=!link;
        ready=!!link && (selected.state!=='linked' || selected.link!==link);
        previewTarget();
      }
      if (action==='split' && split) {
        title=split.chosen.size>=2?'Link '+qty(split.chosen.size)+' rows':'Link rows';
        ready=!$('split-confirm').disabled && $('split-confirm').checked;
      }
      if (action==='draft') {
        title=$('review-many').checked?'Add '+qty(regional.length)+' drafts':'Add draft';
        ready=current().rows.length<10000 && (!targets.length || $('review-duplicate').checked);
      }
      if (action==='exclude') {
        const reason=$('review-reason').value.trim();
        title=selected.label==='FOCUS charge coverage'?'Confirm charge coverage':selected.overlap && selected.label==='DNS volume bands'?'Confirm separate scopes':selected.overlap?'Confirm distinct usage':$('review-batch').checked?'Exclude '+qty(batch.length):'Exclude charge';
        ready=!!reason && (selected.state!=='excluded' || selected.reason!==reason);
      }
      if (action==='reset') {
        title='Clear decision';
        ready=hasDecision(selected);
      }
      text('submit',title);
      $('submit').disabled=!ready || (selected.retired && action!=='reset');
    }

    function save() {
      validate();
      if ($('submit').disabled) return;
      if (selected.allowance) return saveGrant();
      const action=$('review-action').value;
      const multiple=action==='link' && $('review-share').checked || action==='draft' && $('review-many').checked;
      const owners=action==='exclude' && $('review-batch').checked && batch.length>1?batch:
        multiple && regional.length>1?regional:[selected];
      const changes=owners.map(item=>{
        const choice=action==='link'?{link:$('review-target').value}:action==='split'?{links:[...split.chosen]}:action==='draft'?{add:id()}:
          action==='exclude'?{reason:$('review-reason').value.trim()}:{reset:true};
        return {id:item.row.id,label:item.label,...choice};
      });
      const next=api.apply(current().rows,changes);
      const changed=new Set(owners);
      let anchor=selected;
      if (action!=='reset') {
        for (let i=1;i<filtered.length;i++) {
          const item=filtered[(position+i)%filtered.length];
          if (item.state==='open' && !changed.has(item)) {anchor=item;break;}
        }
      }
      const filters={mode:$('review-filter').value,service:$('review-service').value,search:$('review-search').value};
      const scroll=modal.scrollTop;
      const message=action==='link'?'Linked the existing row. The row count is unchanged.':
        action==='split'?`Linked ${qty(split.chosen.size)} existing rows. The row count is unchanged.`:
        action==='draft'?`Added ${qty(owners.length)} linked ${owners.length===1?'draft':'drafts'}. Complete their inputs in the plan.`:
        action==='reset'?'Decision cleared. All charge rows were kept.':
        owners.length>1?`Excluded ${qty(owners.length)} matching charges.`:'Excluded this charge.';
      commitRows(next);
      present(api.inspect(current().rows),filters,anchor,message);
      modal.scrollTop=scroll;
      (selected?$('review-action'):$('review-filter')).focus({preventScroll:true});
    }
    present(initial,{mode:initial.open?'pending':'all',service:'',search:''},
      initial.items.find(item=>item.allowance && item.state==='open'));
  }
  globalThis.ReviewUI=Object.freeze({show});
})();
