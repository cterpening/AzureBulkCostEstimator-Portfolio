'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const {presets, calculateFleet, rates: sample} = CostModel;
  const money = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
  const dollars = cents => money.format(Math.floor(cents / 100)).slice(0, -2) + String(cents % 100).padStart(2,'0');
  const qty = n => n.toLocaleString('en-US');
  const unit = value => '$' + value.toFixed(6).replace(/0{1,4}$/, '');
  const fields = [
    ['servers', 'Virtual machines', 'VMs', 1, 100, 10000],
    ['hours', 'Monthly runtime per VM', 'hrs', 0, 744, 744],
    ['disk', 'Disk capacity per VM', 'GB', 0, 2000, 100000],
    ['data', 'Outbound traffic per group', 'GB', 0, 50000, 1000000000]
  ];
  let rows, index, rates = sample, result, bulk = false, verified = false;
  let source = '', pendingSource = '';
  const message = (id, text = '') => {
    $(id).textContent = text;
    $(id).hidden = !text;
  };
  const button = (id, fn) => $(id).addEventListener('click', fn);
  const formatName = key => key[0].toUpperCase() + key.slice(1);
  const rateState = () => verified ? 'User-verified rates' :
    Object.keys(sample).every(k => rates[k] === sample[k]) && !source ?
      'Fictional rates' : 'Check rates · may include samples';

  function renderTable() {
    $('items').hidden = !bulk;
    if (!bulk) return;
    const fragment = document.createDocumentFragment();
    for (const line of result.lines) {
      const tr = document.createElement('tr');
      for (const value of [line.name, qty(line.servers), ...['compute', 'storage', 'transfer', 'total'].map(k => dollars(line[k]))]) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }
      fragment.append(tr);
    }
    $('lines').replaceChildren(fragment);
  }

  function refresh() {
    try {
      result = calculateFleet(rows, rates);
    } catch (error) {
      message('error', error.message);
      $('export').disabled = true;
      document.querySelector('.totals').hidden = true;
      document.querySelector('.charges').hidden = true;
      $('items').hidden = true;
      $('allowance').textContent = 'Estimate unavailable. Check the current inputs.';
      $('marginal').textContent = 'Reduce the workload or check the rates.';
      return;
    }
    document.querySelector('.totals').hidden = false;
    document.querySelector('.charges').hidden = false;
    $('export').disabled = false;
    message('error');
    $('monthly').textContent = dollars(result.total);
    $('monthly').classList.toggle('long', result.total >= 10000000);
    $('annual').textContent = dollars(result.annual);
    $('rate-label').textContent = rateState() + ' · USD';
    $('count').textContent = qty(result.serverCount) + ' VMs · ' + rows.length + (rows.length === 1 ? ' group' : ' groups');
    const keys = ['compute', 'storage', 'transfer'];
    const driver = keys.reduce((a,b) => result[a] >= result[b] ? a : b);
    const ratio = key => result.total ? 100 * result[key] / result.total : 0;
    $('share').textContent = Math.round(ratio(driver)) + '%';
    $('driver').textContent = result.total ? formatName(driver) : 'No charge';
    const ring = document.querySelector('.ring');
    ring.style.setProperty('--compute', ratio('compute') + '%');
    ring.style.setProperty('--both', (ratio('compute') + ratio('storage')) + '%');
    ring.classList.toggle('empty', !result.total);
    for (const key of keys) $(key).textContent = dollars(result[key]);
    $('compute-formula').textContent = qty(result.serverHours) + ' VM-hours × ' + unit(rates.compute);
    $('storage-formula').textContent = qty(result.diskGB) + ' GB-months × ' + unit(rates.storage);
    $('transfer-formula').textContent = qty(result.billedGB) + ' billed GB × ' + unit(rates.transfer);
    $('allowance').textContent = qty(result.dataGB - result.billedGB) + ' of ' + qty(rates.included) + ' included GB used across the fleet.';
    $('shared').textContent = 'The first ' + qty(rates.included) + ' GB of outbound traffic are included across all groups each month. Adding servers leaves the allowance unchanged.';
    const row = rows[index];
    const extra = CostModel.calculate({...row, servers: 1, data: 0}, rates);
    $('marginal').textContent = 'At ' + qty(row.hours) + ' hours and ' + qty(row.disk) +
      ' GB of disk, one additional VM would cost about ' + dollars(extra.compute) + ' for compute and ' +
      dollars(extra.storage) + ' for storage each month, assuming the same total traffic.';
    document.querySelectorAll('[data-preset]').forEach(el => {
      el.setAttribute('aria-pressed', String(!bulk && fields.every(([k]) => row[k] === presets[el.dataset.preset][k])));
    });
    renderTable();
  }

  function sync() {
    const row = rows[index];
    for (const [key,,,min,normal] of fields) {
      const slider = $('slider-' + key);
      const value = row[key];
      slider.max = Math.max(normal, value);
      slider.value = value;
      slider.style.setProperty('--fill', (100 * (value - min) / (Number(slider.max) - min)) + '%');
      $(key).value = value;
    }
    $('groups').hidden = !bulk;
    $('presets').hidden = bulk;
    $('remove').disabled = rows.length === 1;
    $('add').disabled = rows.length >= 500;
    if (bulk) {
      $('group').replaceChildren(...rows.map((r, i) => new Option(r.name, i)));
      $('group').value = index;
    }
    refresh();
  }

  for (const [key, title, suffix, min, normal, max] of fields) {
    const box = document.createElement('div');
    box.className = 'field';
    const label = document.createElement('label');
    label.htmlFor = key;
    label.textContent = title;
    const wrap = document.createElement('span');
    wrap.className = 'number';
    const number = document.createElement('input');
    Object.assign(number, {type:'number', min, max, step:1, id:key, required:true});
    wrap.append(number, suffix);
    const slider = document.createElement('input');
    Object.assign(slider, {type:'range', min, max:normal, step:1, id:'slider-' + key});
    slider.setAttribute('aria-label', title + ' slider');
    box.append(label, wrap, slider);
    $('inputs').append(box);
    slider.oninput = () => {
      const n = slider.valueAsNumber;
      rows[index][key] = n;
      number.value = n;
      slider.style.setProperty('--fill', (100 * (n - min) / (Number(slider.max) - min)) + '%');
      refresh();
    };
    number.oninput = () => {
      if (!number.validity.valid) {
        message('error', title + ' requires a whole number from ' + qty(min) + ' to ' + qty(max) + '. Showing the last valid estimate.');
        $('export').disabled = true;
        return;
      }
      rows[index][key] = number.valueAsNumber;
      slider.max = Math.max(normal, number.valueAsNumber);
      slider.value = number.value;
      slider.style.setProperty('--fill', (100 * (number.valueAsNumber - min) / (Number(slider.max) - min)) + '%');
      refresh();
    };
    number.onblur = () => {
      if (!number.validity.valid) {
        number.value = rows[index][key];
        refresh();
        message('error', 'Invalid entry reverted. Enter a whole number from ' + qty(min) + ' to ' + qty(max) + '.');
      }
    };
  }

  function loadPreset(key) {
    bulk = false;
    index = 0;
    rows = [{name:formatName(key), ...presets[key]}];
    sync();
  }
  document.querySelectorAll('[data-preset]').forEach(el => el.onclick = () => loadPreset(el.dataset.preset));
  $('group').onchange = () => { index = Number($('group').value); sync(); };
  button('add', () => {
    let n = rows.length + 1;
    const used = new Set(rows.map(row => row.name.toLowerCase()));
    while (used.has('group ' + n)) n++;
    rows.push({name:'Group ' + n, servers:1, hours:0, disk:0, data:0});
    index = rows.length - 1;
    bulk = true;
    sync();
    $('servers').focus();
  });
  button('remove', () => {
    if (rows.length < 2) return;
    rows.splice(index, 1);
    index = Math.min(index, rows.length - 1);
    sync();
  });
  button('reset', () => bulk ? $('reset-dialog').showModal() : loadPreset('production'));
  button('reset-all', () => { loadPreset('production'); $('reset-dialog').close(); });
  document.querySelectorAll('[data-close]').forEach(el => el.onclick = () => el.closest('dialog').close());

  function download(filename, data) {
    const url = URL.createObjectURL(new Blob([data], {type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  document.querySelectorAll('.template').forEach(el => el.onclick = () => download('fleet-template.csv', FleetCSV.template()));
  button('export', () => {
    try {
      const file = verified ? 'fleet-estimate.csv' : 'fleet-estimate-check-rates.csv';
      download(file, FleetCSV.exportReport(result, rates, rateState(), source));
    } catch (e) { message('error', e.message); }
  });
  button('import', () => {
    $('inventory').value = '';
    message('import-error');
    $('upload').showModal();
  });
  button('load', async () => {
    try {
      const file = $('inventory').files[0];
      if (!file || file.size > 1024 * 1024) throw Error('Choose a CSV up to 1 MB.');
      const imported = FleetCSV.parse(new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()));
      calculateFleet(imported, rates);
      if (!$('upload').open || file !== $('inventory').files[0]) return;
      rows = imported;
      bulk = true;
      index = 0;
      sync();
      $('upload').close();
    } catch (e) { message('import-error', e.message); }
  });

  const note = 'Optional · Use compute.json from the local setup script.';
  function showRates(values, description, confirmed) {
    for (const k of Object.keys(sample)) $('rate-' + k).value = values[k];
    $('checked').checked = confirmed;
    pendingSource = description;
    $('vm-note').textContent = description || note;
    $('price-file').value = '';
    message('price-error');
  }
  button('edit', () => { showRates(rates, source, verified); $('pricing').showModal(); });
  button('sample', () => showRates(sample, '', false));
  button('choose', () => { $('price-file').value = ''; $('price-file').click(); });
  $('price-file').onchange = async () => {
    try {
      const file = $('price-file').files[0];
      if (!file || file.size > 4096) throw Error('Choose a small compute.json from the setup script.');
      const entry = JSON.parse(await file.text());
      if (!$('pricing').open || file !== $('price-file').files[0]) return;
      if (entry?.schema !== 1 || Object.keys(entry).length !== 6 || entry.currency !== 'USD' ||
          typeof entry.compute !== 'number' || typeof entry.sku !== 'string' || typeof entry.region !== 'string' ||
          typeof entry.fetchedAt !== 'string' ||
          !Number.isFinite(entry.compute) || entry.compute <= 0 || entry.compute > 1000 ||
          !/^[a-z0-9]{2,48}$/.test(entry.region || '') || !/^Standard_[A-Za-z0-9_-]{1,72}$/.test(entry.sku || '') ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(entry.fetchedAt || '')) {
        throw Error('Invalid price file. Run the local setup script again.');
      }
      PlanRegions.requireCommercial(entry.region);
      const age = Date.now() - Date.parse(entry.fetchedAt);
      if (!(age >= 0 && age < 86400000)) throw Error('Price outside the 24-hour window. Run setup with --refresh.');
      calculateFleet(rows, {...rates,compute:entry.compute});
      $('rate-compute').value = entry.compute;
      $('checked').checked = false;
      pendingSource = entry.region + ' · ' + entry.sku + ' · Linux · ' + entry.fetchedAt + '. Confirm the remaining rates.';
      $('vm-note').textContent = pendingSource;
      message('price-error');
    } catch (e) { message('price-error', e.message); }
  };
  for (const k of Object.keys(sample)) $('rate-' + k).oninput = () => {
    $('checked').checked = false;
    if (k === 'compute') { pendingSource = ''; $('vm-note').textContent = note; }
  };
  $('rate-form').onsubmit = event => {
    event.preventDefault();
    const next = Object.fromEntries(Object.keys(sample).map(k => [k, $('rate-' + k).valueAsNumber]));
    try {
      calculateFleet(rows, next);
      rates = next;
      source = pendingSource;
      verified = $('checked').checked;
      refresh();
      $('pricing').close();
    } catch (e) { message('price-error', e.message); }
  };
  loadPreset('production');
})();
