// One decision at a time. Only the explicit batch action may update other owners.
(()=>{
  'use strict';
  const {$,esc,qty,text,click,dialog,error,modal,current,commitRows,id,issues}=PlannerUI;
  const api=PlanReview;
  const targetLimit=80;
  const hasDecision=item=>!!(item.link || item.reason || item.retired);
  const describe=row=>[row.name,row.region,row.sku,row.id].filter(Boolean).join(' · ');
  const terms=input=>$(input).value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const reference=row=>[row.service,row.unit,row.region,row.sku,row.origin,row.id].filter(Boolean).join(' · ');

  function show() {
    let review, filtered, selected, position=0, targets, batch, regional, references, byID;
    const initial=api.inspect(current().rows);
    function present(data,filters,anchor,message='') {
      review=data;
      const rows=current().rows;
      byID=new Map(rows.map(row=>[row.id,row]));
      references=new Map();
      const services=new Set();
      for (const item of review.items) {
        services.add(item.row.service);
        if (item.state==='linked') {
          if (!references.has(item.link)) references.set(item.link,[]);
          references.get(item.link).push(item);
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
        const haystack=[describe(item.row),item.row.service,item.row.origin,item.label,item.service,item.unit,item.link].join(' ').toLowerCase();
        return query.every(word=>haystack.includes(word));
      });
      const index=anchor && filtered.findIndex(i=>i.row.id===anchor.row.id && i.label===anchor.label);
      move(index>=0?index:0,!!anchor);
    }

    function move(index,afterSave=false) {
      error();
      if (!afterSave) $('review-saved').hidden=true;
      position=index;
      selected=filtered[position];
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
      const {row,label,unit,service,hint,state,detail,link,reason}=selected;
      targets=selected.retired?[]:current().rows.filter(r=>api.matches(selected,r));
      // A changed meter can reopen a previous decision. Keep that evidence
      // for individual review even when the rest of a batch is excluded.
      batch=hasDecision(selected)?[]:filtered.filter(i=>i.state==='open' && !hasDecision(i) &&
        i.row.service===row.service && i.label===label);
      regional=batch.filter(i=>i.row.region===row.region);
      const sharedLabel=qty(regional.length)+' matching '+row.service+' rows '+(row.region?'in '+row.region:'with no region');
      const target=byID.get(link);
      const atLimit=current().rows.length>=10000;
      const status={open:'Pending',linked:'Linked',excluded:'Excluded'}[state];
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
          ${source?`<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">Microsoft pricing guidance ↗</a>`:''}
        </div>
        <div id="review-current" class="${state==='open' && hasDecision(selected)?'issues':''}">
          <strong>${status}</strong> · ${esc(detail)}
          ${reason && state!=='excluded'?`<small>Recorded reason · ${esc(reason)}</small>`:''}
          ${link?`<small>Row reference · ${target?esc(describe(target)):esc(link)+' · unavailable'}</small>`:''}
          <div id="review-reference"></div>
        </div>
        <small id="review-overlap">${selected.retired?'The starting meter changed. Clear this previous decision to finish reviewing it.':targets.length?
          `${qty(targets.length)} compatible ${targets.length===1?'row':'rows'}. Check existing coverage before adding a charge.`:
          'No existing row matches the service and unit.'}</small>
        ${atLimit && !selected.retired?'<small class="issues">The plan has reached 10,000 rows. Link an existing charge or make space before adding a draft.</small>':''}
        <label>Decision<select id="review-action">
          <option value="">Choose an action…</option>
          ${selected.retired?'':`<option value="link" ${targets.length?'':'disabled'}>Link an existing row</option>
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
        <div id="review-draft" hidden>
          <small>Add one unpriced row for ${esc(service)} in ${esc(unit)}. Enter quantity, usage and price in the plan.</small>
          <label class="inline issues" ${targets.length?'':'hidden'}><input type="checkbox" id="review-duplicate">I checked the compatible rows and need a separate charge.</label>
          <label class="inline" ${regional.length>1?'':'hidden'}><input type="checkbox" id="review-many" ${regional.length+current().rows.length>10000?'disabled':''}>
            <span>Add a separate draft for each of the ${esc(sharedLabel)} in this review.
            ${regional.length+current().rows.length>10000?'This would exceed 10,000 rows. Narrow the filters.':'Use this only for separate usage.'}</span>
          </label>
        </div>
        <div id="review-exclude" hidden>
          <label>Why does this charge not apply?<input type="text" maxlength="160" id="review-reason" placeholder="e.g. Included in our agreement" value="${esc(reason||'')}"></label>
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
      refreshPrices();
    }

    function describeTarget(row) {
      const others=(references.get(row.id)||[]).filter(i=>i.row.id!==selected.row.id || i.label!==selected.label);
      const note=others.length?
        `<small class="issues">Also linked from ${qty(others.length)} other ${others.length===1?'review':'reviews'}, including ${esc(others[0].row.name)} · ${esc(others[0].row.id)}. Confirm this row covers the shared usage once.</small>`:'';
      return `<small>${esc(row.service)} · ${esc(row.unit)} · quantity ${qty(row.quantity)} · ${issues(row).length?'Inputs pending':'Rate entered'}</small>`+note;
    }

    function refreshPrices() {
      if (!selected) return;
      byID=new Map(current().rows.map(row=>[row.id,row]));
      const linked=byID.get(selected.link), chosen=byID.get($('review-target').value);
      $('review-reference').innerHTML=linked?describeTarget(linked):'';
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

    function actionChanged() {
      const action=$('review-action').value;
      for (const choice of ['link','draft','exclude']) $('review-'+choice).hidden=choice!==action;
      $('review-retained').hidden=!action || !selected.link && action!=='reset';
      $('review-batch').checked=$('review-duplicate').checked=$('review-share').checked=$('review-many').checked=false;
      if (action==='link') searchTargets();
      else validate();
    }

    function validate() {
      error();
      const action=$('review-action').value;
      let ready=false, title='Save decision';
      if (action==='link') {
        title=$('review-share').checked?'Link '+qty(regional.length)+' rows':'Link row';
        const link=$('review-target').value;
        $('review-share').disabled=!link;
        ready=!!link && (selected.state!=='linked' || selected.link!==link);
        refreshPrices();
      }
      if (action==='draft') {
        title=$('review-many').checked?'Add '+qty(regional.length)+' drafts':'Add draft';
        ready=current().rows.length<10000 && (!targets.length || $('review-duplicate').checked);
      }
      if (action==='exclude') {
        const reason=$('review-reason').value.trim();
        title=$('review-batch').checked?'Exclude '+qty(batch.length):'Exclude charge';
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
      const action=$('review-action').value;
      const multiple=action==='link' && $('review-share').checked || action==='draft' && $('review-many').checked;
      const owners=action==='exclude' && $('review-batch').checked && batch.length>1?batch:
        multiple && regional.length>1?regional:[selected];
      const changes=owners.map(item=>{
        const choice=action==='link'?{link:$('review-target').value}:action==='draft'?{add:id()}:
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
        action==='draft'?`Added ${qty(owners.length)} linked ${owners.length===1?'draft':'drafts'}. Complete their inputs in the plan.`:
        action==='reset'?'Decision cleared. All charge rows were kept.':
        owners.length>1?`Excluded ${qty(owners.length)} matching charges.`:'Excluded this charge.';
      commitRows(next);
      present(api.inspect(current().rows),filters,anchor,message);
      modal.scrollTop=scroll;
      (selected?$('review-action'):$('review-filter')).focus({preventScroll:true});
    }
    present(initial,{mode:initial.open?'pending':'all',service:'',search:''});
  }
  globalThis.ReviewUI=Object.freeze({show});
})();
