"""Exercise the public retail metadata without sending any inventory."""

import json


def run_regional_examples(new, upload, download, submit):
    pg = new(390, "#examples")
    assert pg.locator("#catalog-region option").count() == 61
    assert pg.locator("#catalog-items input").count() == 135
    pg.locator("#catalog-items input").first.check()
    pg.select_option("#catalog-region", "westus2")
    assert pg.locator("#catalog-items input:checked").count() == 0
    assert pg.is_disabled("#submit")
    assert pg.evaluate("modal.scrollWidth<=modal.clientWidth")
    # Check every public location, including preview and restricted
    # regions. Never substitute a different SKU or a global price.
    wrong = pg.evaluate("""() => {
      const select=document.getElementById('catalog-region');
      const wrong=[];
      for (const {code} of PlanRegions.entries.filter(r=>r.cloud==='Public')) {
        select.value=code;
        select.dispatchEvent(new Event('change'));
        const expected=Object.values(PlanExamples).filter(r=>
          PlanGuideRegions.kind(r)==='regional' &&
          PlanGuideRegions.status({...r,region:code})==='verified').map(r=>r.service);
        const actual=Array.from(document.querySelectorAll('#catalog-items input'),i=>i.value);
        if(expected.sort().join('|')!==actual.sort().join('|')) wrong.push(code);
      }
      return wrong;
    }""")
    assert not wrong, wrong
    pg.select_option("#catalog-region", "westus2")
    pg.fill("#catalog-search", "Virtual Machines")
    target = pg.locator('#catalog-items input[value="Virtual Machines"]')
    assert target.count() == 1
    target.check()
    assert "westus2" in pg.inner_text("#catalog-items")
    submit(pg)
    assert " | westus2 | Standard_D2s_v5 | hour" in pg.input_value("#pasted")
    pg.click("#example-usage")
    submit(pg)
    row = json.loads(download(pg, "#save"))["project"]["rows"][0]
    assert row["usage"] == 730 and row["region"] == "westus2"
    assert row["source"] == "missing" and row["rate"] is None
    pg.locator('#lines [data-do="edit"]').first.click()
    assert "Matched the retail offer" in pg.inner_text("#location-help")
    pg.fill("#sku", "Not an audited SKU")
    assert "Matched the retail offer" not in pg.inner_text("#location-help")
    pg.click("#cancel")
    pg.click("#set-regions")
    pg.select_option("#region-source", "*")
    pg.fill("#region-target", "eastus")
    assert "1 matched" in pg.inner_text("#region-audit")
    pg.fill("#region-target", "usgovvirginia")
    assert "1 unchecked" in pg.inner_text("#region-audit")
    pg.click("#cancel")
    assert json.loads(download(pg, "#save"))["project"]["rows"] == [row]
    pg.close()
    print(
        "60 regional catalog filters, unpriced drafts, exact SKU matching and region preview passed."
    )
