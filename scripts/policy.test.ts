import { strict as assert } from 'node:assert';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

const root = realpathSync(await mkdtemp(join(tmpdir(), 'krab-policy-')));
const cleanup = () => {
  rmSync(root, { recursive: true, force: true });
};
process.on('exit', cleanup);
const signalGroup = (pid: number, signal: string) =>
  spawnSync('kill', [`-${signal}`, '--', `-${String(pid)}`], {
    stdio: 'ignore'
  }).status === 0;
const running = new Set<number>();
let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  const groups = [...running];
  for (const group of groups) signalGroup(group, 'TERM');
  for (
    let waited = 0;
    waited < 5000 && groups.some((group) => signalGroup(group, '0'));
    waited += 50
  )
    await sleep(50);
  for (const group of groups) signalGroup(group, 'KILL');
  cleanup();
  process.exit(code);
}
for (const [signal, code] of [
  ['SIGHUP', 129],
  ['SIGINT', 130],
  ['SIGTERM', 143]
] as const)
  process.on(signal, () => void stop(code));
const source = process.cwd();
type Command = 'lint' | 'check' | 'format:check';
type PolicyCase = {
  file: string;
  invalidFile?: string;
  exact?: boolean;
  warningOnly?: boolean;
  valid: string;
  invalid: string;
  command?: Command;
  diagnostic: string;
};

const sharedComponent = 'src/lib/shared/Probe.svelte';
const sharedScript = 'src/lib/shared/probe.ts';
const onWaterComponent = 'src/lib/features/on-water/Probe.svelte';
const onWaterScript = 'src/lib/features/on-water/probe.ts';
const compassComponent = 'src/lib/features/compass/Probe.svelte';
const mapScript = 'src/lib/features/map/probe.ts';
const routePage = 'src/routes/+page.svelte';

const workflow = (job: string) =>
  `on: push\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps:\n      - run: true\n  b:\n    runs-on: ubuntu-24.04\n${job}    steps:\n      - run: true\n`;
const page = (script: string, markup = '<OnWater />\n') =>
  `<script lang="ts">\n  import { OnWater } from '#lib/features/on-water/index.js';${script}\n</script>\n\n${markup}`;
const layout = (markup = '') =>
  `<script lang="ts">\n  import type { Snippet } from 'svelte';\n\n  let { children }: { children: Snippet } = $props();\n</script>\n\n{@render children()}\n${markup}`;

const lintIn =
  (file: string) =>
  (diagnostic: string, valid: string, invalid: string): PolicyCase => ({
    file,
    diagnostic,
    valid,
    invalid
  });
const sharedMarkup = lintIn(sharedComponent);
const sharedCode = lintIn(sharedScript);
const onWaterMarkup = lintIn(onWaterComponent);
const onWaterCode = lintIn(onWaterScript);
const compassMarkup = lintIn(compassComponent);
const mapCode = lintIn(mapScript);
const route = lintIn(routePage);
const commonJS = lintIn('scripts/verify-krab/probe.cjs');

const lintRule =
  (file: string, diagnostic: string) =>
  (valid: string, invalid: string): PolicyCase => ({
    file,
    diagnostic,
    valid,
    invalid
  });
const e2eImport = lintRule(
  'e2e/probe.test.ts',
  "Import test from './fixtures'"
);
const recipeImport = lintRule(
  'scripts/verify-krab/probe.ts',
  "Import test from './recipe'"
);
const markupWordLimit = lintRule(onWaterComponent, 'the limit is 5');
const tripEntrypoint = 'Import feature trip through its public entrypoint';
const tripFromLocation = lintRule(
  'src/lib/features/location/probe.ts',
  tripEntrypoint
);
const serialJob = {
  file: '.github/workflows/ci.yml',
  valid: workflow('    timeout-minutes: 5\n'),
  diagnostic: 'Job b waits for another job'
};

const readyProp =
  '<script lang="ts">let { ready }: { ready: boolean } = $props();</script>';
const countProps =
  '<script lang="ts">let { ready, count }: { ready: boolean; count: number } = $props();</script>';
const choiceProps =
  '<script lang="ts">let { a, b }: { a: boolean; b: boolean } = $props();</script>';
const backupStatus = (idle: string) =>
  `<script lang="ts">
  let { phase, n }: { phase: 'idle' | 'checking' | 'unknown' | 'syncing' | 'offline' | 'error'; n: number } = $props();
  const SYNC_TEXT = { syncing: 'Backing up', offline: 'Offline', error: 'Backup failed' } as const;
  const text = $derived.by(() => {
    if (phase === 'checking') return 'Checking account';
    if (phase === 'unknown') return "Couldn't check account";
    if (phase !== 'idle') return SYNC_TEXT[phase];
    return ${idle};
  });
</script>
<dl><dt>Trip backup</dt><dd role="status">{text}</dd></dl>
`;
const unicodeInput = `<script lang="ts">let input = $state('{"name":"°"}');</script>\n`;
const importTrip = (path: string) =>
  `import type { Trip } from '${path}';\nexport type Probe = Trip;\n`;
const namedExport = 'export const probe = 1;\n';
const withClasses = (classes: string) => `<p class="${classes}">Pot</p>\n`;
const icon = (paint: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">\n  <path d="M12 20V4M5.5 10.5 12 4l6.5 6.5" ${paint} />\n</svg>\n`;

const cases: Record<string, PolicyCase> = {
  'UI SDK button class expression': onWaterMarkup(
    'shadcn/no-raw-colors',
    '<script lang="ts">import {Button} from "@ui-sdk/svelte/button";</script><Button class={["px-2","bg-action"]}>Save</Button>',
    '<script lang="ts">import {Button} from "@ui-sdk/svelte/button";</script><Button class={["px-2","bg-rose-600"]}>Save</Button>'
  ),
  'template diagnostic position after a rune and multibyte input': sharedMarkup(
    ':2:28: typescript(no-unsafe-member-access)',
    `${unicodeInput}<span>° {String(JSON.parse(input) as unknown)}</span>`,
    `${unicodeInput}<span>° {JSON.parse(input).name}</span>`
  ),
  'raw HTML without a script': sharedMarkup(
    'XSS',
    '<p>Drop</p>',
    '<p>{@html "Drop"}</p>'
  ),
  'formatter directive and browser narration': sharedCode(
    'Remove narration',
    '// oxfmt-ignore\nexport const height = 1;',
    '// WebKit rounds fractional heights to whole pixels.\nexport const height = 1;'
  ),
  'JSDoc API contract and narration': sharedCode(
    'Remove narration',
    '/** Copyright 2026 */\n/** @public Counts all drops */\nexport const total = 1;',
    '/** Set the count */\nexport const total = 1;'
  ),
  'SDK name alone is not a constraint': sharedCode(
    'Remove narration',
    '// https://example.org/issues/1\nexport const total = 1;',
    '// Playwright tests the count.\nexport const total = 1;'
  ),
  'markup narration and legal notices': sharedMarkup(
    'Remove narration',
    '<!-- Copyright 2026 -->\n<p>Save</p>',
    '<!-- Render the save action -->\n<p>Save</p>'
  ),
  'short UI instructions': sharedMarkup(
    'explanatory',
    '<p>Save changes</p>',
    '<p>Tap here to save</p>'
  ),
  'instructions in a conditional label': sharedMarkup(
    'explanatory',
    `${readyProp}<p>{ready ? 'Tap' : 'Here'}</p>`,
    `${readyProp}<p>{ready ? 'Ready' : 'Tap'} <strong>here</strong>?</p>`
  ),
  'static account explanation and live status': sharedMarkup(
    'explanatory',
    `${readyProp}<dl><dt>Trip backup</dt><dd>{ready ? 'Synced' : 'Waiting for connection'}</dd><dd>Synced</dd><dd role="status">Offline</dd></dl>`,
    '<dl><div><dt>Cloud backup after sign-in</dt><dd>Trips and drop locations</dd></div></dl>'
  ),
  'definition in a snippet and inline data': sharedMarkup(
    'explanatory',
    `${countProps}<dl><dt>{ready ? 'Trips' : 'Backup'}</dt><dd><strong>{count}</strong> trips saved</dd></dl>`,
    '<dl>{@render local()}</dl>{#snippet local()}<div><dt>On this phone only</dt><dd>Gear list and unused setups</dd></div>{/snippet}'
  ),
  'literal definition and empty or interactive values': sharedMarkup(
    'explanatory',
    '<dl><dt>Account</dt><dd> </dd><dd><a href="#settings">Edit account settings</a></dd></dl>',
    "<dl><dt>Backup</dt><dd><strong>{'Trip and gear history'}</strong></dd></dl>"
  ),
  'short values and marked statuses': sharedMarkup(
    'explanatory',
    '<dl><dt>Backup</dt><dd>Pending changes</dd><dd role="status">Waiting for connection</dd></dl>',
    '<dl><dt>Backup</dt><dd>Includes <span>trip history</span></dd></dl>'
  ),
  'status words from a derived value and a lookup table': sharedMarkup(
    'Status "On this phone only"',
    backupStatus("n === 0 ? 'Backed up' : 'Not backed up'"),
    backupStatus("n === 0 ? 'Backed up' : 'On this phone only'")
  ),
  'status lookup value with a second phrase': sharedMarkup(
    'Status "Offline · phone only"',
    `<script lang="ts">let { count }: { count: number } = $props(); const TEXT = ['Backed up', 'Not backed up'];</script><p role="status">{TEXT[count]}</p>`,
    `<script lang="ts">let { count }: { count: number } = $props(); const TEXT = ['Backed up', 'Offline · phone only'];</script><p role="status">{TEXT[count]}</p>`
  ),
  'status derived value with two phrases': sharedMarkup(
    'Status "Saved locally · Backup pending"',
    `<script lang="ts">let { ready }: { ready: boolean } = $props(); const text = $derived(ready ? 'Backing up' : 'Backup failed');</script><dl><dt>Trip backup</dt><dd role="status">{text}</dd></dl>`,
    `<script lang="ts">let { ready }: { ready: boolean } = $props(); const text = $derived(ready ? 'Saved locally · Backup pending' : 'Backup failed');</script><dl><dt>Trip backup</dt><dd role="status">{text}</dd></dl>`
  ),
  'status instruction': sharedMarkup(
    'Status "tap Back up now to retry"',
    `${readyProp}<p role="status">{ready ? 'Checking account' : "Couldn't check account"}</p>`,
    `${readyProp}<p role="status">{ready ? 'Offline' : 'tap Back up now to retry'}</p>`
  ),
  'status count after a separator': sharedMarkup(
    'Status "Unsent edits · phone only"',
    `${countProps}<div role="status"><p>Unsent edits · {count}</p></div>`,
    '<div role="status"><p>Unsent edits · phone only</p></div>'
  ),
  'status hyphen separator': sharedMarkup(
    'Status "Offline - phone only"',
    '<p role="status">Sign-in failed</p>',
    '<p role="status">Offline - phone only</p>'
  ),
  'status semicolon separator': sharedMarkup(
    'Status "Offline; phone only"',
    `${countProps}<p role="status">Backed up; {count}</p>`,
    '<p role="status">Offline; phone only</p>'
  ),
  'status colon separator': sharedMarkup(
    'Status "Offline: phone only"',
    `${countProps}<p role="status">Pending: {count}</p>`,
    '<p role="status">Offline: phone only</p>'
  ),
  'status badge component': sharedMarkup(
    'badge or pill',
    '<span>Ready</span>',
    '<StatusBadge>Ready</StatusBadge>'
  ),
  'text pill and circular marker': sharedMarkup(
    'badge or pill',
    '<span class="size-2 rounded-full bg-action"></span>',
    '<span class="rounded-full bg-action px-2">Ready</span>'
  ),
  'nested pill text and circular icons': sharedMarkup(
    'badge or pill',
    '<span class="rounded-full"><svg aria-hidden="true"></svg></span>',
    '<span class="rounded-full"><strong>Ready</strong></span>'
  ),
  'explicit any in a markup callback': sharedMarkup(
    'no-explicit-any',
    '<script lang="ts"></script><p>{[1].map((n: number) => n).join("")}</p>',
    '<script lang="ts"></script><p>{[1].map((n: any) => n).join("")}</p>'
  ),
  'Svelte script depth boundary': sharedMarkup(
    'max-depth',
    '<script lang="ts">function read(n: number){if(n){if(n>1){if(n>2)return n}}return 0}</script><p>{read(2)}</p>',
    '<script lang="ts">function read(n: number){if(n){if(n>1){if(n>2){if(n>3)return n}}}return 0}</script><p>{read(2)}</p>'
  ),
  'Svelte template error handling': sharedMarkup(
    'Use Effect error handling',
    '<p>{[1].map(n => n + 1).join("")}</p>',
    '<p>{[1].map(n => {try {return n+1} catch {return 0}}).join("")}</p>'
  ),
  'await block and floating promise': sharedMarkup(
    ':1:19: typescript(no-floating-promises)',
    '{#await Promise.resolve("Ready") then result}<p>{result}</p>{/await}',
    '<script lang="ts">Promise.resolve("Ready");</script><p>Ready</p>'
  ),

  'unsafe TypeScript assignment': sharedCode(
    'no-unsafe-assignment',
    'export const value: unknown = JSON.parse("null");',
    'export const value = JSON.parse("null");'
  ),
  'explicit any in a feature': onWaterCode(
    'no-explicit-any',
    'export type Value = unknown;',
    'export type Value = any;'
  ),
  'implicit any': {
    file: 'src/probe.ts',
    valid: 'export const identity = (value: unknown) => value;',
    invalid: 'export const identity = (value) => value;',
    command: 'check',
    diagnostic: "implicitly has an 'any' type"
  },
  'unsafe Svelte script assignment': sharedMarkup(
    'no-unsafe-assignment',
    '<script lang="ts">const data: unknown = JSON.parse("null");</script><p>{String(data)}</p>',
    '<script lang="ts">const data = JSON.parse("null");</script><p>{String(data)}</p>'
  ),
  'throw and Effect.fail': sharedCode(
    'Use Effect failure APIs instead of throw',
    'import { Effect } from "effect"; export const result = Effect.fail("unavailable");',
    'export function fail(): never { throw new Error("unavailable"); }'
  ),
  'try statement and Effect.try': sharedCode(
    'Use Effect error handling instead of try/catch',
    'import { Effect } from "effect"; export const result = Effect.try({ try: () => JSON.parse("null") as unknown, catch: () => "invalid" }).pipe(Effect.catch(() => Effect.succeed(null)));',
    'export function parse(): unknown { try { return JSON.parse("null"); } catch { return null; } }'
  ),

  'throw in an end-to-end test': {
    file: 'e2e/probe.test.ts',
    valid:
      'export const fail = () => Promise.reject(new Error("unavailable"));',
    invalid:
      'export function fail(): never { throw new Error("unavailable"); }',
    diagnostic: 'Use Effect failure APIs instead of throw'
  },
  'e2e dynamic Playwright import': e2eImport(
    'import { expect } from "@playwright/test"; export const load = () => import("./fixtures"); export { expect };',
    'export const load = () => import("@playwright/test");'
  ),
  'e2e Playwright template literal import': e2eImport(
    'export const load = () => import(`./fixtures`);',
    'export const load = () => import(`@playwright/test`);'
  ),
  'e2e static Playwright test import': e2eImport(
    'import { expect } from "@playwright/test"; import { test } from "./fixtures"; export { expect, test };',
    'import { test } from "@playwright/test"; export { test };'
  ),
  'recipe static Playwright test import': recipeImport(
    'import { expect, test } from "./recipe"; export { expect, test };',
    'import { test } from "@playwright/test"; export { test };'
  ),
  'recipe dynamic Playwright import': recipeImport(
    'export const load = () => import("./recipe");',
    'export const load = () => import(`@playwright/test`);'
  ),
  'recipe import of e2e test': recipeImport(
    'import { toastOf } from "../../e2e/fixtures"; import { testWithFixtureProviders } from "./recipe"; export { testWithFixtureProviders, toastOf };',
    'import { test } from "../../e2e/fixtures"; export { test };'
  ),
  'recipe dynamic e2e fixture import': recipeImport(
    'export const load = () => import("./evidence");',
    'export const load = () => import("../../e2e/fixtures");'
  ),
  'recipe dynamic e2e fixture import with .js': recipeImport(
    'export const load = () => import("../../e2e/gear-on-map.js");',
    'export const load = () => import("../../e2e/fixtures.js");'
  ),
  'recipe default Playwright import': recipeImport(
    'import { expect } from "@playwright/test"; export { expect };',
    'import playwright from "@playwright/test"; export const drive = playwright;'
  ),
  'recipe dynamic unscoped Playwright import': recipeImport(
    'export const load = () => import("@playwright/test/reporter");',
    'export const load = () => import("playwright/test");'
  ),
  'e2e default Playwright import': e2eImport(
    'import { expect } from "@playwright/test"; export { expect };',
    'import playwright from "@playwright/test"; export const drive = playwright;'
  ),
  'e2e default unscoped Playwright import': e2eImport(
    'import { expect } from "playwright/test"; export { expect };',
    'import playwright from "playwright/test"; export const drive = playwright;'
  ),
  'e2e dynamic unscoped Playwright import': e2eImport(
    'export const load = () => import("@playwright/test/reporter");',
    'export const load = () => import("playwright/test");'
  ),
  'throw in a recipe': {
    file: 'scripts/verify-krab/probe.ts',
    valid:
      'export const fail = () => Promise.reject(new Error("unavailable"));',
    invalid:
      'export function fail(): never { throw new Error("unavailable"); }',
    diagnostic: 'Use Effect failure APIs instead of throw'
  },

  'code depth boundary': sharedCode(
    'max-depth',
    'export function depth(n: number) { if (n > 0) { if (n > 1) { if (n > 2) { return n; } } } return 0; }',
    'export function depth(n: number) { if (n > 0) { if (n > 1) { if (n > 2) { if (n > 3) { return n; } } } } return 0; }'
  ),
  'callback depth boundary': sharedCode(
    'max-nested-callbacks',
    'export const result = [1].map(a => [2].map(b => a + b));',
    'export const result = [1].map(a => [2].map(b => [3].map(c => a + b + c)));'
  ),
  'nested ternaries': sharedCode(
    'no-nested-ternary',
    'export const choose = (a: boolean) => a ? 1 : 0;',
    'export const choose = (a: boolean, b: boolean) => a ? 1 : b ? 2 : 0;'
  ),

  'word limit in markup': markupWordLimit(
    '<script lang="ts">import { Button } from "@ui-sdk/svelte/button"; const count = 1;</script><p class="px-4 text-muted-foreground max-[22rem]:text-base">{count} in the <strong>water</strong></p><Button aria-label="One more kept">+</Button>',
    '<p>Leave both empty if nothing counted</p>'
  ),
  'word limit in feature scripts': onWaterCode(
    'the limit is 5',
    'export const undo = (name: string) => `Couldn\'t undo, ${name} is gone`;\nexport const failure = new Error("Storage refused the write. Retry the transaction later.");\nexport const style = "min-h-12 w-full rounded-control border px-3";',
    'export const hint = "Saving gives it the next pot number";'
  ),
  'word limit in hyphenated text': markupWordLimit(
    '<script lang="ts">const style = "min-h-12 w-full rounded-control border px-3";</script><p class={style}>day-one trip ready</p>',
    '<p>day-one trip is ready for the water today</p>'
  ),
  'word limit in attribute expressions': markupWordLimit(
    "<script lang=\"ts\">import { Button } from '@ui-sdk/svelte/button'; let { mode, labels, pick }: { mode: string; labels: Record<string, string>; pick: (query: string) => string } = $props();</script><Button aria-label={mode === 'day-one trip is ready for the water today' ? 'Drop' : 'Wait'} title={labels['day-one trip is ready for the water today']} class={mode ? 'min-h-12 w-full rounded-control border px-3' : 'px-3'}>{pick('[data-pot=\"saving gives it the next number\"]')}</Button>",
    `${readyProp}<p aria-label={ready ? 'day-one trip is ready for the water today' : 'Drop'}>Drop</p>`
  ),
  'second person in expressions with symbols': onWaterMarkup(
    'you or your',
    `${readyProp}<p title={ready ? 'Depth = 0' : 'Depth'}>{ready || 'Depth = 0'}</p>`,
    `${readyProp}<p aria-label={ready ? 'Check your depth = 0' : 'Depth'}>Depth</p>`
  ),
  'word limit in text expressions': markupWordLimit(
    `${readyProp}<p>{ready ? 'day-one trip ready' : 'Wait'}</p>`,
    `${readyProp}<p>{ready ? 'day-one trip is ready for the water today' : 'Wait'}</p>`
  ),
  'word limit beside style directives': markupWordLimit(
    `${readyProp}<div style:grid-template-columns={ready ? '[a] 1fr [b] 1fr [c] 1fr [d]' : '1fr'} style:grid-template-rows="{ready ? '[a] 1fr [b] 1fr [c] 1fr [d]' : '1fr'}">{ready ? 'Depth' : 'Wait'}</div>`,
    `${readyProp}<div style:grid-template-columns={ready ? '[a] 1fr [b] 1fr [c] 1fr [d]' : '1fr'}>{ready ? 'day-one trip is ready for the water today' : 'Wait'}</div>`
  ),
  'word limit in mixed attributes': markupWordLimit(
    `<script lang="ts">import { Button } from '@ui-sdk/svelte/button'; let { ready, count }: { ready: boolean; count: number } = $props();</script><Button aria-label="Delete {ready ? 'trip' : 'day'} and all drops" title="Pot {count}{ready ? 'a' : 'b'} kept here today">Delete</Button>`,
    `${readyProp}<p aria-label="Delete {ready ? 'this trip' : 'trip'} and all drops">Delete</p>`
  ),
  'word limit in mixed text': markupWordLimit(
    `${countProps}<p>Delete {ready ? 'trip' : 'day'} and all drops</p><p>Pot {count}{ready ? 'a' : 'b'} kept here today</p>`,
    `${readyProp}<p>Delete {ready && 'this trip'} and all drops</p>`
  ),
  'word limit across choices': onWaterMarkup(
    'has 6 words',
    `<script lang="ts">import { Button } from '@ui-sdk/svelte/button'; let { a, b }: { a: boolean; b: boolean } = $props();</script><Button aria-label="one two three{a ? 'A' : ' A'}{b ? 'B' : ' B'}">Drop</Button>`,
    `${choiceProps}<p aria-label="one two three four{a ? 'A' : ' A'}{b ? 'B' : ' B'}">Drop</p>`
  ),
  'punctuation across choices': onWaterMarkup(
    'sentence punctuation',
    `${choiceProps}<p>{a ? 'v1.2' : 'v1'} {b ? 'Ready?' : 'Set'}</p>`,
    `${choiceProps}<p>{a ? 'Saved' : 'Saved.'}{b ? 'x' : ' x'}</p>`
  ),
  'word limit in asserted strings': onWaterCode(
    'the limit is 5',
    'export type Hint = "Saving gives it the next pot number";\nexport const hint = "Next pot" as const;\nexport const style = "min-h-12 w-full rounded-control border px-3" as const;\nexport const query = \'[data-pot="saving gives it the next number"]\' satisfies string;',
    'export const hint = "Saving gives it the next pot number" as const;'
  ),
  'sentence punctuation': onWaterMarkup(
    'sentence punctuation',
    '<h2>Delete this trip?</h2>',
    '<p>Position ready.</p>'
  ),
  'second person in text': onWaterMarkup(
    'you or your',
    '<p>Finding position</p>',
    '<p>Finding your position</p>'
  ),
  'second person in text with symbols': onWaterMarkup(
    'you or your',
    '<p>Depth = 0</p>',
    '<p>Check your depth = 0</p>'
  ),
  'second person in attributes with symbols': onWaterMarkup(
    'you or your',
    '<p title="Depth = 0">Depth</p>',
    '<p title="Check your depth = 0">Depth</p>'
  ),
  'em dash in an attribute': onWaterMarkup(
    'em or en dash',
    '<p title="Pot 3, Day 1">Pot 3</p>',
    '<p title="Pot 3 — Day 1">Pot 3</p>'
  ),

  'IndexedDB belongs to trip': {
    file: 'src/lib/features/trip/probe.ts',
    invalidFile: onWaterScript,
    valid: 'export const deps = { idb: indexedDB };\n',
    invalid: 'export const deps = { idb: indexedDB };\n',
    diagnostic: 'Access indexedDB only in trip'
  },
  'IndexedDB in Svelte markup': compassMarkup(
    'Access indexedDB only in trip',
    '<p>{typeof window.navigator}</p>\n',
    '<p>{typeof window.indexedDB}</p>\n'
  ),
  'localStorage in shared code': sharedCode(
    'Access localStorage only in shared/local-setting.ts',
    'export const read = (localStorage: Storage) => localStorage.length;\n',
    "export const read = () => globalThis['localStorage'].length;\n"
  ),
  'sessionStorage in Svelte scripts': {
    file: 'src/lib/features/cloud-sync/Probe.svelte',
    invalidFile: onWaterComponent,
    valid:
      '<script lang="ts">const count = sessionStorage.length;</script>\n<p>{count}</p>\n',
    invalid:
      '<script lang="ts">const count = sessionStorage.length;</script>\n<p>{count}</p>\n',
    diagnostic: 'Access sessionStorage only in cloud-sync'
  },
  'Clerk dynamic import': {
    file: 'src/lib/features/cloud-sync/probe.ts',
    invalidFile: mapScript,
    valid: "export const load = () => import('@clerk/clerk-js');\n",
    invalid: "export const load = () => import('@clerk/clerk-js');\n",
    diagnostic: 'Import @clerk/clerk-js only in cloud-sync'
  },
  'Convex import outside tests': {
    file: 'src/lib/features/on-water/probe.test.ts',
    invalidFile: onWaterScript,
    valid:
      "import type { ConvexHttpClient } from 'convex/browser';\nexport type Client = ConvexHttpClient;\nexport const db = indexedDB;\n",
    invalid:
      "import type { ConvexHttpClient } from 'convex/browser';\nexport type Client = ConvexHttpClient;\n",
    diagnostic: 'Import convex/browser only in cloud-sync'
  },
  'private trip import by alias': tripFromLocation(
    importTrip('#lib/features/trip/index.js'),
    importTrip('#lib/features/trip/types.js')
  ),
  'private trip import by relative path': tripFromLocation(
    "import type { LocationPermission } from './position-watch.svelte';\nimport type { Trip } from '../trip/index';\nexport type Probe = [LocationPermission, Trip];\n",
    importTrip('../trip/types')
  ),
  'private trip re-export': tripFromLocation(
    "export type { Trip } from '#lib/features/trip/index.js';\nexport const probe = 1;\n",
    "export type { Trip } from '#lib/features/trip/types.js';\nexport const probe = 1;\n"
  ),
  'private trip import type': tripFromLocation(
    "export type Probe = import('#lib/features/trip/index.js').Trip;\n",
    "export type Probe = import('#lib/features/trip/types.js').Trip;\n"
  ),
  'dynamic private map import': onWaterCode(
    'Import feature map through its public entrypoint',
    "export const load = () => import('#lib/features/map/index.js');\n",
    "export const load = () => import('#lib/features/map/ChartMap.svelte');\n"
  ),
  'private trip import in a Svelte script': onWaterMarkup(
    tripEntrypoint,
    '<script lang="ts">\n  import type { Trip } from \'#lib/features/trip/index.js\';\n\n  let { trip }: { trip: Trip } = $props();\n</script>\n\n<p>{typeof trip}</p>\n',
    '<script lang="ts">\n  import type { Trip } from \'#lib/features/trip/types.js\';\n\n  let { trip }: { trip: Trip } = $props();\n</script>\n\n<p>{typeof trip}</p>\n'
  ),
  'private map import in markup': onWaterMarkup(
    'Import feature map through its public entrypoint',
    "{#await import('#lib/features/map/index.js') then loaded}\n  <p>{typeof loaded}</p>\n{/await}\n",
    "{#await import('#lib/features/map/ChartMap.svelte') then loaded}\n  <p>{typeof loaded}</p>\n{/await}\n"
  ),
  'private trip import in a recipe': {
    file: 'scripts/verify-krab/probe.ts',
    valid: importTrip('../../src/lib/features/trip/index'),
    invalid: importTrip('../../src/lib/features/trip/types'),
    diagnostic: tripEntrypoint
  },
  'private trip import by parent traversal': tripFromLocation(
    importTrip('#lib/features/location/../trip/index.js'),
    importTrip('#lib/features/location/../trip/types.js')
  ),
  'private trip import by root path': tripFromLocation(
    importTrip('/src/lib/features/trip/index.js'),
    importTrip('/src/lib/features/trip/types.js')
  ),
  'private trip require': commonJS(
    tripEntrypoint,
    "require('../../src/lib/features/trip/index.js');\n",
    "require('../../src/lib/features/trip/types.js');\n"
  ),
  'aliased require': commonJS(
    'Call require directly',
    "require('../../src/lib/features/trip/index.js');\n",
    "const load = require;\nload('../../src/lib/features/trip/storage.js');\n"
  ),
  'computed require': commonJS(
    'Give require() a literal path',
    "require('./run.ts');\n",
    'module.exports = (name) => require(name);\n'
  ),
  'computed dynamic import': mapCode(
    'Give import() a literal path',
    'export const load = () => import(`./types`);\n',
    'export const load = (name: string) => import(`./${name}`);\n'
  ),
  'import.meta.glob': mapCode(
    'import.meta.glob hides imports',
    'export const url = import.meta.url;\n',
    "export const modules = import.meta.glob('../trip/*.ts');\n"
  ),
  'computed import.meta.glob': mapCode(
    'import.meta.glob hides imports',
    "export const url = import.meta['url'];\n",
    "export const modules = import.meta['glob']('../trip/*.ts');\n"
  ),
  'feature import in shared code': sharedCode(
    'src/lib/shared must not import a feature',
    "import type { LatLon } from './lat-lon';\nexport type Probe = LatLon;\n",
    importTrip('#lib/features/trip/index.js')
  ),

  'module outside features and shared': {
    file: sharedScript,
    invalidFile: 'src/lib/probe.ts',
    valid: namedExport,
    invalid: namedExport,
    diagnostic: 'is outside the application layout'
  },
  'undeclared feature folder': {
    file: mapScript,
    invalidFile: 'src/lib/features/probe/probe.ts',
    valid: namedExport,
    invalid: namedExport,
    diagnostic: 'Feature probe is not declared'
  },
  'forbidden feature dependency': {
    file: 'src/lib/features/location/probe.ts',
    invalidFile: 'src/lib/features/trip/probe.ts',
    valid:
      "export type { Trip } from '#lib/features/trip/index.js';\nexport const probe = 1;\n",
    invalid:
      "export { readiness } from '#lib/features/location/index.js';\nexport const probe = 1;\n",
    diagnostic: 'Feature trip may not import feature location'
  },
  'second map entrypoint': {
    file: 'src/lib/features/map/policy/index.js',
    invalidFile: 'src/lib/features/map/index.js',
    exact: true,
    valid: namedExport,
    invalid: namedExport,
    diagnostic: 'is the only entrypoint file of feature map'
  },
  'default export by name': mapCode(
    'Export a named value instead of a default export',
    namedExport,
    'const probe = 1;\nexport { probe as default };\n'
  ),
  'default export declaration': mapCode(
    'Export a named value instead of a default export',
    namedExport,
    'export default 1;\n'
  ),
  'wildcard re-export': mapCode(
    'Export each name explicitly instead of export *',
    "import { accuracyArea } from './accuracy';\nexport const probe = accuracyArea;\n",
    "export * from './accuracy';\nexport const probe = 1;\n"
  ),
  'private re-export': mapCode(
    'This file only re-exports other modules',
    "export { accuracyArea } from './accuracy';\nexport const probe = 1;\n",
    "export { accuracyArea } from './accuracy';\n"
  ),
  'private import then re-export': mapCode(
    'This file only re-exports other modules',
    "import { accuracyArea } from './accuracy';\nexport const probe = accuracyArea;\n",
    "import { accuracyArea } from './accuracy';\nexport { accuracyArea };\n"
  ),
  'private .mjs re-export': {
    file: 'src/lib/features/map/probe.mjs',
    valid:
      "export { accuracyArea } from './accuracy.js';\nexport const probe = 1;\n",
    invalid: "export { accuracyArea } from './accuracy.js';\n",
    diagnostic: 'This file only re-exports other modules'
  },

  'route script statement': route(
    'Move this statement into a feature',
    page(''),
    page("\n  $effect(() => {\n    document.title = 'Krab';\n  });")
  ),
  'route module statement': {
    file: 'src/routes/+layout.ts',
    valid: 'export const ssr = false;\n',
    invalid:
      "export const ssr = false;\nexport const load = () => ({ title: 'Krab' });\n",
    diagnostic: 'Move this statement into a feature'
  },
  'route markup block': route(
    'Move this block into a feature',
    page(''),
    page('', '{#if Math.random() > 0}\n  <OnWater />\n{/if}\n')
  ),
  'route markup function': route(
    'Move this function into a feature',
    page(''),
    page(
      '',
      '<OnWater />\n<button onclick={() => history.back()}>Back</button>\n'
    )
  ),
  'route style block': route(
    'Move this style block into a feature',
    page(''),
    page('', '<OnWater />\n\n<style>\n  p {\n    margin: 0;\n  }\n</style>\n')
  ),
  'non-route file in routes': {
    file: routePage,
    invalidFile: 'src/routes/helper.js',
    valid: page(''),
    invalid: "export const title = 'Krab';\n",
    diagnostic: 'is not a SvelteKit route file'
  },
  'route markup expression': route(
    'Move this expression into a feature',
    page(
      '\n  let { data }: { data: { title: string } } = $props();',
      '<OnWater />\n<p title={data.title}>{data.title}</p>\n'
    ),
    page('', '<OnWater />\n<p>{localStorage.length}</p>\n')
  ),
  'route markup call': {
    file: 'src/routes/+layout.svelte',
    valid: layout(),
    invalid: layout('<p>{Math.max(1, 2)}</p>\n'),
    diagnostic: 'Move this expression into a feature'
  },
  'route snippet': route(
    'Move this block into a feature',
    page(''),
    page('', '{#snippet header()}\n  <p>Krab</p>\n{/snippet}\n<OnWater />\n')
  ),
  'route prop default': route(
    'Move this prop default into a feature',
    page(
      '\n  let { form = null }: { form?: string | null } = $props();',
      '<OnWater />\n<p>{form}</p>\n'
    ),
    page(
      "\n  let { form = localStorage.getItem('form') }: { form?: string | null } = $props();",
      '<OnWater />\n<p>{form}</p>\n'
    )
  ),
  'route-local import': route(
    'Move this route-local import into a feature',
    page("\n  import '../../app.css';"),
    page("\n  import Helper from './Helper.svelte';", '<Helper />\n')
  ),

  'Svelte accessibility warning': {
    file: sharedComponent,
    warningOnly: true,
    valid: '<img src="/pot.png" alt="Pot" />\n',
    invalid: '<img src="/pot.png" />\n',
    command: 'check',
    diagnostic: 'a11y_missing_attribute'
  },

  'raw class color': onWaterMarkup(
    'Raw color in text-[#1a2e2b]',
    withClasses('text-map-ink'),
    withClasses('text-[#1a2e2b]')
  ),
  'raw Compass script color': {
    file: 'src/lib/features/compass/probe.ts',
    valid: "export const ink = 'var(--map-ink)';\n",
    invalid: "export const ink = '#1a2e2b';\n",
    diagnostic: 'Raw color in #1a2e2b'
  },
  'raw inline color': sharedMarkup(
    'Raw color in color: rgb(26 46 43)',
    '<p style="color: var(--foreground)">Pot</p>\n',
    '<p style="color: rgb(26 46 43)">Pot</p>\n'
  ),
  'raw style block color': onWaterMarkup(
    'Raw color in color: #1a2e2b',
    '<p class="probe">Pot</p>\n\n<style>\n  .probe {\n    color: var(--foreground);\n  }\n</style>\n',
    '<p class="probe">Pot</p>\n\n<style>\n  .probe {\n    color: #1a2e2b;\n  }\n</style>\n'
  ),
  'Tailwind palette color': onWaterMarkup(
    'backdrop:bg-black/40 uses the Tailwind palette',
    withClasses('backdrop:bg-scrim/40'),
    withClasses('backdrop:bg-black/40')
  ),
  'text size off the type scale': onWaterMarkup(
    'text-lg is off the type scale',
    withClasses('text-center text-control text-muted-foreground'),
    withClasses('text-lg')
  ),
  'arbitrary font size in a script': onWaterCode(
    'text-[17px] is off the type scale',
    "export const size = 'text-display leading-tight';\n",
    "export const size = 'text-[17px] leading-tight';\n"
  ),
  'raw inline font size': sharedMarkup(
    'font-size: 17px is off the type scale',
    '<p style="font-size: var(--text-control)">Pot</p>\n',
    '<p style="font-size: 17px">Pot</p>\n'
  ),
  'arbitrary class spacing': compassMarkup(
    'px-[13px] is off the spacing scale',
    withClasses('-mx-1 mt-auto gap-x-2.5 p-px px-edge'),
    withClasses('px-[13px]')
  ),
  'raw spacing in a style directive': onWaterMarkup(
    'padding: 13px is off the spacing scale',
    '<p style:padding="var(--spacing-edge)">Pot</p>\n',
    '<p style:padding="13px">Pot</p>\n'
  ),
  'safe-area layout exemption': onWaterMarkup(
    'pb-[max(0.5rem,var(--safe-area-inset-bottom))] is off the spacing scale',
    '<p\n  class="pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]"\n  style="padding-top: calc(0.75rem + env(safe-area-inset-top))"\n>\n  Pot\n</p>\n',
    withClasses('pb-[max(0.5rem,var(--safe-area-inset-bottom))]')
  ),
  'arbitrary font-size property': onWaterMarkup(
    '[font-size:17px] is off the type scale',
    withClasses('[font-size:var(--text-control)]'),
    withClasses('[font-size:17px]')
  ),
  'arbitrary padding property': compassMarkup(
    '[padding:13px] is off the spacing scale',
    withClasses('[padding:var(--spacing-edge)]'),
    withClasses('[padding:13px]')
  ),
  'named color in a utility': sharedMarkup(
    'Raw color in bg-[tomato]',
    withClasses('bg-[var(--color-card)]'),
    withClasses('bg-[tomato]')
  ),
  'undeclared color token': onWaterMarkup(
    '--color-red-500 is not declared in the global stylesheet',
    withClasses('bg-(--color-card)'),
    withClasses('bg-(--color-red-500)')
  ),
  'undeclared inline text token': sharedMarkup(
    '--text-lg is not declared in the global stylesheet',
    '<p style="font-size: var(--text-title)">Pot</p>\n',
    '<p style="font-size: var(--text-lg)">Pot</p>\n'
  ),
  'undeclared spacing token': compassMarkup(
    '--spacing-wide is not declared in the global stylesheet',
    withClasses('px-[var(--spacing-edge)]'),
    withClasses('px-[var(--spacing-wide)]')
  ),
  'SVG paint attribute': sharedMarkup(
    'SVG paint white',
    icon('fill="url(#cone)"'),
    icon('fill="white"')
  ),
  'SVG paint declaration': sharedMarkup(
    'SVG paint fill: red',
    icon('style="fill: url(#fade)"'),
    icon('style="fill: red"')
  ),
  'map markup colors': {
    file: 'src/lib/features/map/Probe.svelte',
    valid: withClasses('bg-map-sea text-map-ink'),
    invalid: withClasses('bg-[#d5e2e0] text-map-ink'),
    diagnostic: 'Raw color in bg-[#d5e2e0]'
  },
  'route markup colors': route(
    'Raw color in text-[#1a2e2b]',
    page('', '<OnWater />\n<p class="text-map-ink">Pot</p>\n'),
    page('', '<OnWater />\n<p class="text-[#1a2e2b]">Pot</p>\n')
  ),
  'class props and element identifiers': onWaterMarkup(
    'Raw color in bg-[tomato]',
    '<script lang="ts">import { Input } from "@ui-sdk/svelte/input";</script><label for="text-depth">Depth</label>\n<Input id="text-depth" name="gap-row" data-part="text-depth" />\n',
    '<p panelClass="bg-[tomato]">Pot</p>\n'
  ),
  'class values in object properties': onWaterCode(
    'text-[17px] is off the type scale',
    "export const parts = { 'text-depth': 'text-control' };\nexport type Tone = 'text-depth';\n",
    "export const parts = { 'text-depth': 'text-[17px]' };\n"
  ),
  'parenthesized text color token': sharedMarkup(
    '--color-red-500 is not declared in the global stylesheet',
    withClasses('text-(--color-muted-foreground)'),
    withClasses('text-(--color-red-500)')
  ),
  'named color between underscores': compassMarkup(
    'Raw color in shadow-[0_0_0_2px_tomato]',
    withClasses('shadow-[0_0_0_2px_var(--color-border)]'),
    withClasses('shadow-[0_0_0_2px_tomato]')
  ),
  'raw color in an @apply list': onWaterMarkup(
    'Raw color in hover:bg-[#1a2e2b]',
    '<p class="probe">Pot</p>\n\n<style>\n  .probe {\n    @apply bg-card px-edge text-control;\n  }\n</style>\n',
    '<p class="probe">Pot</p>\n\n<style>\n  .probe {\n    @apply hover:bg-[#1a2e2b];\n  }\n</style>\n'
  ),

  'bits-ui in the bait command': {
    file: 'src/lib/features/on-water/bait-command/command.svelte',
    valid:
      '<script lang="ts">\n  import { Command } from \'@ui-sdk/svelte/command\';\n</script>\n\n<Command />\n',
    invalid:
      '<script lang="ts">\n  import { Command } from \'bits-ui\';\n</script>\n\n<Command.Root />\n',
    diagnostic: 'Importing bits-ui brings bits-ui back'
  },
  'bits-ui through createRequire': sharedCode(
    'Importing bits-ui brings bits-ui back',
    "import { createRequire } from 'node:module';\n\nconst load = createRequire(import.meta.url);\nexport const effect: unknown = load('effect');\n",
    "import { createRequire } from 'node:module';\n\nconst load = createRequire(import.meta.url);\nexport const controls: unknown = load('bits-ui');\n"
  ),
  'dynamic bits-ui import': sharedCode(
    'Importing bits-ui brings bits-ui back',
    "export const load = () => import('effect');\n",
    "export const load = () => import('bits-ui');\n"
  ),
  'bits-ui through import.meta.resolve': sharedCode(
    'Importing bits-ui brings bits-ui back',
    "export const known = (name: string) => name.startsWith('bits-ui');\n",
    "export const where = import.meta.resolve('bits-ui');\n"
  ),
  'bits-ui package import alias': {
    file: 'src/lib/shared/probe-imports/package.json',
    invalidFile: 'src/lib/shared/probe-imports/probe.ts',
    exact: true,
    valid: '{\n  "imports": { "#controls": "bits-ui" }\n}\n',
    invalid: "export const load = () => import('#controls');\n",
    diagnostic: 'Importing #controls brings bits-ui back'
  },
  'shadcn-svelte dependency': {
    file: 'probe-ui-sdk/package.json',
    invalidFile: 'probe-shadcn/package.json',
    exact: true,
    valid: '{\n  "devDependencies": { "@ui-sdk/svelte": "0.1.0-beta.17" }\n}\n',
    invalid: '{\n  "devDependencies": { "shadcn-svelte": "1.0.0" }\n}\n',
    diagnostic: 'shadcn-svelte in devDependencies'
  },
  'bits-ui dependency': {
    file: 'probe-ui-sdk-dependency/package.json',
    invalidFile: 'probe-bits-ui-dependency/package.json',
    exact: true,
    valid: '{\n  "dependencies": { "@ui-sdk/svelte": "0.1.0-beta.17" }\n}\n',
    invalid: '{\n  "dependencies": { "bits-ui": "2.21.0" }\n}\n',
    diagnostic: 'bits-ui in dependencies brings bits-ui back'
  },
  'npm alias for shadcn-svelte': {
    file: 'probe-alias/package.json',
    invalidFile: 'probe-shadcn-alias/package.json',
    exact: true,
    valid: '{\n  "dependencies": { "effect": "npm:effect@4.1.2" }\n}\n',
    invalid: '{\n  "dependencies": { "ui": "npm:shadcn-svelte@1.0.0" }\n}\n',
    diagnostic: 'ui in dependencies aliases shadcn-svelte'
  },
  'npm alias for bits-ui': {
    file: 'probe-bits-ui/package.json',
    invalidFile: 'probe-bits-ui-alias/package.json',
    exact: true,
    valid:
      '{\n  "dependencies": { "@ui-sdk/svelte": "npm:@ui-sdk/svelte@0.1.0-beta.17" }\n}\n',
    invalid: '{\n  "dependencies": { "controls": "npm:bits-ui@2.21.0" }\n}\n',
    diagnostic: 'controls in dependencies aliases bits-ui'
  },
  'raw native button in feature': onWaterMarkup(
    'Use UiButton or @ui-sdk/svelte/button instead of a raw <button>',
    '<script lang="ts">import { Button } from \'@ui-sdk/svelte/button\';</script>\n<Button>Drop</Button>\n',
    '<button type="button">Drop</button>\n'
  ),
  'raw native dialog in feature': onWaterMarkup(
    'Use @ui-sdk/svelte/dialog, @ui-sdk/svelte/drawer, or @ui-sdk/svelte/alert-dialog instead of a raw <dialog>',
    '<script lang="ts">import { Dialog } from \'@ui-sdk/svelte/dialog\';</script>\n<Dialog open={false} />\n',
    '<dialog open><p>Drop</p></dialog>\n'
  ),
  'data-testid in Svelte markup': onWaterMarkup(
    'Remove data-testid',
    '<p data-drop="1">Pot</p>\n',
    '<p data-testid="pot">Pot</p>\n'
  ),
  'global test hook in production code': sharedCode(
    'Remove global test hook window.__krab',
    'export const href = () => window.location.href;\n',
    '(window as unknown as Record<string, unknown>).__krab = 1;\n'
  ),
  'shadcn-svelte registry': {
    file: 'probe-registry/package.json',
    invalidFile: 'probe-registry/components.json',
    exact: true,
    valid: '{\n  "name": "probe"\n}\n',
    invalid:
      '{\n  "$schema": "https://shadcn-svelte.com/schema.json",\n  "registry": "https://shadcn-svelte.com/registry"\n}\n',
    diagnostic: 'components.json is shadcn-svelte registry scaffolding'
  },

  'missing CI timeout': {
    file: '.github/workflows/ci.yml',
    valid: workflow('    timeout-minutes: 5\n'),
    invalid: workflow(''),
    diagnostic: 'Job b must set timeout-minutes to at most 5'
  },
  'CI timeout over five minutes': {
    file: '.github/workflows/ci.yml',
    valid: workflow('    timeout-minutes: 4\n'),
    invalid: workflow('    timeout-minutes: 6\n'),
    diagnostic: 'Job b must set timeout-minutes to at most 5'
  },
  'CI job dependency': {
    ...serialJob,
    invalid: workflow('    timeout-minutes: 5\n    needs: a\n')
  },
  'CI job concurrency group': {
    ...serialJob,
    invalid: workflow('    timeout-minutes: 5\n    concurrency: shared\n')
  },
  'CI matrix parallelism limit': {
    ...serialJob,
    invalid: workflow(
      '    timeout-minutes: 5\n    strategy:\n      max-parallel: 1\n      matrix:\n        shard: [1, 2]\n'
    )
  },
  'aliased CI matrix parallelism limit': {
    ...serialJob,
    invalid: `on: push\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    strategy: &serial\n      max-parallel: 1\n      matrix:\n        shard: [1, 2]\n    steps:\n      - run: true\n  b:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    strategy: *serial\n    steps:\n      - run: true\n`
  },

  'non-mutating formatting': {
    file: 'probe.json',
    valid: '{\n  "value": 1\n}\n',
    invalid: '{"value":1}',
    command: 'format:check',
    diagnostic: 'probe.json'
  },
  'theme class order in cn': {
    file: 'src/Probe.svelte',
    valid:
      '<script lang="ts">\n  const style = cn(\'flex bg-map-sea\');\n</script>\n\n<p class={style}>Pot</p>\n',
    invalid:
      '<script lang="ts">\n  const style = cn(\'bg-map-sea flex\');\n</script>\n\n<p class={style}>Pot</p>\n',
    command: 'format:check',
    diagnostic: 'Probe.svelte'
  },
  'theme class order in tv': {
    file: 'src/Probe.svelte',
    valid:
      '<script lang="ts">\n  const button = tv({ base: \'flex bg-map-sea\' });\n</script>\n\n<p class={button()}>Pot</p>\n',
    invalid:
      '<script lang="ts">\n  const button = tv({ base: \'bg-map-sea flex\' });\n</script>\n\n<p class={button()}>Pot</p>\n',
    command: 'format:check',
    diagnostic: 'Probe.svelte'
  }
};
const writable = (entry: string) =>
  entry === '$app' || (entry.startsWith('.') && entry !== '.bin');
const fixtures = Object.entries(cases).map(([name, row], index) => {
  const variantFile = (variant: 'valid' | 'invalid') => {
    const file =
      variant === 'invalid' ? (row.invalidFile ?? row.file) : row.file;
    const tag = `policy-${String(index)}-${variant}`;
    if (row.exact) return file;
    return basename(file).startsWith('+')
      ? join(dirname(file), tag, basename(file))
      : join(dirname(file), `${tag}-${basename(file)}`);
  };
  return {
    name,
    ...row,
    command: row.command ?? 'lint',
    valid: { file: variantFile('valid'), text: row.valid },
    invalid: { file: variantFile('invalid'), text: row.invalid }
  };
});
type Diagnostic = { file: string; text: string; warning?: boolean };
const diagnostics: Record<
  Command,
  (output: string, copy: string) => Diagnostic[]
> = {
  lint: (output) =>
    output.split('\n').flatMap((line) => {
      const file =
        /^(?:lint:[\w-]+\s*\|\s*)?(?:(?:ERROR|WARNING|WARN) )?([^\s:]+):\d+:\d+/.exec(
          line
        )?.[1];
      return file ? [{ file, text: line }] : [];
    }),
  check: (output, copy) =>
    output.split('\n').flatMap((line, at, lines) => {
      const machine = /^\d+ (ERROR|WARNING) "([^"]+)" /.exec(line);
      if (machine)
        return [
          { file: machine[2], text: line, warning: machine[1] === 'WARNING' }
        ];
      const human = /^(\/.+):\d+:\d+$/.exec(line)?.[1];
      const severity = /^(Error|Warn): /.exec(lines[at + 1] ?? '')?.[1];
      if (human === undefined || severity === undefined) return [];
      const end = lines.indexOf('', at);
      return [
        {
          file: relative(copy, human),
          text: lines.slice(at, end === -1 ? undefined : end).join('\n'),
          warning: severity === 'Warn'
        }
      ];
    }),
  'format:check': (output) =>
    output.split('\n').flatMap((line) => {
      const file = /^(\S.*) \([\d.]+m?s\)$/.exec(line)?.[1];
      return file === undefined ? [] : [{ file, text: line }];
    })
};
const run = (copy: string, ...args: string[]) =>
  new Promise<{ status: number | null; output: string }>((resolve, reject) => {
    if (stopping) return;
    const child = spawn('bun', ['run', ...args], { cwd: copy, detached: true });
    const group = child.pid;
    if (group !== undefined) running.add(group);
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => {
      if (stopping) return;
      if (group !== undefined) running.delete(group);
      resolve({ status, output });
    });
  });
const copyOf = async (name: string, command: Command) => {
  const copy = join(root, name);
  await mkdir(copy);
  const paths = ['package.json', '.gitignore'];
  if (command === 'format:check') paths.push('.oxfmtrc.json', 'src/app.css');
  else paths.push('tsconfig.json', 'vite.config.ts', 'src/app.html');
  if (command === 'check') paths.push('src/service-worker');
  if (command === 'lint')
    paths.push(
      'scripts',
      '.oxlintrc.json',
      'src/app.css',
      'e2e/builds.ts',
      'e2e/convex-relay.ts',
      'e2e/held-geolocation.ts',
      'convex',
      'playwright.config.ts',
      'src/lib/features/trip',
      'src/lib/features/map/accuracy.ts',
      'src/lib/features/map/base-style.ts',
      'src/lib/shared'
    );
  for (const path of paths)
    await cp(path, join(copy, path), {
      recursive: true,
      filter: (file) => file !== 'scripts/verify-krab'
    });
  await mkdir(join(copy, 'node_modules'));
  for (const entry of await readdir(join(source, 'node_modules')))
    if (!writable(entry))
      await symlink(
        join(source, 'node_modules', entry),
        join(copy, 'node_modules', entry)
      );
  if (command === 'lint') {
    const sync = await run(copy, 'svelte-kit', 'sync');
    assert.equal(sync.status, 0, `svelte-kit sync: ${sync.output}`);
  }
  return copy;
};
type Variant = 'valid' | 'invalid';
const passes: {
  command: Command;
  takes: (row: Pick<PolicyCase, 'warningOnly'>, variant: Variant) => boolean;
}[] = [
  { command: 'lint', takes: () => true },
  {
    command: 'check',
    takes: (row, variant) =>
      (variant === 'invalid') === Boolean(row.warningOnly)
  },
  {
    command: 'check',
    takes: (row, variant) =>
      (variant === 'invalid') !== Boolean(row.warningOnly)
  },
  { command: 'format:check', takes: () => true }
];
const runPass = async (
  { command, takes }: (typeof passes)[number],
  index: number
) => {
  const copy = await copyOf(`pass-${String(index)}`, command);
  const batch = fixtures.filter((row) => row.command === command);
  assert.ok(batch.length > 0, `${command} must have fixtures`);
  const inputs = batch.flatMap((row) =>
    (['valid', 'invalid'] as const)
      .filter((variant) => takes(row, variant))
      .map((variant) => ({ row, variant, ...row[variant] }))
  );
  for (const input of inputs) {
    assert.ok(
      !existsSync(join(copy, input.file)),
      `${input.row.name}: ${input.file} already exists`
    );
    await mkdir(join(copy, dirname(input.file)), { recursive: true });
    await writeFile(join(copy, input.file), input.text);
  }
  const { status, output } = await run(copy, command);
  const invalid = inputs.filter((input) => input.variant === 'invalid');
  assert.equal(
    status,
    invalid.length > 0 ? 1 : 0,
    `${command} with ${inputs.map((input) => input.variant).join(', ')} fixtures: ${output}`
  );
  const found = diagnostics[command](stripVTControlCharacters(output), copy);
  const expected = new Set(invalid.map((input) => input.file));
  for (const diagnostic of found)
    assert.ok(
      expected.has(diagnostic.file),
      `${command}: unexpected diagnostic for ${diagnostic.file}: ${output}`
    );
  for (const input of invalid)
    assert.ok(
      found.some(
        (diagnostic) =>
          diagnostic.file === input.file &&
          diagnostic.text.includes(input.row.diagnostic) &&
          (!input.row.warningOnly || diagnostic.warning === true)
      ),
      `${input.row.name}: ${command} did not report "${input.row.diagnostic}" for ${input.file}\n${output}`
    );
  for (const input of inputs) {
    assert.equal(
      await readFile(join(copy, input.file), 'utf8'),
      input.text,
      `${input.row.name}: ${command} rewrote input`
    );
    if (input.variant === 'invalid') console.log(`PASS ${input.row.name}`);
  }
  await rm(copy, { recursive: true, force: true });
};
await Promise.all(passes.map(runPass)).catch((error: unknown) => {
  console.error(error);
  return stop(1);
});
cleanup();
