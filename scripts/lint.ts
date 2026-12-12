import { plugin } from '@shadcn/lint';
import { lintComponents } from './lint-components.ts';
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import uiCopy from './ui-copy.ts';
import { ciTimeLimit } from './ci-time-limit.ts';
import { featureBoundaries } from './feature-boundaries.ts';
import { chromeTokens } from './chrome-tokens.ts';
import { uiSdkPriority } from './ui-sdk-priority.ts';
import { lintSource, type Policy, type Projection } from './lint-source.ts';
import { sourceRules } from './source-rules.ts';

const uiSdk = { name: 'ui-sdk-priority', rule: uiSdkPriority };
const policiesFor = (file: string): Policy[] => {
  if (file.endsWith('.json')) return [uiSdk];
  if (/\.ya?ml$/.test(file))
    return [{ name: 'ci-time-limit', rule: ciTimeLimit }];
  const policies: Policy[] = [
    uiSdk,
    {
      name: 'feature-boundaries',
      rule: featureBoundaries
    },
    { name: 'source', rule: sourceRules }
  ];
  if (!file.startsWith('src/')) return policies;

  policies.push({ name: 'ui-copy', rule: uiCopy.rules['ui-copy'] });

  policies.push({
    name: 'shadcn/no-raw-colors',
    rule: plugin.rules['no-raw-colors'],
    options: [{ componentImports: ['^@ui-sdk/svelte(?:/|$)'] }]
  });
  if (
    /^src\/(?:routes|lib\/(?:shared|features\/(?:on-water|compass|map)))\//.test(
      file
    )
  )
    policies.push({
      name: 'chrome-tokens',
      rule: chromeTokens,
      options: [{ stylesheet: 'src/app.css' }]
    });
  return policies;
};
const projections = new Map<string, Projection>();
const files = globSync(
  [
    '**/*.svelte',
    '**/{package,components}.json',
    '.github/workflows/*.{yml,yaml}'
  ],
  {
    exclude: [
      'node_modules/**',
      'build/**',
      '.svelte-kit/**',
      '.tools/**',
      '.scratch/**',
      'convex/_generated/**',
      '.git/**'
    ]
  }
);
for (const file of files) {
  const projection: Projection | undefined = file.endsWith('.svelte')
    ? { code: '', positions: new Map(), awaited: new Set() }
    : undefined;
  if (projection) projections.set(file, projection);
  const found = lintSource(
    resolve(file),
    readFileSync(file, 'utf8'),
    policiesFor(file),
    projection
  );
  for (const { rule, line, column, message } of found) {
    console.error(
      `${file}:${String(line)}:${String(column)}: ${rule}: ${message}`
    );
    process.exitCode = 1;
  }
}
if (projections.size) lintComponents(projections);
