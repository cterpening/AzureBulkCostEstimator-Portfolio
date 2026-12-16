// Work from the source rows. The table supplies only the set of IDs in view.
(()=>{
  'use strict';
  const {$,esc,qty,options,dialog,error,text,click,current,commitRows,toast}=PlannerUI;
  const regions=PlanRegions;
  const count=(n,label)=>qty(n)+' '+label+(n===1?'':'s');

  function show(matched) {
    const visible=new Set(matched.map(row=>row.id));
    const pool=current().rows.filter(row=>visible.has(row.id));
    if (!pool.length) {
      dialog('Set regions','<p>No rows match the current filters. Clear the filters or change the search.</p>');
      return;
    }
    const services=[...new Set(pool.map(row=>row.service))].sort();
    const existing=[...new Set(pool.map(row=>row.region).filter(Boolean))].sort();
    const size=4;
    let pending,offset=0;

    dialog('Set regions',`<div id="region-dialog">
      <p>Current filters include ${qty(pool.length)} of ${count(current().rows.length,'plan row')} across all pages.</p>
      <div class="form-grid">
        <label>Current region<select id="region-source">
          <option value="">Missing region only</option>
          <option value="*">All regions, including blanks</option>
          ${options(existing)}
        </select></label>
        <label>Service<select id="region-service"><option value="">All services</option>${options(services)}</select></label>
        <label class="full">Destination region
          <input id="region-target" type="search" list="region-choices" placeholder="East US or eastus"
            autocomplete="off" spellcheck="false" maxlength="80" aria-describedby="region-target-note">
        </label>
      </div>
      <datalist id="region-choices">${regions.options(false)}</datalist>
      <small id="region-target-note"></small>
      <div id="region-preview" class="preview-box" role="status"></div>
      <small id="region-audit"></small>
      <div id="region-warnings" class="issues" hidden></div>
      <label class="inline" id="region-consent" hidden>
        <input type="checkbox" id="region-confirm"><span id="region-confirm-label"></span>
      </label>
      <div id="region-examples"></div>
      <div id="region-pages" class="bar table-end" hidden>
        <span id="region-range"></span>
        <div class="row">
          <button type="button" id="region-prev" aria-label="Previous changes">‹</button>
          <button type="button" id="region-next" aria-label="Next changes">›</button>
        </div>
      </div>
    </div>`,'Set region',apply,true,preview);

    function examples() {
      const {changes,target}=pending;
      const page=changes.slice(offset,offset+size);
      $('region-examples').innerHTML=page.map(row=>`<div class="answer-line">
        <strong>${esc(row.name)}</strong> · ${esc(row.service)}${row.sku?' · '+esc(row.sku):''}
        <small>${esc(row.origin||row.id)}</small>
        <small>${esc(row.region||'Missing')} → ${esc(target)}${row.rate!==null?' · Price on hold':''}</small>
      </div>`).join('');
      $('region-pages').hidden=changes.length<=size;
      text('region-range',`${qty(offset+1)}–${qty(offset+page.length)} of ${count(changes.length,'change')}`);
      $('region-prev').disabled=offset===0;
      $('region-next').disabled=offset+size>=changes.length;
    }

    function enable() {
      $('submit').disabled=!pending || (pending.overwrite>0 && !$('region-confirm').checked);
    }

    function preview() {
      pending=null;
      offset=0;
      error();
      $('region-confirm').checked=false;
      $('region-consent').hidden=$('region-warnings').hidden=$('region-pages').hidden=true;
      text('region-warnings','');
      $('region-examples').replaceChildren();
      text('submit','Set region');
      enable();

      const source=$('region-source');
      const service=$('region-service').value;
      const raw=$('region-target').value.trim();
      const rows=current().rows;
      const ids=new Set();
      for (const row of rows) {
        if (!visible.has(row.id) || (service && row.service!==service)) continue;
        // By position so a manual label of "*" remains a single region.
        if (source.selectedIndex===1 || (row.region||'')===source.value) ids.add(row.id);
      }
      text('region-audit','');
      text('region-target-note',raw?regions.note(raw):'Search by name or ARM code. You can also enter a label from a manual quote.');
      if (!ids.size) {
        text('region-preview',source.value?'No matching rows. Try another current region or service.':
          'Every matching row already has a region. Choose a current region to replace.');
        return;
      }
      text('region-preview',count(ids.size,'row')+' selected');
      if (!raw) return;

      try {
        // Pass the entire inventory to detect pricing groups that extend
        // beyond the selected service, current region or table filter.
        const result=regions.move(rows,ids,raw);
        const target=regions.canonical(raw);
        const {changed,held,skipped}=result;
        const unchanged=ids.size-changed-skipped;
        const summary=[qty(changed)+' to change',count(held,'price')+' on hold'];
        if (skipped) summary.push(qty(skipped)+' protected');
        if (unchanged) summary.push(qty(unchanged)+' already in '+target);
        text('region-preview',summary.join(' · '));

        const changes=[],groups=new Set(),affected=new Set();
        let overwrite=0;
        for (const [i,row] of rows.entries()) {
          if (row.region===result.rows[i].region) continue;
          changes.push(row);
          affected.add(row.id);
          if (row.region) overwrite++;
          if (row.scope) groups.add(PlanModel.scopeKey(row));
        }
        let decisions=0;
        for (const row of rows) {
          for (const check of row.checks||[]) {
            if (affected.has(row.id) || PlanReview.linkIds(check).some(id=>affected.has(id))) decisions++;
          }
        }
        const warnings=[];
        const audit={verified:0,held:0,missing:0,unchecked:0,quote:0};
        for (const row of result.rows) if(affected.has(row.id)) audit[PlanGuideRegions.status(row)]++;
        text('region-audit',changes.length?'Retail check '+PlanGuideRegions.asOf+' · '+qty(audit.verified)+' matched, '+
          qty(audit.held)+' held, '+qty(audit.missing)+' missing, '+qty(audit.unchecked)+' unchecked, '+qty(audit.quote)+' quote. Verify deployment access and refresh prices.':'');
        if (skipped) warnings.push('Global, Zones 1–4 and Nonregional billing locations and their offers stay unchanged.');
        if (held) warnings.push('Old prices will stay in history. Verify rates for the new region before budgeting.');
        if (groups.size) warnings.push('Check the new regional terms for '+count(groups.size,'pricing group')+'.');
        if (decisions) warnings.push('Review '+count(decisions,'related charge decision')+' again after this change.');
        $('region-warnings').hidden=!warnings.length;
        text('region-warnings',warnings.join(' '));
        if (!changed) return;

        pending={rows,result,changes,target,overwrite};
        $('region-consent').hidden=!overwrite;
        text('region-confirm-label',`Replace the existing region on ${count(overwrite,'row')} with ${target}.`);
        text('submit','Update '+count(changed,'row'));
        examples();
        enable();
      } catch (e) {
        error(e.message);
      }
    }

    function apply() {
      if (!pending || (pending.overwrite && !$('region-confirm').checked)) return;
      if (pending.rows!==current().rows) {
        preview();
        error('The plan changed. Review the new selection before applying.');
        return;
      }
      const {result,target}=pending;
      commitRows(result.rows);
      toast(`Set ${target} on ${count(result.changed,'row')}${result.held?' · '+count(result.held,'price')+' on hold':''}`);
    }

    $('region-source').onchange=$('region-service').onchange=$('region-target').oninput=preview;
    $('region-confirm').onchange=enable;
    click('region-prev',()=>{offset-=size;examples();});
    click('region-next',()=>{offset+=size;examples();});
    preview();
  }

  globalThis.RegionUI=Object.freeze({show});
})();
