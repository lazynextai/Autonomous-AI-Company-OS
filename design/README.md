# Lazynext interface guide

Use the [handover example](https://lazynext.com/handover) to check how a change in a single record affects the decision. Always pair the state with a reason and an action in words. Keep original and current results legible at narrow widths and in print. Show the owner whether an example, a saved snapshot or a current comparison is open.

The public signup check and the private workspace serve one job. The agency needs to know what happened, which release was checked, who reviewed it and what remains unresolved. The examples below come from the working interface with invented records.

[Try an address mix-up](https://lazynext.com/handover#address-check) · [Try the repair](https://lazynext.com/replay) · [Preview a handover](https://lazynext.com/sample) · [Owner sign-in](https://dashboard.lazynext.com/workspace)

![The public review shows what people saw and what arrived.](screens/signup-review.png)

## One job from request to handover

| Person | What the screen should make clear | Where to check |
| --- | --- | --- |
| Requester | Specify the desired outcome and how to recognize it. | [Request form](screens/request.png) |
| Owner | Agree the scope, permissions, version, budget and responsibilities before starting. | [Workspace preparation](../workspace/public/ready.js) |
| Worker | Record each task, effort, evidence and limits on this job. Keep private notes out of the deliverable. | [Job view](../workspace/public/jobs.js) |
| Reviewer | Compare the screen and the test list for both attempts. Missing evidence holds the decision. The reviewer can request changes. | [Try eight cases](https://lazynext.com/replay) |
| Owner and customer | Share the reviewed version. Accept or return it. An earlier download cannot show a later withdrawal. | [Private workflow](../docs/workspace/README.md) |

| Start with the request | Reopen a decision when the evidence changes |
| --- | --- |
| <img src="screens/request.png" width="280" alt="An invented agency request asks what should change and how to check the result."> | <img src="screens/later-reading.png" width="280" alt="Two attempts appear to work. A later reading contradicts an earlier decision."> |

## Keep access private

![Customer access is closed. Visitors can check fit locally. The owner opens the private workspace from the dashboard.](screens/owner-entry.png)

The company dashboard also retains its internal operations. Their controls belong behind sign-in. Customer examples should never offer registration, a waiting list, a purchase or a public form submission.

## Update the references

The [public styles](../marketing/public/site.css), [workspace styles](../workspace/public/style.css) and [dashboard themes](../dashboard/app/globals.css) determine the colors in [tokens.json](tokens.json). Run `node design/current.mjs` after changing these colors. Use the [current mark](../brand/README.md). The publication wordmarks are retained for the publication already using them.

Generate current examples from a clean development checkout using the [test setup](../README.md#check-the-branch-locally). The following commands never need company settings.

```sh
node design/current.mjs
PYTHONPATH=. .venv/bin/python scripts/check_delivery_site.py --images .delivery/public
PYTHONPATH=. .venv/bin/python scripts/check_workspace.py --audit --images .delivery/workspace
```

Use only the invented public homepage (`headline-1440`), later reading (`late-390`), closed workspace (`closed-1280`) and blank practice request (`request-390`) for these four reference images. Inspect each image before publication. Keep complete test captures in the private output folder. Do not include access codes, customer screenshots, report files or private links.
