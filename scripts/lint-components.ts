import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  cpSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Projection } from './lint-source.ts';

type Diagnostic = {
  filename: string;
  message: string;
  code: string;
  labels: { span: { offset: number } }[];
};

export function lintComponents(components: Map<string, Projection>) {
  const root = mkdtempSync(join(tmpdir(), 'krab-svelte-'));
  process.on('exit', () => {
    rmSync(root, { recursive: true, force: true });
  });
  for (const file of ['src', 'tsconfig.json', 'package.json'])
    cpSync(file, join(root, file), { recursive: true });
  for (const folder of ['node_modules', '.svelte-kit'])
    symlinkSync(resolve(folder), join(root, folder));
  const files = [];
  for (const [file, projection] of components) {
    const path = file + '.ts';
    assert.ok(projection.code, `No TypeScript for ${file}`);
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, path), projection.code, { flag: 'wx' });
    files.push(path);
  }
  const result = spawnSync(
    'oxlint',
    [
      '--type-aware',
      '--config',
      resolve('scripts/oxlint-typed.json'),
      '--format',
      'json',
      ...files
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );
  assert.ok(
    result.status === 0 || result.status === 1,
    result.stderr || result.stdout
  );
  const { diagnostics, number_of_files } = JSON.parse(result.stdout) as {
    diagnostics: Diagnostic[];
    number_of_files: number;
  };
  assert.equal(
    number_of_files,
    files.length,
    'Oxlint must check every component'
  );
  for (const { filename, message, code, labels } of diagnostics) {
    const file = filename.slice(0, -3);
    const projection = components.get(file);
    assert.ok(projection, file);
    const sourcePosition = projection.positions.get(labels[0].span.offset);
    if (!sourcePosition) continue;
    if (
      code === 'typescript(no-floating-promises)' &&
      projection.awaited.has(sourcePosition.offset)
    )
      continue;
    console.error(
      `${file}:${String(sourcePosition.line)}:${String(sourcePosition.column + 1)}: ${code}: ${message}`
    );
    process.exitCode = 1;
  }
}
