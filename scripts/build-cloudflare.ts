import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type CloudflareWranglerConfig = {
  readonly name: string;
  readonly compatibility_date: string;
  readonly assets: {
    readonly directory: string;
    readonly not_found_handling: 'single-page-application';
  };
};

export type CloudflareHeaderRule = {
  readonly path: string;
  readonly cacheControl: string;
};

export const CLOUDFLARE_WRANGLER_CONFIG: CloudflareWranglerConfig = {
  name: 'krab',
  compatibility_date: '2026-11-02',
  assets: {
    directory: './build',
    not_found_handling: 'single-page-application'
  }
};

export const CLOUDFLARE_HEADER_RULES: readonly CloudflareHeaderRule[] = [
  {
    path: '/service-worker.js',
    cacheControl: 'no-cache'
  },
  {
    path: '/_app/immutable/*',
    cacheControl: 'public, max-age=31536000, immutable'
  }
];

export const formatCloudflareHeaders = (
  rules: readonly CloudflareHeaderRule[] = CLOUDFLARE_HEADER_RULES
): string =>
  rules
    .map((rule) => `${rule.path}\n  Cache-Control: ${rule.cacheControl}\n`)
    .join('');

export const writeCloudflareDeployFiles = (rootDir = resolve('.')) => {
  const wranglerPath = join(rootDir, 'wrangler.json');
  const buildDir = join(rootDir, 'build');
  const headersPath = join(buildDir, '_headers');
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(
    wranglerPath,
    `${JSON.stringify(CLOUDFLARE_WRANGLER_CONFIG)}\n`
  );
  writeFileSync(headersPath, formatCloudflareHeaders());
  return { wranglerPath, headersPath };
};

if (import.meta.main) {
  const status =
    spawnSync('bun', ['run', 'build'], { stdio: 'inherit' }).status ?? 1;
  if (status !== 0) process.exitCode = status;
  else writeCloudflareDeployFiles();
}
