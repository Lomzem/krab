import { featureBoundaries } from './feature-boundaries.ts';
import { uiSdkPriority } from './ui-sdk-priority.ts';
import { sourceRules } from './source-rules.ts';
import { chromeTokens } from './chrome-tokens.ts';
import uiCopy from './ui-copy.ts';

export default {
  meta: { name: 'krab' },
  rules: {
    'feature-boundaries': featureBoundaries,
    'ui-sdk-priority': uiSdkPriority,
    source: sourceRules,
    'chrome-tokens': chromeTokens,
    ...uiCopy.rules
  }
};
