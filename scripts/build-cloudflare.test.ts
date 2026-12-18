import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

it('keeps wrangler.json ignored and untracked', () => {
  const ignored = spawnSync('git', ['check-ignore', 'wrangler.json'], {
    encoding: 'utf8'
  });
  expect(ignored.status).toBe(0);
  const tracked = spawnSync('git', ['ls-files', 'wrangler.json'], {
    encoding: 'utf8'
  });
  expect(tracked.stdout.trim()).toBe('');
});

const runBuildCloudflare = (buildScript: string) => {
  const root = mkdtempSync(join(tmpdir(), 'krab-cf-'));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: Record<string, string>;
  };
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      scripts: {
        build: buildScript,
        'build:cloudflare': scripts['build:cloudflare']
      }
    })
  );
  symlinkSync(resolve('scripts'), join(root, 'scripts'));
  const run = spawnSync('bun', ['run', 'build:cloudflare'], {
    cwd: root,
    encoding: 'utf8'
  });
  return { root, status: run.status, output: run.stdout + run.stderr };
};

it('bun run build:cloudflare writes wrangler.json and build/_headers after the build', () => {
  const { root, status, output } = runBuildCloudflare(
    'mkdir -p build && echo built > build/index.html'
  );
  expect(status, output).toBe(0);
  expect(readFileSync(join(root, 'build/index.html'), 'utf8')).toBe('built\n');
  expect(JSON.parse(readFileSync(join(root, 'wrangler.json'), 'utf8'))).toEqual(
    {
      name: 'krab',
      compatibility_date: '2026-11-02',
      assets: {
        directory: './build',
        not_found_handling: 'single-page-application'
      }
    }
  );
  expect(readFileSync(join(root, 'build/_headers'), 'utf8')).toBe(
    '/service-worker.js\n  Cache-Control: no-cache\n/_app/immutable/*\n  Cache-Control: public, max-age=31536000, immutable\n'
  );
});

it('bun run build:cloudflare keeps the build exit code and writes no deploy files when the build fails', () => {
  const { root, status } = runBuildCloudflare('exit 3');
  expect(status).toBe(3);
  expect(existsSync(join(root, 'wrangler.json'))).toBe(false);
  expect(existsSync(join(root, 'build/_headers'))).toBe(false);
});
