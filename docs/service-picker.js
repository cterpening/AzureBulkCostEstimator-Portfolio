(()=>{
  'use strict';
  const {$,esc,qty,text,click,options,id,dialog,modal,download,current,commitRows}=PlannerUI;
  const {categories,profiles,services,search}=PlanServices;
  const count=Object.keys(profiles).length;
  $('browse').querySelector('span').textContent=`Browse ${count} service guides`;
  const shortcuts=['Compute','AI','Databases','Networking','Storage','Security'];
  $('quick-categories').innerHTML=shortcuts.map(category=>
    `<button type="button">${esc(category)}</button>`).join('');
  $('quick-categories').onclick=e=>{
    if(e.target.matches('button')) browse('one',e.target.textContent);
  };
  click('browse',()=>browse());
  click('browse-more',()=>browse());
  click('excel-template',()=>browse('excel'));
  click('pick-examples',()=>browse('examples'));
  if(location.hash==='#services') browse();
  if(location.hash==='#examples') browse('examples');

  function browse(mode='one',category='') {
    const chosen=new Set();
    let results=[],selectedOnly=false;
    dialog('Service catalog',`<div class="catalog-modes" aria-label="Choose an action" role="group">
        <button type="button" data-mode="one">Add one</button>
        <button type="button" data-mode="plan">Add several</button>
        <button type="button" data-mode="excel">Excel template</button>
        <button type="button" data-mode="examples">Examples</button>
      </div>
      <div class="form-grid catalog-filter">
        <label>Find a service<input type="search" id="catalog-search" placeholder="Name, abbreviation or resource type" autocomplete="off"></label>
        <label>Category<select id="catalog-category"><option value="">All categories</option>${options(categories,category)}</select></label>
      </div>
      <label id="catalog-location" hidden>Example location
        <select id="catalog-region">
          <option value="">All guides · original billing locations</option>
          ${PlanRegions.entries.filter(r=>r.cloud==='Public').map(r=>`<option value="${r.code}">${esc(r.name)}${r.status?' · '+esc(r.status):''}</option>`).join('')}
        </select>
      </label>
      <small id="catalog-hint"></small>
      <div class="bar catalog-tools">
        <strong id="catalog-count" role="status"></strong>
        <button type="button" class="text-button" id="catalog-custom">Use custom meter →</button>
        <button type="button" class="text-button" id="check-all">Select all</button>
        <button type="button" class="text-button" id="catalog-chosen"></button>
      </div>
      <div id="catalog-items"></div>`, 'Add to plan',()=>{
      if(mode==='one' || !chosen.size) return;
      // Use the same stable order in a template and a new draft, independent
      // of search history. Do not copy example usage or example SKUs.
      const names=Object.keys(services).filter(name=>chosen.has(name));
      if(mode==='examples') {
        PlanGuideLists.open(names.filter(name=>Object.hasOwn(PlanExamples,name)),$('catalog-region').value);
        return;
      }
      if(mode==='excel') {
        download('inventory-template.xlsx',PlanWorkbook.template(names,services,PlanGuide.guides,PlanRetail),
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        modal.close();
        return;
      }
      const rows=names.map(service=>({
        id:id(),name:service,service,unit:services[service][0],region:'',sku:'',
        quantity:null,usage:null,included:0,rate:null,source:'missing'
      }));
      commitRows([...current().rows,...rows],true);
    },true);
    const term=$('catalog-search'),categoryField=$('catalog-category'),items=$('catalog-items');
    const controls=document.querySelectorAll('.catalog-modes button');
    const atLimit=current().rows.length>=10000;
    const locations=$('catalog-region');
    const example=name=>locations.value?{...PlanExamples[name],region:locations.value}:PlanExamples[name];
    let audit='';
    locations.onchange=()=>{chosen.clear();selectedOnly=false;show();};

    function selection() {
      const single=mode==='one';
      const all=results.length && results.every(name=>chosen.has(name));
      $('catalog-custom').hidden=!single;
      $('catalog-custom').disabled=atLimit;
      $('check-all').hidden=single || !results.length || selectedOnly;
      text('check-all',all?'Deselect matches':term.value||categoryField.value?'Select matches':'Select all');
      $('catalog-chosen').hidden=single;
      $('catalog-chosen').disabled=!selectedOnly && !chosen.size;
      text('catalog-chosen',selectedOnly?'Show all':`${qty(chosen.size)} selected`);
      $('catalog-chosen').setAttribute('aria-pressed',String(selectedOnly));
      $('submit').hidden=single;
      const limit=mode==='plan' && chosen.size+current().rows.length>10000;
      $('submit').disabled=single || !chosen.size || limit;
      text('submit',mode==='examples'?`Preview ${qty(chosen.size)} ${chosen.size===1?'example':'examples'}`:mode==='excel'?'Download Excel':`Add ${qty(chosen.size)} ${chosen.size===1?'row':'rows'}`);
      text('cancel',single?'Close':'Cancel');
      text('catalog-count',`${qty(results.length)} ${results.length===1?'result':'results'}`);
      const hint=mode==='examples'?audit||'Select starting charges for an editable list. Changing location clears the selection. Prices stay blank.':single?'Choose a starting meter. Check the unit and related charges against your offer.':
        mode==='plan'?'Select services across categories. Each adds one draft row with blank quantity, usage and price.':
        'Select services for a blank workbook. The Guidance sheet explains how to measure each one.';
      text('catalog-hint',limit||atLimit && single?'A plan can contain up to 10,000 rows. Download an Excel template or start a new plan.':hint);
    }
    function show() {
      const single=mode==='one';
      controls.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
      term.disabled=categoryField.disabled=selectedOnly;
      results=selectedOnly?Array.from(chosen):search(term.value,categoryField.value);
      if(!selectedOnly && !single && mode!=='examples' && !categoryField.value && 'custom meter'.includes(term.value.trim().toLowerCase())) results.push('Custom meter');
      $('catalog-location').hidden=mode!=='examples';
      audit='';
      if(mode==='examples' && locations.value) {
        const counts={verified:0,held:0,missing:0,unchecked:0};
        results=results.filter(name=>{
          const r=example(name);
          if (PlanGuideRegions.kind(r)!=='regional') return false;
          const status=PlanGuideRegions.status(r);
          counts[status]++;
          return status==='verified';
        });
        audit='Regional offers only · '+PlanGuideRegions.asOf+'. '+qty(counts.verified)+' matched, '+qty(counts.missing)+' missing, '+
          qty(counts.held)+' held, '+qty(counts.unchecked)+' unchecked. Check deployment access and refresh prices.';
      }
      selection();
      items.innerHTML=results.map(name=>{
        const profile=profiles[name];
        if(mode==='examples') {
          const row=example(name);
          const retail=PlanRetail.linux(row)||PlanRetail.pricingRule(row);
          return `<label class="catalog-item inline"><input type="checkbox" value="${esc(name)}" ${chosen.has(name)?'checked':''}>
            <span><strong>${esc(name)}</strong><small>${esc(row.sku)} · ${esc(row.region)}</small>
            <small>${qty(row.quantity)} × ${qty(row.usage)} ${esc(row.unit)}</small>
            <small class="guide-path${retail?'':' quote'}">${retail?'Retail lookup'+(locations.value?' · matched':''):'Quote or meter ID'}</small></span></label>`;
        }
        const detail=`<span><strong>${esc(name)}</strong><small>${esc(profile?.category||'Other')} · ${esc(services[name][0])}</small></span>`;
        if(single) return `<button class="catalog-item" type="button" data-service="${esc(name)}" ${atLimit?'disabled':''}>${detail}<span aria-hidden="true">→</span></button>`;
        return `<label class="catalog-item inline"><input type="checkbox" value="${esc(name)}" ${chosen.has(name)?'checked':''}>${detail}</label>`;
      }).join('')||'<p>No matches. Try a different term or clear the category filter.</p>';
      items.scrollTop=0;
    }
    controls.forEach(b=>b.onclick=()=>{
      // Never carry a custom meter or a blank-template selection into examples.
      if ((b.dataset.mode==='examples')!==(mode==='examples')) {
        chosen.clear();locations.value='';
      }
      mode=b.dataset.mode;
      selectedOnly=false;
      show();
    });
    function add(name) {
      $('first-service').value=name;
      PlanEntry.show(null,false,name);
    }
    click('catalog-custom',()=>add('Custom meter'));
    click('catalog-chosen',()=>{selectedOnly=!selectedOnly;show();});
    click('check-all',()=>{
      const all=results.every(name=>chosen.has(name));
      for(const name of results) {
        if(all) chosen.delete(name); else chosen.add(name);
      }
      show();
    });
    items.onclick=e=>{
      const button=e.target.closest('[data-service]');
      if(button) add(button.dataset.service);
    };
    items.onchange=e=>{
      if(e.target.checked) chosen.add(e.target.value);else chosen.delete(e.target.value);
      if(selectedOnly) {
        if(!chosen.size) selectedOnly=false;
        show();
      } else selection();
    };
    term.oninput=categoryField.onchange=show;
    term.onkeydown=e=>{
      if(e.key!=='Enter') return;
      e.preventDefault();
      if(results.length===1) items.querySelector('button,input')?.click();
      else items.querySelector('button,input')?.focus();
    };
    show();
    term.focus();
  }
})();
