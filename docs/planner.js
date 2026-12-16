(()=>{
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const qty = value => value == null ? '—' : value.toLocaleString('en-US',{maximumFractionDigits:9});
  // An API amount may pay for a whole hour or month of smaller input
  // units. Keep the denominator beside the exact amount wherever shown.
  function priceLabel({rate,priceUnits},unit) {
    const amount='$'+qty(rate);
    if (!priceUnits) return unit?amount+' per '+unit:amount;
    return amount+' per '+qty(priceUnits)+' '+(unit?unit+'s':'original units');
  }
  const money = cents => {
    if (cents == null) return '—';
    const digits = String(Math.abs(cents)).padStart(3,'0');
    return (cents<0?'−':'')+'$'+Number(digits.slice(0,-2)).toLocaleString('en-US')+'.'+digits.slice(-2);
  };
  const signed = n => (n>0?'+':'')+money(n);
  const text = (id,value) => { $(id).textContent = value; };
  const click = (id,fn) => { $(id).onclick = fn; };
  const options = (list,selected) => list.map(v=>`<option ${selected===v?'selected':''} value="${esc(v)}">${esc(v)}</option>`).join('');
  function serviceOptions(selected) {
    return PlanServices.categories.map(category=>
      `<optgroup label="${esc(category)}">${options(PlanServices.search('',category),selected)}</optgroup>`
    ).join('')+options(['Custom meter'],selected);
  }
  const id = () => crypto.randomUUID();
  const blank = () => ({name:'My estimate',budget:null,rows:[]});
  const fields = ['unit','quantity','usage','rate'];
  const blankField = (row,key) => row[key] == null || row[key]==='';
  const onHold = row => !!row.previousRate;
  const expiredPrice = row => row.previousRate?.reason==='expired';
  // A held price may belong to an earlier region. Never attach the old
  // confirmation to the current location after a meter change.
  function pairedLookup(row,region=row.region) {
    if (row.previousRate?.primaryRegion) return 'Previous lookup · '+row.previousRate.primaryRegion+' primary meter with regional match';
    return row.primaryRegion ? row.primaryRegion+' primary meter · regional match for '+region : '';
  }
  const pairGuidance='A Global primary meter requires a matching record for the selected region. Some network offers use East US as the primary instead.';
  const issues = row => {
    const missing=fields.filter(key=>blankField(row,key));
    if (row.scopeIssue && !missing.length) missing.push('scope');
    return missing;
  };
  const modal = $('modal');
  let project = blank(), baseline = null, active = false, dirty = false;
  let result, comparison, matched = [], page=0, sort='', direction=1, timer;
  let priceTimer, refreshDialog;
  let regionFilter=null,billingFilter=null;
  const limit=25;
  const colors=['#254cd5','#16a692','#f5a629','#9272de','#569ed4','#d5637e','#70859b'];
  const color = index => colors[index % colors.length];
  const order = () => result.services.map(group=>group.service);
  function error(message='') {
    text('error',message);
    $('error').hidden=!message;
  }
  function toast(message) {
    clearTimeout(timer);
    text('toast',message);
    $('toast').hidden=false;
    timer=setTimeout(()=>$('toast').hidden=true,4000);
  }
  function dialog(title,body,action,onSubmit,wide=false,onPricesChanged=null) {
    refreshDialog=onPricesChanged;
    text('dialog-title',title);
    $('body').innerHTML=body;
    error();
    modal.classList.toggle('wide',wide);
    $('submit').hidden=!action;
    $('submit').disabled=false;
    text('submit',action || '');
    text('cancel',action?'Cancel':'Close');
    $('dialog-form').onsubmit = async e => {
      e.preventDefault();
      if (!onSubmit || $('submit').disabled) return;
      try {
        checkPrices();
        await onSubmit(e);
      } catch (err) { error(err.message); }
    };
    if (!modal.open) modal.showModal();
    modal.scrollTop=0;
  }
  click('cancel',()=>modal.close());
  click('close',()=>modal.close());
  function download(name, data, type='text/csv;charset=utf-8') {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([data],{type}));
    link.download=name;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }
  function clearSearch() {
    page=0; sort=''; direction=1;
    regionFilter=billingFilter=null;
    $('filter').value='all';
    $('search').value='';
  }
  function showAllMatching(filter) {
    clearSearch();
    $('filter').value=filter;
    table();
    $('filter').focus();
  }
  function scheduleReview() {
    clearTimeout(priceTimer);
    const deadline=project.rows.reduce((end,row)=>Math.min(end,PlanModel.expiry(row)),Infinity);
    priceTimer=Number.isFinite(deadline)?setTimeout(checkPrices,Math.min(2147483647,Math.max(1,deadline-Date.now()))):null;
  }
  function updateEstimate(next,prior) {
    const priced=PlanModel.calculate(next);
    const changes=prior ? PlanModel.compare(prior,next) : null;
    priced.rows.forEach((row,i)=>{row.origin=next.rows[i].origin;});
    project=next; baseline=prior; result=priced; comparison=changes;
    scheduleReview();
  }
  // A background tab can miss a deadline. Recheck on return and before
  // downloading. Keep open edits, the historical baseline and save state.
  function checkPrices() {
    if (!priceTimer) return;
    const next=PlanModel.reviewPrices(project);
    if (next===project) return scheduleReview();
    updateEstimate(next,baseline);
    render();
    if (modal.open) refreshDialog?.();
  }
  window.addEventListener('pageshow',checkPrices);
  window.addEventListener('focus',checkPrices);
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) checkPrices(); });
  function setPlan(next, prior=baseline, reset=false, unsaved=true) {
    // A dialog may have captured rows before a lookup expired.
    updateEstimate(PlanModel.reviewPrices(next),prior);
    active=true; dirty=unsaved;
    if (reset) clearSearch();
    modal.close();
    render();
  }
  function commitRows(rows, reset=false) {
    setPlan({...project,rows},baseline,reset);
  }
  function render() {
    $('workspace').hidden=!active;
    $('start').hidden=active;
    $('save').disabled=!active;
    $('input-sheet').disabled=$('export').disabled=!active || !result.rows.length;
    document.body.classList.toggle('planning',active);
    if (!active) return;
    const {rows,known,total,annual,missing,samples,budget,budgetDelta,services}=result;
    text('plan-name',result.name);
    text('source',samples ? `${samples} sample ${samples===1?'rate':'rates'}` : rows.length ? 'USD' : 'New plan');
    $('source').classList.toggle('sample',samples>0);
    const review=PlanReview.inspect(rows);
    $('inventory-tools').hidden=!rows.length;
    $('coverage').hidden=!review.total;
    text('coverage-summary',qty(review.open)+' open · '+qty(review.linked)+' linked · '+qty(review.excluded)+' excluded');
    const repeats=review.items.filter(i=>i.allowance && i.state==='open');
    text('coverage-note',repeats.length?
      'Check for a repeated free allowance in '+[...new Set(repeats.map(i=>i.service))].join(', ')+'. Confirm separate billing scopes or combine compatible groups.':review.open?'Totals and budget cover entered rows only. Link a matching row, add a draft or explain an exclusion.':
      'All listed checks have decisions. Confirm pricing, shared use and any costs outside these guides.');
    const dated=!!result.periods;
    const periods=result.periods?.filter(p=>p.month)||[];
    const omitted=result.periods?.find(p=>!p.month)?.count||0;
    const incomplete=missing || omitted || review.open;
    text('sum-label',incomplete?'Priced subtotal':dated?'Forecast total':'Monthly estimate');
    text('monthly',money(missing===rows.length?null:known));
    $('monthly').classList.toggle('compact',known>=10000000);
    text('annual',dated ? qty(periods.length)+(periods.length===1?' billing month':' billing months')+' · '+qty(rows.length-missing)+' of '+qty(rows.length)+' priced' : missing ? `${qty(rows.length-missing)} of ${qty(rows.length)} priced` : total==null?'Add your first charge':money(annual)+' per year');
    text('daily',dated?(omitted?qty(omitted)+' without a billing month · total pending':'Forecast at entered rates'+(incomplete?' · entered rows only':'')):total==null?'Final totals pending':money(Math.round(annual/365))+' per average day'+(review.open?' · entered rows only':''));
    text('budget-amount',budget==null?'No limit set':money(Math.round(budget*100)));
    const budgetSpend=dated?periods.reduce((peak,p)=>Math.max(peak,p.known),0):known;
    const percent=budget ? budgetSpend/budget : 0;
    text('budget-percent',budget?qty(Math.round(percent))+'%':'');
    $('budget-fill').style.width=(budget===0 && budgetSpend>0?100:Math.min(percent,100))+'%';
    $('budget-card').classList.toggle('over',budget!==null && budgetSpend>Math.round(budget*100));
    text('headroom',budget===null?'Set a target to track spending.':dated?'Peak monthly subtotal · '+money(budgetSpend)+(omitted?' · unassigned rows excluded':''):budgetDelta===null?'Complete all charges to check the budget.':
      money(Math.abs(budgetDelta))+(budgetDelta<0?' over budget':' remaining')+(review.open?' on entered rows':''));
    text('edit-budget',budget==null?'Set budget':'Edit');
    const subs=new Set(rows.filter(r=>r.subscription).map(r=>r.subscription.toLowerCase()));
    const groups=(result.pricingGroups||[]).length;
    $('billing-card').hidden=!dated && !subs.size && !groups && !rows.some(r=>r.included);
    text('billing-summary',[dated?qty(periods.length)+(periods.length===1?' month':' months'):'Recurring month',
      subs.size?qty(subs.size)+(subs.size===1?' subscription':' subscriptions'):'',
      groups?qty(groups)+(groups===1?' pricing group':' pricing groups'):''].filter(Boolean).join(' · '));
    text('billing-note',omitted?'Assign a billing month to '+qty(omitted)+' more '+(omitted===1?'row':'rows')+' before using a forecast total.':
      'Check monthly subtotals and see how much usage each allowance covers.');
    $('billing-note').classList.toggle('issues',!!omitted);
    const slices=services.slice(0,services.length>3?2:3);
    if (services.length>3) slices.push({service:'Other',known:known-slices.reduce((n,s)=>n+s.known,0),
      missing:missing-slices.reduce((n,s)=>n+s.missing,0)});
    let end=0;
    const stops=slices.map((s,i)=>{
      const start=end;
      end+=known?s.known/known*100:0;
      return `${color(i)} ${start}% ${end}%`;
    });
    $('pie').style.background=known?`conic-gradient(${stops.join(',')})`:'#e3eaf4';
    text('largest',known?Math.round(services[0].known/known*100)+'%':'—');
    $('legend').innerHTML=slices.map((s,i)=>`<div class="mix-line"><i class="c${i}"></i><span title="${esc(s.service)}">${esc(s.service)}</span><b>${s.missing?(s.known?money(s.known)+' + ?':'Pending'):money(s.known)}</b></div>`).join('')||'No charges yet';
    $('breakdown').disabled=!services.length;
    text('count',qty(rows.length));
    $('warning').hidden=!missing;
    if (missing) {
      const gaps=fields.map(k=>[k,rows.reduce((n,r)=>n+Number(blankField(r,k)),0)]).filter(([,n])=>n);
      const held=rows.filter(onHold).length;
      const expired=rows.filter(expiredPrice).length;
      const blocked=rows.filter(r=>r.scopeIssue && !fields.some(k=>blankField(r,k))).length;
      if(blocked) gaps.push(['group review',blocked]);
      $('warning').innerHTML=`<div><strong>${qty(missing)} ${missing===1?'row needs':'rows need'} input</strong>
        <span>${gaps.map(([k,n])=>qty(n)+' missing '+k).join(' · ')}</span>
        ${held?`<span><button class="text-button" id="show-held" aria-controls="resources" title="Show all prices on hold">${qty(held)} ${held===1?'price':'prices'} held for review</button>
          ${expired?` · <button class="text-button" id="show-expired" aria-controls="resources" title="Show all expired prices">${qty(expired)} expired</button>`:''}</span>`:''}</div>
        <button class="text-button" id="show-gaps">Filter incomplete</button>
        <button class="text-button" id="questions">Open questions (${qty(gaps.reduce((sum,[,n])=>sum+n,0))})</button><button id="fix-next" class="btn">Review next →</button>`;
      click('show-gaps',()=>showAllMatching('missing'));
      if (held) click('show-held',()=>showAllMatching('held'));
      if (expired) click('show-expired',()=>showAllMatching('expired'));
      click('questions',showQuestions);
      click('fix-next',()=>{
        const row=rows.find(r=>r.cost===null);
        answer({id:row.id,field:issues(row)[0]});
      });
    }
    $('add').disabled=rows.length>=10000;
    $('compare').disabled=!baseline && total===null;
    $('compare').title=total===null && !baseline?'Complete all charges before taking a baseline':'';
    $('compare').querySelector('span').textContent=baseline?'Manage baseline':'Set baseline';
    $('comparison').hidden=!comparison;
    if (comparison) {
      const dates=dated || !!comparison.before.periods;
      text('after-label',dates?'Current plan':'Current month');
      text('delta-label',dates?'Plan change':'Monthly change');
      $('delta-year').parentElement.hidden=dates;
      text('before-label','Baseline · '+baseline.name);
      text('before',money(comparison.before.total));
      text('after',money(total));
      text('delta',signed(comparison.delta));
      text('delta-year',signed(comparison.annualDelta));
      const changes=comparison.changes.filter(r=>r.delta!==0);
      const sorted=changes.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
      text('difference-count',changes.length?`${changes.length} cost changes${changes.length>50?' · largest 50 shown':''}`:'Edit the current estimate to see cost changes');
      $('changes').innerHTML=sorted.slice(0,50).map(c=>`<div class="bar"><span>${esc(c.name)}</span><span>${money(c.before)} → ${money(c.after)} <b>${signed(c.delta)}</b></span></div>`).join('');
    }
    table();
  }
  const icons = {
    edit:'M4 20l4-1L21 6l-4-4L4 15zM15 5l4 4',
    copy:'M9 9h12v12H9zM5 15H3V3h12v2',
    remove:'M3 6h18m-12 0V3h6v3M6 6l1 15h10l1-15m-7 5v5m3-5v5'
  };
  function table() {
    const term=$('search').value.toLowerCase().trim(), filter=$('filter').value;
    $('clear-billing').hidden=!billingFilter;
    text('clear-billing',billingFilter?billingFilter.label+' ×':'');
    $('clear-region').hidden=regionFilter===null;
    text('clear-region',(regionFilter||'Unassigned')+' ×');
    matched=result.rows.filter(r=>{
      if (billingFilter && !billingFilter.test(r)) return false;
      if (regionFilter!==null && regionFilter!==r.region) return false;
      if (filter==='missing' && r.cost!==null) return false;
      if (filter==='held' && !onHold(r)) return false;
      if (filter==='expired' && !expiredPrice(r)) return false;
      if (fields.includes(filter) && !blankField(r,filter)) return false;
      if (['lookup','manual','sample'].includes(filter) && filter!==r.source) return false;
      return !term || [r.name,r.scope||'',r.subscription||'',r.month||'',r.sku,r.service,r.region,PlanRegions.find(r.region)?.name||'',r.unit,r.id,r.meterId||'',r.matchedMeter||'',r.quoteRef||'',r.previousRate?.quoteRef||'',...(r.inventorySource?Object.values(r.inventorySource).map(String):[]),pairedLookup(r)].some(s=>s.toLowerCase().includes(term));
    });
    if (sort) matched.sort((a,b)=>direction*(sort==='cost'?(a.cost??-1)-(b.cost??-1):a[sort].localeCompare(b[sort])));
    document.querySelectorAll('[data-sort]').forEach(b=>b.parentElement.setAttribute('aria-sort',sort===b.dataset.sort?(direction===1?'ascending':'descending'):'none'));
    const count=matched.length;
    const names=new Set(matched.map(r=>r.region).filter(Boolean));
    const blanks=matched.reduce((n,r)=>n+Number(!r.region),0);
    const other=Array.from(names).filter(s=>!PlanRegions.find(s)&&!PlanRegions.billing.includes(s));
    $('set-regions').disabled=!count;
    $('grid-edit').disabled=!count;
    text('region-summary',qty(names.size)+(names.size===1?' location · ':' locations · ')+qty(blanks)+' blank'+(other.length?' · '+qty(other.length)+' unlisted':''));
    text('region-note',count===result.rows.length?'Set a region across services or narrow the list with a filter.':
      'Applies to the '+qty(count)+' rows in this filter, across all pages.');
    page=Math.max(0,Math.min(page,Math.ceil(count/limit)-1));
    const offset=page*limit;
    const ordering=order();
    $('lines').innerHTML=matched.slice(offset,offset+limit).map(r=>{
      const action=(key,label)=>`<button data-do="${key}" title="${label}" aria-label="${label} ${esc(r.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg></button>`;
      const label=r.origin;
      return `<tr data-id="${r.id}">
        <td><div class="resource"><i class="c${ordering.indexOf(r.service)%7}"></i><div><button data-do="edit">${esc(r.name)}</button>
        <small>${esc(r.service)}${label?' · '+esc(label):''}</small>${r.scope?'<small>Group · '+esc(r.scope)+'</small>':''}${r.subscription||r.month?'<small>'+esc([r.subscription,r.month].filter(Boolean).join(' · '))+'</small>':''}</div></div></td>
        <td>${esc(r.region)||'—'}<small>${esc(r.sku)||'—'}</small></td>
        <td>${r.billed===null?'—':qty(r.billed)+' '+esc(r.unit)}<small>${r.usageBasis==='combined'?qty(r.usage)+' combined for '+qty(r.quantity):qty(r.quantity)+' × '+qty(r.usage)}${r.included?' − '+qty(r.included):''}</small></td>
        <td>${r.rate===null?'—':esc(priceLabel(r,r.priceUnits?r.unit:null))}<small>${r.previousRate?(r.previousRate.reason==='expired'?'expired · on hold':'on hold'):esc(r.source)}${r.bands?' · first tier':''}</small>
          ${r.primaryRegion||r.previousRate?.primaryRegion?'<small>'+esc(pairedLookup(r))+'</small>':''}
          ${r.quoteRef?'<small>'+esc(r.quoteRef)+'</small>':''}${r.quoteUntil?'<small>Until '+esc(r.quoteUntil)+'</small>':''}${r.bands?'<small>'+esc(r.bands)+'</small>':''}</td>
        <td>${r.cost===null?`<button data-do="edit" class="incomplete">${issues(r)[0]==='scope'?'Review group':'Add '+issues(r).join(', ')}</button>${r.scopeIssue?'<small>'+esc(r.scopeIssue)+'</small>':''}`:`<b>${money(r.cost)}</b>${r.scope?'<small>Share of '+money(r.scopeCost)+'</small>':''}`}</td>
        <td><div class="table-actions">${action('edit','Edit')+action('copy','Duplicate')+action('remove','Remove')}</div></td>
      </tr>`;
    }).join('');
    $('empty').hidden=!!count;
    text('empty',result.rows.length?'No rows match these filters.':'Start with Add charge or Import file.');
    $('bulk').disabled=!count;
    $('prev').disabled=page===0; $('next').disabled=offset+limit>=count;
    text('range',count?`${qty(offset+1)}–${qty(Math.min(offset+limit,count))} of ${qty(count)}`:'0 rows');
    text('total-note',count===result.rows.length?'All rows included in summary':'Filtered view · summary covers the whole plan');
  }
  function regionalCosts() {
    let offset=0, breakdown=[], visible=[];
    const size=12;
    dialog('Regional costs',`<p>${result.periods?'Forecast':'Monthly'} USD for the whole plan. Locations are grouped by the billing region on each row. A dash means no rows in that group have a price.</p>
      <div class="form-grid">
        <label>Find a region<input type="search" id="regional-search" placeholder="Region name or code"></label>
        <label>Show<select id="regional-filter">
          <option value="all">All locations</option>
          <option value="missing">Missing inputs</option>
          <option value="open">Unresolved related charges</option>
          <option value="samples">Sample prices</option>
        </select></label>
      </div>
      <div class="preview-box" id="regional-subtotal" role="status"></div>
      <small>Choose a location to filter the inventory. Open checks may identify additional costs.</small>
      <div id="regional-list"></div>
      <div class="bar table-end" id="regional-pages"><span id="regional-range"></span>
        <div class="row"><button type="button" id="regional-prev" aria-label="Previous regions">‹</button>
        <button type="button" id="regional-next" aria-label="Next regions">›</button></div>
      </div>`,null,null,true,refresh);
    function renderRegions() {
      let known=0,count=0,missing=0,open=0,samples=0;
      for(const g of visible) {
        known+=g.known;count+=g.count;missing+=g.missing;open+=g.open;samples+=g.samples;
      }
      text('regional-subtotal',`${money(missing===count?null:known)} priced subtotal · ${qty(count)} rows · ${qty(missing)} incomplete · ${qty(open)} open checks${samples?' · '+qty(samples)+' sample rates':''}`);
      $('regional-list').innerHTML=visible.slice(offset,offset+size).map((g,i)=>{
        const loc=PlanRegions.find(g.region);
        const amount=money(g.missing===g.count?null:g.known);
        const width=known?100*g.known/known:0;
        return `<button type="button" data-region="${offset+i}" class="region-cost">
          <span><strong>${esc(loc?.name||g.region||'Unassigned')}</strong>
          <small>${loc?esc(loc.code)+' · ':''}${qty(g.count)} ${g.count===1?'row':'rows'} · ${qty(g.missing)} incomplete · ${qty(g.open)} open checks${g.samples?' · sample':''}</small></span>
          <span><b>${amount}</b><progress aria-label="Share of priced subtotal" max="100" value="${width}"></progress></span></button>`;
      }).join('')||'<p>No matching locations.</p>';
      $('regional-pages').hidden=visible.length<=size;
      text('regional-range',qty(offset+1)+'–'+qty(Math.min(offset+size,visible.length))+' of '+qty(visible.length));
      $('regional-prev').disabled=offset===0;
      $('regional-next').disabled=offset+size>=visible.length;
    }
    function filter() {
      const term=$('regional-search').value.toLowerCase().trim(), field=$('regional-filter').value;
      visible=breakdown.filter(g=>(field==='all'||g[field]) && [g.region||'Unassigned',PlanRegions.find(g.region)?.name||'']
        .some(value=>value.toLowerCase().includes(term)));
      offset=0;
      renderRegions();
    }
    function refresh(){breakdown=PlanRegions.breakdown(result);filter();}
    $('regional-search').oninput=$('regional-filter').onchange=filter;
    click('regional-prev',()=>{offset-=size;renderRegions();});
    click('regional-next',()=>{offset+=size;renderRegions();});
    $('regional-list').onclick=e=>{
      const b=e.target.closest('button[data-region]');
      if (!b) return;
      clearSearch();
      regionFilter=visible[Number(b.dataset.region)].region;
      modal.close();table();$('clear-region').focus();
    };
    refresh();
  }
  function budgetEditor() {
    dialog('Plan settings',`<label>Plan name<input maxlength="80" required id="p-name" value="${esc(project.name)}"></label>
      <label>Monthly budget in USD<input id="p-budget" type="number" min="0" step="0.01" placeholder="Optional" value="${project.budget??''}"></label>`,'Save settings',()=>{
        setPlan({...project,name:$('p-name').value.trim(),budget:$('p-budget').value===''?null:$('p-budget').valueAsNumber});
      });
  }
  function compare() {
    checkPrices();
    if (!baseline) {
      if (result.total===null) return toast('Complete all charges before taking a baseline.');
      if (project.rows.some(r=>r.inventorySource)) {
        try { PlanFiles.save(project,project); }
        catch { return toast('A saved plan with both inventories would exceed 32 MiB. Split the plan before taking a baseline.'); }
      }
      setPlan(project,structuredClone(project));
      toast('Baseline saved. Change a charge to compare costs.');
      return;
    }
    dialog('Manage baseline',`<p>The baseline holds ${esc(baseline.name)} at ${money(comparison.before.total)} ${comparison.before.periods?'for its forecast':'per month'}. Choose what to keep.</p>
    <label>Action<select id="decision"><option value="clear">Keep current plan and clear comparison</option>
    <option value="restore">Replace current inputs with the baseline</option>
    ${result.total!==null?'<option value="reset">Replace baseline with current inputs</option>':''}</select></label>`,'Apply',()=>{
      const choice=$('decision').value;
      if (choice==='reset' && result.total===null) throw Error('Refresh expired prices before replacing the baseline.');
      if (choice==='reset' && project.rows.some(r=>r.inventorySource)) PlanFiles.save(project,project);
      setPlan(choice==='restore'?structuredClone(baseline):project,choice==='reset'?structuredClone(project):null,true);
    });
  }
  function chooser() {
    dialog('New plan',`<p>Start blank or try a worked example. Sample rates are fictional.${active?' This replaces the current plan and baseline. Save a private copy first.':''}</p>
       <label>Starting point<select id="preset"><option value="">Blank estimate</option>${PlanServices.templates.map((t,i)=>`<option value="${i}" ${!active && !i?'selected':''}>${esc(t.name)} · ${t.rows.length} rows</option>`).join('')}</select></label>
       <p id="sample-desc"></p>`,'Start plan',()=>{
        const key=$('preset').value;
        const plan=key===''?blank():structuredClone(PlanServices.templates[Number(key)]);
        plan.rows.forEach(row=>row.id=id());
        setPlan(plan,null,true,false);
      });
    $('preset').onchange=()=>{
      const plan=PlanServices.templates[$('preset').value];
      text('sample-desc',plan?Array.from(new Set(plan.rows.map(r=>r.service))).join(' · '):'Enter resources one at a time or import a file.');
    };
    $('preset').onchange();
  }
  function answer({id,field}) {
    PlanEntry.show(id);
    if (field==='scope') $('group-options').open=true;
    $(field).focus();
    $(field).scrollIntoView({block:'center'});
  }
  function showQuestions() {
    checkPrices();
    let items=PlanGuide.questions(result.rows,PlanServices.services);
    const labels={unit:'Billing unit',quantity:'Quantity',usage:'Usage',rate:'Price',scope:'Pricing group'};
    let offset=0,list=items;
    const size=7;
    dialog('Open questions',`<p>Check missing fields and incomplete pricing groups. Choose a question to edit that value, or download the filtered list for follow-up.</p>
      <div class="form-grid">
        <label>Find a resource<input type="search" id="question-search" placeholder="Name, SKU, service or location"></label>
        <label>Missing field<select id="question-kind"><option value="">All fields</option>${Object.entries(labels).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
      </div>
      <div class="bar"><strong id="question-count" role="status"></strong>
        <button type="button" class="text-button" id="questions-csv">Download questions ↓</button></div>
      <div id="question-items"></div>
      <div class="bar table-end" id="question-pages">
        <span id="question-range"></span><div class="row">
          <button type="button" id="question-prev" aria-label="Previous questions">‹</button>
          <button type="button" id="question-next" aria-label="Next questions">›</button>
        </div>
      </div>
      <small>This checklist omits prices and completed answers. For a sheet you can fill in and import, use Download input sheet.</small>`,null,null,true,()=>{
        items=PlanGuide.questions(result.rows,PlanServices.services);
        filterQuestions();
      });
    function renderQuestions() {
      text('question-count',`${qty(list.length)} of ${qty(items.length)}`);
      $('questions-csv').disabled=!list.length;
      $('question-pages').hidden=list.length<=size;
      $('question-prev').disabled=!offset;
      $('question-next').disabled=offset+size>=list.length;
      text('question-range',`${qty(offset+1)}–${qty(Math.min(list.length,offset+size))} of ${qty(list.length)}`);
      $('question-items').innerHTML=list.slice(offset,offset+size).map((item,i)=>`
        <button type="button" class="question" data-question="${offset+i}">
          <small>${esc([item.origin,item.name,item.service,item.region,item.sku,item.unit].filter(Boolean).join(' · '))}</small>
          <strong>${esc(item.question)} →</strong><small>${esc(item.hint)}</small>
        </button>`).join('') || '<p>No matching questions. Try a different name or field.</p>';
    }
    $('question-items').onclick=e=>{
      const btn=e.target.closest('button');
      if(btn) answer(list[Number(btn.dataset.question)]);
    };
    click('questions-csv',()=>{
      checkPrices();
      const headers=['Row ID','Source location','Resource name','Service','Region','SKU','Billing unit','Missing field','Question','Where to look'];
      const records=list.map(q=>[q.id,q.origin,q.name,q.service,q.region,q.sku,q.unit,labels[q.field],q.question,q.hint]);
      download('open-questions.csv',PlanFiles.csvTable(headers,records));
    });
    function filterQuestions() {
      const term=$('question-search').value.trim().toLowerCase(), kind=$('question-kind').value;
      list=items.filter(item=>(!kind||item.field===kind) && (!term||[item.name,item.origin,item.service,item.sku,item.region,item.id].some(s=>s.toLowerCase().includes(term))));
      offset=0;
      renderQuestions();
    }
    $('question-search').oninput=$('question-kind').onchange=filterQuestions;
    click('question-prev',()=>{offset-=size;renderQuestions();$('question-count').scrollIntoView({block:'nearest'});});
    click('question-next',()=>{offset+=size;renderQuestions();$('question-count').scrollIntoView({block:'nearest'});});
    renderQuestions();
  }
  function inputSheet() {
    checkPrices();
    dialog('Download input sheet',`<p>Fill in missing values in Excel or send the sheet to a teammate. Keep each row ID intact. ${project.rows.some(r=>r.checks)?'Linked row IDs and exclusion reasons are included even when prices are hidden. Keep Related decisions unchanged. ':''}Use <strong>Import file</strong> to review returned answers.</p>
      ${project.rows.some(r=>r.inventorySource)?'<p class="issues">These inputs include source IDs and meter descriptions, even when prices are hidden. Review them before sharing.</p>':''}
      <label>File format<select id="input-format"><option value="xlsx">Excel with field instructions (.xlsx)</option><option value="csv">CSV (.csv)</option></select></label>
      <label class="inline"><input type="checkbox" id="share-rates"><span id="share-count"></span></label>
      ${result.samples?`<div class="issues">${qty(result.samples)} sample rows contain example inputs. Fictional prices are always removed.</div>`:''}
      <div class="bar review-bar"><strong>All ${qty(project.rows.length)} rows</strong><span id="rate-note" role="status"></span></div>
      <div class="scroll" tabindex="0" aria-label="Input sheet preview"><table id="sheet-table"></table></div>
      <div class="bar table-end" id="input-pages"><span id="input-range"></span><div class="row">
        <button type="button" id="input-prev" aria-label="Previous input rows">‹</button>
        <button type="button" id="input-next" aria-label="Next input rows">›</button></div></div>
      <p class="small-note">Scroll across to review all columns. A dash marks a blank cell. Including prices also shares quote references and expiry dates. Share only with authorized people. Save your plan separately to keep the budget and baseline.</p>`,
      'Download',()=>{
        if ($('input-format').value==='xlsx') {
          const data=PlanWorkbook.inventory(sheet,PlanServices.services,PlanGuide.guides,PlanRetail);
          if(data.length>25*1024*1024) throw Error('This workbook exceeds the import limit. Choose CSV.');
          download('estimate-inputs.xlsx',data,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } else {
          const data=PlanFiles.csvTable(sheet.headers,sheet.records);
          if(new TextEncoder().encode(data).length>16*1024*1024) throw Error('This file exceeds the 16 MiB CSV import limit.');
          download('estimate-inputs.csv',data);
        }
        modal.close();
      },true,refresh);
    let sheet,offset=0;
    const size=10;
    function preview() {
      const {headers,records}=sheet;
      // Keep the price decision visible even in the narrow preview.
      const basis=headers.indexOf('Usage basis');
      const lookup=['Lookup price USD','Units per price'].map(h=>headers.indexOf(h)).filter(i=>i>=0);
      const columns=[0,8,...lookup,9,4,6,basis,5,7,1,2,3,10,...headers.slice(11).map((_,i)=>11+i).filter(i=>i!==basis && !lookup.includes(i))];
      const cell=v=>v==null||v===''?'—':esc(typeof v==='number'?PlanModel.decimalText(v):v);
      $('sheet-table').innerHTML=`<thead><tr>${columns.map(i=>`<th>${esc(headers[i])}</th>`).join('')}</tr></thead>
        <tbody>${records.slice(offset,offset+size).map(line=>`<tr>${columns.map(i=>`<td>${cell(line[i])}</td>`).join('')}</tr>`).join('')}</tbody>`;
      $('input-pages').hidden=records.length<=size;
      $('input-prev').disabled=offset===0;
      $('input-next').disabled=offset+size>=records.length;
      text('input-range',`${qty(offset+1)}–${qty(Math.min(offset+size,records.length))} of ${qty(records.length)}`);
    }
    function refresh() {
      const available=project.rows.filter(r=>r.rate!==null && r.source!=='sample').length;
      const converted=project.rows.some(r=>r.priceUnits);
      text('share-count',`Include ${qty(available)} non-sample ${converted?'':'unit '}${available===1?'price':'prices'}`);
      $('share-rates').disabled=!available;
      if (!available) $('share-rates').checked=false;
      const prices=$('share-rates').checked;
      sheet=PlanFiles.inventory(project,prices,true);
      text('rate-note',prices?`${qty(available)} ${available===1?'price':'prices'} included`+
        (converted?' · Keep Lookup price USD and Units per price together.':''):'Prices left blank');
      preview();
    }
    $('share-rates').onchange=refresh;
    click('input-prev',()=>{offset-=size;preview();});
    click('input-next',()=>{offset+=size;preview();});
    refresh();
  }
  click('input-sheet',inputSheet);
  function forecastWarning(plan) {
    const unassigned=plan.periods?.find(p=>!p.month)?.count||0;
    return unassigned?qty(unassigned)+' '+(unassigned===1?'row needs':'rows need')+' a billing month. The forecast total stays blank.':'';
  }
  function exportPlan() {
    checkPrices();
    function refresh() {
      const review=PlanReview.inspect(result.rows);
      const grantWarning=review.items.some(i=>i.allowance && i.state==='open')?'Check repeated free allowances before using this subtotal. ':'';
      const warning=forecastWarning(result);
      text('report-note',`This report covers all ${qty(result.rows.length)} ${result.rows.length===1?'row':'rows'} in the plan. ${warning?warning+' ':''}${grantWarning}${result.missing?'Some rows need input. This report shows a subtotal and leaves the final total blank. ':''}${result.samples?'Sample rates are fictional. ':''}${review.open?'Related charges still need review. Amounts cover entered rows only. ':''}Reports include any manual quote references and dates. Keep reports private.`);
    }
    dialog('Export estimate',`<p id="report-note" role="status"></p>
      <label>Report format<select id="format"><option value="excel">Excel workbook (.xlsx)</option><option value="csv">CSV report</option></select></label>
      <p>Need a file to fill in? <button type="button" class="text-button" id="edit-inputs">Download an editable input sheet</button></p>`,'Download',()=>{
        if ($('format').value==='excel') download('estimate.xlsx',PlanWorkbook.build(project,baseline),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        else download('estimate-report.csv',PlanFiles.exportCSV(project,baseline));
        modal.close();
      },false,refresh);
    refresh();
    click('edit-inputs',inputSheet);
  }
  click('save',()=>{
    try {
      checkPrices();
      download('cost-plan.json',PlanFiles.save(project,baseline),'application/json');
      dirty=false; toast('Plan download requested. Keep the file private.');
    } catch(err) { toast(err.message); }
  });
  click('export',exportPlan);
  click('new',chooser); click('examples',chooser);
  click('rename',budgetEditor); click('edit-budget',budgetEditor);
  click('compare',compare); click('manage',compare);
  click('breakdown',()=>{
    checkPrices();
    function refresh() {
      $('service-costs').innerHTML=result.services.map(g=>`<div class="bar service-cost"><span>${esc(g.service)} ${g.missing?`(${g.missing} incomplete)`:''}</span><b>${g.missing&&!g.known?'Pending':money(g.known)}</b></div>`).join('');
    }
    dialog(result.periods?'Forecast cost by service':'Monthly cost by service','<p>Known charges only. Missing amounts remain open.</p><div id="service-costs"></div>',null,null,false,refresh);
    refresh();
  });
  click('prev',()=>{page--;table();});
  click('next',()=>{page++;table();});
  $('search').oninput=$('filter').onchange=()=>{page=0;table();};
  document.querySelectorAll('[data-sort]').forEach(b=>b.onclick=()=>{
    direction=sort===b.dataset.sort?-direction:b.dataset.sort==='cost'?-1:1;
    sort=b.dataset.sort; page=0; table();
  });
  $('lines').onclick=event=>{
    const b=event.target.closest('[data-do]');
    if (!b) return;
    const row=project.rows.find(r=>r.id===b.closest('tr').dataset.id);
    if (b.dataset.do==='edit') PlanEntry.show(row.id);
    if (b.dataset.do==='copy') PlanEntry.show(row.id,true);
    if (b.dataset.do==='remove') dialog('Remove charge',`<p>Remove ${esc(row.name)} from this estimate?</p>`,'Remove',()=>commitRows(project.rows.filter(r=>r.id!==row.id)));
  };
  $('first-service').innerHTML=serviceOptions('Virtual Machines');
  click('first-add',()=>PlanEntry.show(null,false,$('first-service').value));
  click('add',()=>PlanEntry.show());
  click('bulk',()=>PlanEntry.bulk(matched));
  click('grid-edit',()=>PlanGrid.show(matched));
  click('review-charges',()=>ReviewUI.show());
  click('set-regions',()=>RegionUI.show(matched));
  click('view-regions',regionalCosts);
  click('view-billing',()=>BillingUI.show((label,test)=>{
    clearSearch();billingFilter={label,test};modal.close();table();
    $('clear-billing').focus();
  }));
  click('clear-billing',()=>{billingFilter=null;page=0;table();$('search').focus();});
  click('clear-region',()=>{regionFilter=null;page=0;table();$('search').focus();});
  window.addEventListener('beforeunload',e=>{if (dirty) {e.preventDefault();e.returnValue=true;}});
  globalThis.PlannerUI={$,esc,qty,money,priceLabel,text,click,options,serviceOptions,id,modal,dialog,error,toast,download,commitRows,setPlan,issues,pairedLookup,pairGuidance,forecastWarning,
    current:()=>project,active:()=>active};
  render();
})();
