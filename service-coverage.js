'use strict';

const fs=require('node:fs');
const path=require('node:path');

const render=()=>{
  const {profiles, categories, search}=require('./docs/plan-services.js');
  const {typeCount}=require('./docs/plan-sheet.js');
  const components=require('./docs/plan-components.js');
  const countChecks=globalThis.PlanCountChecks;
  const ratePaths=new Map([
    ['Virtual Machines','Hourly Linux retail lookup or quote']
  ]);
  const md=value=>value.replaceAll('|','\\|').replaceAll('\n',' ');
  const total=Object.keys(profiles).length;
  const lines=[
    '# Service coverage',
    '',
    'The goal is to take **any Azure service** from a pasted list to an editable, verified estimate for one resource or up to 10,000 rows.',
    '',
    '## Input coverage',
    '',
    `[Paste a list](https://cterpening.github.io/AzureBulkCostEstimator-Portfolio/#sheet) accepts new names and explicit billing units. Search covers ${typeCount.toLocaleString('en-US')} distinct Azure resource types in the [pinned name index](docs/NOTICE.txt). The index supplies possible services. It cannot tell whether a resource incurs a bill or which offer applies.`,
    '',
    `There are **${total} starting meters** with guidance, plus ${Object.values(components).flat().length} optional charges across ${Object.keys(components).length} guides. For ${Object.keys(countChecks).length} guides, resource counts need review before use as billing quantities. The original count stays in the workbook. Other products need a confirmed meter and quote. Full automatic pricing remains open.`,
    '',
    '## What the checks establish',
    '',
    `- The [calculation and CSV tests](catalog-costs.test.js) cover all ${total} starting meters with fictional rates, incomplete inputs, saved plans and reordered returns.`,
    `- The [browser workbook check](check_catalog.py) covers all ${total} starting meters in one editable Excel file. [Additional browser tests](check_browser.py) exercise 10,000 rows.`,
    '- [List checks](plan-sheet.test.js) cover the full name index, unlisted products, every related charge, capacity checks and incomplete imports. The [mobile browser check](check_sheet.py) prices a mixed seven-row workbook and returns it twice to both a blank and an existing plan.',
    '- **Quote** means a user supplies the unit price. **Retail lookup** means the estimator can select a matching Microsoft retail rate within the stated scope. These labels describe implemented paths. A quote entry does not establish that Microsoft has no public rate.',
    '- The last column lists checks still left to the user. A priced row covers its own meter. It cannot establish that a deployment includes all required charges.',
    '',
    '## When a service is ready',
    '',
    '1. Confirm billing units, related charges and shared allowances for the supported scenario using current Microsoft guidance. Show limitations in the editor.',
    '2. Verify a retail match when available or document why an authorized quote is needed. Preserve price context and flag stale, ambiguous or missing answers before presenting a final estimate.',
    '3. Test a worked estimate with independent expected amounts. Repeat the import after editing and reordering. Check row identity, dates, units, sources, blanks and zeros.',
    '4. Pass the browser workflow on the deployed site and record the supported scenario and remaining exceptions here.',
    '',
    '## Guide inventory',
    '',
    'Each service name links to its Microsoft reference. Regenerate this file with `node service-coverage.js` after changing a guide or pricing path.',
    ''
  ];
  for(const category of categories) {
    const names=search('',category);
    lines.push(`### ${category} (${names.length})`,'',
      '| Guide | Starting meter | Unit | Price input | Optional charges | What still needs review |',
      '| --- | --- | --- | --- | --- | --- |');
    for(const name of names) {
      const {url,sku,unit,check}=profiles[name];
      const extras=(components[name]||[]).map(m=>md(m.label)+' ('+md(m.unit)+')').join(', ')||'Enter separately';
      const notes=[countChecks[name],check].filter(Boolean).join(' ');
      lines.push(`| [${md(name)}](${url}) | ${md(sku)} | ${md(unit)} | ${ratePaths.get(name)||'Quote'} | ${extras} | ${md(notes)} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
};

if(require.main===module) fs.writeFileSync(path.join(__dirname,'SERVICE-COVERAGE.md'),render());
module.exports=render;
