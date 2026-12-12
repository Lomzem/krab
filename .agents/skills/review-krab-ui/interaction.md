# Independent interaction pass

Use your exclusive slot on the frozen candidate. Follow [verify-krab](../verify-krab/SKILL.md) for isolation, doctor and cleanup. No delegation. Keep product code, shared scripts, evidence and other reports read-only. Write only private ignored recipes and configs, durable evidence outside disposable worktrees and your report.

## Launch

At the repository root, replace `round-NN/JUDGE` with your assigned path. Create `.scratch/ui-review-sessions/round-NN/JUDGE/review.config.ts` at this depth.

```ts
import { defineConfig } from '@playwright/test';
import base from '../../../../scripts/verify-krab.config';
import { resolve } from 'node:path';

export default defineConfig({
  ...base,
  testDir: resolve('.scratch/ui-review-sessions/round-NN/JUDGE'),
  testMatch: '*.review.ts',
  outputDir: resolve('test-results/verify-krab-lock/artifacts'),
  workers: 1,
  retries: 0
});
```

Write your own `*.review.ts` files beside it. Import `test` and `expect` from [recipe.ts](../../../scripts/verify-krab/recipe.ts) to run the doctor before each scenario. Use [recorder and readTrips](../../../scripts/verify-krab/evidence.ts) and [MADE_UP_SEA](../../../playwright.config.ts). Preserve the inherited server, reports, failure screenshots and teardown.

```sh
KRAB_VERIFY_EVIDENCE_ROOT=/absolute/durable/round-NN/JUDGE-interaction bun scripts/verify-krab/run.ts --config .scratch/ui-review-sessions/round-NN/JUDGE/review.config.ts
```

Freeze recipes during each run. Retain recipe and config copies with SHA-256 hashes for every attempt, including failures. The source manifest excludes these ignored files.

## Explore independently

Start each scenario in a fresh context. Choose your own tasks and expected outcomes for all these workflows. Investigate at least one question that arises during the pass.

- Drop gear, find it, open it and collect it. Type catch counts, tap both steppers rapidly and correct an invalid value. Check cancellation or save and reopen. Observe the sheet layout and values.
- Find grouped gear, choose a non-leading member, use Show on map, change a filter and deliberately pan/recenter. Check which gear, day and status the controls identify.
- Use Undo. Navigate and close a modal with the keyboard and check focus. Explore a recovery or edge state you choose, such as denied location, invalid catch, long saved labels or a map notice.
- Inspect both themes and exercise the narrow viewport during the pass.

Open the resulting PNGs and follow up in a separate recorded run. Replaying shared scripts alone is insufficient. Keep failed prerequisites visible. Request missing states or device checks from the coordinator with route, viewport, theme, action and expected result.

## Interaction record

Include source identity before and after, recipe and config identities, commands, environment, viewport, theme and durable paths. For each action and follow-up, record expectations, outcomes, errors and friction. Link the images you opened, ARIA and state companions, timestamped actions and read-only storage checks for persistence claims. Flag outstanding device checks. Include this record in the [report](SKILL.md).
