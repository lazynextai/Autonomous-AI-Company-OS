# An owner’s guide to Studio, checkout tests and publishing

These are the tools for the existing Lazynext practice installation. Use invented details. A Studio project, receipt or saved review cannot give anyone access. The customer workspace, sending and actual payments stay closed.

## Start with a request

1. Open [Company Studio](https://dashboard.lazynext.com/studio). Choose an example in **Brief** or describe your own. Change the audience, page and next step. **Save page** gives you a page you can open offline.
2. Choose **Build all**. Read the page copy, email, social post, support reply, budget and review instructions. Edit the writing where needed.
3. **Save project** downloads the project and its drafts. Keep it somewhere private. The browser keeps up to 30 versions while you work. To compare older versions, open the saved project and select **Version history**. Restoring a draft leaves other saved versions available.
4. In **Review**, save the review pack and the workspace request. Open the [workspace](https://dashboard.lazynext.com/workspace), choose a practice company, start a request and select that request file. Check the brief and save. Only the request transfers. A person still decides the scope, work, review and handover.
5. On the company board choose **Run daily review** for the latest work, deadlines and costs. **Follow while open** repeats the check every 15 minutes on that board. Pause the checks with the same control. A reopened task can appear in completion history and still need work today.

A project file keeps the brief, written edits, example inbox and spending log. Save generated media, AI suggestions, workspace exports and results separately. Files downloaded here are ordinary private working copies. Keep them out of public folders.

## Make a campaign without sending anything

| Studio section | Try this |
| --- | --- |
| Inbox | Load the seven examples. Three can get drafts. Look at the reasons the other four are held or skipped. Add a question, edit a reply, undo a batch or save a weekly plan. |
| Artwork | Adjust the format and appearance. Save an image or record a short silent clip in a supported browser. The artwork uses your page text and local graphics. |
| Budget | Enter invented search or social costs, visits and orders. Both channels share one daily limit. An entry over the limit is refused. This check controls only the practice log. |
| Questions | Open a checked practice export and ask about time, counts or cost by stage. Save the totals. The file stays on this device. |
| Questions | Find explanations in the source guide or check one public file against the version serving the dashboard. Search inside it locally. Move an excerpt into the AI box if useful. |

**Draft daily while open** prepares eligible replies when you start it and once per new UTC day when the Inbox panel is visible. It stops when you leave the panel. Opening a project never starts it. The rules skip older, bounced, opted-out or already handled examples. Simple English rules can miss context. Review every reply. There is no connection to a mailbox, ad account or publishing channel.

The optional search button sends the search words to the configured search service. Keep those words public. **Ask once** uses the reviewed text and fixed instructions. It shares the workspace limit of ten AI attempts per UTC day. A failed request can count. A response cannot approve a job, run code or spend a budget.

## Read the project overview

Open [Code](https://dashboard.lazynext.com/code) for the public project list. If GitHub cannot answer, the list can show the main project saved at release time. If any part of that project needs the saved copy, the overview uses the same dated copy for its description, recent changes, languages and opening notes. Check the date and version beside **Saved release copy**. Use **Open on GitHub** for newer information.

This copy only covers the main public project. It cannot supply a missing source file. Studio still compares a file with the exact version in use. The publisher compares the saved overview with the approved public copy and checks that signed-out visitors cannot open it. The release record keeps a fingerprint so **Check sites** can repeat these checks without rebuilding or fetching a newer overview. Older records still check the features available in their version.

## Try both sides of a purchase

* [Public practice shop](https://lazynext.com/practice#test-shop) runs on the page. Choose a monthly or one-time example, delay the receipt, then deliver it twice. The balance should count only once. A second distinct charge should put access on hold.
* [Owner checkout tests](https://dashboard.lazynext.com/checkout-test) adds the second subscription and a test report. Try partial and excessive refunds, a failed renewal, cancellation at the end of the paid month and a change of mind. A test copy lasts up to an hour. Save a receipt or all results before leaving.
* **Prepare test link** is separate. It checks the company’s test catalogue and creates a Dodo Payments test session for Team or Scale. The one-time exercise stays local. The owner must request each new link. Open only the labelled test page, check the product and frequency, and stop before entering contact or payment details. A local currency may appear. The total checker verifies addition in one currency. It cannot verify exchange rates, tax rules or payment completion.

## Publish an approved software update

On the owner’s Mac, open **Lazynext → Publish Lazynext**. The confirmation names the public website, dashboard and practice workspace. A change in Studio never publishes them.

1. Choose **Review update**. Check the GitHub description and version. Choose **Close** if you do not recognize it.
2. **Check only** builds the latest version and runs the checks without uploading. **Publish** approves exactly the displayed version and runs the checks again. Leave the Mac connected until the result appears.
3. The publisher checks all three GitHub jobs, builds a fresh copy and checks the app with invented data. It verifies the running settings before uploading the three versions. A change to the approved source, required checks or permissions stops publication.
4. It switches the workspace, dashboard and public website in order. It checks the live address, files and access rules after each switch. It opens a public source file through the owner dashboard, compares every byte with the approved version and checks that signed-out visitors cannot use the reader. On failure it tries to restore affected sites in reverse order. It stops for review if it cannot identify the running version or the settings changed.
5. Open [Software releases](https://dashboard.lazynext.com/deployments). Compare the file in **Lazynext → Release records** with the current dashboard. Use **Download source** for a copy of that version’s public source. A saved record describes a past check and can be edited.

To verify the sites later, open **Publish Lazynext → Review release → Check sites**. This checks the active versions, settings, access rules and recorded file fingerprints again. It never republishes, starts a purchase or changes the original record.

If interrupted, reopen the Mac tool and choose **Review recovery**. For a completed release choose **Review release**. Check the affected sites and version before selecting **Restore**. This switches compatible software versions. It cannot undo data changes or reverse actions already taken. If recovery needs review, keep the record and verify the running versions before another release.

### For maintainers

The [publisher](../../verification/publish/) expects a trusted Mac checkout, Node 24, Python 3.12 in `.venv`, the project dependencies, Chrome or Chromium, Git, the signed-in GitHub CLI and the existing private deployment settings. The owner launcher is [publish_lazynext.command](../../scripts/publish_lazynext.command). Use `--check-install` for a local prerequisite check. Never commit local settings, release records or exports.

The workflow covers code and assets on the three existing hosts. Separate review is required for changes to infrastructure, databases, services, schedules, access settings, production payments or external integrations. Review the proposed code before approving it. A clean build environment reduces accidental inclusion of local files. The build still runs project software on the Mac.

For a local regression check, run `python -m pytest -q tests/unit/test_approved_publish.py` and `make site-test`. With the dashboard dependencies installed, run `node --test`, `npm run lint` and `npm run build` in `dashboard`, then `PYTHONPATH=. python scripts/check_owner_tools.py` from the project root. The browser fixture uses invented data and blocks external navigation. Restoration tests use disposable versions. Avoid rehearsing failure on a live site.
