"""Find a specific Azure OpenAI deployment on a phone without sending a request."""

import json

SKU = "gpt-5.5 2026-04-24 Global Standard (short context)"
UNIT = "million uncached input tokens"


def run_offer_search(new, upload, download, submit):
    pg = new(390)
    source = ["Name,Service,Region,Unit,Quantity,Monthly usage,Usage basis,Price"]
    for i in range(11):
        region = "westus" if i == 9 else "eastus"
        unit = "million output tokens" if i == 10 else UNIT
        price = "0.25" if i == 8 else ""
        source.append(f"Model {i},OpenAI,{region},{unit},1,{i + 1},combined,{price}")
    upload(pg, "deployments.csv", "\n".join(source).encode())
    pg.wait_for_selector("#submit:enabled")
    submit(pg)
    original = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len(original) == 11 and original[8]["rate"] == 0.25
    pg.click("#retail")
    pg.locator("#retail-list [data-choose]").first.click()
    total = pg.locator("#offer-choice option").count() - 1
    assert total > 6
    assert pg.inner_text("#offer-count") == f"{total} of {total} offers"
    pg.uncheck('#offer-rows [data-row="1"]')
    pg.click("#offer-next")
    pg.uncheck('#offer-rows [data-row="6"]')

    # Terms can come from the product, API meter, unit and displayed model.
    pg.fill("#offer-search", "  gPt5   shortco  uncached   GLOBAL  2026-04-24 ")
    assert pg.inner_text("#offer-count") == f"1 of {total} offers"
    assert pg.locator("#offer-choice option").all_inner_texts()[1:] == [SKU]
    assert pg.input_value("#offer-choice") == "" and pg.is_disabled("#submit")
    pg.press("#offer-search", "Enter")
    assert pg.evaluate("document.activeElement.id") == "offer-choice"
    pg.select_option("#offer-choice", SKU)
    assert SKU in pg.inner_text("#offer-preview")
    pg.check("#offer-confirm")
    assert pg.is_enabled("#submit")

    # A broader search retains a visible choice but requires fresh confirmation.
    pg.fill("#offer-search", "gpt-5.5")
    assert pg.input_value("#offer-choice") == SKU
    assert not pg.is_checked("#offer-confirm") and pg.is_disabled("#submit")
    pg.check("#offer-confirm")
    pg.press("#offer-search", "Enter")
    assert pg.is_visible("#offer-choice")
    pg.fill("#offer-search", "no-such-model")
    assert pg.inner_text("#offer-count").startswith(f"0 of {total} offers")
    assert pg.is_disabled("#offer-choice") and pg.input_value("#offer-choice") == ""
    assert pg.inner_text("#offer-detail") == "" and SKU not in pg.inner_text(
        "#offer-preview"
    )
    assert not pg.is_checked("#offer-confirm") and pg.is_disabled("#submit")
    pg.click("#offer-clear")
    assert pg.evaluate("document.activeElement.id") == "offer-search"
    assert pg.input_value("#offer-search") == pg.input_value("#offer-choice") == ""
    assert pg.locator("#offer-choice option").count() == total + 1
    pg.fill("#offer-search", "nano")
    pg.press("#offer-search", "Escape")
    assert pg.input_value("#offer-search") == ""

    # A filter cannot silently select the surviving SKU or change the page.
    pg.fill("#offer-search", "5.5 short global")
    pg.select_option("#offer-choice", SKU)
    pg.check("#offer-confirm")
    pg.fill("#offer-search", "5.5 long global")
    assert pg.locator("#offer-choice option").count() == 2
    assert pg.input_value("#offer-choice") == "" and pg.is_disabled("#submit")
    pg.fill("#offer-search", "5.5 short global")
    pg.select_option("#offer-choice", SKU)
    pg.check("#offer-confirm")
    pg.click("#offer-clear")
    assert pg.input_value("#offer-choice") == SKU
    assert pg.is_disabled("#submit") and not pg.is_checked("#offer-confirm")
    assert not pg.is_checked('#offer-rows [data-row="6"]')
    pg.click("#offer-prev")
    assert not pg.is_checked('#offer-rows [data-row="1"]')
    assert "6 of 8 rows selected" in pg.inner_text("#offer-preview")
    assert pg.evaluate("modal.scrollWidth <= modal.clientWidth")
    pg.check("#offer-confirm")
    submit(pg)
    pg.wait_for_selector("#retail-requests")
    assert json.loads(download(pg, "#retail-requests"))["meters"] == [
        {"service": "OpenAI", "sku": SKU, "region": "eastus", "unit": UNIT}
    ]
    pg.click("#cancel")
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert rows == [
        prior if i in (1, 6, 8, 9, 10) else {**prior, "sku": SKU}
        for i, prior in enumerate(original)
    ]
    pg.close()
    print(
        "Mobile offer search, keyboard controls, confirmation and row exclusions passed."
    )


def run_file_shares(new, upload, download, submit):
    pg = new(390)
    pg.click("#paste")
    sku = "Provisioned v2, SSD LRS (730 h)"
    pg.locator("#pasted").evaluate(
        """(el, value) => {
            const clip = new DataTransfer();
            clip.setData("text/plain",value);
            el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:clip,cancelable:true}));
        }""",
        f"1 Azure Files | eastus | {sku}\n" * 2000,
    )
    pg.click("#extras-summary")
    for i in range(4):
        pg.check(f'input[data-parent="Azure Files"][data-meter="{i}"]')
    assert "10,000" in pg.inner_text("#sheet-size")
    submit(pg)
    pg.wait_for_selector("#lines tr")
    assert pg.inner_text("#count") == "10,000" and pg.inner_text("#monthly") == "—"
    rows = json.loads(download(pg, "#save"))["project"]["rows"]
    assert len({r["id"] for r in rows}) == 10000
    for i in range(0, 10000, 5):
        charges = rows[i:i + 5]
        assert len({r["unit"] for r in charges}) == 5
        assert all(r["sku"] == sku and r["rate"] is None and r["usage"] is None for r in charges)
        assert {r["id"] for r in charges[1:]} == {c["link"] for c in charges[0]["checks"]}
    pg.click("#retail")
    requests = download(pg, "#retail-requests")
    assert len(json.loads(requests)["meters"]) == 5 and rows[0]["id"].encode() not in requests
    pg.close()
    print("2,000 file shares and 8,000 linked charges retained 10,000 IDs and prepared five requests.")
