// Drill down into the entire plan. Inventory filters never change the calculation.
(()=>{
  "use strict";
  const {$,esc,qty,money,dialog,text,current}=PlannerUI;
  function show(filter) {
    let plan, entries, offset=0;
    const size=10;
    dialog('Billing details',`
      <p>Monthly USD subtotals for entered rows at current rates. Select a result to see its inventory rows.</p>
      <div class="form-grid billing-controls">
        <label>View<select id="billing-mode">
          <option value="months">Months and budget</option>
          <option value="subscriptions">Subscriptions by month</option>
          <option value="grants">Allowances and tiers</option>
        </select></label>
        <label>Find<input id="billing-search" type="search" placeholder="Month, subscription or group"></label>
      </div>
      <small id="billing-help"></small>
      <div id="billing-list"></div>
      <div class="bar"><button type="button" class="text-button" id="billing-prev">Previous</button>
        <small id="billing-range" role="status"></small>
        <button type="button" class="text-button" id="billing-next">Next</button></div>`,
      null,null,true,refresh);
    const month=r=>r.month||(plan.periods?'Missing month':'Recurring month');
    const context=r=>[month(r),r.subscription||'Unassigned subscription'].join(' · ');
    function totals() {
      return (plan.periods||[{...plan,count:plan.rows.length}]).map(p=>({
        label:month(p),cost:p.count===p.missing?null:p.known,
        info:[qty(p.count)+' '+(p.count===1?'row':'rows'),p.missing?qty(p.missing)+' incomplete':'',
          p.budgetDelta!=null?money(Math.abs(p.budgetDelta))+(p.budgetDelta<0?' over budget':' remaining'):'',
          !p.month&&plan.periods?'Assign a month to include these rows in the forecast':''].filter(Boolean).join(' · '),
        flag:p.missing>0 || p.budgetDelta<0 || (!p.month&&plan.periods),
        test:r=>(r.month||'')===(p.month||'')
      }));
    }
    function subscriptions() {
      const byKey=new Map();
      for(const row of plan.rows) {
        const key=PlanModel.billingKey(row);
        if(!byKey.has(key)) byKey.set(key,{label:context(row),cost:0,count:0,missing:0,
          test:r=>PlanModel.billingKey(r)===key});
        const entry=byKey.get(key);
        entry.count++;
        if(row.cost==null) entry.missing++;
        else entry.cost+=row.cost;
      }
      return [...byKey.values()].map(e=>({...e,cost:e.missing===e.count?null:e.cost,
        info:qty(e.count)+(e.count===1?' row':' rows')+(e.missing?' · '+qty(e.missing)+' incomplete':''),
        flag:e.missing>0})).sort((a,b)=>a.label.localeCompare(b.label));
    }
    function deductions() {
      const warnings=PlanReview.grantReview(PlanReview.inspect(plan.rows).items);
      const entries=[];
      for(const g of plan.pricingGroups||[]) {
        const key=PlanModel.scopeKey(g), warning=warnings.byScope.get(key);
        const units=g.issue?g.issue:
          g.units+' '+g.unit+' gross − '+g.free+' free = '+g.billed+' billed';
        entries.push({label:g.scope+' · '+context(g),cost:g.cost,
          info:[g.service,qty(g.count)+(g.count===1?' row':' rows'),units,warning].filter(Boolean).join(' · '),
          bands:g.tiers.length>1?g.tiers.map(t=>t.usage+' × $'+t.rate).join(' + '):'',
          test:r=>PlanModel.scopeKey(r)===key,flag:g.issue||warning});
      }
      for(const r of plan.rows) {
        if(!r.included || r.scope) continue;
        const warning=warnings.byId.get(r.id);
        const used=r.gross==null?null:Math.min(r.gross,r.included);
        entries.push({label:r.name+' · '+context(r),cost:r.cost,flag:warning||r.cost==null,
          info:[r.service,qty(r.gross)+' '+r.unit+' gross − '+qty(used)+' of '+qty(r.included)+' included = '+qty(r.billed)+' billed',warning].filter(Boolean).join(' · '),
          test:row=>row.id===r.id});
      }
      return entries;
    }
    function draw() {
      const visible=entries.slice(offset,offset+size);
      const peak=entries.reduce((max,r)=>Math.max(max,r.cost||0),1);
      $('billing-list').innerHTML=visible.map((entry,i)=>`
        <button type="button" data-period="${i}">
          <span>${esc(entry.label)}</span><strong>${money(entry.cost)}</strong>
          <small class="${entry.flag?'billing-flag':''}">${esc(entry.info)}</small>
          ${entry.bands?'<small>'+esc(entry.bands)+'</small>':''}
          ${entry.cost!=null?'<progress max="'+peak+'" value="'+entry.cost+'" aria-label="Relative subtotal"></progress>':''}
        </button>`).join('')||'<p>No matching billing entries.</p>';
      text('billing-range',entries.length?qty(offset+1)+'–'+qty(offset+visible.length)+' of '+qty(entries.length):'0 results');
      $('billing-prev').disabled=offset===0;
      $('billing-next').disabled=offset+size>=entries.length;
    }
    let all=[];
    function search(){
      const terms=$('billing-search').value.toLowerCase().split(/\s+/);
      entries=all.filter(r=>terms.every(t=>(r.label+' '+r.info).toLowerCase().includes(t)));
      offset=0;
      draw();
    }
    function refresh(){
      plan=PlanModel.calculate(PlanModel.reviewPrices(current()));
      const mode=$('billing-mode').value;
      all=mode==='months'?totals():mode==='subscriptions'?subscriptions():deductions();
      text('billing-help',mode==='months'?'The monthly budget applies across subscriptions. Unassigned months stay separate.':
        mode==='subscriptions'?'Matching labels are grouped within each month. Blank subscriptions stay together.':
        'Each pricing group restarts its tiers each month. Use Review charges to check shared allowances.');
      search();
    }
    $('billing-list').onclick=e=>{
      const button=e.target.closest('[data-period]');
      if(!button) return;
      const entry=entries[offset+Number(button.dataset.period)];
      filter(entry.label,entry.test);
    };
    $('billing-search').oninput=search;
    $('billing-mode').onchange=()=>{$('billing-search').value='';refresh();};
    $('billing-prev').onclick=()=>{offset-=size;draw();};
    $('billing-next').onclick=()=>{offset+=size;draw();};
    refresh();
  }
  globalThis.BillingUI=Object.freeze({show});
})();
