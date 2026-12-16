# Review a copy change locally

In the checker directory, compare the same original with a proposed release and a revision. These files contain invented copy.

```sh
node api/review-claims.js docs/review/before.txt docs/review/proposed.txt docs/review/agency.json
node api/review-claims.js docs/review/before.txt docs/review/revised.txt docs/review/agency.json --fail-new
```

The first proposal adds three matches. The revision removes them. Have the product owner compare the revised claims with the actual caps, access path and evidence. A count of zero means the checked phrases were absent. The checker cannot determine authorship, veracity or accessibility conformance.

For a pull request, use a reviewed copy of this checker and the team policy from the trusted base branch. Materialize the before and after copies as plain text. Run the command on those two files without executing or importing code from the proposed change. Keep the policy under separate review so the same author cannot weaken the rules to satisfy a check. Do not give this job credentials or permission to publish a comment. An example CI step follows.

```sh
node api/review-claims.js "$BEFORE_TEXT" "$AFTER_TEXT" "$APPROVED_POLICY" --fail-new
```

Omit the policy for the four built-in Lazynext checks. A custom policy is a JSON array of 1 to 64 entries with unique lowercase IDs, short English phrases and editor instructions. Only literal phrase rules are accepted in this mode. The input limit is 50,000 characters per draft. Drafts stay local. The JSON report includes IDs and counts. It leaves out the original text, matched fragments, policy instructions and file paths. Keep even the IDs generic in shared CI.

| Exit | Meaning |
| --- | --- |
| 0 | Review ran. With `--fail-new`, no phrase count increased. |
| 1 | At least one phrase count increased with `--fail-new`. Check the specific claim. |
| 2 | The input could not be evaluated. Keep the review open. |

The comparison counts occurrences separately per rule. Replacing one contested claim with another can result in unchanged counts. Negation, paraphrases, screenshots and other languages require a human. A complete copy review also checks unchanged claims.

Teams can optionally [request a discussion](mailto:support@lazynext.com?subject=Shared%20copy%20policy) about a shared policy. Mention only whether the review ran on a second release and which kind of rule the team wants. Keep customer names, files and raw logs private. There is no usage beacon.
