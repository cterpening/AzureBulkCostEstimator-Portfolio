(()=>{
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const qty = value => value == null ? '—' : value.toLocaleString('en-US',{maximumFractionDigits:6});
  const money = cents => {
    if (cents == null) return '—';
    const digits = String(Math.abs(cents)).padStart(3,'0');
    return (cents<0?'−':'')+'$'+Number(digits.slice(0,-2)).toLocaleString('en-US')+'.'+digits.slice(-2);
  };
  const signed = n => (n>0?'+':'')+money(n);
  const text = (id,value) => { $(id).textContent = value; };
  const click = (id,fn) => { $(id).onclick = fn; };
  const options = (list,selected) => list.map(v=>`<option ${selected===v?'selected':''} value="${esc(v)}">${esc(v)}</option>`).join('');
  const id = () => crypto.randomUUID();
  const blank = () => ({name:'My estimate',budget:null,rows:[]});
  const fields = ['quantity','usage','rate'];
  const issues = row => fields.filter(key=>row[key] == null);
  const modal = $('modal');
  let project = blank(), baseline = null, active = false, dirty = false;
  let result, comparison, matched = [], page=0, sort='', direction=1, timer;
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
  function dialog(title,body,action,onSubmit,wide=false) {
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
      try { await onSubmit(e); } catch (err) { error(err.message); }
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
    $('filter').value='all';
    $('search').value='';
  }
  function setPlan(next, prior=baseline, reset=false, unsaved=true) {
    const priced=PlanModel.calculate(next);
    const changes=prior ? PlanModel.compare(prior,next) : null;
    project=next; baseline=prior; result=priced; comparison=changes;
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
    $('export').disabled=!active || !result.rows.length;
    document.body.classList.toggle('planning',active);
    if (!active) return;
    const {rows,known,total,annual,missing,samples,budget,budgetDelta,services}=result;
    text('plan-name',result.name);
    text('source',samples ? `${samples} sample ${samples===1?'rate':'rates'}` : rows.length ? 'USD' : 'New plan');
    $('source').classList.toggle('sample',samples>0);
    text('sum-label',missing?'Priced subtotal':'Monthly estimate');
    text('monthly',money(missing===rows.length?null:missing?known:total));
    $('monthly').classList.toggle('compact',known>=10000000);
    text('annual',missing ? `${qty(rows.length-missing)} of ${qty(rows.length)} priced` : total==null?'Add your first charge':money(annual)+' per year');
    text('daily',total==null?'Final totals pending':money(Math.round(annual/365))+' per average day');
    text('budget-amount',budget==null?'No limit set':money(Math.round(budget*100)));
    const percent=budget ? known/budget : 0;
    text('budget-percent',budget?qty(Math.round(percent))+'%':'');
    $('budget-fill').style.width=(budget===0 && known>0?100:Math.min(percent,100))+'%';
    $('budget-card').classList.toggle('over',budget!==null && known>Math.round(budget*100));
    text('headroom',budget===null?'Set a target to track spending.':budgetDelta===null?'Complete all charges to check the budget.':
      money(Math.abs(budgetDelta))+(budgetDelta<0?' over budget':' remaining'));
    text('edit-budget',budget==null?'Set budget':'Edit');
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
      const gaps=fields.map(k=>[k,rows.reduce((n,r)=>n+Number(r[k]===null),0)]).filter(([,n])=>n);
      $('warning').innerHTML=`<div><strong>${qty(missing)} ${missing===1?'row needs':'rows need'} input</strong>
        <span>${gaps.map(([k,n])=>qty(n)+' missing '+k).join(' · ')}</span></div>
        <button class="text-button" id="show-gaps">Filter incomplete</button><button id="fix-next" class="btn">Review next →</button>`;
      click('show-gaps',()=>{clearSearch();$('filter').value='missing';table();});
      click('fix-next',()=>PlanEntry.show(rows.find(r=>r.cost===null).id));
    }
    $('add').disabled=rows.length>=10000;
    $('compare').disabled=!baseline && total===null;
    $('compare').title=total===null && !baseline?'Complete all charges before taking a baseline':'';
    $('compare').querySelector('span').textContent=baseline?'Manage baseline':'Set baseline';
    $('comparison').hidden=!comparison;
    if (comparison) {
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
    matched=result.rows.filter(r=>{
      if (filter==='missing' && r.cost!==null) return false;
      if (fields.includes(filter) && r[filter]!==null) return false;
      if (['lookup','manual','sample'].includes(filter) && filter!==r.source) return false;
      return !term || [r.name,r.sku,r.service,r.region,r.unit,r.id].some(s=>s.toLowerCase().includes(term));
    });
    if (sort) matched.sort((a,b)=>direction*(sort==='cost'?(a.cost??-1)-(b.cost??-1):a[sort].localeCompare(b[sort])));
    document.querySelectorAll('[data-sort]').forEach(b=>b.parentElement.setAttribute('aria-sort',sort===b.dataset.sort?(direction===1?'ascending':'descending'):'none'));
    const count=matched.length;
    page=Math.max(0,Math.min(page,Math.ceil(count/limit)-1));
    const offset=page*limit;
    const ordering=order();
    $('lines').innerHTML=matched.slice(offset,offset+limit).map(r=>{
      const action=(key,label)=>`<button data-do="${key}" title="${label}" aria-label="${label} ${esc(r.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg></button>`;
      const label=r.id.match(/(?:^|-)row-(\d+)$/)?.[1];
      return `<tr data-id="${r.id}">
        <td><div class="resource"><i class="c${ordering.indexOf(r.service)%7}"></i><div><button data-do="edit">${esc(r.name)}</button>
        <small>${esc(r.service)}${label?' · Row '+label:''}</small></div></div></td>
        <td>${esc(r.region)||'—'}<small>${esc(r.sku)||'—'}</small></td>
        <td>${r.billed===null?'—':qty(r.billed)+' '+esc(r.unit)}<small>${qty(r.quantity)} × ${qty(r.usage)}${r.included?' − '+qty(r.included):''}</small></td>
        <td>${r.rate===null?'—':'$'+qty(r.rate)}<small>${esc(r.source)}</small></td>
        <td>${r.cost===null?`<button data-do="edit" class="incomplete">Add ${issues(r).join(', ')}</button>`:`<b>${money(r.cost)}</b>`}</td>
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
  function budgetEditor() {
    dialog('Plan settings',`<label>Plan name<input maxlength="80" required id="p-name" value="${esc(project.name)}"></label>
      <label>Monthly budget in USD<input id="p-budget" type="number" min="0" step="0.01" placeholder="Optional" value="${project.budget??''}"></label>`,'Save settings',()=>{
        setPlan({...project,name:$('p-name').value.trim(),budget:$('p-budget').value===''?null:$('p-budget').valueAsNumber});
      });
  }
  function compare() {
    if (!baseline) {
      setPlan(project,structuredClone(project));
      toast('Baseline saved. Change a charge to compare costs.');
      return;
    }
    dialog('Manage baseline',`<p>The baseline holds ${esc(baseline.name)} at ${money(comparison.before.total)} per month. Choose what to keep.</p>
    <label>Action<select id="decision"><option value="clear">Keep current plan and clear comparison</option>
    <option value="restore">Replace current inputs with the baseline</option>
    ${result.total!==null?'<option value="reset">Replace baseline with current inputs</option>':''}</select></label>`,'Apply',()=>{
      const choice=$('decision').value;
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
  function exportPlan() {
    dialog('Export estimate',`<p>${result.missing?'Some rows need input. This report shows a subtotal and leaves the final total blank. ':' '}${result.samples?'Sample rates are fictional. ':''}Keep reports private.</p>
      <label>Report format<select id="format"><option value="excel">Excel workbook (.xlsx)</option><option value="csv">CSV report</option></select></label>
      <p>Use Save plan for a file you can reopen and edit.</p>`,'Download',()=>{
        if ($('format').value==='excel') download('estimate.xlsx',PlanWorkbook.build(project,baseline),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        else download('estimate-report.csv',PlanFiles.exportCSV(project,baseline));
        modal.close();
      });
  }
  click('save',()=>{
    try {
      download('cost-plan.json',PlanFiles.save(project,baseline),'application/json');
      dirty=false; toast('Plan download requested. Keep the file private.');
    } catch(err) { toast(err.message); }
  });
  click('export',exportPlan);
  click('new',chooser); click('examples',chooser);
  click('rename',budgetEditor); click('edit-budget',budgetEditor);
  click('compare',compare); click('manage',compare);
  click('breakdown',()=>{
    dialog('Monthly cost by service',`<p>Known charges only. Missing amounts remain open.</p>${result.services.map(g=>`<div class="bar service-cost"><span>${esc(g.service)} ${g.missing?`(${g.missing} incomplete)`:''}</span><b>${g.missing&&!g.known?'Pending':money(g.known)}</b></div>`).join('')}`);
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
  $('first-service').innerHTML=options(Object.keys(PlanServices.services));
  click('first-add',()=>PlanEntry.show(null,false,$('first-service').value));
  click('add',()=>PlanEntry.show());
  click('bulk',()=>PlanEntry.bulk(matched));
  window.addEventListener('beforeunload',e=>{if (dirty) {e.preventDefault();e.returnValue=true;}});
  globalThis.PlannerUI={$,esc,qty,money,text,click,options,id,modal,dialog,error,toast,download,commitRows,setPlan,issues,
    current:()=>project,active:()=>active};
  render();
})();
