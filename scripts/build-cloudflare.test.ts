import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import {
  CLOUDFLARE_HEADER_RULES,
  CLOUDFLARE_WRANGLER_CONFIG,
  formatCloudflareHeaders,
  writeCloudflareDeployFiles
} from './build-cloudflare.ts';

it('excludes wrangler.json from Git tracking via .gitignore', () => {
  const gitignore = readFileSync('.gitignore', 'utf8')
    .split('\n')
    .map((line) => line.trim());
  expect(gitignore).toContain('/wrangler.json');
  const ignored = spawnSync('git', ['check-ignore', 'wrangler.json'], {
    encoding: 'utf8'
  });
  expect(ignored.status).toBe(0);
  const tracked = spawnSync('git', ['ls-files', 'wrangler.json'], {
    encoding: 'utf8'
  });
  expect(tracked.stdout.trim()).toBe('');
});

it('writes exact wrangler.json and build/_headers from typed constants', () => {
  const root = mkdtempSync(join(tmpdir(), 'krab-cf-'));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const { wranglerPath, headersPath } = writeCloudflareDeployFiles(root);
  const wrangler = JSON.parse(readFileSync(wranglerPath, 'utf8')) as unknown;
  expect(wrangler).toEqual({
    name: 'krab',
    compatibility_date: '2026-11-02',
    assets: {
      directory: './build',
      not_found_handling: 'single-page-application'
    }
  });
  expect(CLOUDFLARE_WRANGLER_CONFIG).toEqual(wrangler);
  expect(readFileSync(headersPath, 'utf8')).toBe(
    '/service-worker.js\n  Cache-Control: no-cache\n/_app/immutable/*\n  Cache-Control: public, max-age=31536000, immutable\n'
  );
  expect(formatCloudflareHeaders(CLOUDFLARE_HEADER_RULES)).toBe(
    readFileSync(headersPath, 'utf8')
  );
});

it('exposes build:cloudflare in package.json', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts?: Record<string, string>;
  };
  expect(pkg.scripts?.['build:cloudflare']).toBe(
    'bun run scripts/build-cloudflare.ts'
  );
});
