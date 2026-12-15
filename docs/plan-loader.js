(()=>{
  'use strict';
  const {$,esc,qty,money,text,click,options,id,modal,dialog,error,toast,download,setPlan,current,active} = PlannerUI;
  const fields=Object.keys(PlanImport.fields);
  const services=Object.keys(PlanServices.services);
  let serial=0;
  const template=()=>download('resource-template.csv','\uFEFF'+PlanFiles.template());
  click('template',template);
  click('excel-template',()=>{
    dialog('Build an Excel template',`<p>Pick the services you expect to use. The workbook includes input rows and a guidance sheet. Copy a row for each SKU or region.</p>
      <button type="button" class="text-button" id="check-all">Select all</button>
      <div class="choices">${services.map(name=>`<label class="inline"><input type="checkbox" value="${esc(name)}" ${name===$('first-service').value?'checked':''}>${esc(name)}</label>`).join('')}</div>`,
      'Download Excel',()=>{
        const names=Array.from(document.querySelectorAll('.choices input:checked'),n=>n.value);
        if(!names.length) throw Error('Choose at least one service.');
        download('inventory-template.xlsx',PlanWorkbook.template(names,PlanServices.services,PlanGuide.guides),
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        modal.close();
      },true);
    click('check-all',()=>{
      const select=!!document.querySelector('.choices input:not(:checked)');
      document.querySelectorAll('.choices input').forEach(n=>n.checked=select);
      text('check-all',select?'Clear selection':'Select all');
    });
  });
  function choose(plan=false) {
    const picker=document.createElement('input');
    picker.type='file';picker.accept=plan?'.csv,.xlsx,.json':'.csv,.xlsx';
    picker.onchange=()=>{if (picker.files[0]) read(picker.files[0]);};
    picker.click();
  }
  click('open',()=>choose(true));
  click('drop',()=>choose());
  click('import',()=>choose());
  function paste() {
    dialog('Paste a list',`<label>Format<select id="paste-kind"><option value="list">Service names with optional counts</option><option value="table">Spreadsheet rows with a header</option></select></label>
      <p id="paste-help"></p>
      <textarea id="pasted" aria-label="Resources to paste" maxlength="2000000"></textarea>
      <div id="paste-preview"></div>`,'Add rows',async()=>{
        if ($('paste-kind').value==='table') {
          const records=PlanImport.csv($('pasted').value);
          return mapSheet({sheets:['Clipboard'],read:async()=>records},'Clipboard',++serial);
        }
        const {rows}=PlanImport.roughList($('pasted').value);
        const plan=current();
        const prefix=plan.rows.length?'list-'+id().slice(0,8)+'-':'';
        setPlan({...plan,rows:plan.rows.concat(rows.map(r=>({...r,id:prefix+r.id})))},undefined,true);
      },true);
    function review() {
      const table=$('paste-kind').value==='table';
      error();
      $('submit').disabled=!$('pasted').value.trim();
      text('submit',table?'Match columns':'Add rows');
      text('paste-help',table?'Copy your column headings and data together. Match your columns next.':
        'Enter one service per line, for example “4 VMs”. If the count is unknown, enter just the service. Usage and prices stay blank for review.');
      $('pasted').placeholder=table?'Name,Service,Quantity\nFront end,VMs,4':'4 VMs\n4 managed disks\nSQL Database\nBlob Storage';
      $('paste-preview').replaceChildren();
      if(table || $('submit').disabled) return;
      try {
        const {rows,issues}=PlanImport.roughList($('pasted').value);
        if(issues.length) throw Error('Check the count on line '+issues[0].number+'. Use whole numbers starting at 1.');
        if (current().rows.length+rows.length>10000) throw Error('A plan supports 10,000 rows.');
        const summary=rows.slice(0,5).map(r=>esc(r.service)+' × '+(r.quantity??'unknown')).join(' · ');
        $('paste-preview').innerHTML=`<div class="preview-box">${qty(rows.length)} rows · ${summary}${rows.length>5?' …':''}</div>`;
      } catch(e) { $('submit').disabled=true;error(e.message); }
    }
    $('paste-kind').onchange=$('pasted').oninput=review;
    review();$('pasted').focus();
  }
  click('paste',paste);
  click('paste-more',paste);
  const drop=$('drop');
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('dragging');};
  drop.ondragleave=()=>drop.classList.remove('dragging');
  drop.ondrop=e=>{
    e.preventDefault();drop.classList.remove('dragging');
    const files=e.dataTransfer.files;
    if(files.length===1) read(files[0]);
    else toast('Choose a single CSV or XLSX file.');
  };
  async function read(file) {
    const job=++serial;
    const valid=()=>job===serial && modal.open;
    dialog('Read inventory','<p>Reading the file in this browser…</p>');
    try {
      const ext=file.name.split('.').pop().toLowerCase();
      if (!['csv','xlsx','json'].includes(ext)) throw Error('Choose a CSV, XLSX or saved plan JSON. Save older spreadsheets as .xlsx first.');
      const max={csv:16,xlsx:25,json:32}[ext];
      if (!file.size || file.size>max*1024*1024) throw Error('Choose a non-empty file up to '+max+' MiB.');
      const buffer=await file.arrayBuffer();
      if (!valid()) return;
      if (ext==='xlsx') {
        const book=await ReadXlsx.open(buffer);
        if (valid()) await mapSheet(book,book.sheets.includes('Charges')?'Charges':book.sheets[0],job);
        return;
      }
      const content=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
      if (ext==='json') {
        const {project,baseline}=PlanFiles.open(content);
        const estimate=PlanModel.calculate(project);
        dialog('Open saved plan',`<p>${esc(project.name)} · ${qty(project.rows.length)} rows · ${qty(estimate.missing)} incomplete${baseline?' · Includes baseline':''}</p>
          ${active()?'<p>This will replace the current plan. Save it first if needed.</p>':''}`,'Open plan',()=>setPlan(project,baseline,true,false));
        return;
      }
      const records=PlanImport.csv(content);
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
        <small>Monthly usage is per resource. A blank allowance means zero. Review inferred units and confirm prices are in USD.</small>
        <div id="import-review" role="status"></div>
      </div>`,'Import rows',()=>{
        if (!pending) return;
        const append=$('mode')?.value==='append';
        const project=append?current():{name:'Imported inventory',budget:null,rows:[]};
        const prefix=append && project.rows.length?'file-'+id().slice(0,8)+'-':'';
        const rows=project.rows.concat(pending.rows.map(r=>({...r,id:prefix+r.id})));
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
      $('reading').hidden=true;
      $('mapped').hidden=false;
      const best=bestHeader(records);
      heading.innerHTML=records.slice(0,50).map(({number,cells},i)=>
        `<option value="${i}" ${i===best?'selected':''}>${number} · ${esc(cells.filter(Boolean).slice(0,3).join(' / ').slice(0,65))}</option>`).join('');
      function map() {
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
        const mapping=Object.fromEntries(fields.map(k=>[k,Number($('map-'+k).value)]));
        $('default-count').hidden=mapping.quantity>=0;
        try {
          if (mapping.name<0 && mapping.service<0 && mapping.sku<0) throw Error('Match at least one resource name, service or SKU column.');
          const offset=Number(heading.value);
          const header=records[offset].cells;
          const report=header[0]==='Project' && header[1]==='Record' && header[2]==='ID' && header.includes('KnownMonthlyUSD');
          let data=records.slice(offset+1);
          if(report) data=data.filter(r=>r.cells[1]==='Item');
          const parsed=PlanImport.convert(data,mapping,{service:$('fallback').value,onePerRow:$('single').checked});
          const append=$('mode')?.value==='append';
          if (append && parsed.rows.length+current().rows.length>10000) throw Error('The combined plan would exceed 10,000 rows. Replace the plan or split the file.');
          const summary=PlanModel.calculate({name:'Import',budget:null,rows:parsed.rows});
          const list=summary.rows.slice(0,4);
          const problems=parsed.issues;
          $('import-review').innerHTML=`
            <div class="preview-box">${qty(summary.rows.length)} rows · ${qty(summary.missing)} incomplete · ${money(summary.known)} priced subtotal</div>
            ${report?'<small>Only current item rows from this cost report will be imported.</small>':''}
            ${problems.length?`<div class="issues"><strong>${qty(problems.length)} invalid values will be left blank.</strong>
            ${problems.slice(0,3).map(i=>`<small>Row ${i.number} · ${esc(i.message)}</small>`).join('')}
            <button type="button" class="text-button" id="issue-list">Download all issues</button></div>`:''}
            <div class="scroll"><table><thead><tr><th>First ${list.length} rows</th><th>Qty</th><th>Usage each</th><th>USD/unit</th></tr></thead>
            <tbody>${list.map(r=>`<tr><td>${esc(r.name)}<small>${esc(r.service)}</small></td><td>${qty(r.quantity)}</td><td>${qty(r.usage)} ${esc(r.unit)}</td><td>${qty(r.rate)}</td></tr>`).join('')}</tbody></table></div>`;
          if (problems.length) click('issue-list',()=>download('import-issues.csv','Row,Field,Issue\r\n'+problems.map(i=>`${i.number},${i.field},"${i.message.replaceAll('"','""')}"`).join('\r\n')));
          pending=parsed;
          $('submit').disabled=false;
          text('submit','Import '+qty(parsed.rows.length)+(parsed.rows.length===1?' row':' rows'));
        } catch(e) {error(e.message);}
      }
      heading.onchange=map;
      $('mapping').onchange=$('single').onchange=$('fallback').onchange=preview;
      if ($('mode')) $('mode').onchange=preview;
      map();
    } catch(e) {
      if(valid()){ $('reading').hidden=true;error(e.message); }
    }
  }
})();
