# Current service boundaries

The public website and its examples explain an agency signup review. They use invented evidence. The planner creates a local worksheet and the public waiting list is closed.

| Area | Purpose | Boundary |
| --- | --- | --- |
| [Public site](https://lazynext.com) | Examples, proposed scope and limits | No customer tests or payment collection |
| [Owner dashboard](../dashboard/README.md) | Prepare the private workspace, see review status and open a redacted study summary | Owner authentication and explicit service bindings. The private study file is read locally. |
| [Workspace](workspace/README.md) | Request, work, review, changes, handover and response | Dedicated storage. Company preparation uses invented examples. Optional text assistance cannot approve. |
| [Agency release](delivery/release-set.md) | Private browser checks and a single test-list reading across all approved attempts | Requires a separately authorized installation, independent source references and a time-limited observer. No live customer traffic belongs here. |
| Company operations | Cloudflare Workers, D1, KV, Vectorize, queues, rendering and the existing code test service | [Check each integration](connector-readiness.md) before relying on it. A connection says nothing about permission to send. |
| Free tools | Accessibility and writing checks | Their usage cannot establish agency sales. Keep test billing separate. |
| Backup and recovery | Encrypted company exports and eligible history copies | [Coverage and omissions](disaster_recovery.md). Confirm both upload and offline checks. |

The [integration ledger](integration-follow-through.md) documents historical migrations and provider behavior. Recheck current versions, plans and account settings before any operational decision. The [operating guide](resumption-review.md) explains how to resume safely.
