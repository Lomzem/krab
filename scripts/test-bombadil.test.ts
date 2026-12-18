import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import {
  buildBombadilArgs,
  formatReplayCommand,
  parseArgs
} from './test-bombadil.ts';

it('parses --reproduce with an explicit single scenario', () => {
  const parsed = parseArgs([
    '--scenario',
    'solo-320',
    '--reproduce',
    '/tmp/solo-320.bin'
  ]);
  expect(parsed.scenarios).toEqual(['solo-320']);
  expect(parsed.reproduce).toBe(resolve('/tmp/solo-320.bin'));
});

it('rejects --reproduce without an explicit single scenario or trace path', () => {
  expect(() => parseArgs(['--reproduce', '/tmp/solo-320.bin'])).toThrow(
    /--reproduce requires an explicit single --scenario/
  );
  expect(() =>
    parseArgs(['--scenario', 'all', '--reproduce', '/tmp/solo-320.bin'])
  ).toThrow(/--reproduce requires an explicit single --scenario/);
  expect(() => parseArgs(['--scenario', 'solo-320', '--reproduce'])).toThrow(
    /--reproduce requires a path to a trace file/
  );
});

it('builds replay CLI arguments without random-run time-limit or exit-on-violation flags', () => {
  const replayArgs = buildBombadilArgs({
    cdpUrl: 'http://127.0.0.1:9222',
    width: 320,
    height: 640,
    duration: '30s',
    tracePath: '/tmp/out/solo-320.reproduce.bin',
    origin: 'http://127.0.0.1:4173',
    specPath: '/work/e2e/bombadil/solo.bombadil.ts',
    reproduce: '/tmp/in/solo-320.bin'
  });
  expect(replayArgs).toContain('--reproduce');
  expect(replayArgs).toContain('/tmp/in/solo-320.bin');
  expect(replayArgs).toContain('--remote-debugger');
  expect(replayArgs).toContain('http://127.0.0.1:9222');
  expect(replayArgs).toContain('--width');
  expect(replayArgs).toContain('320');
  expect(replayArgs).not.toContain('--time-limit');
  expect(replayArgs).not.toContain('--exit-on-violation');
  expect(formatReplayCommand('bombadil', replayArgs)).toContain(
    'bombadil browser test-external --remote-debugger http://127.0.0.1:9222'
  );
});

it('keeps --time-limit and --exit-on-violation for normal exploration runs', () => {
  const exploreArgs = buildBombadilArgs({
    cdpUrl: 'http://127.0.0.1:9222',
    width: 393,
    height: 852,
    duration: '45s',
    tracePath: '/tmp/out/guest-393.bin',
    origin: 'http://127.0.0.1:4173',
    specPath: '/work/e2e/bombadil/guest.bombadil.ts',
    reproduce: null
  });
  expect(exploreArgs).toContain('--time-limit');
  expect(exploreArgs).toContain('45s');
  expect(exploreArgs).toContain('--exit-on-violation');
  expect(exploreArgs).not.toContain('--reproduce');
});
