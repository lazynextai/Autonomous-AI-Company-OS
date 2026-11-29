# mcpservers.org — Accessibility Checker free submit

**Date:** 2026-11-26  
**Channel:** https://mcpservers.org/submit (Free $0; Premium $39 never clicked)  
**Product:** Lazynext Accessibility Checker  
**Confirmation (verbatim):** "Submission Successful!" / "Your MCP server \"Lazynext Accessibility Checker\" has been submitted successfully." / "Review within 2 weeks." / "You will receive an email notification once your submission is approved."

## Fields sent
- Server name: Lazynext Accessibility Checker
- Category: Development
- Short description: Scan any public page for WCAG 2.1/2.2 accessibility issues: a free web checker with OpenAPI, MCP tools (scan_url/scan_html/get_report/list_rules), and A2A endpoints. No account required for basic scans.
- Website: https://checker.lazynext.com
- Official MCP Registry Name: com.lazynext/accessibility-checker
- Remote connections: yes — https://checker.lazynext.com/mcp — Authentication: No authentication
- Contact: support@lazynext.com

## Pre-submit live checks
- MCP `initialize` 200 (serverInfo accessibility-checker 1.0.0)
- `tools/list` 200: scan_url, scan_html, get_report, list_rules

## Watch
- Approval email to support@lazynext.com
- Search: https://mcpservers.org/search?query=Lazynext+Accessibility — do not resubmit while pending
- Sibling Slop listing already LIVE: https://mcpservers.org/servers/slop-checker-lazynext-com

## Re-verified 2026-11-30
- `https://mcpservers.org/servers/slop-checker-lazynext-com` → **200**, title "Lazynext AI Slop Checker MCP Server", describes our product ("Catch AI-slop writing and design tells in text, HTML, or a project tree: a deterministic 0-100 slop score…"), hosted MCP `https://slop-checker.lazynext.com/mcp`.
- `https://mcpservers.org/servers/checker-lazynext-com` → **200**, title "Lazynext Accessibility Checker MCP Server" — **the a11y listing above has since been APPROVED and is live**, not pending.
- (Direct `curl` returns Cloudflare **403** to bare agents; both pages were confirmed 200 through a rendered fetch.)
