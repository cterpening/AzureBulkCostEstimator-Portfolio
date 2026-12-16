(()=>{
  'use strict';
  const {$,esc,qty,money,click,text,options,id,dialog,error,toast,commitRows,current,issues} = PlannerUI;
  const {services,query,readQuote}=PlanServices;
  const o = (key,value) => Object.hasOwn(services,key)?services[key][value]:services['Custom meter'][value];
  const numeric = k=>$(k).value===''?null:$(k).valueAsNumber;
  const key = k=>$(k).value.trim();
  const numericBox=(k,n,step='0.000001',min=0,max=1000000000)=>`<input id="${k}" type="number" min="${min}" max="${max}" step="${step}" value="${n??''}" placeholder="Unknown">`;
  function show(editId=null,copy=false,service='Virtual Machines') {
    const project=current();
    const original=editId?project.rows.find(r=>r.id===editId):null;
    if ((!original||copy) && project.rows.length>=10000) return toast('The maximum is 10,000 rows per plan.');
    const row=original?{...original}:{id:id(),name:'',service,unit:o(service,0),region:'',sku:'',quantity:1,usage:null,included:0,rate:null,source:'missing'};
    if (copy) { row.id=id(); row.name=row.name.slice(0,123).replace(/[\uD800-\uDBFF]$/u,'')+' copy'; }
    const list=Object.keys(services);
    const selected=list.includes(row.service)?row.service:'Custom meter';
    const custom=selected==='Custom meter';
    let {source, checkedAt, validUntil, previousRate}=row;
    let quoteTimer;
    dialog(original&&!copy?'Edit charge':'Add a resource',`
      <div class="form-grid">
        <label>Service<select id="service">${PlannerUI.serviceOptions(selected)}</select></label>
        <label>Resource name<input id="resource" maxlength="128" value="${esc(row.name)}" placeholder="Optional"></label>
        <label id="custom-wrap" class="full" ${custom?'':'hidden'}>Service label<input id="custom" maxlength="64" value="${custom?esc(row.service):''}" placeholder="Custom meter"></label>
        <label>Region<input id="region" maxlength="80" value="${esc(row.region)}" list="regions" placeholder="e.g. eastus"></label>
        <label>SKU or tier<input id="sku" maxlength="80" value="${esc(row.sku)}"></label>
        <datalist id="regions">${options(['eastus','eastus2','westus2','centralus','northeurope','westeurope','uksouth','canadacentral','australiaeast','southeastasia','Global'])}</datalist>
      </div>
      <div class="help-box"><strong>What to enter</strong><p id="tip"></p><p id="caution"></p><a id="service-help" target="_blank" rel="noopener noreferrer" hidden></a></div>
      <div class="form-grid">
        <label><span id="q-label">Quantity</span>${numericBox('quantity',row.quantity,1,1,1e6)}</label>
        <label><span id="u-label">Monthly usage each</span>${numericBox('usage',row.usage)}</label>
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
        <label>USD per unit${numericBox('rate',row.rate,'0.000001',0,1000000)}</label>
      </div>
      <small id="price-note" role="status"></small>
      <small>Use your price sheet or check the <a href="https://azure.microsoft.com/en-us/pricing/calculator/" target="_blank" rel="noopener noreferrer">Azure Pricing Calculator</a>. Match the rate to the billing unit above.</small>
      <details id="lookup"><summary>Get VM price · Linux on demand</summary>
        <p>Enter the exact ARM region and size above. Open the filtered query at Microsoft and copy the complete response here. Only the region and VM size are sent when you open the link.</p>
        <button type="button" class="text-button" id="vm-url">Open Microsoft price query ↗</button>
        <textarea id="json-rate" aria-label="Microsoft response" placeholder="Paste the JSON response" maxlength="262144"></textarea>
        <label>Or choose a local compute.json<input type="file" accept=".json,application/json" id="rate-file"></label>
        <button type="button" class="btn" id="apply-price">Check and apply price</button>
      </details>
      <div class="preview-box" id="preview" role="status"></div>
      <small>Leave unknown inputs blank and fill them in later. Enter zero only for confirmed zero usage or a free rate.</small>
      <label class="inline"><input type="checkbox" id="again">${original&&!copy?'Review the next incomplete row':'Add another resource after saving'}</label>`,
      original&&!copy?'Save changes':'Add to estimate',()=>{
        const updated=PlanModel.validateRow(get());
        if (original?.origin && !copy) updated.origin=original.origin;
        const rows=original&&!copy?project.rows.map(item=>item.id===updated.id?updated:item):[...project.rows,updated];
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
      return {id:row.id,service:charge,name:key('resource')||charge,region:key('region'),sku:key('sku'),
        quantity:numeric('quantity'),usage:numeric('usage'),unit:key('unit'),included:numeric('included')??0,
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
          $('rate').value='';source='missing';checkedAt=validUntil=undefined;
        }
      }
      const prior=previousRate;
      const why={meter:'Billing details changed',expired:'The price is outside its validity window',undated:'The price has no lookup date'};
      text('price-note',prior?`${why[prior.reason]}. Previous ${prior.source} price of $${qty(prior.rate)} is excluded. Check the meter and enter a current price.`:
        checkedAt?`${source==='lookup'?'Lookup':'Price entered'} · ${checkedAt}`:'');
      $('price-note').classList.toggle('issues',!!prior);
      try {
        const r=PlanModel.calculate({name:'Preview',budget:null,rows:[get()]}).rows[0];
        text('preview',r.cost===null?'Draft · still needed: '+issues(r).join(', '):
          `${qty(r.billed)} ${r.unit} × $${qty(r.rate)} = ${money(r.cost)} / month · ${r.source} rate`);
      } catch(e) { text('preview',e.message); }
    }
    function invalidateRate() {
      if(numeric('rate')!==null) {
        previousRate=PlanModel.holdPrice({rate:numeric('rate'),source,checkedAt},'meter').previousRate;
      }
      $('rate').value='';source='missing';checkedAt=validUntil=undefined;
      $('json-rate').value=''; $('rate-file').value='';
    }
    const methods={runtime:['Hours per day','Active days',8,22],daily:['Units per day','Days per month',1,30],
      sample:['Measured units','Days sampled',10,7],transfer:['Downloads / month','MB per download',10000,2]};
    let calculated;
    function calculation() {
      try {
        calculated=PlanGuide.compute(key('method'),numeric('factor-a'),numeric('factor-b'));
        text('answer',qty(calculated)+' '+key('unit'));
        $('apply-usage').disabled=false;
      } catch(e) {text('answer',e.message);$('apply-usage').disabled=true;}
    }
    function method() {
      const [a,b,x,y]=methods[key('method')];
      text('a-label',a);text('b-label',b);$('factor-a').value=x;$('factor-b').value=y;
      calculation();
    }
    function guidance() {
      const service=key('service');
      const standard=o(service,0)===key('unit');
      const guide=PlanGuide.guides[standard?service:'Custom meter'];
      const profile=PlanServices.profiles[service];
      const link=$('service-help');
      link.hidden=!profile;
      if(profile) {
        link.href=profile.url;
        link.textContent='Microsoft guidance for '+service+' ↗';
      }
      $('custom-wrap').hidden=service!=='Custom meter';
      $('lookup').hidden=service!=='Virtual Machines' || key('unit')!=='hour';
      $('sku').placeholder=o(service,2)?'e.g. '+o(service,2):'Optional';
      text('q-label',guide.quantity);
      text('u-label',guide.usage+' / month');
      text('tip',guide.hint);
      text('caution',standard?o(service,3):'Use the exact unit on your price sheet. Check whether quantities are monthly totals or per resource.');
      $('suggestions').replaceChildren();
      if (standard) {
        $('suggestions').append('Examples ');
        for (const choice of guide.options) {
          const b=document.createElement('button');
          b.type='button';b.textContent=choice.label;
          b.onclick=()=>{$('usage').value=choice.value;preview();};
          $('suggestions').append(b);
        }
      }
      // A vCore-hour total for a pool needs the core count as well as time.
      const runtime=key('unit')==='hour' || standard && /^Hours per /i.test(guide.usage);
      const kind=runtime?'runtime':service==='Bandwidth'?'transfer':'daily';
      const applicable=['daily','sample'];
      if (kind!=='daily') applicable.unshift(kind);
      Array.from($('method').options).forEach(option=>option.disabled=!applicable.includes(option.value));
      $('method').value=kind; method(); preview();
    }
    $('method').onchange=method;
    $('factor-a').oninput=$('factor-b').oninput=calculation;
    click('apply-usage',()=>{ $('usage').value=calculated;preview(); });
    $('service').onchange=()=>{
      $('unit').value=key('service')==='Custom meter'?'':o(key('service'),0);
      $('sku').value='';$('usage').value='';$('included').value=0;
      invalidateRate();guidance();
    };
    $('unit').oninput=()=>{invalidateRate();guidance();};
    for (const k of ['quantity','usage','rate','included','resource','custom','sku','region']) {
      $(k).oninput=()=>{
        if (k==='sku'||k==='region'||k==='custom') invalidateRate();
        if (k==='rate') {
          source='manual';previousRate=validUntil=undefined;
          checkedAt=numeric('rate')===null?undefined:new Date().toISOString();
        }
        preview();
      };
    }
    click('vm-url',()=>{
      try { error();window.open(query(key('region'),key('sku')),'_blank','noopener,noreferrer'); }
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
        const quote=readQuote(data,key('region'),key('sku'));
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
    for (const r of matched) {
      // Unclassified meters can represent unrelated charges even when every
      // other label is blank. Keep them apart until the user identifies them.
      const group=JSON.stringify([r.service,r.region,r.sku,r.unit,r.service==='Custom meter'||!r.unit?r.id:null]);
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(r);
    }
    const list=Array.from(groups.values());
    dialog('Bulk edit',`<p>Choose matching rows across all filtered pages. Only blank values change unless you select overwrite.</p>
      <label>Service, region, SKU and unit<select id="b-group">
      ${list.map((items,i)=>{
        const r=items[0];
        return `<option value="${i}">${esc([r.service==='Custom meter'?r.name:r.service,r.region||'No region',r.sku||'No SKU',r.unit||'No unit'].join(' · '))} (${items.length})</option>`;
      }).join('')}</select></label>
      <p id="b-counts"></p>
      <div class="form-grid three">
        <label>Quantity${numericBox('b-quantity',null,1,1,1e6)}</label>
        <label>Usage each${numericBox('b-usage',null)}</label>
        <label>USD per unit${numericBox('b-rate',null,'0.000001',0,1000000)}</label>
      </div>
      <label class="inline"><input type="checkbox" id="overwrite">Overwrite existing values for fields I enter</label>
      <div id="b-preview" class="preview-box" role="status"></div>`,'Apply to group',()=>{
        const {rows,count}=update();
        if (!count) throw Error('Enter a value for at least one matching field.');
        commitRows(rows);
        toast(`Updated ${qty(count)} rows`);
      },true,preview);
    function update(){
      const members=list[Number(key('b-group'))];
      const ids=new Set(members.map(r=>r.id));
      let count=0;
      const rows=PlanModel.reviewPrices(current()).rows.map(r=>{
        if (!ids.has(r.id)) return r;
        let next=r;
        for (const field of ['quantity','usage','rate']) {
          const n=numeric('b-'+field);
          if (n!==null && (r[field]===null || $('overwrite').checked) && (r[field]!==n || (field==='rate' && r.source!=='manual'))) {
            next={...next,[field]:n};
            if (field==='rate') {
              next.source='manual';next.checkedAt=new Date().toISOString();
              delete next.validUntil;delete next.previousRate;
            }
          }
        }
        if (next!==r) count++;
        return next;
      });
      return {rows,count};
    }
    function preview() {
      const members=PlanModel.reviewPrices({rows:list[Number(key('b-group'))]}).rows;
      text('b-counts',['quantity','usage','rate'].map(k=>`${members.filter(r=>r[k]===null).length} missing ${k}`).join(' · '));
      try {
        const {rows,count}=update();
        const result=PlanModel.calculate({...project,rows});
        text('b-preview',`${qty(count)} rows to update · ${money(result.known)} plan subtotal · ${qty(result.missing)} incomplete`);
        $('submit').disabled=!count;
      } catch(e) { text('b-preview',e.message);$('submit').disabled=true; }
    }
    $('b-group').onchange=()=>{
      for(const field of ['quantity','usage','rate']) $('b-'+field).value='';
      $('overwrite').checked=false;preview();
    };
    for(const k of ['b-quantity','b-usage','b-rate','overwrite']) $(k).oninput=preview;
    preview();
  }
  globalThis.PlanEntry={show,bulk};
})();
