---
name: review-krab-ui
description: Prepare or review Krab UI changes using shared captures and independent interaction on a frozen candidate.
---

# Review Krab UI

Coordinators follow the [handoff](handoff.md). Each reviewer must inspect the images and complete a private [interaction pass](interaction.md) before giving a first verdict. Keep that verdict independent of other reports, previous scores and implementation feedback.

## Inspect

Read the intent and scope. For each baseline and candidate run, check `manifest.json`, `index.md` and `artifacts/results.json`. Match the candidate revision and source hash before and after capture. Record dirty trees, changes, failures and missing states. The hash excludes ignored files and cannot detect an edit restored between samples.

Open the PNGs with an image tool, at native resolution for small text. Compare the same states, viewport sizes and themes. Account for differences in clock and map content. Judge the candidate on its own too. An old defect can still matter. Use action logs, ARIA and storage reads for context. A failed journey limits conclusions to evidence it retained.

## Rubric

Consider a person working one-handed on a moving boat with wet fingers, glare or low light.

- **Typography**. Check weight, size, line height, wrapping and truncation of counts, distances and long labels.
- **Hierarchy**. Can the person identify the current task, gear state and primary action through overlays and sheets?
- **Spacing and density**. Check alignment, grouping, control separation and scrolling in long lists and narrow sheets.
- **Color and contrast**. Check both themes on busy maps and look for color-only cues. Report measured ratios separately.
- **Iconography**. Check meaning, stroke, labels and the touch area around direction, day and gear symbols.
- **Consistency and polish**. Compare recurring controls and states across tabs and sheets. Look for clipping, overlap and inconsistent wording.
- **Clarity**. Check units, errors, empty states, recovery and the distinction between saving, saved, reversible and destructive actions.
- **Copy**. Flag text that repeats visible state or context, such as "Position ready" when a fix works.
- **Accessibility**. Check visible focus, 44 px targets and WCAG 2.2 AA. Verify keyboard order, focus return, accessible names, contrast, motion and reflow directly before claiming them. Screenshots and scans alone cannot establish compliance. Keep [device checks](../verify-krab/features/device-checks.md) separate.

## Report

Return one standalone report.

1. Identify the source and evidence for each run. List every supplied state and variant with its opened image path, reason for skipping or missing prerequisite. Keep this record across batches. Include failures and outstanding checks.
2. Order findings by impact. Give category, severity, state, image path, observation, user consequence and proposed fix. Include reproduction steps for interaction defects and source references only where inspected. Group shared causes and label preferences.
3. For each rubric category explain one disposition, `finding`, `no issue observed in inspected evidence` or `insufficient evidence`. Include your interaction record separately from coordinator results and image observations.
4. Give one overall judgment of ready, needs changes or incomplete. Explain the main tradeoff and what still impedes dropping, finding or collecting gear. Score only on request using the supplied anchors. Missing required evidence or a material usability or accessibility defect blocks approval.
