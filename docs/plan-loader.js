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
    let draft, page=0, choices=new Map();
    const size=12;
    dialog('Build an import sheet',`<label>Start with<select id="paste-kind"><option value="list">A list of services and counts</option><option value="table">Spreadsheet rows with a header</option></select></label>
      <p id="paste-help"></p>
      <textarea id="pasted" aria-label="Resources to paste" maxlength="2000000"></textarea>
      <button type="button" class="text-button" id="try-list">Try an example list</button>
      <div id="paste-preview" hidden>
        <div class="bar review-bar"><strong id="match-count" role="status"></strong>
          <label class="inline"><input id="unmatched" type="checkbox">Only unresolved</label></div>
        <small id="match-guide">Choose a service for each unclear line. Pick Custom meter if none fits. A dash means the count will stay blank.</small>
        <button class="text-button" type="button" id="custom-batch" hidden></button>
        <div id="match-list"></div>
        <div class="bar table-end" id="match-pages">
          <span id="match-range"></span><div class="row">
            <button type="button" id="match-prev" aria-label="Previous matches">‹</button>
            <button type="button" id="match-next" aria-label="Next matches">›</button>
          </div>
        </div>
      </div>`,'Add to plan',async()=>{
        if ($('paste-kind').value==='table') {
          const records=PlanImport.csv($('pasted').value);
          return mapSheet({sheets:['Clipboard'],read:async()=>records},'Clipboard',++serial);
        }
        const plan=current();
        const rows=draft.matches.map(({number},i)=>({...resolved(i),id:id(),origin:`List line ${number}`}));
        setPlan({...plan,rows:plan.rows.concat(rows)},undefined,true);
      },true);
    function resolved(i) {
      const service=choices.get(draft.matches[i].number)?.service;
      return service ? PlanImport.resolveMatch(draft.rows[i],service) : draft.rows[i];
    }
    function matchKey(i) {
      const row=draft.rows[i];
      return row.service==='Custom meter'?row.name:row.service;
    }
    function showMatches() {
      const {matches,rows}=draft;
      const pending=i=>matches[i].unresolved && !choices.has(matches[i].number);
      const indexes=rows.map((_,i)=>i);
      const unknown=indexes.filter(pending);
      const batch=unknown.filter(i=>!/^(?:workspace|sql)$/i.test(rows[i].service));
      const canUndo=Array.from(choices.values()).some(c=>c.batch);
      $('custom-batch').hidden=batch.length<2 && !canUndo;
      text('custom-batch',canUndo?'Undo bulk custom meters':`Keep ${qty(batch.length)} unlisted lines as custom meters`);
      click('custom-batch',()=>{
        if (canUndo) {
          for(const [number,c] of choices) if(c.batch) choices.delete(number);
        } else for (const i of batch) {
          const {number,original}=matches[i];
          choices.set(number,{original,service:'Custom meter',batch:true});
        }
        page=0;
        showMatches();
      });
      const filter=$('unmatched');
      if (!unknown.length) filter.checked=false;
      filter.disabled=!unknown.length;
      $('submit').disabled=!!unknown.length;
      text('match-count',`${qty(rows.length)} rows · ${unknown.length?qty(unknown.length)+' unresolved':'Ready to add'}`);
      const visible=filter.checked?unknown:indexes;
      page=Math.min(page,Math.ceil(visible.length/size)-1);
      const first=page*size;
      $('match-pages').hidden=visible.length<=size;
      text('match-range',`${qty(first+1)}–${qty(Math.min(first+size,visible.length))} of ${qty(visible.length)}`);
      $('match-prev').disabled=!page;
      $('match-next').disabled=first+size>=visible.length;
      $('match-list').innerHTML=visible.slice(first,first+size).map(i=>{
        const {original,number}=matches[i], row=resolved(i);
        const workspace=rows[i].service.toLowerCase()==='workspace';
        const choicesForRow=workspace?[...PlanImport.workspaceChoices,...services]:services;
        const repeated=!workspace && pending(i) && unknown.some(j=>i!==j && matchKey(i)===matchKey(j));
        return `<div class="match-line${pending(i)?' needs-choice':''}">
          <div><small>Line ${number}</small>${esc(original)}</div>
          <select data-index="${i}" aria-label="Service for line ${number}"><option value="" disabled ${pending(i)?'selected':''}>Choose service…</option>${options(choicesForRow,pending(i)?'':row.service)}</select>
          <div><small>Count</small>${qty(row.quantity)}</div><div><small>Unit</small>${pending(i)?'—':esc(row.unit)}</div>
          ${workspace && pending(i)?'<small class="workspace-help">Which workspace is this? Choose API Center, API Management, Virtual Desktop or another service. Check the billing unit before entering a price.</small>':''}
          ${repeated?`<label class="inline"><input type="checkbox" id="repeat-${i}">Apply my choice to all unresolved “${esc(matchKey(i))}” lines</label>`:''}
        </div>`;
      }).join('');
    }
    $('match-list').onchange=e=>{
      if (!e.target.matches('select')) return;
      const i=Number(e.target.dataset.index);
      const all=$('repeat-'+i)?.checked;
      draft.matches.forEach(({number,original,unresolved},j)=>{
        if (j===i || (all && unresolved && !choices.has(number) && matchKey(j)===matchKey(i)))
          choices.set(number,{original,service:e.target.value});
      });
      showMatches();
      const list=$('match-list');
      (list.querySelector(`[data-index="${i}"]`) || list.querySelector('select')).focus({preventScroll:true});
    };
    $('unmatched').onchange=()=>{page=0;showMatches();};
    click('match-prev',()=>{page--;showMatches();$('match-count').scrollIntoView({block:'nearest'});});
    click('match-next',()=>{page++;showMatches();$('match-count').scrollIntoView({block:'nearest'});});
    function review() {
      const table=$('paste-kind').value==='table';
      error();
      $('submit').disabled=!$('pasted').value.trim();
      text('submit',table?'Match columns':'Add to plan');
      text('paste-help',table?'Copy your column headings and data together. Match your columns next.':
        'Paste one service per line. Counts are optional. Review your matches, then download the inputs from your plan.');
      $('pasted').placeholder=table?'Name,Service,Quantity\nFront end,VMs,4':'4 VMs\n4 managed disks\nSQL Database\nBlob Storage';
      $('paste-preview').hidden=true;
      $('try-list').hidden=table || !!$('pasted').value.trim();
      if(!$('pasted').value.trim()) choices.clear();
      if(table || $('submit').disabled) return;
      try {
        draft=PlanImport.roughList($('pasted').value);
        if(draft.issues.length) throw Error('Check the count on line '+draft.issues[0].number+'. Use whole numbers starting at 1.');
        if(current().rows.length+draft.rows.length>10000) throw Error('A plan supports 10,000 rows.');
        const unchanged=draft.matches.filter(m=>choices.get(m.number)?.original===m.original);
        choices=new Map(unchanged.map(m=>[m.number,choices.get(m.number)]));
        page=0;
        $('paste-preview').hidden=false;
        showMatches();
      } catch(e) { $('submit').disabled=true;error(e.message); }
    }
    click('try-list',()=>{$('pasted').value='4 VMs\n4 managed disks\nSQL\nBlob Storage\n1 VM';review();$('pasted').focus();});
    // Insert a long paste at once and reject oversize input instead of silently
    // keeping only the first two million characters of a spreadsheet.
    const input=$('pasted');
    input.onpaste=e=>{
      const content=e.clipboardData?.getData('text/plain');
      if(!content) return;
      const space=input.maxLength-input.value.length+input.selectionEnd-input.selectionStart;
      if(content.length>space) {
        e.preventDefault();
        $('submit').disabled=true;
        error('Paste up to 2 million characters or import the file instead. Nothing was pasted.');
      } else if(content.length>10000) {
        e.preventDefault();
        input.setRangeText(content,input.selectionStart,input.selectionEnd,'end');
        review();
      }
    };
    $('paste-kind').onchange=input.oninput=review;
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
        if (valid()) await mapSheet({kind:'xlsx',sheets:book.sheets,read:name=>book.read(name)},book.sheets.includes('Inventory')?'Inventory':book.sheets.includes('Charges')?'Charges':book.sheets[0],job);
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
  function previewAnswers(header, records) {
    const plan=current();
    const before=new Map(plan.rows.map(row=>[row.id,row]));
    const result=PlanAnswers.review(plan.rows,header,records);
    const selected=new Set();
    const groups={
      conflicts:'Conflicting fields', updates:'Updated rows', additions:'New rows',
      absent:'Absent rows', unchanged:'Unchanged rows'
    };
    const first=Object.keys(groups).find(k=>result[k].length);
    const size=10;
    let offset=0;
    dialog('Review returned answers',`<p>Matched by planner row ID. Blank cells keep your answers, and absent rows stay in the plan. Clear an answer in the row editor. Your baseline stays in place.</p>
      <div class="return-summary">${Object.entries(groups).map(([k,label])=>
        `<button type="button" data-group="${k}" ${result[k].length?'':'disabled'}>${esc(label)}<strong>${qty(result[k].length)}</strong></button>`).join('')}</div>
      <div id="return-rule" class="issues" hidden>Choose which values to replace. Unchecked fields keep their current answers. A row can also have new answers to blank fields.</div>
      <div id="return-list"></div>
      <div class="bar table-end" id="return-pages">
        <span id="return-range"></span><div class="row">
          <button type="button" id="return-prev" aria-label="Previous results">‹</button>
          <button type="button" id="return-next" aria-label="Next results">›</button>
        </div>
      </div>
      <small>New prices are marked manual unless labeled sample. Changing a lookup’s service, region, SKU or unit keeps the price as manual. Confirm it still applies.</small>
      ${result.sampleInputs.size?`<label class="inline issues"><input type="checkbox" id="confirm-samples">I verified the example inputs in ${qty(result.sampleInputs.size)} sample rows. Blank prices remove the sample label on new rows.</label>`:''}
      <div class="preview-box" id="apply-summary" role="status"></div>`,
      'Apply answers',()=>{
        if(!changes()) {modal.close();return;}
        const rows=PlanAnswers.apply(result,selected);
        for(const row of rows) {
          const old=before.get(row.id);
          if(old?.origin) row.origin=old.origin;
          else if(!old) row.origin='Returned row '+result.locations.get(row.id);
        }
        setPlan({...plan,rows},undefined,true);
        toast(`Answers applied · ${qty(rows.length)} rows in plan`);
      },true);
    if($('confirm-samples')) $('confirm-samples').onchange=summary;
    function changes() {return result.updates.length+result.additions.length+selected.size;}
    function summary() {
      const parts=[`${qty(result.updates.length)} updated`,`${qty(result.additions.length)} added`,`${qty(selected.size)} replacements`];
      text('apply-summary',changes()?parts.join(' · '):'No changes selected');
      text('submit',changes()?'Apply answers':'Done');
      $('submit').disabled=!!changes() && !!$('confirm-samples') && !$('confirm-samples').checked;
    }
    const value=v=>v==null||v===''?'Blank':typeof v==='number'?qty(v):esc(v);
    const label=k=>esc(PlanImport.fields[k]||k);
    const groupButtons=document.querySelectorAll('.return-summary button');
    let group=first;
    function render() {
      groupButtons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.group===group)));
      const conflict=group==='conflicts';
      $('return-rule').hidden=!conflict;
      const items=result[group];
      $('return-list').innerHTML=items.slice(offset,offset+size).map((row,i)=>{
        const index=i+offset;
        const name=`<strong>${esc(row.name)}</strong> ${result.sampleInputs.has(row.id)?'<span class="tag sample">Sample inputs</span>':''}<small>${esc(row.id)}</small>`;
        if (conflict) return `<div class="answer-line">${name}<label class="inline">
          <input type="checkbox" data-choice="${index}" ${selected.has(index)?'checked':''}>
          <span>Replace ${label(row.field)} · ${value(row.before)} → <strong>${value(row.after)}</strong>${row.billingConflict?'<small>Billing details differ. Confirm the selected service, region, SKU and unit match this answer.</small>':''}</span></label></div>`;
        const old=before.get(row.id);
        const detail=group==='updates'?
          fields.filter(k=>old[k]!==row[k]).map(k=>`${label(k)} · ${value(old[k])} → ${value(row[k])}`).join('<br>'):
          `${esc(row.service)} · ${esc(row.region)} ${esc(row.sku)}<br>Count ${qty(row.quantity)} · ${qty(row.usage)} ${esc(row.unit)} each · ${qty(row.rate)} USD/unit (${esc(row.source)}) · ${qty(row.included)} included`;
        return `<div class="answer-line">${name}<div>${detail}</div></div>`;
      }).join('');
      $('return-pages').hidden=items.length<=size;
      $('return-prev').disabled=offset===0;
      $('return-next').disabled=offset+size>=items.length;
      text('return-range',`${qty(offset+1)}–${qty(Math.min(offset+size,items.length))} of ${qty(items.length)}`);
      summary();
    }
    groupButtons.forEach(b=>b.onclick=()=>{group=b.dataset.group;offset=0;render();});
    $('return-list').onchange=e=>{
      const index=Number(e.target.dataset.choice);
      if(e.target.checked) selected.add(index);else selected.delete(index);
      summary();
    };
    click('return-prev',()=>{offset-=size;render();});
    click('return-next',()=>{offset+=size;render();});
    render();
    $('dialog-title').scrollIntoView({block:'nearest'});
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
        const rows=project.rows.concat(pending.rows.map((r,i)=>({...r,id:id(),origin:pending.origins[i]})));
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
      const best=bestHeader(records);
      if(PlanAnswers.recognizes(records[best].cells)) {
        try {
          previewAnswers(records[best].cells,records.slice(best+1));
        } catch(e) {
          dialog('Check the returned sheet',`<p>${esc(e.message)}</p><p>Correct the input file and try again. Keep the original column headers and a unique planner row ID on each row. Your plan is unchanged.</p>`);
        }
        return;
      }
      $('reading').hidden=true;
      $('mapped').hidden=false;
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
          const source=book.kind==='xlsx'?'Excel '+sheet.slice(0,40):sheet;
          pending={...parsed,origins:data.map(record=>source+' row '+record.number)};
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
