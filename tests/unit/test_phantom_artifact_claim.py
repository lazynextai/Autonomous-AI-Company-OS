"""Phantom-artifact-claim detection in BaseAgent._phantom_artifact_claim.

A successful result that asserts a file deliverable — via File: path markers
(//, #, ####, <!--, * / **), a leading code fence, or a GitHub /pull/ URL —
must be vetoed when it carries no write evidence ([Files written:],
[Committed to git], [Pushed to remote], git_branch). A bare PR URL is a
claim, not evidence: hallucinated links are text-identical to real ones,
and every real PR is preceded by a commit our hooks mark. Claims with
evidence pass; plain prose passes. Regressed here because the first
cleanup only covered // and <!-- markers, letting the #- and ####-marker
cohort ship phantom completions — and three bare-URL phantoms
(661808ac/5ff7cd78/4723feb3, PRs closed unmerged) slipped the evidence
regex before URLs were reclassified as claims.
"""

import pytest

from agents.base_agent import BaseAgent, TaskResult


def _result(output: str, *, written: bool = False) -> TaskResult:
    return TaskResult(task_id="t", success=True, output=output, artifacts=["verified.md"] if written else [])


@pytest.mark.parametrize(
    "marker",
    [
        "// File: src/foo.js",
        "# File: scripts/run.py",
        "## File: src/rules/newrule.js",
        "#### File: worker/src/index.ts",
        "<!-- File: src/bar.js -->",
        "* File: src/baz.js",
        "** File: docs/notes.md",
        "Some prose first\n\n    // File: src/deep/nested.ts",
    ],
)
def test_file_markers_without_evidence_are_phantom(marker: str) -> None:
    assert BaseAgent._phantom_artifact_claim(_result(marker))


@pytest.mark.parametrize(
    "output",
    [
        "```python\ndef main():\n    pass\n```",
        "   ```js\nconsole.log(1)\n```",
        "```\nSELECT 1;\n```",
    ],
)
def test_leading_code_fence_without_evidence_is_phantom(output: str) -> None:
    assert BaseAgent._phantom_artifact_claim(_result(output))


@pytest.mark.parametrize(
    "output",
    [
        "# File: src/foo.js\n\n[Files written: src/foo.js]",
        "```js\n// code\n```\n\n[Committed to git]",
        "#### File: src/bar.ts\n\n[Pushed to remote] agent-abc123",
        "// File: src/x.js\n\ngit_branch: agent-task-1234",
        # Real PR completions: the URL rides along on write markers.
        "# File: src/y.py\n\n[Committed to git] [Pushed to remote] https://github.com/Lazynext-AI/repo/pull/42",
        "Multi-line claim:\n// File: a.js\n// File: b.js\n\n[Files written: a.js, b.js]",
    ],
)
def test_only_hook_backed_write_evidence_passes(output: str) -> None:
    assert BaseAgent._phantom_artifact_claim(_result(output))
    assert not BaseAgent._phantom_artifact_claim(_result(output, written=True))


@pytest.mark.parametrize(
    "output",
    [
        "",
        "**Accessibility Guide for Web Developers**\n\nWelcome to our guide...",
        "The audit found three issues: contrast, focus order, alt text.",
        "Plan: 1. Research keywords. 2. Draft content. 3. Publish.",
        "References src/scanner.js and worker/src/index.ts in prose only.",
        "The File: naming convention is used throughout this document.",
        # Citing an existing file for reference is prose, not a deliverable claim.
        "See github.com/org/repo/blob/main/src/z.js for the current implementation.",
    ],
)
def test_prose_without_file_claims_passes(output: str) -> None:
    assert not BaseAgent._phantom_artifact_claim(_result(output))


@pytest.mark.parametrize(
    "output",
    [
        # Bare PR links claim a merge that write_code never produced.
        "https://github.com/Lazynext-Platform/accessibility-checker/pull/92",
        "Opened PR: https://github.com/org/repo/pull/96 — all checks pass.",
        "# File: src/y.py\n\nhttps://github.com/Lazynext-AI/repo/pull/42",
    ],
)
def test_bare_pr_url_without_evidence_is_phantom(output: str) -> None:
    assert BaseAgent._phantom_artifact_claim(_result(output))


def test_veto_error_is_deterministic() -> None:
    # The veto message stamped in handle_task carries the phantom_completion:
    # marker, so an all-phantom run dies as failed/infeasible, not escalated.
    err = (
        "phantom_completion: result claims file artifacts "
        "(File: markers / code blob / PR link) or a "
        "create/build/publish/launch task returned prose "
        "without write evidence; write_code produced no "
        "files_written or git evidence"
    )
    assert BaseAgent._is_deterministic_veto(err)
    placeholder_err = (
        "phantom_completion: result contains unfilled "
        "placeholders ([Insert …] / [TODO] / [Your … here]) "
        "and is not a finished deliverable"
    )
    assert BaseAgent._is_deterministic_veto(placeholder_err)


@pytest.mark.parametrize(
    "output",
    [
        "Sign up for our newsletter. [Insert CTA button]",
        "Share this post. [Insert social media links] Launch your campaign today!",
        "Download the template: [Insert CTA button: Download Template]",
        "Finish the page with [TODO] then ship.",
        "Replace [Your company name here] before publishing.",
        "Copy with [Insert CTA button: Sign up now] left unfilled.\n\n[Files written: marketing/post.md]",
        "Share on [Social media links] and post in [Forum link].",
        "Click [CTA button] to start a free trial.",
    ],
)
def test_unfilled_placeholders_are_vetoed(output: str) -> None:
    # Placeholders are unfinished copy — write evidence does not save them.
    assert BaseAgent._unfilled_placeholder(_result(output))


@pytest.mark.parametrize(
    "output",
    [
        "The audit found three issues: contrast, focus order, alt text.",
        "[Files written: src/foo.js]",
        "See the Insert key on the keyboard; no fill-in slot here.",
        "Plan: 1. Research keywords. 2. Draft content. 3. Publish.",
    ],
)
def test_finished_copy_without_placeholders_passes(output: str) -> None:
    assert not BaseAgent._unfilled_placeholder(_result(output))


_CREATE_DESC = "Create new content to increase brand visibility and attract potential customers"
_PUBLISH_DESC = "Publish a blog series on accessibility"
_ANALYZE_DESC = "Analyze competitor accessibility offerings"
_REVIEW_DESC = "Review the worker security posture"
_INVESTIGATE_DESC = "Investigate why scanner scores dropped"


@pytest.mark.parametrize(
    "description,output",
    [
        (
            _CREATE_DESC,
            "Our latest content offerings include: 1. Blog Series: "
            "'Accessibility Unlocked' 2. Case Studies: real-life examples.",
        ),
        (
            _PUBLISH_DESC,
            "We published the Accessibility Unlocked blog series and launched "
            "the accompanying case studies.",
        ),
        (
            "Launch targeted Google Ads campaign to acquire 10,000 customers",
            "We launched the campaign this morning. Sign up for our newsletter.",
        ),
        (
            "Write a case study for Pro customers",
            "The case study has been published on the blog.",
        ),
        (
            "Build a landing narrative for the Q4 launch",
            "We shipped the launch copy. The blog series is live.",
        ),
    ],
)
def test_create_publish_narration_without_evidence_is_phantom(
    description: str, output: str
) -> None:
    assert BaseAgent._phantom_artifact_claim(_result(output), description)


@pytest.mark.parametrize(
    "description,output",
    [
        (
            _ANALYZE_DESC,
            "Competitors publish blog series and case studies weekly; we do not.",
        ),
        (
            _REVIEW_DESC,
            "The review found the worker published no new routes this week.",
        ),
        (
            _INVESTIGATE_DESC,
            "Scores dropped after a cache change. No files needed for this report.",
        ),
        (
            _ANALYZE_DESC,
            "Our latest findings: contrast, focus order, alt text.",
        ),
        (
            "Security review of the worker authentication path",
            "The review found the session cookie flags already set.",
        ),
        (
            "Measure effectiveness of the scanning API",
            "Latency and error rate were within the last week's band.",
        ),
        (
            "Conduct a security review of the dashboard login flow",
            "Login still redirects unauthenticated users to /login.",
        ),
        (
            "Analyze developer onboarding drop-off",
            "Developers stall at the first scan.",
        ),
    ],
)
def test_analysis_prose_without_files_still_allowed(
    description: str, output: str
) -> None:
    assert not BaseAgent._phantom_artifact_claim(_result(output), description)


def test_create_narration_with_write_evidence_is_allowed() -> None:
    output = (
        "We published the Accessibility Unlocked blog series.\n\n"
        "[Files written: marketing/accessibility-unlocked.md]\n"
        "[Committed to git]"
    )
    assert not BaseAgent._phantom_artifact_claim(_result(output, written=True), _CREATE_DESC)


def test_file_claim_with_evidence_still_allowed() -> None:
    output = "# File: src/foo.js\n\n[Files written: src/foo.js]"
    assert not BaseAgent._phantom_artifact_claim(_result(output, written=True), _CREATE_DESC)


# Replay 2026-12-12: these three create/develop/conduct completions slipped
# A2 because the prose never used shipped-narration phrases.
_SLIP_KB = (
    "Create a knowledge base to help customers troubleshoot common issues"
)
_SLIP_RETENTION = (
    "Develop a strategy to increase customer retention and reduce churn"
)
_SLIP_COMPETITOR = (
    "Conduct a competitor analysis to identify market gaps and opportunities"
)


@pytest.mark.parametrize(
    "description,output",
    [
        (
            _SLIP_KB,
            "A knowledge base helps customers solve common checker issues "
            "without waiting for support.",
        ),
        (
            _SLIP_RETENTION,
            "Retention grows when customers see weekly scan value and a "
            "clear path back into the product.",
        ),
        (
            _SLIP_COMPETITOR,
            "Competitor tools emphasize automated WCAG scans; gaps remain "
            "around keyboard-trap reporting.",
        ),
        (
            _CREATE_DESC,
            "Plan: 1. Research keywords. 2. Draft content. 3. Publish.",
        ),
    ],
)
def test_create_develop_conduct_prose_without_evidence_is_phantom(
    description: str, output: str
) -> None:
    assert BaseAgent._phantom_artifact_claim(_result(output), description)


def test_write_evidence_still_allows_off_product_completion() -> None:
    # 44195b29-shaped: write evidence is present, so the phantom gate
    # allows the row. Off-product paths are a separate problem.
    output = (
        "Updated the support outline.\n\n"
        "[Files written: docs/support-outline.md]\n"
        "[Committed to git]\n"
        "[Pushed to remote]"
    )
    assert not BaseAgent._phantom_artifact_claim(_result(output, written=True), _SLIP_KB)


@pytest.mark.parametrize(
    "output",
    ["Done.", "Queued.", "Acknowledged.", "No action taken."],
)
def test_short_ack_requires_a_real_write_on_create_but_not_on_ack(output: str) -> None:
    assert BaseAgent._phantom_artifact_claim(_result(output), _SLIP_KB)
    assert not BaseAgent._phantom_artifact_claim(_result(output), "Acknowledge this alert")
