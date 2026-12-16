# Preview release check

Copy this template into a private issue. Replace every placeholder in the fenced block before review. Export the Markdown body locally. Use approval and release references from the authorized record store. Keep any discussion outside the block, including unresolved questions. A person must compare the original request with the resulting conditions and identify omissions. The compiler only reads this block.

## Decision to support

After an approved change, can a keyboard user reach the named form, submit a synthetic address and see the confirmation? Does the test destination receive exactly one matching record per width? Record the changed form and the two other critical paths to recheck on the same release. Each journey uses one native email-only form.

```lazynext-release
{
  "protocol": "release/1",
  "mode": "pilot",
  "source": "UNSET",
  "space": "UNSET",
  "origin": "https://preview.invalid",
  "destination": "UNSET",
  "release": "UNSET",
  "reviewer": "UNSET",
  "owner": "UNSET",
  "incidentOwner": "UNSET",
  "scopeRef": "UNSET",
  "rollbackRef": "UNSET",
  "independentBuildRef": "UNSET",
  "validFrom": "UNSET",
  "expiresAt": "UNSET",
  "identity": "synthetic-only",
  "action": "keyboard-and-one-test-receipt-per-width",
  "windowSeconds": 30,
  "retainDays": 7,
  "maxRuns": 2,
  "budget": { "runSlots": 3, "humanMinutes": 90, "directCents": 1000 },
  "journeys": [
    {
      "issue": "UNSET", "task": "UNSET", "role": "changed", "kind": "newsletter",
      "path": "/REPLACE", "form": "UNSET", "labels": ["UNSET"], "button": "UNSET",
      "confirmation": "UNSET"
    },
    {
      "issue": "UNSET", "task": "UNSET", "role": "regression", "kind": "inquiry",
      "path": "/REPLACE", "form": "UNSET", "labels": ["UNSET"], "button": "UNSET",
      "confirmation": "UNSET"
    },
    {
      "issue": "UNSET", "task": "UNSET", "role": "regression", "kind": "inquiry",
      "path": "/REPLACE", "form": "UNSET", "labels": ["UNSET"], "button": "UNSET",
      "confirmation": "UNSET"
    }
  ]
}
```

## Before the test

- Confirm the exact build against an independent deployment record. Use UTC for the approval expiry, for example `2027-01-05T15:30:00Z`. Reconfirm this before submitting.
- The issue is the local check identifier. The task is an opaque source tracker reference. Give each check a distinct issue. Name only labels and confirmation text already authorized for both versions.
- The per-release budget covers the three checks in this review. Each run reserves two synthetic submissions. The maximum run count is a separate lifetime cap on each ticket. A further release needs a fresh plan and individual authorizations.
- Document how to reconcile delayed records and revoke access. Keep owner, reviewer, destination reader and preview writer authority separate. A file containing a reference cannot grant permission.

## Before closing

Attach the result as a private draft for the agency's review. Include any human findings and limitations. A release owner decides whether to deploy. Never turn these references into a production change automatically.
