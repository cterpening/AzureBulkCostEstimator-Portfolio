const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync, readdirSync} = require('node:fs');
const {calculateFleet, rates} = require('./docs/model.js');
const {parse, template, exportReport} = require('./docs/csv.js');

test('the published coverage list matches the guides and their starting units', () => {
  const render=require('./service-coverage.js');
  const coverage=readFileSync('SERVICE-COVERAGE.md','utf8').replaceAll('\r\n','\n');
  assert.equal(coverage,render(),'Run node service-coverage.js to refresh the guide inventory.');
});

test('the related-charge table counts checklist entries and resolves the billed service', () => {
  const table=require('./service-coverage.js')().split('## Related charges without a matching retail unit')[1]
    .split('## What the checks establish')[0];
  const entries=new Map();
  let total=0;
  for (const [,name,count,items] of table.matchAll(/^\| \[([^\]]+)\]\([^)]+\) \| (\d+) \| (.*) \|$/gm)) {
    assert.ok(!entries.has(name));
    assert.equal(items.split('<br>').length,Number(count),name);
    entries.set(name,items);
    total+=Number(count);
  }
  assert.ok(entries.size>0);
  assert.ok(table.includes(total+' entries across '+entries.size+' guides'));
  assert.match(entries.get('Microsoft Fabric'),/Power BI Pro · Power BI Pro licenses/);
  assert.match(entries.get('Azure Local'),/Windows Server guest subscription/);
  for(const name of ['API Management','Automation','Confidential Ledger','DNS Security Policy','Microsoft Sentinel','Virtual Desktop',
      'Logic Apps','Azure Migrate','Site Recovery','Entra Domain Services','AI Content Understanding','Bandwidth']) {
    assert.ok(!entries.has(name),name);
  }
  assert.ok(!entries.has('Communication Services'));
});

test('the import template reconciles all three groups to the report', () => {
  const result = calculateFleet(parse(template()), rates);
  assert.equal(result.total, 211364);
  assert.equal(result.annual, 2536368);
  assert.equal(result.billedGB, 1030);
  const report = exportReport(result, rates, 'Fictional rates');
  assert.match(report, /2113\.64,25363\.68,Fictional rates,/);
});

test('the website contains just the reviewed static files', () => {
  const expected = [
    '.nojekyll','NOTICE.txt','app.js','azure-names.js','billing-ui.js','catalog-apps.js','catalog-compute.js','catalog-data.js','catalog-network.js',
    'charges-apps.js','charges-data.js','charges-network.js','csv.js','fleet.html','fleet.svg','grid.css','guide-regions.js','index.html','model.js',
    'plan-answers.js','plan-components.js','plan-entry.js','plan-examples.js','plan-files.js','plan-focus.js','plan-grid.js','plan-guide.js','plan-import.js','plan-loader.js',
    'plan-model.js','plan-regions.js','plan-retail.js','plan-review.js','plan-services.js','plan-sheet.js','plan-workbook.js','planner.css','planner.js',
    'read-xlsx.js','region-ui.js','retail-allowances.js','retail-analytics.js','retail-apps.js','retail-bands.js','retail-clusters.js',
    'retail-compute.js','retail-connectivity.js','retail-data.js','retail-databases.js','retail-edge.js','retail-extras.js',
    'retail-infrastructure.js','retail-integration.js','retail-intelligence.js','retail-network.js','retail-operations.js',
    'retail-platform.js','retail-specialty.js','retail-ui.js','review-ui.js','service-picker.js','styles.css'
  ];
  assert.deepEqual(readdirSync('docs').sort(), expected);
  for (const page of ['index.html','fleet.html']) {
    const html = readFileSync('docs/'+page,'utf8');
    const assets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]);
    for (const asset of assets) {
      if (!/^(?:https:\/\/|data:|#)/.test(asset)) assert.ok(expected.includes(asset), asset);
    }
    assert.match(html, /connect-src 'none'/);
  }
});

test('local data is ignored and absent from the Git index', t => {
  const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
  if (!require('node:fs').existsSync('.git')) return t.skip('Downloaded source archive');
  const local = ['.price-cache/compute.json','fleet.csv','prices.xlsx','report.json','.env'];
  assert.deepEqual(git('check-ignore','--no-index',...local).split('\n'),local);
  const tracked = git('ls-files','-z').split('\0').filter(Boolean);
  for (const name of tracked) {
    assert.doesNotMatch(name, /(^|\/)(?:\.price-cache|input|output|\.env[^/]*)(\/|$)|\.(?:jsonl?|xlsx?|xlsm|csv|tsv|sqlite\d*|zip|xz|pem|key|db|log)$/i);
  }
});
