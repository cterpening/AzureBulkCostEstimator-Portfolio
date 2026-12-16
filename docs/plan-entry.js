(()=>{
  'use strict';
  const {$,esc,qty,money,click,text,options,id,dialog,error,toast,commitRows,current,issues} = PlannerUI;
  const {services}=PlanServices;
  const o = (key,value) => Object.hasOwn(services,key)?services[key][value]:services['Custom meter'][value];
  const numeric = k=>$(k).value===''?null:$(k).valueAsNumber;
  const key = k=>$(k).value.trim();
  const numericBox=(k,n,step='0.000001',min=0,max=1000000000)=>`<input id="${k}" type="number" min="${min}" max="${max}" step="${step}" value="${n??''}" placeholder="Unknown">`;
  const usageBasis=row=>row.usageBasis||'each';
  const basisSelect=(prefix,basis)=>`<label class="full">Monthly usage basis
    <select id="${prefix}usage-basis">
      ${prefix?'<option value="">Mixed · choose before entering usage</option>':''}
      <option value="each" ${basis==='each'?'selected':''}>Per resource</option>
      <option value="combined" ${basis==='combined'?'selected':''}>Combined for all resources in ${prefix?'each':'this'} row</option>
    </select></label>`;
  function usageMath(row) {
    const combined=usageBasis(row)==='combined';
    if (row.quantity===null) return 'Enter the resource count, even for a combined total.';
    if (!row.unit) return 'Enter a billing unit to check monthly usage.';
    if (row.usage===null) return combined?
      'Enter the monthly total for the whole row once. Changing quantity leaves that total unchanged.':
      'Monthly total = quantity × usage for one resource.';
    const total=combined?
      `${qty(row.usage)} combined for ${qty(row.quantity)} ${row.quantity===1?'resource':'resources'} · counted once`:
      `${qty(row.quantity)} × ${qty(row.usage)} = ${qty(row.gross)} total`;
    return total+` (${row.unit})`+(row.included?` · ${qty(row.included)} included once · ${qty(row.billed)} billed`:'');
  }
  function scopeFields(prefix='',row={}) {
    return `<details id="${prefix}group-options" ${row.scope?'open':''}>
      <summary>Shared usage and graduated prices</summary>
      <p>Group only matching charges billed together for one month. Choose a different name for each meter and billing scope.</p>
      <div class="form-grid">
        <label>Pricing group<input id="${prefix}scope" maxlength="64" value="${esc(row.scope)}" placeholder="e.g. Public queries A"></label>
        <label>Additional tiers<input id="${prefix}bands" maxlength="512" value="${esc(row.bands)}" placeholder="100=0.1 | 500=0.08"></label>
      </div>
      <div id="${prefix}tier-detail" class="tier-detail" hidden></div>
      <small>Set included units to zero. Put the first price in USD per unit. For a manual quote, enter each later start=price separated by |. A zero first price with 100=0.1 covers 100 free units once across the group. Each row receives its share by usage.</small>
    </details>`;
  }
  function explain(prefix,group) {
    const target=$(prefix+'tier-detail');
    target.hidden=!group;
    if(!group) return;
    const heading=`<strong>${esc(group.scope)} · ${qty(group.count)} ${group.count===1?'row':'rows'}</strong>`;
    target.innerHTML=heading+(group.issue?`<p>${esc(group.issue)}</p>`:
      group.tiers.map(t=>`<div><span>${esc(t.usage)} ${esc(group.unit)} × $${esc(t.rate)}</span><b>$${esc(t.usd)}</b></div>`).join('')+
      (group.free!=='0'?`<div><span>${esc(group.units)} total − ${esc(group.free)} free</span><b>${esc(group.billed)} billed</b></div>`:'')+
      `<div><span>Monthly group cost</span><b>${money(group.cost)}</b></div>`);
  }
  function show(editId=null,copy=false,service='Virtual Machines') {
    const project=current();
    const original=editId?project.rows.find(r=>r.id===editId):null;
    if ((!original||copy) && project.rows.length>=10000) return toast('The maximum is 10,000 rows per plan.');
    const row=original?{...original}:{id:id(),name:'',service,unit:o(service,0),region:'',sku:'',quantity:1,usage:null,included:0,rate:null,source:'missing'};
    if (copy) { delete row.checks; row.id=id(); row.name=row.name.slice(0,123).replace(/[\uD800-\uDBFF]$/u,'')+' copy'; }
    const list=Object.keys(services);
    const selected=list.includes(row.service)?row.service:'Custom meter';
    const custom=selected==='Custom meter';
    let {source, checkedAt, validUntil, previousRate, matchedMeter}=row;
    let quoteTimer, confirmUsage=row.confirmUsage;
    dialog(original&&!copy?'Edit charge':'Add a resource',`
      <div class="form-grid">
        <label>Service<select id="service">${PlannerUI.serviceOptions(selected)}</select></label>
        <label>Resource name<input id="resource" maxlength="128" value="${esc(row.name)}" placeholder="Optional"></label>
        <label id="custom-wrap" class="full" ${custom?'':'hidden'}>Service label<input id="custom" maxlength="64" value="${custom?esc(row.service):''}" placeholder="Custom meter"></label>
        <label>Region<input id="region" maxlength="80" value="${esc(row.region)}" list="regions" placeholder="e.g. eastus"></label>
        <label>SKU or tier<input id="sku" maxlength="80" value="${esc(row.sku)}"></label>
        <datalist id="regions">${PlanRegions.options()}</datalist>
        <small id="location-help" class="full" role="status"></small>
      </div>
      <label id="offer-wrap" hidden>Microsoft retail offer
        <select id="offer"></select>
        <small>Changing the unit clears usage and allowances. Nonregional requires an empty billing region in the API response. Verify the offer before pricing.</small>
      </label>
      <div class="help-box"><strong>What to enter</strong><p id="tip"></p><p id="caution"></p><a id="service-help" target="_blank" rel="noopener noreferrer" hidden></a></div>
      <div class="form-grid">
        ${basisSelect('',usageBasis(row))}
        <label><span id="q-label">Quantity</span>${numericBox('quantity',row.quantity,1,1,1e6)}</label>
        <label><span id="u-label">Monthly usage each</span>${numericBox('usage',row.usage)}</label>
        <small class="full" id="usage-math" role="status"></small>
      </div>
      <div class="suggestions" id="suggestions"></div>
      <details id="helper"><summary>Estimate usage from a schedule or sample</summary>
        <select id="method" aria-label="Calculation method">
          <option value="runtime">Hours per day × days per month</option>
          <option value="daily">Units per day × days per month</option>
          <option value="sample">Scale a measured sample to 30 days</option>
          <option value="transfer">Downloads × average MB to decimal GB</option>
        </select>
        <div class="form-grid">
          <label><span id="a-label"></span>${numericBox('factor-a',null,'any')}</label>
          <label><span id="b-label"></span>${numericBox('factor-b',null,'any')}</label>
        </div>
        <div class="bar"><span id="answer"></span><button type="button" class="text-button" id="apply-usage">Use this amount</button></div>
      </details>
      <div class="form-grid three">
        <label>Billing unit<input id="unit" placeholder="Required for a price" maxlength="48" value="${esc(row.unit)}"></label>
        <label>Included per row${numericBox('included',row.included)}</label>
        <label>USD per unit${numericBox('rate',row.rate,'0.000000001',0,1000000)}</label>
      </div>
      ${scopeFields('',row)}
      <small id="tier-note" class="issues" hidden>Replacing a graduated lookup clears the other price field. Enter the full manual schedule or verify that one flat price covers all usage.</small>
      <small id="unit-note" role="status" ${confirmUsage?'':'hidden'}>Billing details changed. Check the quantity, then re-enter monthly usage and any allowance for the new unit.</small>
      <small id="price-note" role="status"></small>
      <small>Use your price sheet or check the <a href="https://azure.microsoft.com/en-us/pricing/calculator/" target="_blank" rel="noopener noreferrer">Azure Pricing Calculator</a>. Match the rate to the billing unit above.</small>
      <details id="lookup"><summary id="lookup-title"></summary>
        <p id="lookup-help"></p>
        <label>Retail meter ID (optional)<input id="meter-id" maxlength="36" value="${esc(row.meterId)}" placeholder="Microsoft meter GUID"></label>
        <small>With an ID, use the exact service, SKU name and unit from the API. Only region and meter ID go into that query.</small>
        <p id="lookup-status"></p>
        <button type="button" class="text-button" id="vm-url">Open Microsoft price query ↗</button>
        <textarea id="json-rate" aria-label="Microsoft response" placeholder="Paste the JSON response" maxlength="262144"></textarea>
        <label>Or choose a price response file<input type="file" accept=".json,application/json" id="rate-file"></label>
        <button type="button" class="btn" id="apply-price">Check and apply price</button>
      </details>
      <details id="companions" hidden><summary id="companion-count">Add related charges</summary>
        <small>Choose only charges missing from your plan. Each starts with blank quantity, usage and price.</small>
        <div id="companion-options"></div>
      </details>
      <div class="preview-box" id="preview" role="status"></div>
      <small>Leave unknown inputs blank and fill them in later. Enter zero only for confirmed zero usage or a free rate.</small>
      <label class="inline"><input type="checkbox" id="again">${original&&!copy?'Review the next incomplete row':'Add another resource after saving'}</label>`,
      original&&!copy?'Save changes':'Add to estimate',()=>{
        const updated=PlanModel.validateRow(get());
        if (original?.origin && !copy) updated.origin=original.origin;
        let rows=original&&!copy?project.rows.map(item=>item.id===updated.id?updated:item):[...project.rows,updated];
        const available=PlanReview.choices(updated);
        const changes=Array.from($('companion-options').querySelectorAll('input:checked'),choice=>({
          id:updated.id,label:available[Number(choice.value)].label,add:id()
        }));
        if (changes.length) rows=PlanReview.apply(rows,changes);
        const again=$('again').checked;
        commitRows(rows,!original||copy);
        if (again) {
          if (!original||copy) return show(null,false,$('service').value);
          const next=rows.find(r=>r.id!==updated.id && issues(r).length);
          if (next) show(next.id);
          else toast('No other incomplete rows.');
        }
      },true,preview);
    function get() {
      const charge=key('service')==='Custom meter'?key('custom')||'Custom meter':key('service');
      const rate=numeric('rate');
      return {id:row.id,scope:key('scope')||undefined,bands:key('bands')||undefined,service:charge,checks:row.checks,parentService:row.parentService,meterId:key('meter-id')||undefined,
        matchedMeter:rate!==null && source==='lookup'?matchedMeter:undefined,name:key('resource')||charge,
        region:row.region===key('region')?row.region:PlanRegions.canonical(key('region')),sku:key('sku'),
        quantity:numeric('quantity'),usage:numeric('usage'),usageBasis:key('usage-basis'),confirmUsage,unit:key('unit'),included:numeric('included')??0,
        rate,source:rate===null?'missing':source==='missing'?'manual':source,
        checkedAt:rate===null?undefined:checkedAt,validUntil:rate===null?undefined:validUntil,
        previousRate:rate===null?previousRate:undefined};
    }
    function preview() {
      error();
      if (source==='lookup' && numeric('rate')!==null) {
        const [checked]=PlanModel.reviewPrices({rows:[get()]}).rows;
        if (checked.previousRate) {
          previousRate=checked.previousRate;
          $('rate').value='';$('bands').value='';source='missing';matchedMeter=checkedAt=validUntil=undefined;
        }
      }
      const prior=previousRate;
      const why={meter:'Billing details changed',expired:'The price is outside its validity window',undated:'The price has no lookup date',imported:'Imported price needs review',unverified:'Saved lookup details could not be confirmed'};
      text('price-note',prior?`${why[prior.reason]}. Previous ${prior.source} price of $${qty(prior.rate)}${prior.bands?' plus tiers '+prior.bands:''} is excluded. Check the meter and enter a current price.`:
        checkedAt?`${source==='lookup'?'Lookup':'Price entered'} · ${checkedAt}${matchedMeter?' · Meter '+matchedMeter:''}`:'');
      $('price-note').classList.toggle('issues',!!prior);
      try {
        const candidate=get();
        const peers=candidate.scope ? current().rows.filter(r=>r.id!==row.id && r.scope?.toLowerCase()===candidate.scope.toLowerCase()) : [];
        const result=PlanModel.calculate({name:'Preview',budget:null,rows:[candidate,...peers]});
        const r=result.rows[0];
        text('usage-math',usageMath(r));
        explain('',result.pricingGroups?.[0]);
        if (r.scopeIssue) return text('preview','Group pending · '+r.scopeIssue);
        if (r.scope) return text('preview',`${qty(r.scopeUnits)} ${r.unit} across ${qty(r.scopeCount)} rows · ${money(r.scopeCost)} / month · this row ${money(r.cost)}`);
        text('preview',r.cost===null?'Draft · still needed: '+issues(r).join(', '):
          `${qty(r.billed)} ${r.unit} × $${qty(r.rate)} = ${money(r.cost)} / month · ${r.source} rate`);
      } catch(e) { explain('');text('usage-math','');text('preview',e.message); }
    }
    function invalidateRate() {
      if(numeric('rate')!==null) {
        previousRate=PlanModel.holdPrice({rate:numeric('rate'),source,checkedAt,matchedMeter,validUntil,bands:key('bands') && source==='lookup'?key('bands'):undefined},'meter').previousRate;
      }
      $('rate').value='';$('bands').value='';source='missing';matchedMeter=checkedAt=validUntil=undefined;
      $('json-rate').value=''; $('rate-file').value='';
    }
    const methods={runtime:['Hours per day','Active days',8,22],daily:['Units per day','Days per month',1,30],
      sample:['Measured units','Days sampled',10,7],transfer:['Downloads / month','MB per download',10000,2]};
    const combined=()=>key('usage-basis')==='combined';
    // Guide examples and schedules always describe one resource. Measured
    // samples, daily totals and downloads can already cover the entire row.
    function fromEach(value) {
      if (!combined()) return value;
      if (!$('quantity').value || !$('quantity').validity.valid) throw Error('Enter a valid quantity first.');
      const scaled=Math.round(value*1e6)*numeric('quantity');
      if (scaled>1e15) throw Error('Combined usage exceeds 1,000,000,000 units. Split this row.');
      return scaled/1e6;
    }
    let calculated;
    function calculation() {
      try {
        const value=PlanGuide.compute(key('method'),numeric('factor-a'),numeric('factor-b'));
        const runtime=key('method')==='runtime';
        calculated=runtime?fromEach(value):value;
        const math=runtime && combined()?`${qty(numeric('quantity'))} × ${qty(value)} = `:'';
        text('answer',math+qty(calculated)+' '+key('unit')+(combined()?' combined':' each'));
        $('apply-usage').disabled=false;
      } catch(e) {text('answer',e.message);$('apply-usage').disabled=true;}
    }
    function method() {
      const [a,b,x,y]=methods[key('method')];
      const perResource=!combined() || key('method')==='runtime';
      text('a-label',a+(perResource?' per resource':' for all resources'));
      text('b-label',b);$('factor-a').value=x;$('factor-b').value=y;
      calculation();
    }
    function entryGuide() {
      const service=key('service'), unit=key('unit');
      return PlanReview.alternative({service,unit}) || PlanGuide.guides[o(service,0)===unit?service:'Custom meter'];
    }
    function usageGuidance(basisChanged=false) {
      const guide=entryGuide();
      text('q-label',guide.quantity);
      text('u-label',combined()?'Combined monthly usage'+(key('unit')?' ('+key('unit')+')':''):guide.usage+' / month');
      text('tip',combined()?
        guide.combinedHint || 'Add up usage across all resources on this row for one month. Group only matching billing units, regions and rates.':guide.hint);
      $('suggestions').replaceChildren();
      if (guide.options && o(key('service'),0)===key('unit')) {
        $('suggestions').append(combined()?'Examples per resource × quantity ':'Examples per resource ');
        for (const choice of guide.options) {
          const b=document.createElement('button');
          b.type='button';b.textContent=choice.label;
          b.onclick=()=>{
            try { $('usage').value=fromEach(choice.value);preview(); }
            catch(e) { error(e.message); }
          };
          $('suggestions').append(b);
        }
      }
      // Runtime factors always describe one schedule, so the same inputs
      // can be projected again when switching to a combined amount.
      if (basisChanged && key('method')==='runtime') calculation();
      else method();
      preview();
    }
    $('usage-basis').onchange=()=>{
      // Never silently reinterpret a previously entered amount.
      if (numeric('quantity')!==1 && numeric('usage')!==null) {
        $('usage').value='';
        confirmUsage=true;
      }
      usageGuidance(true);
    };
    function guidance() {
      const service=key('service');
      const standard=o(service,0)===key('unit');
      const guide=entryGuide();
      const profile=PlanServices.profiles[service];
      const link=$('service-help');
      link.hidden=!profile;
      if(profile) {
        link.href=globalThis.PlanChargeGuides?.[service]?.source||profile.url;
        link.textContent='Microsoft guidance for '+service+' ↗';
      }
      $('custom-wrap').hidden=service!=='Custom meter';
      const offers=PlanRetail.options(service);
      $('offer-wrap').hidden=!offers.length;
      $('offer').innerHTML='<option value="">Use the entered SKU and unit</option>'+offers.map((rule,i)=>
        `<option value="${i}">${esc(rule.sku)} · ${esc(rule.unit)}${rule.zone?' · '+esc(rule.zone):rule.global===true?' · Global':''}${rule.thresholds?' · graduated':''}</option>`).join('');
      updateLookup();
      $('sku').placeholder=o(service,2)?'e.g. '+o(service,2):'Optional';
      const extras=row.parentService?[]:PlanReview.choices({service,unit:key('unit')});
      $('companions').hidden=!extras.length;
      text('companion-count','Add related charges · '+extras.length+' to check');
      const existing=new Set(project.rows.filter(r=>r.id!==row.id).map(r=>JSON.stringify([r.service,r.unit])));
      $('companion-options').innerHTML=extras.map((extra,i)=>{
        const decision=row.checks?.find(c=>c.label===extra.label);
        if (decision) return `<div><b>${esc(extra.label)}</b><small>Decision recorded. Use Review charges to check or change it.</small></div>`;
        const conflict=existing.has(JSON.stringify([extra.service||service,extra.unit]));
        return `<label class="inline"><input type="checkbox" value="${i}"><span>${esc(extra.label)} · ${esc(extra.unit)}
          ${conflict?'<strong>Check for overlap with an existing row.</strong>':''}
          <small>${esc(extra.hint)}</small></span></label>`;
      }).join('');
      const info=globalThis.PlanChargeGuides?.[service];
      const companion=PlanReview.allComponents[row.parentService||service]?.find(c=>(c.service||row.parentService||service)===service && c.unit===key('unit'));
      const tierNote={
        'API Management|gateway unit-hour':'Use billed first-unit hours. Add a separate request row for Basic v2 or Standard v2. Check additional gateway units.',
        'API Management|10K gateway operations':'Count individual operations within requests in groups of 10,000 before the monthly grant. Include gateway capacity on a separate row.',
        'Azure Pipelines|agent-minute':'Count billed GitHub-hosted minutes by runner size. Price parallel jobs separately and check for existing pipeline rows.',
        'Update Manager|server-month':'Divide eligible managed and connected server-days by 31. Exclude days covered by other plans.',
        'Event Hubs|processing unit-hour':'Use Premium processing units times billed hours. Ingress and Capture are included. Review extra retention separately.',
        'Event Hubs|capacity unit-hour':'Use Dedicated capacity units times billed hours. Check the four-hour minimum. Ingress and Capture are included.',
        'Service Bus|messaging unit-hour':'Use Premium messaging units across partitions at the daily peak. Exclude the Standard subscription fee.'
      }[service+'|'+key('unit')];
      text('caution',tierNote || companion?.hint || guide.caution || (standard?(info?.scope||o(service,3)):'Use the exact unit on your price sheet. Check whether quantities are monthly totals or per resource.'));
      // A vCore-hour total for a pool needs the core count as well as time.
      const runtime=key('unit')==='hour' || /^Hours per /i.test(guide.usage);
      const kind=runtime?'runtime':service==='Bandwidth' && standard?'transfer':'daily';
      const applicable=['daily','sample'];
      if (kind!=='daily') applicable.unshift(kind);
      Array.from($('method').options).forEach(option=>option.disabled=!applicable.includes(option.value));
      $('method').value=kind; usageGuidance();
    }
    $('method').onchange=method;
    $('factor-a').oninput=$('factor-b').oninput=calculation;
    click('apply-usage',()=>{ $('usage').value=calculated;preview(); });
    function clearAmounts() {
      if (numeric('usage')!==null) confirmUsage=true;
      if (confirmUsage || numeric('included')>0) $('unit-note').hidden=false;
      $('usage').value='';$('included').value=0;$('scope').value='';
    }
    $('service').onchange=()=>{
      $('unit').value=key('service')==='Custom meter'?'':o(key('service'),0);
      $('sku').value='';$('meter-id').value='';clearAmounts();
      invalidateRate();guidance();
    };
    function updateLookup() {
      text('location-help',PlanRegions.note(key('region')));
      const row=get(),vm=PlanRetail.linux(row)&&!row.meterId;
      const offers=PlanRetail.options(row.service);
      const idx=offers.findIndex(r=>r.sku===row.sku && r.unit===row.unit);
      $('offer').value=idx>=0 && !row.meterId ? String(idx) : '';
      const quoteOnly=PlanRetail.quoteAdvice(row);
      text('lookup-title',quoteOnly?'Verify a quote or meter ID':vm?'Get VM price · Linux on demand':'Get a Microsoft retail price');
      text('lookup-help',quoteOnly?'Enter the authorized USD rate above, or check an exact retail meter below. Confirm the quote date and eligibility before using it.':vm?
        'Only use this for Linux on-demand compute. Check licenses and additional charges separately.':
        'Choose a supported retail offer or enter a meter ID below. Check the region and SKU against your deployment.');
      if (!row.meterId && offers[idx]?.thresholds) $('group-options').open=true;
      try {
        PlanRetail.request(row);
        PlanRetail.checkScope(row);
        const offer=offers[idx];
        const why=row.meterId?'Exact meter ID':vm?'Linux VM · hourly':
          `${offer.product} · ${offer.meter} · ${offer.apiUnit}${offer.multiplier?' × '+qty(offer.multiplier):''}`;
        const grant=PlanRetail.allowance(offer);
        text('lookup-status',[why+'.',grant,'Open the filtered query at Microsoft and paste the fresh, complete JSON response.'].filter(Boolean).join(' '));
        $('vm-url').disabled=false;
      } catch(e) {
        text('lookup-status',e.message);
        $('vm-url').disabled=true;
      }
    }
    $('offer').onchange=()=>{
      if (!key('offer')) return;
      const rule=PlanRetail.options(key('service'))[Number(key('offer'))];
      if (rule.unit!==key('unit')) clearAmounts();
      invalidateRate();
      $('sku').value=rule.sku;
      $('unit').value=rule.unit;
      $('meter-id').value='';
      guidance();
      $('lookup').open=true;
    };
    $('scope').oninput=()=>{updateLookup();preview();};
    $('unit').oninput=()=>{clearAmounts();invalidateRate();guidance();};
    for (const k of ['quantity','usage','rate','bands','included','resource','custom','sku','region','meter-id']) {
      $(k).oninput=()=>{
        if (['sku','region','custom','meter-id'].includes(k)) {invalidateRate();updateLookup();}
        if (k==='included') updateLookup();
        if (k==='quantity') calculation();
        if (k==='rate'||k==='bands') {
          if (source==='lookup' && (k==='bands' || $('bands').value)) {
            $('tier-note').hidden=false;
            if (k==='rate') $('bands').value='';
            else $('rate').value='';
          }
          source='manual';matchedMeter=previousRate=validUntil=undefined;
          checkedAt=numeric('rate')===null?undefined:new Date().toISOString();
        }
        preview();
      };
    }
    $('region').onchange=()=>{ if (key('region')!==row.region) $('region').value=PlanRegions.canonical(key('region')); };
    click('vm-url',()=>{
      try { error();window.open(PlanRetail.url(PlanRetail.request(get())),'_blank','noopener,noreferrer'); }
      catch(e) {error(e.message);}
    });
    $('json-rate').oninput=()=>{$('rate-file').value='';};
    $('rate-file').onchange=()=>{$('json-rate').value='';};
    click('apply-price',async()=>{
      try {
        const file=$('rate-file').files[0], field=$('rate');
        if (file && file.size>262144) throw Error('Price file is too large.');
        const data=file?await file.text():key('json-rate');
        if (field!==$('rate') || file!==$('rate-file').files[0]) return;
        const quote=PlanRetail.read(get(),data);
        matchedMeter=quote.matchedMeter;
        $('tier-note').hidden=true;
        $('bands').value=quote.bands||'';
        field.value=quote.rate;source='lookup';checkedAt=quote.checkedAt;
        validUntil=quote.validUntil;previousRate=undefined;
        clearTimeout(quoteTimer);
        quoteTimer=setTimeout(()=>{
          if (PlannerUI.modal.open && field===$('rate') && source==='lookup') preview();
        },Math.max(1,PlanModel.expiry(get())-Date.now()));
        $('json-rate').value='';$('rate-file').value='';$('lookup').open=false;preview();
      } catch(e) { error(e.message); }
    });
    PlannerUI.modal.addEventListener('close',()=>clearTimeout(quoteTimer),{once:true});
    guidance();
    if (!original) $('resource').focus();
  }
  function bulk(matched) {
    const project=current();
    const groups=new Map();
    // Prefer the parent recorded in new plans and sheets. Older plans
    // can still be checked when the original generated label is intact.
    const generated=new Map();
    for (const [parent,charges] of Object.entries(PlanReview.allComponents)) {
      for (const charge of charges) {
        const key=JSON.stringify([charge.service||parent,charge.unit,charge.label+' · '+parent]);
        generated.set(key,parent);
      }
    }
    const related=new Map();
    for (const row of project.rows) {
      if (row.parentService && Object.hasOwn(PlanReview.allComponents,row.parentService) &&
          PlanReview.allComponents[row.parentService].some(c=>(c.service||row.parentService)===row.service && c.unit===row.unit)) {
        related.set(row.id,row.parentService);
        continue;
      }
      const label=row.name.replace(/ · line [1-9]\d*$/,'');
      if (label===row.name) continue;
      const parent=generated.get(JSON.stringify([row.service,row.unit,label]));
      if (parent) related.set(row.id,parent);
    }
    // Unclassified meters can represent unrelated charges even when every
    // other label is blank. Keep them apart until the user identifies them.
    const groupOf=(r,overlap=false)=>JSON.stringify([r.service,r.region,r.sku,r.unit,r.meterId,overlap?null:r.scope?.toLowerCase(),r.service==='Custom meter'||!r.unit?r.id:null]);
    for (const r of matched) {
      const group=groupOf(r);
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(r);
    }
    const list=Array.from(groups.values());
    dialog('Bulk edit',`<p>Choose matching rows across all filtered pages. Only blank values change unless you select overwrite.</p>
      <label>Service, region, SKU and unit<select id="b-group">
      ${list.map((items,i)=>{
        const r=items[0];
        return `<option value="${i}">${esc([r.service==='Custom meter'?r.name:r.service,r.region||'No region',r.sku||'No SKU',r.unit||'No unit',r.meterId,r.scope].filter(Boolean).join(' · '))} (${items.length})</option>`;
      }).join('')}</select></label>
      <p id="b-counts"></p>
      <div class="form-grid three">
        ${basisSelect('b-','')}
        <label>Quantity${numericBox('b-quantity',null,1,1,1e6)}</label>
        <label><span id="b-usage-label">Usage</span>${numericBox('b-usage',null)}</label>
        <label>USD per unit${numericBox('b-rate',null,'0.000000001',0,1000000)}</label>
        <small class="full" id="b-usage-note"></small>
      </div>
      ${scopeFields('b-')}
      <label class="inline"><input type="checkbox" id="overwrite">Overwrite existing values for fields I enter</label>
      <div class="issues" id="b-overlap" hidden>
        <div id="b-warning" role="status"></div>
        <label class="inline" id="b-review" hidden><input type="checkbox" id="b-confirm">I checked that these rows represent separate usage.</label>
      </div>
      <div id="b-preview" class="preview-box" role="status"></div>`,'Apply to group',()=>{
        const {rows,count,needsReview}=update();
        if (!count) throw Error('Enter a value for at least one matching field.');
        if (needsReview && !$('b-confirm').checked) throw Error('Check for repeated usage before applying this group.');
        commitRows(rows);
        toast(`Updated ${qty(count)} rows`);
      },true,preview);
    function update(){
      const members=list[Number(key('b-group'))];
      const ids=new Set(members.map(r=>r.id));
      const scope=key('b-scope'), bands=key('b-bands'), overwrite=$('overwrite').checked;
      const usage=numeric('b-usage'), basis=key('b-usage-basis');
      const values={quantity:numeric('b-quantity'),usage,rate:numeric('b-rate')};
      if (bands && values.rate===null) throw Error('Enter the first price with additional tiers.');
      if (usage!==null && !basis) throw Error('These rows use different usage bases. Choose per resource or combined before applying usage.');
      let count=0, usageChanges=0, basisChanges=0, example;
      const rows=PlanModel.reviewPrices(current()).rows.map(r=>{
        if (!ids.has(r.id)) return r;
        let next=r;
        if (scope && scope!==r.scope && (!r.scope || overwrite)) next={...next,scope};
        for (const field of ['quantity','usage','rate']) {
          const n=values[field];
          if (n===null || (r[field]!==null && !overwrite)) continue;
          const basisChange=field==='usage' && usageBasis(r)!==basis;
          const rateChange=field==='rate' && (r.source!=='manual' || bands && bands!==r.bands);
          if (r[field]!==n || basisChange || rateChange) {
            next={...next,[field]:n};
            if (field==='quantity') example??=r.id;
            if (field==='usage') {
              if (basis==='combined') next.usageBasis=basis;
              else delete next.usageBasis;
              if (basisChange) basisChanges++;
              usageChanges++;
              example??=r.id;
              delete next.confirmUsage;
            }
            if (field==='rate') {
              if (r.bands && !bands) throw Error('Include the additional tiers when replacing a tiered price. Use the row editor to remove tiers.');
              if (bands) next.bands=PlanModel.tierText(bands);
              next.source='manual';next.checkedAt=new Date().toISOString();
              delete next.validUntil;delete next.previousRate;delete next.matchedMeter;
            }
          }
        }
        if (next!==r) count++;
        return next;
      });
      // Review the whole plan, including rows hidden by filters. Match
      // exact billing dimensions before flagging repeated usage.
      const keyOfGroup=groupOf(members[0],true);
      const same=rows.filter(r=>groupOf(r,true)===keyOfGroup);
      const parents=new Set(same.map(r=>related.get(r.id)).filter(Boolean));
      const repeated=usageChanges && usage>0?same.filter(r=>r.usage===usage):[];
      const needsReview=repeated.length>1 && repeated.some(r=>related.has(r.id));
      const warnings=[];
      if (basisChanges) warnings.push(`Usage basis changes on ${qty(basisChanges)} ${basisChanges===1?'row':'rows'} receiving the new amount.`);
      if (basis==='combined' && usageChanges>1 && usage>0) warnings.push(`Each of ${qty(usageChanges)} rows receives the full combined amount. Check that the totals are separate.`);
      if (parents.size && same.length>1) {
        const sources=[...parents].slice(0,3).join(', ')+(parents.size>3?' and others':'');
        warnings.push(`${qty(same.length)} matching rows include related charges from ${sources}. Check for shared usage.`);
      }
      if (needsReview) {
        warnings.push(`${qty(repeated.length)} rows will each use ${qty(usage)} ${members[0].unit}. Review the usage basis on each row. Enter a shared total only once.`);
      }
      const allowances=same.filter(r=>r.included>0).length;
      if (allowances>1) warnings.push(`${qty(allowances)} matching rows deduct included units. Count a shared allowance only once per billing scope.`);
      if (warnings.length && same.length>members.length) warnings.push('This check includes filtered-out rows. Only rows matching the filter are edited.');
      return {rows,count,needsReview,warnings,example};
    }
    function preview() {
      const members=PlanModel.reviewPrices({rows:list[Number(key('b-group'))]}).rows;
      const combined=members.filter(r=>usageBasis(r)==='combined').length;
      const counts=['quantity','usage','rate'].map(k=>`${members.filter(r=>r[k]===null).length} missing ${k}`);
      text('b-counts',counts.join(' · ')+` · ${qty(members.length-combined)} per resource · ${qty(combined)} combined`);
      const basis=key('b-usage-basis');
      text('b-usage-label',basis==='combined'?'Combined usage per row':basis==='each'?'Usage per resource':'Monthly usage');
      text('b-usage-note',basis?
        'The selected basis applies only to rows receiving the new usage. Leave usage blank to keep existing amounts and bases.':
        'These rows mix per-resource and combined usage. Choose a basis to set usage or leave usage blank to keep both.');
      try {
        const {rows,count,needsReview,warnings,example}=update();
        $('b-overlap').hidden=!warnings.length;
        $('b-review').hidden=!needsReview;
        text('b-warning',warnings.join(' '));
        const result=PlanModel.calculate({...project,rows});
        const label=key('b-scope') || members[0].scope;
        explain('b-',label && result.pricingGroups?.find(g=>g.scope.toLowerCase()===label.toLowerCase()));
        const row=example && result.rows.find(r=>r.id===example);
        const calculation=row?` · ${row.name} · ${usageMath(row)}`:'';
        text('b-preview',`${qty(count)} rows to update · ${money(result.known)} plan subtotal · ${qty(result.missing)} incomplete`+calculation);
        $('submit').disabled=!count || (needsReview && !$('b-confirm').checked);
      } catch(e) { explain('b-');$('b-overlap').hidden=true;text('b-preview',e.message);$('submit').disabled=true; }
    }
    $('b-group').onchange=()=>{
      for(const field of ['quantity','usage','rate','scope','bands']) $('b-'+field).value='';
      const bases=new Set(list[Number(key('b-group'))].map(usageBasis));
      $('b-usage-basis').options[0].hidden=bases.size===1;
      $('b-usage-basis').value=bases.size===1?[...bases][0]:'';
      $('overwrite').checked=$('b-confirm').checked=false;preview();
    };
    $('b-confirm').oninput=preview;
    for(const k of ['b-quantity','b-usage','b-usage-basis','b-rate','b-scope','b-bands','overwrite']) $(k).oninput=()=>{
      $('b-confirm').checked=false;
      preview();
    };
    $('b-group').onchange();
  }
  globalThis.PlanEntry={show,bulk};
})();
