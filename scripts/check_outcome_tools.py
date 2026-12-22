"""Use invented records with the network blocked in both owner downloads."""

from __future__ import annotations

import argparse
import json
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from verification.benchmark import AXE
from verification.browser import launch
from verification.outcome_tools import TOOLS, generate, outcome_tool


def saved(page, button):
    with page.expect_download() as d:
        page.locator(button).click()
    return d.value.path().read_bytes()


def file(page, selector, data):
    page.locator(selector).set_input_files(
        {"name": "confidential.json", "mimeType": "application/json", "buffer": data}
    )


def desk(page, inspect):
    page.locator("#create-plan summary").click()
    kinds = page.locator("#task-kind option").evaluate_all("os=>os.map(o=>o.value)")
    assert len(kinds) == 12
    for i, kind in enumerate(kinds):
        page.locator("#task-kind").select_option(kind)
        page.locator("#plan-fields input").evaluate_all(
            """(fields,i)=>{
          fields.forEach((f,n)=>f.value=String(n+1));
          document.getElementById("job-number").value=String(i+1)
        }""",
            i,
        )
        if i == 0:
            page.locator("#person-0").fill("4")
            page.locator("#add-plan").click()
            expect(page.locator("#plan-error")).to_contain_text("separate observer")
            page.locator("#person-0").fill("99")
        page.locator("#add-plan").click()
        expect(page.locator("#plan-total")).to_contain_text(str(i + 1) + " of 200")
    page.locator("#duration").fill("60")
    page.locator("#fresh").fill("61")
    page.locator("#save-plan").click()
    expect(page.locator("#plan-error")).to_contain_text("time allowed")
    page.locator("#fresh").fill("15")
    proposal = json.loads(saved(page, "#save-plan"))
    assert proposal["scope"] == "private-test" and len(proposal["plans"]) == 12
    assert all(row["until"] - row["from"] == 3600 for row in proposal["plans"])
    assert "readings" not in proposal and "events" not in str(proposal)
    page.locator("#pending-list button").first.click()
    expect(page.locator("#plan-total")).to_contain_text("11 of 200")
    page.locator("#task-kind").select_option("agent")
    page.locator("#plan-fields input").evaluate_all(
        """fields => fields.forEach((field, i) => field.value = String(i + 55))"""
    )
    page.locator("#add-plan").click()
    expect(page.locator("#agent-budget")).to_be_visible()
    page.locator("#save-plan").click()
    expect(page.locator("#plan-error")).not_to_be_empty()
    page.locator("#agent-budget").fill("800")
    combined = json.loads(saved(page, "#save-plan"))
    assert combined["format"] == "ln-outcomes/2" and combined["agentBudget"] == 800
    page.locator("#pending-list button").first.click()
    expect(page.locator("#agent-budget")).to_have_value("")
    inspect("agreed-plan")
    page.locator("#clear-plan").click()
    page.locator("#create-plan summary").click()
    page.locator("[data-example=problem]").click()
    expect(page.locator("#counts")).to_contain_text("12 stopped")
    inspect("problems")
    page.locator("#next-item").click()
    expect(page.locator("#topic")).to_be_focused()
    page.locator("#jump").select_option("2")
    expect(page.locator("#topic")).to_contain_text("Spending limit")
    assert b"Practice only" in saved(page, "#export-note")
    page.locator("[data-example=partial]").click()
    expect(page.locator("#counts")).to_contain_text("12 unclear")
    page.locator("[data-example=later]").click()
    expect(page.locator("#counts")).to_contain_text("12 reopened")
    page.locator("[data-example=clean]").click()
    plan = saved(page, "#example-plan")
    log = saved(page, "#example-log")
    assert json.loads(plan)["scope"] == "example"
    assert json.loads(log)["scope"] == "example"
    page.locator("#private-files summary").click()
    page.locator("#clear").click()
    expect(page.locator("#result")).to_be_hidden()
    file(page, "#plan", plan)
    expect(page.locator("#compare")).to_be_disabled()
    file(page, "#log", log)
    page.locator("#compare").click()
    expect(page.locator("#counts")).to_contain_text("12 ready for human review")
    report = saved(page, "#export-check")
    assert json.loads(report)["tally"] == {
        "review": 12,
        "unknown": 0,
        "stop": 0,
        "reopened": 0,
    }
    assert all(
        value not in report
        for value in [b"JOB-", b"AUDIT-", b"ADDRESS-", b"confidential"]
    )
    page.get_by_text("Recheck a saved report", exact=True).click()
    file(page, "#receipt", report)
    expect(page.locator("#receipt-check")).to_contain_text("Matches these inputs")
    modified = json.loads(report)
    modified["rows"][0]["title"] = "Wrong"
    file(page, "#receipt", json.dumps(modified).encode())
    expect(page.locator("#receipt-check")).to_contain_text("inputs differ")
    inspect("matched")
    combined_costs(page, inspect, plan, log)
    file(page, "#log", b'{"scope":"hidden","scope":"example"}')
    expect(page.locator("#result")).to_be_hidden()
    page.locator("#compare").click()
    expect(page.locator("#problem")).to_contain_text("Hold")
    expect(page.locator("#export-check")).not_to_be_visible()
    expect(page.locator("body")).not_to_contain_text("confidential")
    # An independent, short-lived input expires on the open page.
    p = json.loads(plan)
    r = json.loads(log)
    p["plans"] = p["plans"][:1]
    r["readings"] = r["readings"][:1]
    for v in [p, r, p["plans"][0], r["readings"][0]]:
        v["scope"] = "private-test"
    p["plans"][0]["until"] = page.evaluate("Math.floor(Date.now()/1000)+3")
    file(page, "#plan", json.dumps(p).encode())
    file(page, "#log", json.dumps(r).encode())
    page.locator("#compare").click()
    expect(page.locator("#counts")).to_contain_text("1 ready for human review")
    expect(page.locator("#topic")).to_contain_text("Outside the time", timeout=5500)
    expect(page.locator("#counts")).to_contain_text("0 ready for human review")
    page.locator("#clear").click()
    # Only the OS file picker and its wait are simulated. The actual loader,
    # parser, file handling, timers and decisions run in the browser.
    page.evaluate(
        """log => {
      window.futureReads=JSON.parse(log);
      window.openCount=0;
      window.showOpenFilePicker = async options => {
        if (options.multiple !== false) throw Error();
        return [{getFile:async()=> {
          window.openCount++;
          return new File([JSON.stringify(window.futureReads)],"readings.json");
        }}];
      };
      document.getElementById("watch-panel").hidden=false;
      const delay=window.setTimeout.bind(window);
      window.setTimeout=(fn,ms,...args)=>delay(fn,ms===15000?150:ms,...args);
    }""",
        log.decode(),
    )
    file(page, "#plan", plan)
    page.locator("#watch").click()
    expect(page.locator("#counts")).to_contain_text("12 ready for human review")
    page.evaluate("""() => {
      const old=window.futureReads.readings[0];
      const extra={...old.events.at(-1), record:"DUP-1"};
      window.futureReads.readings.push({...old,at:old.at+1,events:[...old.events,extra]});
    }""")
    expect(page.locator("#counts")).to_contain_text("1 reopened")
    page.evaluate("window.futureReads.readings.pop()")
    expect(page.locator("#problem")).to_contain_text("Monitoring stopped")
    expect(page.locator("#result")).to_be_hidden()
    file(page, "#plan", plan)
    page.locator("#watch").click()
    expect(page.locator("#counts")).to_contain_text("12 ready for human review")
    page.locator("#stop-watch").click()
    expect(page.locator("#watch-state")).to_be_hidden()
    expect(page.locator("#result")).to_be_hidden()
    before = page.evaluate("window.openCount")
    file(page, "#plan", b'{"format":"unrecognized"}')
    page.locator("#watch").click()
    expect(page.locator("#problem")).to_contain_text("No file is being watched")
    assert page.evaluate("window.openCount") == before
    return {**proposal, "plans": proposal["plans"][:1]}


def combined_costs(page, inspect, plan, log):
    """A hold must survive task filtering, a handover and new evidence."""
    p = json.loads(plan)
    r = json.loads(log)
    agent = next(v for v in p["plans"] if v["kind"] == "agent")
    observed = next(v for v in r["readings"] if v["id"] == agent["id"])
    p.update(format="ln-outcomes/2", agentBudget=800)
    p["plans"].append(dict(agent, id="JOB-990", subject="ITEM-991"))
    fresh = json.loads(json.dumps(observed))
    fresh.update(id="JOB-990")
    for i, event in enumerate(fresh["events"]):
        event.update(record=f"MORE-{100+i}", subject="ITEM-991")
    r["readings"].append(fresh)
    def compare():
        file(page, "#plan", json.dumps(p).encode())
        file(page, "#log", json.dumps(r).encode())
        page.locator("#compare").click()
        expect(page.locator("#result")).to_be_visible()
    compare()
    expect(page.locator("#overall")).to_have_text("Hold the group")
    expect(page.locator("#spend")).to_contain_text("$2.00 above")
    page.locator("#show-blockers").click()
    expect(page.locator("#jump option")).to_have_count(2)
    page.locator("#proof summary").click()
    expect(page.locator("#differences")).to_contain_text("$5.00")
    handover = saved(page, "#export-brief")
    assert handover.count(b"Plan ") == 13 and b"Hold the group" in handover
    assert all(word not in handover for word in [b"$", b"ITEM-", b"MORE-", b"JOB-"])
    inspect("combined-costs")
    p["agentBudget"] = 1000
    compare()
    expect(page.locator("#overall")).to_have_text("Ready for independent review")
    receipt = saved(page, "#export-check")
    late = json.loads(json.dumps(fresh))
    late["at"] += 1
    late["events"].append(dict(late["events"][-1], record="LATE-77"))
    r["readings"].append(late)
    compare()
    expect(page.locator("#counts")).to_contain_text("1 reopened")
    expect(page.locator("#spend")).to_contain_text("Total cost unknown")
    file(page, "#receipt", receipt)
    expect(page.locator("#receipt-check")).to_contain_text("Added readings · 1")
    expect(page.locator("#receipt-check")).to_contain_text("No longer ready · 13,")
    file(page, "#baseline", receipt)
    page.locator("#compare").click()
    expect(page.locator("#basis")).to_contain_text("earlier readings match")
    expect(page.locator("#overall")).to_have_text("Hold the group")
    p["agentBudget"] = 1250
    file(page, "#plan", json.dumps(p).encode())
    page.locator("#compare").click()
    expect(page.locator("#problem")).to_contain_text("original copy could not be matched")
    expect(page.locator("#result")).to_be_hidden()
    file(page, "#baseline", json.dumps(p).encode())
    compare()
    expect(page.locator("#basis")).to_contain_text("whole plan matches")
    file(page, "#receipt", receipt)
    expect(page.locator("#receipt-check")).to_contain_text("inputs differ")
    page.locator("#clear").click()
    expect(page.locator("#baseline")).to_have_value("")
    file(page, "#plan", plan)


def observer(page, inspect):
    page.locator("#kind").select_option("signup")
    for key, n in (("job", 1), ("version", 2), ("observer", 4)):
        page.locator("#" + key).fill(str(n))
    page.locator("#start").click()
    expect(page.locator("#save")).to_be_disabled()
    expect(page.locator("#previous")).not_to_be_visible()
    assert not page.locator("#plan").count()
    for i, (step, who, to) in enumerate(
        [("enter", 99, 7), ("reply", 8, 7), ("save", 9, 10)]
    ):
        page.locator("#step").select_option(step)
        for key, n in (
            ("record-id", i + 80),
            ("subject", 3),
            ("actor", who),
            ("target", to),
        ):
            page.locator("#" + key).fill(str(n))
        if step == "reply":
            page.locator("#pass").select_option("yes")
        else:
            page.locator("#value").fill("5")
        page.locator("#result").select_option("done")
        page.locator("#now").click()
        if i == 0:
            page.locator("#actor").fill("4")
            page.locator("#append").click()
            expect(page.locator("#entry-error")).to_contain_text("separate observer")
            page.locator("#actor").fill(str(who))
        page.locator("#append").click()
        expect(page.locator("#events li")).to_have_count(i + 1)
    inspect("recorded")
    page.locator("#complete").check()
    page.locator("#finish").click()
    original = saved(page, "#save")
    page.once("dialog", lambda d: d.accept())
    page.locator("#reset-log").click()
    page.locator("#resume summary").click()
    file(page, "#previous", b'{"scope":"example"}')
    expect(page.locator("#start-error")).to_contain_text("No reading was loaded")
    file(page, "#previous", original)
    expect(page.locator("#count-readings")).to_contain_text("1 saved")
    for key, n in (("job", 1), ("observer", 4)):
        page.locator("#" + key).fill(str(n))
    page.locator("#kind").select_option("signup")
    page.locator("#version").fill("7")
    page.locator("#start").click()
    expect(page.locator("#start-error")).to_contain_text("new job")
    page.locator("#version").fill("2")
    page.locator("#start").click()
    expect(page.locator("#undo")).to_be_disabled()
    expect(page.locator("#events li")).to_have_count(3)
    inspect("prior-reading")
    return original


def monthly(page, inspect):
    assert page.locator("#service option").count() == 7
    for key in (
        "monitoring",
        "collection",
        "reports",
        "agency",
        "software",
        "company",
        "release",
    ):
        page.locator("#service").select_option(key)
        expect(page.locator("#forecast")).to_contain_text("After delivery")
    expect(page.locator("#forecast")).to_contain_text("$2,900.00")
    expect(page.locator("#forecast")).to_contain_text("$440.00")
    page.locator("#hours").fill("1")
    expect(page.locator("#decision")).to_contain_text("insufficient")
    page.locator("#fee").fill("45.002")
    expect(page.locator("#save-forecast")).to_be_disabled()
    page.locator("#reset-assumptions").click()
    assert b"Estimates only" in saved(page, "#save-forecast")
    inspect("planner")
    page.locator('[data-view="review"]').click()
    page.locator("#try-results").click()
    page.locator("#complete").check()
    page.locator("#run-report").click()
    expect(page.locator("#finding")).to_contain_text("Stop")
    expect(page.locator("#returns")).to_contain_text("50.0%")
    expect(page.locator("#result-scope")).to_contain_text("Invented")
    inspect("monthly-result")
    report = saved(page, "#save-results")
    r = json.loads(report)
    assert r["wrong"] == 1 and r["repeated"] == 1 and r["intercepted"] == 2
    assert r["minutesSaved"] == 120 and r["receipts"] == 45000
    assert b"A-1" not in report and r["scope"] == "practice"
    original = saved(page, "#save-book")
    page.locator("#account-list button").first.click()
    expect(page.locator("#monthly-result")).to_be_hidden()
    page.locator("#field-account").fill("2")
    page.locator("#keep-row").click()
    expect(page.locator("#edit-alert")).to_contain_text("unique")
    page.locator("#field-account").fill("1")
    page.locator("#field-minutes").fill("0")
    page.locator("#keep-row").click()
    expect(page.locator("#edit-alert")).to_contain_text("Check")
    page.locator("#field-minutes").fill("133")
    inspect("editing")
    page.locator("#keep-row").click()
    expect(page.locator("#complete")).not_to_be_checked()
    expect(page.locator("#run-report")).to_be_disabled()
    revised = json.loads(saved(page, "#save-book"))
    assert revised["previous"][0]["minutes"] == 133 and not revised["complete"]
    file(page, "#review-file", original)
    expect(page.locator("#scope")).to_contain_text("Invented")
    expect(page.locator("#complete")).not_to_be_checked()
    page.locator("#start-blank").click()
    page.locator("#complete").check()
    page.locator("#run-report").click()
    expect(page.locator("#finding")).to_contain_text("no comparable cases")
    expect(page.locator("#returns")).to_contain_text("No baseline")
    page.locator("#add-current").click()
    page.locator("#cancel-row").click()
    file(page, "#review-file", b'{"account":"<span>hidden text</span>"}')
    expect(page.locator("#review-error")).to_contain_text("Cannot read")
    expect(page.locator("#monthly-result")).to_be_hidden()
    expect(page.locator("body")).not_to_contain_text("hidden text")


def check(images=None, engine="chromium"):
    generate(check=True)
    errors = []
    views = 0
    if images:
        images.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp, sync_playwright() as api:
        browser = launch(api) if engine == "chromium" else getattr(api, engine).launch()
        for key in TOOLS:
            path = Path(temp) / (key + ".html")
            path.write_text(outcome_tool(key, standalone=True))
            page = browser.new_page(service_workers="block")
            page.set_default_timeout(5500)
            page.on("pageerror", lambda e: errors.append(str(e)[:100]))

            def intercept(route):
                if route.request.url == path.as_uri():
                    return route.continue_()
                errors.append("Unapproved request")
                route.abort()

            page.route("**/*", intercept)
            page.goto(path.as_uri())
            page.evaluate(AXE.read_text() + "\n;void 0;")

            def inspect(name):
                nonlocal views
                for width in (320, 390, 768, 1300):
                    page.set_viewport_size({"width": width, "height": 900})
                    assert page.evaluate(
                        "document.documentElement.scrollWidth<=innerWidth+1"
                    ), (name, width)
                    if images and width in (390, 1300):
                        page.screenshot(
                            path=images / f"{name}-{width}.png", full_page=True
                        )
                    views += 1
                issues = page.evaluate("""async ()=>(await axe.run(document)).violations.map(v=>
                    [v.id,v.nodes.slice(0,2).map(n=>n.target)])""")
                if issues:
                    errors.append((name, issues))

            if key == "desk":
                agreed = desk(page, inspect)
            elif key == "observer":
                log = observer(page, inspect)
            else:
                monthly(page, inspect)
            page.context.close()
        # Two independent documents, joined only through their saved files.
        path = Path(temp) / "desk.html"
        page = browser.new_page(service_workers="block")
        page.route("**/*", intercept)
        page.goto(path.as_uri())
        page.locator("#private-files summary").click()
        file(page, "#plan", json.dumps(agreed).encode())
        file(page, "#log", log)
        page.locator("#compare").click()
        expect(page.locator("#counts")).to_contain_text("1 ready for human review")
        other = json.loads(log)
        other["readings"][0]["events"][2]["value"] = "ADDRESS-7"
        file(page, "#log", json.dumps(other).encode())
        page.locator("#compare").click()
        expect(page.locator("#counts")).to_contain_text("1 stopped")
        expect(page.locator("#topic")).to_contain_text("Result differs")
        page.context.close()
        browser.close()
    assert not errors, errors
    print(
        f"PASS · {engine} · {views} views, downloads, expiry, reimport, invalid files, edits, no outside requests."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", type=Path)
    parser.add_argument(
        "--engine", choices=["chromium", "webkit", "firefox"], default="chromium"
    )
    args = parser.parse_args()
    check(args.images, args.engine)
