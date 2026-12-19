# Lazynext interface guide

The public site, working board and owner dashboard meet different needs. Use the source files below for current colours, spacing and controls. Treat earlier design exports as historical references.

| Surface | Source | Main task |
| --- | --- | --- |
| Public site | [Site styles](../marketing/public/site.css) and [page sources](../marketing/src/pages) | Understand the signup problem, try an invented repair and plan a check without sharing information |
| Workspace | [Workspace styles](../workspace/public/style.css) and [screen structure](../workspace/public/index.html) | Review the current task, evidence, decision and exact handover version |
| Dashboard | [Owner styles](../dashboard/app/globals.css) and [workspace entry](../dashboard/app/%28app%29/workspace/page.tsx) | Check readiness and open the private workspace |

Use visible keyboard focus, clear labels and words alongside status colours. Preserve plan choices, unsaved edits and decision history when it is safe to do so. Keep invented examples identifiable. A sample approval must never look like a customer signature.

Regenerate the agency pages using `node marketing/src/render.mjs` after source changes. Check narrow and wide screens, keyboard order, downloads and the script-free fallback. Automated checks cannot establish conformance. Record unresolved manual checks explicitly.
