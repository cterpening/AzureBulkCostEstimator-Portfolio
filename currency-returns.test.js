"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const importer = require("./docs/plan-import.js");
const files = require("./docs/plan-files.js");
const answers = require("./docs/plan-answers.js");

const row = {
  id:"source", name:"Web", service:"Virtual Machines", sku:"Standard_D2s_v5",
  unit:"hour", region:"eastus", quantity:1, usage:100, included:0, rate:0.25, source:"manual"
};
const lookup = {
  ...row, id:"looked-up", source:"lookup", checkedAt:"2026-01-01T00:00:00Z",
  matchedMeter:"00000000-0000-4000-8000-000000000001"
};
const inventory = (item, prices=true) => files.inventory({name:"Checks", budget:null, rows:[item]}, prices, true);

test("mapped imports and sorted input returns check all currency declarations, including blanks and zero rates", () => {
  for (const column of ["Currency","currency_code","Billing currency code","PricingCurrency",
    "Price currency code","Rate currency","RateCurrencyCode","Unit Price Currency","Quote Currency Code"]) {
    const head = ["Service","Quantity","Usage each","USD per unit","Currency",column];
    const bad = [{number:18, cells:["VM","1","100","0","USD","EUR"]}];
    const mapped = importer.convert(bad, importer.guess(head));
    assert.equal(mapped.rows[0].rate, null);
    assert.equal(mapped.rows[0].previousRate, undefined);
    assert.match(mapped.issues[0].message, /USD/);

    const {headers, records:[values]} = inventory({...row,rate:0});
    const names = [column, ...headers.slice().reverse(), "Currency"];
    const cells = [" usd ", ...values.reverse(), "USD"];
    assert.equal(answers.review([],names,[{number:18,cells}]).additions[0].rate,0);
    for (const code of ["EUR","",null,"#ERROR","$","US dollars"]) {
      cells[0] = code;
      assert.throws(() => answers.review([],names,[{number:18,cells}]), /Row 18.*USD.*currency/);
    }
  }
});

test("reject a conflicting currency before matching, replacing or holding a lookup", () => {
  const {headers, records:[values]} = inventory(lookup);
  const names = headers.concat("Currency");
  for (const source of ["lookup","manual",""]) {
    values[headers.indexOf("Rate source")] = source;
    const [header,...records] = importer.csv(files.csvTable(names,[values.concat("GBP")]));
    for (const current of [[], [lookup]]) {
      assert.throws(() => answers.review(current,header.cells,records), /Row 2.*USD.*currency/);
    }
  }
  const usd = [{number:2,cells:values.concat("USD")}];
  assert.equal(answers.review([lookup],names,usd).unchanged.length,1);
  const detached = answers.review([],names,usd).additions[0];
  assert.equal(detached.rate,null);
  assert.equal(detached.previousRate.matchedMeter,lookup.matchedMeter);
});

test("a price-free return can update usage without asserting a currency for the retained rate", () => {
  const {headers, records:[values]} = inventory(row,false);
  values[headers.indexOf("Monthly usage")] = 12;
  const result = answers.review([row],headers.concat("Billing Currency"),[{number:4,cells:values.concat("")}]);
  assert.deepEqual(result.conflicts.map(c=>c.field),["usage"]);
  assert.deepEqual(answers.apply(result,[0]),[{...row,usage:12}]);
});

test("browser ID returns reject the whole batch if only the last row has conflicting tier currency", () => {
  const context = vm.createContext({TextEncoder});
  for (const file of ["plan-model","plan-regions","catalog-compute","catalog-data","catalog-network",
    "catalog-apps","plan-services","plan-import","plan-focus","plan-answers"]) {
    vm.runInContext(fs.readFileSync(require.resolve("./docs/" + file + ".js"),"utf8"),context);
  }
  const {headers, records:[values]} = inventory({...row,scope:"Monthly",rate:0,bands:"10=0.2"});
  const id = headers.indexOf("Planner row ID");
  const records = Array.from({length:10000},(_,i) => {
    const cells = values.concat("USD");
    cells[id] = "id-" + i;
    return {number:i+6,cells};
  });
  records.at(-1).cells[headers.length] = "CAD";
  const current = [];
  assert.throws(() => context.PlanAnswers.review(current,headers.concat("Currency"),records),
    /Row 10005.*USD.*currency/);
  assert.deepEqual(current,[]);
});
