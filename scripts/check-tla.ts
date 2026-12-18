import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  TLA_MUTANTS,
  TLA_WITNESSES,
  replaceExact,
  type GuestLane
} from './tla-mutants.ts';

const TLA_VERSION = 'v1.7.4';
const TLA_JAR_URL = `https://github.com/tlaplus/tlaplus/releases/download/${TLA_VERSION}/tla2tools.jar`;
const TLA_JAR_SHA256 =
  '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88';
const EXPECTED_TLC_BANNER = 'TLC2 Version 2.19';
const DOCKER_IMAGE =
  'eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b';
const TIMEOUT_MS = 55_000;
const GUEST_THRESHOLD_MS = 45_000;
const TLC_WORKERS = String(Math.min(4, availableParallelism()));
const JAR_RELATIVE_PATH = '.tools/tla2tools.jar';
const SPEC_PATH = 'tla/KrabMultiplayer.tla';

const LANES = [
  'protocol',
  'rebase',
  'accounts-switch',
  'ending',
  'guest-auth',
  'guest-identity'
] as const;
type Lane = (typeof LANES)[number];

const GUEST_LANES: ReadonlySet<Lane> = new Set([
  'guest-auth',
  'guest-identity'
]);

const CORE_INVARIANTS = [
  'TypeOK',
  'ConfirmedMonotonic',
  'NoCrossAccountLeak',
  'NoSilentDataLoss',
  'RemovedCannotWriteOrRejoin',
  'ExactFieldCASNoStaleOverwrite',
  'SingleActivePhysicalGearDeployment',
  'OutboxGenerationFenced',
  'AtomicSwitchNoDualMembership',
  'NoIncompleteArchiveBeforeFinalSync',
  'NoAckFlicker'
] as const;

const GUEST_INVARIANTS = [
  ...CORE_INVARIANTS,
  'GuestTokenScopedAndRevoked',
  'GuestNoCrossAccountLeak',
  'GuestSwitchLineageUnique'
] as const;

const EXPECTED_INVARIANTS: Record<Lane, readonly string[]> = {
  protocol: CORE_INVARIANTS,
  rebase: CORE_INVARIANTS,
  'accounts-switch': CORE_INVARIANTS,
  ending: CORE_INVARIANTS,
  'guest-auth': GUEST_INVARIANTS,
  'guest-identity': GUEST_INVARIANTS
};

const EXPECTED_PROPERTIES = ['EventualConvergence'] as const;
const EXPECTED_SPECIFICATIONS = ['Spec'] as const;

const CFG_DIRECTIVES: ReadonlySet<string> = new Set([
  'SPECIFICATION',
  'INIT',
  'NEXT',
  'CONSTANT',
  'CONSTANTS',
  'INVARIANT',
  'INVARIANTS',
  'PROPERTY',
  'PROPERTIES',
  'SYMMETRY',
  'CONSTRAINT',
  'CONSTRAINTS',
  'ACTION_CONSTRAINT',
  'ACTION_CONSTRAINTS',
  'VIEW',
  'ALIAS',
  'CHECK_DEADLOCK',
  'POSTCONDITION',
  'TERMINAL'
]);

const INVARIANT_DIRECTIVES: ReadonlySet<string> = new Set([
  'INVARIANT',
  'INVARIANTS'
]);
const PROPERTY_DIRECTIVES: ReadonlySet<string> = new Set([
  'PROPERTY',
  'PROPERTIES'
]);
const SPECIFICATION_DIRECTIVES: ReadonlySet<string> = new Set([
  'SPECIFICATION'
]);

const EXACT_COUNTS: Record<
  Lane,
  {
    readonly generated: number;
    readonly distinct: number;
    readonly depth: number;
  }
> = {
  protocol: { generated: 94_350, distinct: 21_796, depth: 22 },
  rebase: { generated: 145_739, distinct: 32_638, depth: 26 },
  'accounts-switch': { generated: 130_311, distinct: 32_342, depth: 20 },
  ending: { generated: 168_959, distinct: 36_960, depth: 23 },
  'guest-auth': { generated: 155_484, distinct: 32_078, depth: 22 },
  'guest-identity': { generated: 33_490, distinct: 7_227, depth: 14 }
};

type LaneResult = {
  readonly lane: Lane;
  readonly version: string;
  readonly generated: number;
  readonly distinct: number;
  readonly depth: number;
  readonly elapsedMs: number;
};

const sha256Hex = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

const isLane = (value: string): value is Lane =>
  (LANES as readonly string[]).includes(value);

const stripTlaComments = (source: string): string =>
  source.replaceAll(/\(\*[\s\S]*?\*\)/g, '').replaceAll(/\\\*[^\r\n]*/g, '');

const collectDirectiveItems = (
  cleaned: string,
  targets: ReadonlySet<string>
): readonly string[] => {
  const items: string[] = [];
  let active = false;
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    const [first, ...rest] = trimmed.split(/\s+/);
    if (CFG_DIRECTIVES.has(first)) {
      active = targets.has(first);
      if (active) items.push(...rest);
      continue;
    }
    if (active) items.push(first, ...rest);
  }
  return items;
};

const assertExactDirectives = (
  lane: Lane,
  configRelPath: string,
  kind: 'SPECIFICATION' | 'INVARIANT' | 'PROPERTY',
  actual: readonly string[],
  expected: readonly string[]
): void => {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  const missing = expected.filter((name) => !actualSet.has(name));
  const unexpected = actual.filter((name) => !expectedSet.has(name));
  assert.equal(
    missing.length,
    0,
    `[${lane}] ${configRelPath} missing required ${kind}(s): ${missing.join(', ')}`
  );
  assert.equal(
    unexpected.length,
    0,
    `[${lane}] ${configRelPath} has unexpected ${kind}(s): ${unexpected.join(', ')}`
  );
  assert.equal(
    actual.length,
    expected.length,
    `[${lane}] ${configRelPath} has duplicate ${kind} declarations`
  );
};

const validateConfigFile = async (
  repoRoot: string,
  lane: Lane,
  configRelPath: string
): Promise<void> => {
  const raw = await readFile(join(repoRoot, configRelPath), 'utf8');
  const cleaned = stripTlaComments(raw);
  assert.ok(
    !/^\s*SYMMETRY\b/im.test(cleaned),
    `[${lane}] ${configRelPath} must not declare SYMMETRY`
  );
  assert.ok(
    !/^\s*(?:ACTION_)?CONSTRAINTS?\b/im.test(cleaned),
    `[${lane}] ${configRelPath} must not declare CONSTRAINT or ACTION_CONSTRAINT`
  );
  assert.ok(
    !/^\s*CHECK_DEADLOCK\s+FALSE\b/im.test(cleaned),
    `[${lane}] ${configRelPath} must not disable CHECK_DEADLOCK`
  );
  assertExactDirectives(
    lane,
    configRelPath,
    'SPECIFICATION',
    collectDirectiveItems(cleaned, SPECIFICATION_DIRECTIVES),
    EXPECTED_SPECIFICATIONS
  );
  assertExactDirectives(
    lane,
    configRelPath,
    'INVARIANT',
    collectDirectiveItems(cleaned, INVARIANT_DIRECTIVES),
    EXPECTED_INVARIANTS[lane]
  );
  assertExactDirectives(
    lane,
    configRelPath,
    'PROPERTY',
    collectDirectiveItems(cleaned, PROPERTY_DIRECTIVES),
    EXPECTED_PROPERTIES
  );
};

const readFlag = (argv: readonly string[], flag: string): string | null => {
  const idx = argv.indexOf(flag);
  return idx === -1 ? null : (argv[idx + 1] ?? '');
};

const parseArgs = (
  argv: readonly string[]
): {
  readonly lanes: readonly Lane[];
  readonly reportDir: string | null;
  readonly mutants: boolean;
} => {
  const laneArg = readFlag(argv, '--lane');
  let lanes: readonly Lane[] = LANES;
  if (laneArg !== null) {
    assert.ok(
      isLane(laneArg),
      `Unknown --lane "${laneArg}". Expected one of: ${LANES.join(', ')}`
    );
    lanes = [laneArg];
  }
  const reportArg = readFlag(argv, '--report-dir');
  if (reportArg !== null) {
    assert.ok(
      reportArg.trim() !== '',
      'Expected a non-empty directory path after --report-dir'
    );
  }
  return {
    lanes,
    reportDir: reportArg === null ? null : resolve(reportArg),
    mutants: argv.includes('--mutants')
  };
};

const ensurePinnedJar = async (repoRoot: string): Promise<string> => {
  const jarPath = join(repoRoot, JAR_RELATIVE_PATH);
  if (existsSync(jarPath)) {
    const cached = await readFile(jarPath);
    assert.ok(
      sha256Hex(cached) === TLA_JAR_SHA256,
      `Cached ${JAR_RELATIVE_PATH} SHA-256 mismatch`
    );
    return jarPath;
  }
  const response = await fetch(TLA_JAR_URL);
  assert.ok(
    response.ok,
    `Failed to download tla2tools.jar (${String(response.status)})`
  );
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.ok(
    sha256Hex(bytes) === TLA_JAR_SHA256,
    'Downloaded tla2tools.jar SHA-256 mismatch'
  );
  await mkdir(join(repoRoot, '.tools'), { recursive: true });
  const pendingPath = `${jarPath}.${String(process.pid)}.pending`;
  await writeFile(pendingPath, bytes, { mode: 0o644 });
  await rename(pendingPath, jarPath);
  return jarPath;
};

const isJava21Binary = (bin: string): boolean => {
  const probe = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  if (probe.status !== 0) return false;
  const text = `${probe.stdout}\n${probe.stderr}`;
  const match = /version "(\d+)/.exec(text);
  return match !== null && Number(match[1]) >= 21;
};

const resolveLocalJava21 = (): string | null => {
  const envHomes = [
    process.env.JAVA_HOME_21_X64,
    process.env.JAVA_HOME_21_ARM64,
    process.env.JAVA_HOME
  ];
  const candidates: string[] = [];
  for (const home of envHomes) {
    const trimmed = home?.trim();
    if (trimmed) candidates.push(join(trimmed, 'bin', 'java'));
  }
  candidates.push('java');
  for (const bin of candidates) {
    if (bin !== 'java' && !existsSync(bin)) continue;
    if (isJava21Binary(bin)) return bin;
  }
  return null;
};

const invokeTlc = (
  workDir: string,
  jarPath: string,
  configRelPath: string,
  specRelPath: string,
  localJavaBin: string | null,
  metaDir: string,
  timeoutMs: number
): {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly timedOut: boolean;
  readonly output: string;
  readonly elapsedMs: number;
} => {
  const start = Date.now();
  if (localJavaBin !== null) {
    const res = spawnSync(
      localJavaBin,
      [
        '-XX:+UseParallelGC',
        '-Xmx1g',
        '-cp',
        jarPath,
        'tlc2.TLC',
        '-workers',
        TLC_WORKERS,
        '-metadir',
        metaDir,
        '-config',
        configRelPath,
        specRelPath
      ],
      {
        cwd: workDir,
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024
      }
    );
    return {
      status: res.status,
      signal: res.signal,
      timedOut: res.error?.message.includes('ETIMEDOUT') ?? false,
      output: `${res.stdout}\n${res.stderr}`,
      elapsedMs: Date.now() - start
    };
  }
  const res = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--mount',
      `type=bind,src=${workDir},dst=/work,readonly`,
      '--mount',
      `type=bind,src=${jarPath},dst=/tla2tools.jar,readonly`,
      '--tmpfs',
      '/tlc-work',
      '-w',
      '/work',
      DOCKER_IMAGE,
      'java',
      '-XX:+UseParallelGC',
      '-Xmx1g',
      '-cp',
      '/tla2tools.jar',
      'tlc2.TLC',
      '-workers',
      TLC_WORKERS,
      '-metadir',
      '/tlc-work',
      '-config',
      configRelPath,
      specRelPath
    ],
    {
      cwd: workDir,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024
    }
  );
  return {
    status: res.status,
    signal: res.signal,
    timedOut: res.error?.message.includes('ETIMEDOUT') ?? false,
    output: `${res.stdout}\n${res.stderr}`,
    elapsedMs: Date.now() - start
  };
};

const parseTlcOutput = (
  lane: Lane,
  output: string,
  elapsedMs: number
): LaneResult => {
  const versionMatch = /(TLC2 Version [^\r\n]+)/.exec(output);
  assert.ok(
    versionMatch !== null && versionMatch[1].includes(EXPECTED_TLC_BANNER),
    `[${lane}] Expected banner "${EXPECTED_TLC_BANNER}" in TLC output`
  );
  assert.ok(
    !/Running Random Simulation|Simulation mode/i.test(output),
    `[${lane}] Simulation mode is forbidden; exhaustive BFS is required`
  );
  assert.ok(
    output.includes('Model checking completed. No error has been found.'),
    `[${lane}] TLC did not complete cleanly:\n${output}`
  );
  const statsMatch =
    /(\d+) states generated,\s+(\d+) distinct states found,\s+(\d+) states left on queue\./.exec(
      output
    );
  assert.ok(
    statsMatch !== null,
    `[${lane}] Missing TLC state count summary:\n${output}`
  );
  const generated = Number(statsMatch[1]);
  const distinct = Number(statsMatch[2]);
  const leftOnQueue = Number(statsMatch[3]);
  assert.equal(
    leftOnQueue,
    0,
    `[${lane}] TLC stopped with ${String(leftOnQueue)} states left on queue`
  );
  assert.ok(
    distinct > 1,
    `[${lane}] State graph is trivial (${String(distinct)} distinct states)`
  );
  const depthMatch =
    /The depth of the complete state graph search is (\d+)\./.exec(output);
  assert.ok(
    depthMatch !== null,
    `[${lane}] Missing TLC search depth:\n${output}`
  );
  const depth = Number(depthMatch[1]);
  return {
    lane,
    version: versionMatch[1].trim(),
    generated,
    distinct,
    depth,
    elapsedMs
  };
};

const repoRoot = resolve('.');
const {
  lanes: selectedLanes,
  reportDir,
  mutants: runMutants
} = parseArgs(process.argv.slice(2));
const jarPath = await ensurePinnedJar(repoRoot);
const localJavaBin = resolveLocalJava21();
const scratchDir = await mkdtemp(join(tmpdir(), 'krab-tla-check-'));
process.on('exit', () => {
  rmSync(scratchDir, { recursive: true, force: true });
});

if (reportDir !== null) {
  await mkdir(reportDir, { recursive: true });
}

const backend =
  localJavaBin !== null
    ? `local Java 21+ (${localJavaBin})`
    : `Docker (${DOCKER_IMAGE})`;
console.log(`TLC backend: ${backend}`);

for (const lane of selectedLanes) {
  await validateConfigFile(repoRoot, lane, `tla/KrabMultiplayer.${lane}.cfg`);
}

const violated = (error: string, invariant: string) =>
  error === `Error: Invariant ${invariant} is violated.` ||
  error === `Error: Invariant ${invariant} is violated by the initial state:`;

const runGuestCase = async (
  id: string,
  lane: GuestLane,
  spec: string,
  cfg: string
) => {
  const workDir = join(scratchDir, id);
  await mkdir(workDir, { recursive: true });
  const cfgName = `KrabMultiplayer.${lane}.cfg`;
  await writeFile(join(workDir, 'KrabMultiplayer.tla'), spec, 'utf8');
  await writeFile(join(workDir, cfgName), cfg, 'utf8');
  const run = invokeTlc(
    workDir,
    jarPath,
    cfgName,
    'KrabMultiplayer.tla',
    localJavaBin,
    join(workDir, 'meta'),
    GUEST_THRESHOLD_MS
  );
  if (reportDir !== null)
    await writeFile(join(reportDir, `${id}.log`), run.output, 'utf8');
  assert.ok(!run.timedOut, `[${id}] TLC exceeded its hard timeout`);
  const lines = run.output.split('\n');
  const error = lines.find((line) => line.startsWith('Error: ')) ?? '';
  return { status: run.status, error, tail: lines.slice(-30).join('\n') };
};

if (runMutants) {
  const baseSpec = await readFile(join(repoRoot, SPEC_PATH), 'utf8');
  const baseCfg = async (lane: GuestLane) =>
    readFile(join(repoRoot, `tla/KrabMultiplayer.${lane}.cfg`), 'utf8');
  const wanted = (lane: GuestLane) =>
    (selectedLanes as readonly string[]).includes(lane);
  let count = 0;
  for (const witness of TLA_WITNESSES.filter(({ lane }) => wanted(lane))) {
    const spec = replaceExact(
      baseSpec,
      'EventualConvergence == (<>[]Stable) => <>[]Converged',
      `ReachWitness == ${witness.negatedInvariantBody}\n\nEventualConvergence == (<>[]Stable) => <>[]Converged`
    );
    const cfg = replaceExact(
      await baseCfg(witness.lane),
      'PROPERTY EventualConvergence',
      'INVARIANT ReachWitness'
    );
    const run = await runGuestCase(witness.id, witness.lane, spec, cfg);
    assert.ok(
      run.status === 12 && violated(run.error, 'ReachWitness'),
      `[${witness.id}] Expected the witness state to be reachable (exit 12, ReachWitness violated); got exit ${String(run.status)}: ${run.error}\n${run.tail}`
    );
    count += 1;
    console.log(`REACHED [${witness.id}] ${witness.description}`);
  }
  for (const mutant of TLA_MUTANTS.filter(({ lane }) => wanted(lane))) {
    const run = await runGuestCase(
      mutant.id,
      mutant.lane,
      mutant.mutate(baseSpec),
      await baseCfg(mutant.lane)
    );
    const failedAsExpected =
      mutant.expect.exit === 13
        ? run.error === 'Error: Temporal properties were violated.'
        : violated(run.error, mutant.expect.failure);
    assert.ok(
      run.status === mutant.expect.exit && failedAsExpected,
      `[${mutant.id}] Expected exit ${String(mutant.expect.exit)} violating ${mutant.expect.failure}; got exit ${String(run.status)}: ${run.error}\n${run.tail}`
    );
    count += 1;
    console.log(
      `KILLED [${mutant.id}] ${mutant.expect.failure} (exit ${String(mutant.expect.exit)})`
    );
  }
  assert.ok(count > 0, 'No guest lane selected for --mutants');
  console.log(
    `All ${String(count)} TLA+ witnesses reached and mutants killed.`
  );
  process.exit(0);
}

const results: LaneResult[] = [];
for (const lane of selectedLanes) {
  const configRelPath = `tla/KrabMultiplayer.${lane}.cfg`;
  const isGuest = GUEST_LANES.has(lane);
  const timeoutMs = isGuest ? GUEST_THRESHOLD_MS : TIMEOUT_MS;
  const run = invokeTlc(
    repoRoot,
    jarPath,
    configRelPath,
    SPEC_PATH,
    localJavaBin,
    join(scratchDir, lane),
    timeoutMs
  );
  if (reportDir !== null) {
    await writeFile(join(reportDir, `${lane}.log`), run.output, 'utf8');
  }
  assert.ok(
    !run.timedOut,
    `[${lane}] TLC exceeded ${String(timeoutMs / 1000)}s hard timeout`
  );
  assert.ok(
    run.status === 0 && run.signal === null,
    `[${lane}] TLC exited with status=${String(run.status)} signal=${String(run.signal)}\n${run.output}`
  );
  const parsed = parseTlcOutput(lane, run.output, run.elapsedMs);
  if (isGuest) {
    assert.ok(
      parsed.elapsedMs < GUEST_THRESHOLD_MS,
      `[${lane}] Guest lane took ${(parsed.elapsedMs / 1000).toFixed(2)}s, exceeding ${String(GUEST_THRESHOLD_MS / 1000)}s limit`
    );
  }
  const pinned = EXACT_COUNTS[lane];
  assert.deepEqual(
    {
      generated: parsed.generated,
      distinct: parsed.distinct,
      depth: parsed.depth
    },
    pinned,
    `[${lane}] State space drifted from the pinned counts`
  );
  results.push(parsed);
  console.log(
    `PASS [${parsed.lane}] ${String(parsed.generated)} generated, ${String(parsed.distinct)} distinct, depth ${String(parsed.depth)}, ${(parsed.elapsedMs / 1000).toFixed(2)}s (${parsed.version})`
  );
}

if (reportDir !== null) {
  await writeFile(
    join(reportDir, 'summary.json'),
    `${JSON.stringify({ backend, lanes: results }, null, 2)}\n`,
    'utf8'
  );
}

console.log(`All ${String(results.length)} TLA+ lanes verified cleanly.`);
