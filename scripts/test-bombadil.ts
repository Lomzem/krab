import { Result } from 'effect';
import { strict as assert } from 'node:assert';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse
} from 'node:http';
import { createServer as createTcpServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
  type Route
} from '@playwright/test';
import {
  CLERK_HOST,
  createConvexRelay,
  createRelayContext,
  openPage,
  type RelayContextHandle,
  type RelaySocket,
  type RelayUser
} from '../e2e/convex-relay';
import { stationaryFixes } from '../e2e/held-geolocation';

const SCENARIOS = [
  'solo-320',
  'solo-393',
  'water-393',
  'shared-393',
  'guest-393'
] as const;
type ScenarioName = (typeof SCENARIOS)[number];
type ScenarioMode = 'solo' | 'shared' | 'guest';

type ScenarioConfig = {
  readonly name: ScenarioName;
  readonly width: number;
  readonly height: number;
  readonly specPath: string;
  readonly mode: ScenarioMode;
};

const SCENARIO_CONFIGS: Record<ScenarioName, ScenarioConfig> = {
  'solo-320': {
    name: 'solo-320',
    width: 320,
    height: 640,
    specPath: 'e2e/bombadil/solo.bombadil.ts',
    mode: 'solo'
  },
  'solo-393': {
    name: 'solo-393',
    width: 393,
    height: 852,
    specPath: 'e2e/bombadil/solo.bombadil.ts',
    mode: 'solo'
  },
  'water-393': {
    name: 'water-393',
    width: 393,
    height: 852,
    specPath: 'e2e/bombadil/water.bombadil.ts',
    mode: 'shared'
  },
  'shared-393': {
    name: 'shared-393',
    width: 393,
    height: 852,
    specPath: 'e2e/bombadil/shared.bombadil.ts',
    mode: 'shared'
  },
  'guest-393': {
    name: 'guest-393',
    width: 393,
    height: 852,
    specPath: 'e2e/bombadil/guest.bombadil.ts',
    mode: 'guest'
  }
};

const FICTIONAL_ENV = {
  PUBLIC_CLERK_PUBLISHABLE_KEY:
    'pk_test_ZmljdGlvbmFsLWNyZXctNDIuY2xlcmsuYWNjb3VudHMuZGV2JA==',
  PUBLIC_CONVEX_URL: 'https://fictional-crew-42.convex.cloud',
  PUBLIC_GOOGLE_SIGN_IN: 'true'
} as const;

const FICTIONAL_COORDS = {
  latitude: -47.1234,
  longitude: -128.6543,
  accuracy: 8
} as const;

const HOST_USER: RelayUser = {
  userId: 'user_host',
  email: 'host@example.com',
  code: '111111'
};
const CREW_USER: RelayUser = {
  userId: 'user_crew',
  email: 'crew@example.com',
  code: '222222'
};
const OTHER_USER: RelayUser = {
  userId: 'user_other',
  email: 'other@example.com',
  code: '333333'
};

const CLEAR_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64'
);

const STREET_STYLE = {
  version: 8,
  sources: {
    street: {
      type: 'raster',
      tiles: ['https://tiles.openfreemap.org/krab-e2e/{z}/{x}/{y}.png'],
      tileSize: 256
    }
  },
  layers: [{ id: 'street', type: 'raster', source: 'street' }]
};

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json'
};

type TraceSnapshotEntry = {
  readonly name?: string;
  readonly value?: Record<string, unknown>;
};

type TraceStep = {
  readonly action?: unknown;
  readonly snapshots?: readonly TraceSnapshotEntry[];
  readonly violations?: readonly unknown[];
};

type CoverageSummary = {
  readonly steps: number;
  readonly nonWaitActions: number;
  readonly checks: Record<string, boolean>;
  readonly missing: readonly string[];
};

type ScenarioRunResult = {
  readonly name: ScenarioName;
  readonly exitCode: number;
  readonly elapsedMs: number;
  readonly tracePath: string;
  readonly coverage: CoverageSummary;
  readonly leakedNetworkUrls: readonly string[];
  readonly leakedClerkUrls: readonly string[];
  readonly partnerErrors: readonly string[];
  readonly violationLines: readonly string[];
};

export type BombadilCliArgs = {
  readonly scenarios: readonly ScenarioName[];
  readonly duration: string;
  readonly traceDir: string;
  readonly forceBuild: boolean;
  readonly reproduce: string | null;
};

export const parseArgs = (argv: readonly string[]): BombadilCliArgs => {
  const readFlag = (flag: string): string | null => {
    const idx = argv.indexOf(flag);
    return idx === -1 ? null : (argv[idx + 1] ?? null);
  };
  const hasReproduce = argv.includes('--reproduce');
  const reproduceRaw = readFlag('--reproduce');
  if (hasReproduce) {
    assert.ok(
      reproduceRaw !== null &&
        reproduceRaw.trim() !== '' &&
        !reproduceRaw.startsWith('--'),
      '--reproduce requires a path to a trace file'
    );
  }
  const reproduce = reproduceRaw !== null ? resolve(reproduceRaw) : null;
  const scenarioArg = readFlag('--scenario') ?? 'all';
  const duration = readFlag('--duration') ?? '30s';
  const traceDir = readFlag('--trace-dir') ?? '/tmp/krab-formal/bombadil';
  const forceBuild = argv.includes('--build');
  if (reproduce !== null) {
    assert.ok(
      scenarioArg !== 'all',
      `--reproduce requires an explicit single --scenario (${SCENARIOS.join(', ')})`
    );
  }
  const scenarios: readonly ScenarioName[] =
    scenarioArg === 'all' ? SCENARIOS : [scenarioArg as ScenarioName];
  for (const name of scenarios) {
    assert.ok(
      (SCENARIOS as readonly string[]).includes(name),
      `Unknown --scenario "${name}". Expected ${SCENARIOS.join(', ')}, or all`
    );
  }
  return { scenarios, duration, traceDir, forceBuild, reproduce };
};

export type BombadilCommandSpec = {
  readonly cdpUrl: string;
  readonly width: number;
  readonly height: number;
  readonly duration: string;
  readonly tracePath: string;
  readonly origin: string;
  readonly specPath: string;
  readonly reproduce: string | null;
};

export const buildBombadilArgs = (spec: BombadilCommandSpec): string[] => {
  const base = [
    'browser',
    'test-external',
    '--remote-debugger',
    spec.cdpUrl,
    '--chrome-grant-permissions',
    'geolocation,local-network-access,local-network,loopback-network',
    '--width',
    String(spec.width),
    '--height',
    String(spec.height)
  ];
  const modeArgs =
    spec.reproduce !== null
      ? ['--reproduce', spec.reproduce]
      : ['--time-limit', spec.duration, '--exit-on-violation'];
  return [
    ...base,
    ...modeArgs,
    '--output-path',
    spec.tracePath,
    '--output-path-overwrite',
    spec.origin,
    spec.specPath
  ];
};

const quoteShellArg = (value: string): string =>
  /^[A-Za-z0-9_./:=,-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", "'\\''")}'`;

export const formatReplayCommand = (
  bin: string,
  cliArgs: readonly string[]
): string => [bin, ...cliArgs].map(quoteShellArg).join(' ');

const detectChromium = (): string => {
  const envChrome = process.env.CHROME?.trim();
  if (envChrome && existsSync(envChrome)) return envChrome;
  const pwChrome = chromium.executablePath();
  if (pwChrome && existsSync(pwChrome)) return pwChrome;
  const fallbacks = [
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/helium-browser'
  ];
  for (const candidate of fallbacks) {
    if (existsSync(candidate)) return candidate;
  }
  assert.fail(
    'No Chromium binary found. Set CHROME or install Playwright Chromium.'
  );
};

const resolveBombadilBin = (repoRoot: string): string => {
  const native = resolve(
    repoRoot,
    'node_modules/@antithesishq/bombadil/binaries',
    `bombadil-${process.platform}-${process.arch}`
  );
  if (existsSync(native)) return native;
  return resolve(repoRoot, 'node_modules/.bin/bombadil');
};

const signalProcessGroup = (pid: number, signal: NodeJS.Signals): void => {
  const groupSent = Result.isSuccess(
    Result.try(() => {
      process.kill(-pid, signal);
    })
  );
  if (!groupSent) {
    Result.try(() => {
      process.kill(pid, signal);
    });
  }
};

const readVersionLine = (bin: string, args: readonly string[]): string => {
  const res = spawnSync(bin, args, { encoding: 'utf8' });
  const text = `${res.stdout}\n${res.stderr}`.trim();
  return text.split('\n')[0] ?? 'unknown';
};

const readClerkChunkPaths = (repoRoot: string): readonly string[] => {
  const manifestPath = join(
    repoRoot,
    '.svelte-kit',
    'output',
    'client',
    '.vite',
    'manifest.json'
  );
  if (!existsSync(manifestPath)) return [];
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<
    string,
    { readonly name?: string; readonly file?: string }
  >;
  return Object.values(raw)
    .filter((entry) => entry.name === 'cloud-clerk' && Boolean(entry.file))
    .map((entry) => `/${entry.file ?? ''}`);
};

const buildHasCloudConfig = (buildDir: string): boolean => {
  const chunksDir = join(buildDir, '_app', 'immutable', 'chunks');
  if (!existsSync(chunksDir)) return false;
  for (const name of readdirSync(chunksDir)) {
    if (!name.endsWith('.js')) continue;
    const text = readFileSync(join(chunksDir, name), 'utf8');
    if (text.includes('fictional-crew-42.convex.cloud')) return true;
  }
  return false;
};

const ensureAppBuilt = (
  repoRoot: string,
  needsShared: boolean,
  forceBuild: boolean
): void => {
  const buildDir = join(repoRoot, 'build');
  const hasIndex = existsSync(join(buildDir, 'index.html'));
  const hasShared = buildHasCloudConfig(buildDir);
  if (hasIndex && !forceBuild && (!needsShared || hasShared)) return;
  const env = { ...process.env, ...FICTIONAL_ENV };
  if (!hasIndex) {
    const initial = spawnSync('bun', ['run', 'build'], {
      cwd: repoRoot,
      env,
      stdio: 'inherit'
    });
    assert.equal(initial.status, 0, 'Initial bun run build failed');
  }
  const next = spawnSync('bun', ['run', 'build:next'], {
    cwd: repoRoot,
    env,
    stdio: 'inherit'
  });
  assert.equal(next.status, 0, 'bun run build:next failed');
};

const reservePort = (): Promise<number> =>
  new Promise((done, reject) => {
    const probe = createTcpServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const addr = probe.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      probe.close(() => {
        done(port);
      });
    });
  });

const serveTileFixture = (route: Route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/planet') {
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        tiles: ['https://tiles.openfreemap.org/planet/fixture/{z}/{x}/{y}.pbf']
      }
    });
  }
  if (path.endsWith('.pbf')) {
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'application/vnd.mapbox-vector-tile',
      body: Buffer.from([26, 9, 10, 5, ...Buffer.from('water'), 120, 2])
    });
  }
  return path.endsWith('.png')
    ? route.fulfill({
        contentType: 'image/png',
        headers: { 'access-control-allow-origin': '*' },
        body: CLEAR_PNG
      })
    : route.fulfill({
        json: STREET_STYLE,
        headers: { 'access-control-allow-origin': '*' }
      });
};

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const encodeWsFrame = (opcode: number, payload: Buffer): Buffer => {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65_536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
};

const parseWsFrame = (
  buf: Buffer
): {
  readonly fin: boolean;
  readonly opcode: number;
  readonly payload: Buffer;
  readonly consumed: number;
} | null => {
  if (buf.length < 2) return null;
  const first = buf.readUInt8(0);
  const second = buf.readUInt8(1);
  const fin = (first & 0x80) !== 0;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let len = second & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  const total = offset + (masked ? 4 : 0) + len;
  if (buf.length < total) return null;
  const payload = Buffer.alloc(len);
  if (masked) {
    const maskStart = offset;
    const dataStart = offset + 4;
    for (let i = 0; i < len; i += 1) {
      payload[i] = (buf[dataStart + i] ?? 0) ^ (buf[maskStart + (i % 4)] ?? 0);
    }
  } else {
    buf.copy(payload, 0, offset, offset + len);
  }
  return { fin, opcode, payload, consumed: total };
};

const createLoopbackWsAdapter = (socket: Socket, head: Buffer): RelaySocket => {
  const messageHandlers: ((data: string | Buffer) => void)[] = [];
  const closeHandlers: (() => void)[] = [];
  let closed = false;
  let buffer: Buffer = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
  let fragments: Buffer[] = [];

  const emitClose = () => {
    if (closed) return;
    closed = true;
    for (const handler of closeHandlers) handler();
  };

  const handleFrame = (fin: boolean, opcode: number, payload: Buffer): void => {
    if (opcode === 0x8) {
      socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
      emitClose();
      return;
    }
    if (opcode === 0x9) {
      if (!socket.destroyed) socket.write(encodeWsFrame(0xa, payload));
      return;
    }
    if (opcode !== 0x1 && opcode !== 0x0) return;
    fragments.push(payload);
    if (!fin) return;
    const text = Buffer.concat(fragments).toString('utf8');
    fragments = [];
    for (const handler of messageHandlers) handler(text);
  };

  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const frame = parseWsFrame(buffer);
      if (!frame) break;
      buffer = buffer.subarray(frame.consumed);
      handleFrame(frame.fin, frame.opcode, frame.payload);
    }
  });
  socket.on('close', emitClose);
  socket.on('error', emitClose);

  return {
    send: (data: string) => {
      if (closed || socket.destroyed) return;
      socket.write(encodeWsFrame(0x1, Buffer.from(data, 'utf8')));
    },
    close: () => {
      if (closed) return;
      emitClose();
      if (!socket.destroyed) socket.destroy();
    },
    onMessage: (handler) => {
      messageHandlers.push(handler);
    },
    onClose: (handler) => {
      closeHandlers.push(handler);
    }
  };
};

const startStaticServer = async (
  buildDir: string,
  onControl: (command: string) => Promise<void>,
  onWebSocket: (ws: RelaySocket) => void
) => {
  const activeSockets = new Set<Socket>();
  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> => {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (
      req.method === 'POST' &&
      parsed.pathname.startsWith('/__test_control/')
    ) {
      const cmd = decodeURIComponent(
        parsed.pathname.slice('/__test_control/'.length)
      );
      const outcome = await onControl(cmd).then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error })
      );
      if (!outcome.ok) {
        const message =
          outcome.error instanceof Error
            ? outcome.error.message
            : String(outcome.error);
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: message }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    const cleanPath =
      parsed.pathname === '/' ? 'index.html' : parsed.pathname.slice(1);
    const candidate = resolve(buildDir, cleanPath);
    if (!candidate.startsWith(buildDir) || !existsSync(candidate)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const bytes = readFileSync(candidate);
    const contentType =
      MIME_TYPES[extname(candidate)] ?? 'application/octet-stream';
    res.writeHead(200, { 'content-type': contentType });
    res.end(bytes);
  };
  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });
  server.on('upgrade', (req, socket: Socket, head: Buffer) => {
    const key = req.headers['sec-websocket-key'];
    const path = req.url ?? '';
    if (typeof key !== 'string' || !path.startsWith('/__convex_ws')) {
      socket.destroy();
      return;
    }
    const accept = createHash('sha1')
      .update(`${key}${WS_GUID}`)
      .digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        ''
      ].join('\r\n')
    );
    activeSockets.add(socket);
    socket.on('close', () => {
      activeSockets.delete(socket);
    });
    onWebSocket(createLoopbackWsAdapter(socket, head));
  });
  await new Promise<void>((done) => {
    server.listen(0, '127.0.0.1', done);
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    wsUrl: `ws://127.0.0.1:${String(port)}/__convex_ws`,
    close: () =>
      new Promise<void>((done) => {
        for (const sock of activeSockets) sock.destroy();
        activeSockets.clear();
        server.close(() => {
          done();
        });
      })
  };
};

const waitForEndpoint = async (
  url: string,
  attempts = 80
): Promise<boolean> => {
  for (let i = 0; i < attempts; i += 1) {
    const ok = await fetch(url).then(
      (r) => r.ok,
      () => false
    );
    if (ok) return true;
    await delay(100);
  }
  return false;
};

const stopChild = async (proc: ChildProcess | null): Promise<void> => {
  if (!proc) return;
  const pid = proc.pid;
  if (proc.exitCode !== null) {
    if (pid !== undefined) signalProcessGroup(pid, 'SIGKILL');
    return;
  }
  if (pid !== undefined) signalProcessGroup(pid, 'SIGTERM');
  else proc.kill('SIGTERM');
  const closed = await Promise.race([
    new Promise<boolean>((done) => {
      proc.once('close', () => {
        done(true);
      });
    }),
    delay(2000).then(() => false)
  ]);
  if (!closed) {
    if (pid !== undefined) signalProcessGroup(pid, 'SIGKILL');
    else proc.kill('SIGKILL');
    await Promise.race([
      new Promise<void>((done) => {
        proc.once('close', () => {
          done();
        });
      }),
      delay(500)
    ]);
  }
};

const readTraceSteps = async (
  bombadilBin: string,
  tracePath: string,
  onSpawn?: (proc: ChildProcess | null) => void
): Promise<readonly TraceStep[]> => {
  const port = await reservePort();
  const inspector = spawn(
    bombadilBin,
    ['browser', 'inspect', '--no-open', '--port', String(port), tracePath],
    { stdio: 'ignore', detached: true }
  );
  onSpawn?.(inspector);
  const url = `http://127.0.0.1:${String(port)}/api/trace`;
  const ready = await waitForEndpoint(url, 60);
  const steps = ready
    ? await fetch(url).then(
        (res) => res.json() as Promise<TraceStep[]>,
        () => [] as TraceStep[]
      )
    : [];
  await stopChild(inspector);
  onSpawn?.(null);
  return Array.isArray(steps) ? steps : [];
};

const uiSnapOf = (step: TraceStep): Record<string, unknown> | null => {
  for (const snap of step.snapshots ?? []) {
    if (snap.name === 'ui' && snap.value && typeof snap.value === 'object') {
      return snap.value;
    }
  }
  return null;
};

const evaluateWaterCoverage = (
  steps: readonly TraceStep[]
): CoverageSummary => {
  const checks: Record<string, boolean> = {
    snoozed: false,
    acknowledged: false,
    corrected: false,
    planned: false,
    skipped: false,
    recording: false,
    paused: false,
    downloaded: false,
    offlineMap: false,
    nearby: false
  };
  let nonWaitActions = 0;
  for (const step of steps) {
    if (step.action && step.action !== 'Wait') nonWaitActions += 1;
    const water = step.snapshots?.find(
      (entry) => entry.name === 'water'
    )?.value;
    for (const key of Object.keys(checks)) {
      if (water?.[key] === true) checks[key] = true;
    }
  }
  const missing = Object.keys(checks).filter((key) => !checks[key]);
  return { steps: steps.length, nonWaitActions, checks, missing };
};

const evaluateSoloCoverage = (steps: readonly TraceStep[]): CoverageSummary => {
  const checks: Record<string, boolean> = {
    appReady: false,
    visitedMap: false,
    visitedGear: false,
    visitedPastTrips: false,
    nextDropOpened: false,
    nextDropSaved: false,
    dropPerformed: false,
    gearSheetOpened: false,
    unsavedConfirmSeen: false,
    keepEditingUsed: false,
    discardChangesUsed: false,
    catchCollected: false,
    invalidCatchBlocked: false,
    validCatchSaved: false,
    pastTripInspected: false
  };
  let nonWaitActions = 0;
  let confirmingTypedBait = false;
  for (const step of steps) {
    if (
      step.action !== null &&
      step.action !== undefined &&
      step.action !== 'Wait'
    ) {
      nonWaitActions += 1;
    }
    const snap = uiSnapOf(step);
    if (!snap) continue;
    const typedBait =
      typeof snap.gearSheetValues === 'object' &&
      snap.gearSheetValues !== null &&
      (snap.gearSheetValues as Record<string, unknown>).bait !== '';
    const keptTypedBait = confirmingTypedBait;
    confirmingTypedBait =
      snap.unsavedConfirmOpen === true &&
      snap.gearSheetOpen === true &&
      typedBait;
    if (snap.appUsable === true) checks.appReady = true;
    if (snap.activeTab === 'Map') checks.visitedMap = true;
    if (snap.activeTab === 'Gear') checks.visitedGear = true;
    if (snap.activeTab === 'Past trips') checks.visitedPastTrips = true;
    if (snap.nextDropOpen === true) checks.nextDropOpened = true;
    if (snap.nextDropReady === true) checks.nextDropSaved = true;
    const toast = typeof snap.toastText === 'string' ? snap.toastText : '';
    if (/dropped/i.test(toast)) checks.dropPerformed = true;
    if (snap.gearSheetOpen === true) checks.gearSheetOpened = true;
    if (snap.unsavedConfirmOpen === true) checks.unsavedConfirmSeen = true;
    const last =
      typeof snap.lastActionSummary === 'string' ? snap.lastActionSummary : '';
    if (last === 'Click:Keep editing' && keptTypedBait) {
      checks.keepEditingUsed = true;
    }
    if (last === 'Click:Discard changes') checks.discardChangesUsed = true;
    if (
      snap.gearSheetOpen === true &&
      snap.gearSheetHasCollect === false &&
      snap.pastTripDetailOpen === false
    ) {
      checks.catchCollected = true;
    }
    if (
      snap.gearSheetOpen === true &&
      snap.gearSheetHasInvalidCatch === true &&
      (last === 'Click:Save catch' || last === 'Click:Save')
    ) {
      checks.invalidCatchBlocked = true;
    }
    if (
      last === 'Click:Save catch' &&
      snap.gearSheetHasInvalidCatch === false &&
      checks.catchCollected
    ) {
      checks.validCatchSaved = true;
    }
    if (snap.pastTripDetailOpen === true) checks.pastTripInspected = true;
  }
  const missing = Object.entries(checks)
    .filter(([, hit]) => !hit)
    .map(([name]) => name);
  return { steps: steps.length, nonWaitActions, checks, missing };
};

const stringArrayProp = (
  snap: Record<string, unknown>,
  key: string
): readonly string[] => {
  const raw = snap[key];
  return Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string')
    : [];
};

const evaluateGuestCoverage = (
  steps: readonly TraceStep[]
): CoverageSummary => {
  const checks: Record<string, boolean> = {
    appReady: false,
    joinedAsGuest: false,
    nextDropChecked: false,
    droppedAsGuest: false,
    dirtyDraftProtected: false,
    renamedAsGuest: false,
    reloadedAsGuest: false,
    leftAsGuest: false,
    pastArchiveInspected: false
  };
  let nonWaitActions = 0;
  let keptEditing = false;
  let discarded = false;
  let sawReload = false;
  let sawLeaveClick = false;
  for (const step of steps) {
    if (
      step.action !== null &&
      step.action !== undefined &&
      step.action !== 'Wait'
    ) {
      nonWaitActions += 1;
    }
    const snap = uiSnapOf(step);
    if (!snap) continue;
    if (snap.appUsable === true) checks.appReady = true;
    const crewLabel =
      typeof snap.crewButtonLabel === 'string' ? snap.crewButtonLabel : '';
    const live = crewLabel.includes('live');
    if (live) {
      checks.joinedAsGuest = true;
      if (sawReload) checks.reloadedAsGuest = true;
    }
    if (snap.nextDropOpen === true) checks.nextDropChecked = true;
    const toast = typeof snap.toastText === 'string' ? snap.toastText : '';
    if (checks.joinedAsGuest && /dropped/i.test(toast)) {
      checks.droppedAsGuest = true;
    }
    const last =
      typeof snap.lastActionSummary === 'string' ? snap.lastActionSummary : '';
    if (last === 'Click:Keep editing') keptEditing = true;
    if (last === 'Click:Discard changes') discarded = true;
    if (keptEditing && discarded) checks.dirtyDraftProtected = true;
    if (snap.crewNameSaved === true) checks.renamedAsGuest = true;
    if (last === 'Reload' && checks.renamedAsGuest) sawReload = true;
    if (last === 'Click:Leave trip' && checks.reloadedAsGuest) {
      sawLeaveClick = true;
    }
    if (sawLeaveClick && crewLabel === '') checks.leftAsGuest = true;
    if (
      checks.leftAsGuest &&
      snap.pastTripDetailOpen === true &&
      snap.gearSheetOpen === true
    ) {
      checks.pastArchiveInspected = true;
    }
  }
  const missing = Object.entries(checks)
    .filter(([, hit]) => !hit)
    .map(([name]) => name);
  return { steps: steps.length, nonWaitActions, checks, missing };
};

const evaluateSharedCoverage = (
  steps: readonly TraceStep[],
  controlCounts: Readonly<Partial<Record<string, number>>>
): CoverageSummary => {
  const checks: Record<string, boolean> = {
    appReady: false,
    crewLiveSeen: false,
    visitedMap: false,
    visitedGear: false,
    dirtySheetRemoteUpdateSeen: false,
    undoPartnerEventSeen: false,
    offlineWindowSeen: false,
    offlineDraftVerified: false,
    conflictAlertSeen: false,
    conflictSheetResolved: false,
    accountSwitchedToB: false
  };
  let nonWaitActions = 0;
  let offlineSaved = false;
  for (const step of steps) {
    if (
      step.action !== null &&
      step.action !== undefined &&
      step.action !== 'Wait'
    ) {
      nonWaitActions += 1;
    }
    const snap = uiSnapOf(step);
    if (!snap) continue;
    if (snap.appUsable === true) checks.appReady = true;
    if (snap.activeTab === 'Map') checks.visitedMap = true;
    if (snap.activeTab === 'Gear') checks.visitedGear = true;
    const crewLabel =
      typeof snap.crewButtonLabel === 'string' ? snap.crewButtonLabel : '';
    const isOffline = crewLabel.includes('offline');
    if (crewLabel.includes('live')) checks.crewLiveSeen = true;
    if (isOffline) checks.offlineWindowSeen = true;
    if (snap.gearSheetRemoteBanner === 'updated') {
      checks.dirtySheetRemoteUpdateSeen = true;
    }
    const last =
      typeof snap.lastActionSummary === 'string' ? snap.lastActionSummary : '';
    if (checks.offlineWindowSeen && last === 'Click:Save') offlineSaved = true;
    if (offlineSaved && !isOffline && snap.accountBVisible !== true) {
      const rawSheetValues = snap.gearSheetValues;
      const sheetBait =
        snap.gearSheetOpen === true &&
        rawSheetValues !== null &&
        typeof rawSheetValues === 'object' &&
        typeof (rawSheetValues as Record<string, unknown>).bait === 'string'
          ? ((rawSheetValues as Record<string, unknown>).bait as string).trim()
          : '';
      const hasDraftInRows =
        crewLabel.includes('live') &&
        (stringArrayProp(snap, 'inWaterRowBaitValues').some(
          (bait) => bait === 'OFFLINE_LOCAL_DRAFT'
        ) ||
          sheetBait === 'OFFLINE_LOCAL_DRAFT');
      const hasDraftInConflicts =
        snap.crewSheetOpen === true &&
        stringArrayProp(snap, 'conflictBaitDrafts').some(
          (draft) => draft === 'OFFLINE_LOCAL_DRAFT'
        );
      if (hasDraftInRows || hasDraftInConflicts) {
        checks.offlineDraftVerified = true;
      }
    }
    if (last.includes('partnerDrop') && snap.hasUndoButton === true) {
      checks.undoPartnerEventSeen = true;
    }
    if (snap.crewAlertAttr === 'conflict' || snap.crewAlertAttr === 'unsent') {
      checks.conflictAlertSeen = true;
    }
    if (last === 'Click:Keep latest' || last === 'Click:Reapply') {
      checks.conflictSheetResolved = true;
    }
    if (snap.accountBVisible === true) checks.accountSwitchedToB = true;
  }
  if ((controlCounts.startOfflineBurst ?? 0) === 0) {
    checks.offlineWindowSeen = false;
    checks.offlineDraftVerified = false;
  }
  const missing = Object.entries(checks)
    .filter(([, hit]) => !hit)
    .map(([name]) => name);
  return { steps: steps.length, nonWaitActions, checks, missing };
};

const runPartnerEdit = async (
  partnerPage: Page,
  options: {
    readonly notes?: string;
    readonly bait?: string;
    readonly depth?: string;
  }
): Promise<void> => {
  await partnerPage.getByRole('tab', { name: 'Gear', exact: true }).click();
  await partnerPage
    .getByRole('main')
    .getByRole('button')
    .filter({ hasText: 'Pot 1' })
    .first()
    .click();
  const sheet = partnerPage.getByRole('dialog');
  await sheet.waitFor({ state: 'visible', timeout: 5000 });
  if (options.bait !== undefined) {
    await sheet.getByRole('combobox', { name: 'Bait' }).fill(options.bait);
  }
  if (options.depth !== undefined) {
    await sheet.getByLabel('Depth').fill(options.depth);
  }
  if (options.notes !== undefined) {
    const addNotes = sheet.getByRole('button', { name: 'Add notes' });
    if (await addNotes.isVisible()) await addNotes.click();
    await sheet.getByLabel('Notes').fill(options.notes);
  }
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await sheet.waitFor({ state: 'hidden', timeout: 5000 });
};

const runPartnerDrop = async (partnerPage: Page): Promise<void> => {
  await partnerPage.getByRole('tab', { name: 'Map', exact: true }).click();
  const drop = partnerPage.getByRole('button', { name: /^Drop / });
  await drop.waitFor({ state: 'visible', timeout: 5000 });
  await drop.click();
  await delay(150);
};

const runAccountSwitch = async (primaryPage: Page): Promise<void> => {
  for (let i = 0; i < 3; i += 1) {
    const discard = primaryPage.getByRole('button', {
      name: 'Discard changes'
    });
    if (await discard.isVisible()) {
      await discard.click();
      await delay(100);
      continue;
    }
    const close = primaryPage
      .getByRole('dialog')
      .getByRole('button', { name: 'Close' })
      .first();
    if (await close.isVisible()) {
      await close.click();
      await delay(100);
      continue;
    }
    break;
  }
  await primaryPage
    .getByRole('banner')
    .getByRole('button', { name: /^Account/ })
    .click();
  const dialog = primaryPage.getByRole('dialog', { name: 'Account' });
  await dialog.waitFor({ state: 'visible', timeout: 5000 });
  await dialog.getByRole('button', { name: 'Sign out' }).click();
  const emailBox = dialog.getByRole('textbox', { name: /email/i });
  await emailBox.waitFor({ state: 'visible', timeout: 5000 });
  await emailBox.fill(OTHER_USER.email);
  await dialog.getByRole('button', { name: 'Send code' }).click();
  await dialog.getByLabel('6-digit code').fill(OTHER_USER.code ?? '333333');
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await dialog.getByText(OTHER_USER.email).waitFor({
    state: 'visible',
    timeout: 5000
  });
};

const bootstrapSharedSession = async (
  primaryPage: Page,
  partnerBrowser: Browser,
  relay: ReturnType<typeof createConvexRelay>,
  origin: string
): Promise<{
  readonly partnerContext: BrowserContext;
  readonly partnerPage: Page;
}> => {
  await primaryPage
    .getByRole('button', { name: 'Drop pot' })
    .waitFor({ state: 'visible', timeout: 10_000 });
  await primaryPage
    .locator(
      'button[aria-label="Centre on my position"]:not([aria-disabled="true"])'
    )
    .waitFor({ state: 'visible', timeout: 10_000 });
  await primaryPage
    .getByRole('banner')
    .getByRole('button', { name: 'Account, backed up' })
    .waitFor({ state: 'visible', timeout: 10_000 });
  await primaryPage.getByRole('button', { name: 'Drop pot' }).click();
  await primaryPage
    .getByRole('region', { name: 'Messages' })
    .getByRole('listitem')
    .waitFor({ state: 'visible', timeout: 5000 });
  await primaryPage.getByRole('tab', { name: 'Gear', exact: true }).click();
  await primaryPage.getByRole('button', { name: 'Share trip' }).click();
  const confirm = primaryPage.getByRole('alertdialog', {
    name: 'Share active trip?'
  });
  await confirm.waitFor({ state: 'visible', timeout: 5000 });
  await confirm.getByRole('button', { name: 'Share trip' }).click();
  const crewDlg = primaryPage.getByRole('dialog', { name: 'Crew' });
  await crewDlg.waitFor({ state: 'visible', timeout: 10_000 });
  const rawCode =
    (await crewDlg.locator('[data-invite-code]').textContent()) ?? '';
  const code = rawCode.replaceAll(/[^A-Z0-9]/gi, '');
  assert.equal(code.length, 6, 'Expected 6-character invite code');
  await crewDlg.getByRole('button', { name: 'Close' }).first().click();
  await crewDlg.waitFor({ state: 'hidden', timeout: 5000 });
  const partnerContext = await createRelayContext(partnerBrowser, {
    baseURL: origin,
    viewport: { width: 393, height: 852 }
  });
  await relay.attachContext(partnerContext, [CREW_USER], {
    initialSignedIn: CREW_USER.userId
  });
  const partnerPage = await openPage(partnerContext, `${origin}/?join=${code}`);
  const joinDlg = partnerPage.getByRole('dialog', { name: 'Join trip' });
  await joinDlg.waitFor({ state: 'visible', timeout: 10_000 });
  await joinDlg.getByRole('button', { name: 'Join trip' }).click();
  await partnerPage
    .getByRole('button', { name: 'Crew 2, live' })
    .waitFor({ state: 'visible', timeout: 10_000 });
  await primaryPage
    .getByRole('button', { name: 'Crew 2, live' })
    .waitFor({ state: 'visible', timeout: 10_000 });
  await primaryPage.getByRole('tab', { name: 'Map', exact: true }).click();
  return { partnerContext, partnerPage };
};

const runBombadilCli = async (
  bombadilBin: string,
  args: readonly string[],
  onSpawn?: (proc: ChildProcess | null) => void
): Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}> => {
  const proc = spawn(bombadilBin, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true
  });
  onSpawn?.(proc);
  let stdout = '';
  let stderr = '';
  proc.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  proc.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const code = await new Promise<number>((done) => {
    proc.once('close', (status) => {
      done(status ?? 1);
    });
  });
  await stopChild(proc);
  onSpawn?.(null);
  return { exitCode: code, stdout, stderr };
};

const runScenario = async (
  config: ScenarioConfig,
  repoRoot: string,
  chromePath: string,
  bombadilBin: string,
  duration: string,
  traceDir: string,
  reproduce: string | null
): Promise<ScenarioRunResult> => {
  const startMs = Date.now();
  const buildDir = join(repoRoot, 'build');
  const tracePath = join(
    traceDir,
    reproduce !== null ? `${config.name}.reproduce.bin` : `${config.name}.bin`
  );
  const profileDir = await mkdtemp(
    join(tmpdir(), `krab-bombadil-${config.name}-`)
  );
  const cdpPort = await reservePort();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const controlCounts: Partial<Record<string, number>> = {};
  const leakedNetworkUrls: string[] = [];
  const leakedClerkUrls: string[] = [];
  const partnerErrors: string[] = [];
  let chromeProc: ChildProcess | null = null;
  let bombadilProc: ChildProcess | null = null;
  let inspectorProc: ChildProcess | null = null;
  let cdpBrowser: Browser | null = null;
  let partnerBrowser: Browser | null = null;
  let primaryContext: BrowserContext | null = null;
  let primaryPage: Page | null = null;
  let partnerPage: Page | null = null;
  let hostHandle: RelayContextHandle | null = null;
  let partnerEditSeq = 0;
  let disposed = false;

  const recordPartnerError = (label: string, error: unknown): void => {
    const detail = error instanceof Error ? error.message : String(error);
    partnerErrors.push(`${label}: ${detail}`);
  };

  const runPartnerTask = async (
    label: string,
    task: () => Promise<void>
  ): Promise<void> => {
    const res = await task().then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, error })
    );
    if (!res.ok) {
      recordPartnerError(label, res.error);
      return Promise.reject(
        res.error instanceof Error ? res.error : new Error(String(res.error))
      );
    }
  };

  const scheduleTimer = (ms: number, task: () => void): void => {
    const handle = setTimeout(() => {
      timers.delete(handle);
      if (!disposed) task();
    }, ms);
    timers.add(handle);
  };

  const scheduleOfflineBurst = (): void => {
    if (!hostHandle || !primaryContext) {
      recordPartnerError('startOfflineBurst', 'Missing host context');
      return;
    }
    const activeHandle = hostHandle;
    const activeCtx = primaryContext;
    const activePartner = partnerPage;
    scheduleTimer(80, () => {
      activeHandle.setOffline(true);
      void activeCtx.setOffline(true).catch((error: unknown) => {
        if (!disposed) recordPartnerError('startOfflineBurst:offline', error);
      });
    });
    scheduleTimer(1200, () => {
      if (!activePartner || disposed) return;
      void runPartnerEdit(activePartner, {
        bait: 'PartnerSardine',
        depth: '55'
      }).catch((error: unknown) => {
        if (!disposed) {
          recordPartnerError('startOfflineBurst:partnerEdit', error);
        }
      });
    });
    scheduleTimer(3000, () => {
      activeHandle.setOffline(false);
      void activeCtx.setOffline(false).catch((error: unknown) => {
        if (!disposed) recordPartnerError('startOfflineBurst:online', error);
      });
    });
  };

  const handleControl = async (command: string): Promise<void> => {
    controlCounts[command] = (controlCounts[command] ?? 0) + 1;
    if (
      command === 'waitForAlarm' &&
      config.name === 'water-393' &&
      primaryPage
    ) {
      const minutes = controlCounts[command] === 1 ? 30 : 10;
      const now = await primaryPage.evaluate(() => Date.now());
      await primaryPage.clock.setSystemTime(now + minutes * 60_000);
      await primaryPage.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      return;
    }
    if (
      command === 'goOffline' &&
      config.name === 'water-393' &&
      primaryContext &&
      hostHandle
    ) {
      const context = primaryContext;
      const host = hostHandle;
      scheduleTimer(80, () => {
        host.setOffline(true);
        void context.setOffline(true).catch((error: unknown) => {
          if (!disposed) recordPartnerError('goOffline', error);
        });
      });
      return;
    }
    if (command === 'partnerEditPot1') {
      if (!partnerPage) {
        const msg = 'partnerEditPot1: missing partner page';
        partnerErrors.push(msg);
        return Promise.reject(new Error(msg));
      }
      const page = partnerPage;
      partnerEditSeq += 1;
      const label = `partnerEditPot1#${String(partnerEditSeq)}`;
      return runPartnerTask(label, () =>
        runPartnerEdit(page, {
          notes: `Partner note ${String(partnerEditSeq)}`
        })
      );
    }
    if (command === 'partnerDrop') {
      if (!partnerPage) {
        const msg = 'partnerDrop: missing partner page';
        partnerErrors.push(msg);
        return Promise.reject(new Error(msg));
      }
      const page = partnerPage;
      return runPartnerTask('partnerDrop', () => runPartnerDrop(page));
    }
    if (command === 'startOfflineBurst') {
      scheduleOfflineBurst();
      return;
    }
    if (command === 'switchToAccountB') {
      if (!primaryPage) {
        const msg = 'switchToAccountB: missing primary page';
        partnerErrors.push(msg);
        return Promise.reject(new Error(msg));
      }
      const page = primaryPage;
      return runPartnerTask('switchToAccountB', () => runAccountSwitch(page));
    }
    const msg = `Unknown runner control "${command}"`;
    partnerErrors.push(msg);
    return Promise.reject(new Error(msg));
  };

  const server = await startStaticServer(buildDir, handleControl, (ws) => {
    hostHandle?.bindSocket(ws);
  });
  let cleanupPromise: Promise<void> | null = null;
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      disposed = true;
      for (const handle of timers) clearTimeout(handle);
      timers.clear();
      await stopChild(bombadilProc);
      await stopChild(inspectorProc);
      if (partnerBrowser) await partnerBrowser.close().catch(() => undefined);
      if (cdpBrowser) await cdpBrowser.close().catch(() => undefined);
      await stopChild(chromeProc);
      await server.close();
      await rm(profileDir, { recursive: true, force: true });
    })();
    return cleanupPromise;
  };
  const onSigint = () => {
    void cleanup().finally(() => {
      process.exit(130);
    });
  };
  const onSigterm = () => {
    void cleanup().finally(() => {
      process.exit(143);
    });
  };
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);

  const reapplyGeo = () => {
    if (!primaryContext) return;
    const ctx = primaryContext;
    void ctx.setGeolocation(FICTIONAL_COORDS).catch(() => undefined);
    scheduleTimer(250, () => {
      void ctx.setGeolocation(FICTIONAL_COORDS).catch(() => undefined);
    });
    scheduleTimer(700, () => {
      void ctx.setGeolocation(FICTIONAL_COORDS).catch(() => undefined);
    });
  };

  const runBody = async (): Promise<ScenarioRunResult> => {
    const needsNoSandbox =
      process.env.CI === 'true' ||
      existsSync('/.dockerenv') ||
      (typeof process.getuid === 'function' && process.getuid() === 0);
    const chromeArgs = [
      `--remote-debugging-port=${String(cdpPort)}`,
      `--user-data-dir=${profileDir}`,
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--force-prefers-reduced-motion',
      `--window-size=${String(config.width)},${String(config.height)}`,
      ...(needsNoSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
      'about:blank'
    ];
    chromeProc = spawn(chromePath, chromeArgs, {
      stdio: 'ignore',
      detached: true
    });
    const cdpUrl = `http://127.0.0.1:${String(cdpPort)}`;
    const cdpReady = await waitForEndpoint(`${cdpUrl}/json/version`, 80);
    assert.ok(cdpReady, `[${config.name}] Chromium CDP failed to start`);

    cdpBrowser = await chromium.connectOverCDP(cdpUrl);
    primaryContext = cdpBrowser.contexts()[0] ?? null;
    assert.ok(primaryContext, `[${config.name}] Missing CDP default context`);
    primaryPage = primaryContext.pages()[0] ?? (await primaryContext.newPage());

    await primaryPage.emulateMedia({ reducedMotion: 'reduce' });
    await primaryContext.grantPermissions(['geolocation'], {
      origin: server.origin
    });
    await primaryContext.setGeolocation(FICTIONAL_COORDS);
    primaryPage.on('load', reapplyGeo);
    primaryPage.on('framenavigated', reapplyGeo);
    primaryPage.on('pageerror', (err) => {
      console.error(
        `[${config.name}] pageerror: ${err.message}\n${err.stack ?? ''}`
      );
    });
    primaryContext.on('request', (request) => {
      const reqUrl = request.url();
      if (
        reqUrl.includes('-47.1234') ||
        reqUrl.includes('-128.6543') ||
        reqUrl.includes('-47.129')
      ) {
        leakedNetworkUrls.push(reqUrl);
      }
    });
    await primaryContext.addInitScript(() => {
      localStorage.setItem('krab.location-explained', 'yes');
    });

    if (config.name === 'water-393') {
      await stationaryFixes(primaryContext);
      await primaryPage.clock.install();
      await primaryContext.route('https://tiles.openfreemap.org/**', (route) =>
        controlCounts.goOffline
          ? route.abort('internetdisconnected')
          : serveTileFixture(route)
      );
    }
    if (config.mode === 'shared') {
      const relay = createConvexRelay();
      hostHandle = await relay.attachContext(
        primaryContext,
        [HOST_USER, OTHER_USER],
        {
          initialSignedIn: HOST_USER.userId,
          routeWebSocket: false,
          routeTiles: config.name !== 'water-393'
        }
      );
      await primaryContext.addInitScript((targetWsUrl: string) => {
        const NativeWebSocket = window.WebSocket;
        const Wrapped = function (
          this: WebSocket,
          url: string | URL,
          protocols?: string | string[]
        ) {
          const href = typeof url === 'string' ? url : url.href;
          const rewritten = href.includes('fictional-crew-42.convex.cloud')
            ? targetWsUrl
            : url;
          return protocols === undefined
            ? new NativeWebSocket(rewritten)
            : new NativeWebSocket(rewritten, protocols);
        };
        Object.setPrototypeOf(Wrapped, NativeWebSocket);
        Wrapped.prototype = NativeWebSocket.prototype;
        window.WebSocket = Wrapped as unknown as typeof WebSocket;
      }, server.wsUrl);
      partnerBrowser = await chromium.launch({
        executablePath: chromePath,
        headless: true,
        args: needsNoSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []
      });
      await primaryPage.goto(`${server.origin}/`);
      const sharedSetup = await bootstrapSharedSession(
        primaryPage,
        partnerBrowser,
        relay,
        server.origin
      );
      partnerPage = sharedSetup.partnerPage;
    } else if (config.mode === 'guest') {
      const relay = createConvexRelay();
      const clerkChunks = readClerkChunkPaths(repoRoot);
      const created = await relay.runMutation<{
        readonly kind: string;
        readonly snapshot?: {
          readonly session: { readonly inviteCode: string };
        };
      }>(HOST_USER.userId, 'shared:createSession', {
        opId: 'op_bombadil_guest_host_create',
        sessionId: 'sess_bombadil_guest',
        displayName: 'Skipper H'
      });
      const code = created.snapshot?.session.inviteCode ?? '';
      assert.equal(code.length, 6, 'Expected 6-character guest invite code');
      await relay.runMutation(HOST_USER.userId, 'shared:applyOps', {
        sessionId: 'sess_bombadil_guest',
        membershipGen: 1,
        ops: [
          {
            opId: 'op_bombadil_guest_seed_drop',
            op: {
              type: 'placeDrop',
              dropId: 'drop_guest_seed_1',
              gearId: 'gear_guest_seed_1',
              kind: 'pot',
              placedAt: Date.now() - 60_000,
              position: { lat: -47.1234, lon: -128.6543, accuracyM: 8 },
              noPosition: null,
              label: 'North buoy',
              bait: 'Chicken',
              depthFt: 45,
              notes: 'Seed note'
            }
          }
        ]
      });
      hostHandle = await relay.attachContext(primaryContext, [], {
        blockClerk: true,
        routeWebSocket: false
      });
      await primaryContext.route(
        (url) =>
          url.hostname === CLERK_HOST || clerkChunks.includes(url.pathname),
        (route) => {
          leakedClerkUrls.push(route.request().url());
          return route.abort('blockedbyclient');
        }
      );
      primaryContext.on('request', (request) => {
        const reqUrl = request.url();
        const parsed = Result.try(() => new URL(reqUrl));
        if (
          Result.isSuccess(parsed) &&
          (parsed.success.hostname === CLERK_HOST ||
            clerkChunks.includes(parsed.success.pathname))
        ) {
          leakedClerkUrls.push(reqUrl);
        }
      });
      await primaryContext.addInitScript(
        ({ targetWsUrl, chunks }) => {
          Reflect.set(window, '__krabClerkChunks', chunks);
          const NativeWebSocket = window.WebSocket;
          const Wrapped = function (
            this: WebSocket,
            url: string | URL,
            protocols?: string | string[]
          ) {
            const href = typeof url === 'string' ? url : url.href;
            const rewritten = href.includes('fictional-crew-42.convex.cloud')
              ? targetWsUrl
              : url;
            return protocols === undefined
              ? new NativeWebSocket(rewritten)
              : new NativeWebSocket(rewritten, protocols);
          };
          Object.setPrototypeOf(Wrapped, NativeWebSocket);
          Wrapped.prototype = NativeWebSocket.prototype;
          window.WebSocket = Wrapped as unknown as typeof WebSocket;
        },
        { targetWsUrl: server.wsUrl, chunks: [...clerkChunks] }
      );
      await primaryPage.goto(`${server.origin}/?join=${code}`);
      const joinDlg = primaryPage.getByRole('dialog', { name: 'Join trip' });
      await joinDlg.waitFor({ state: 'visible', timeout: 10_000 });
      await joinDlg
        .getByRole('button', { name: 'Join trip' })
        .waitFor({ state: 'visible', timeout: 10_000 });
    } else {
      await primaryContext.route(
        'https://tiles.openfreemap.org/**',
        serveTileFixture
      );
      await primaryPage.goto(`${server.origin}/`);
      await primaryPage
        .getByRole('button', { name: 'Drop pot' })
        .waitFor({ state: 'visible', timeout: 10_000 });
      await primaryPage
        .locator(
          'button[aria-label="Centre on my position"]:not([aria-disabled="true"])'
        )
        .waitFor({ state: 'visible', timeout: 10_000 });
    }

    const cliArgs = buildBombadilArgs({
      cdpUrl,
      width: config.width,
      height: config.height,
      duration,
      tracePath,
      origin: server.origin,
      specPath: resolve(repoRoot, config.specPath),
      reproduce
    });
    if (reproduce !== null) {
      console.log(
        `Replay command [${config.name}]: ${formatReplayCommand(bombadilBin, cliArgs)}`
      );
    }
    const cliResult = await runBombadilCli(bombadilBin, cliArgs, (proc) => {
      bombadilProc = proc;
    });

    const steps = existsSync(tracePath)
      ? await readTraceSteps(bombadilBin, tracePath, (proc) => {
          inspectorProc = proc;
        })
      : [];
    let coverage: CoverageSummary;
    if (config.name === 'water-393') {
      coverage = evaluateWaterCoverage(steps);
    } else if (config.mode === 'shared') {
      coverage = evaluateSharedCoverage(steps, controlCounts);
    } else if (config.mode === 'guest') {
      coverage = evaluateGuestCoverage(steps);
    } else {
      coverage = evaluateSoloCoverage(steps);
    }
    const violationLines = `${cliResult.stdout}\n${cliResult.stderr}`
      .split('\n')
      .filter((line) => line.trim() !== '')
      .slice(-20);

    return {
      name: config.name,
      exitCode: cliResult.exitCode,
      elapsedMs: Date.now() - startMs,
      tracePath,
      coverage,
      leakedNetworkUrls,
      leakedClerkUrls:
        config.mode === 'guest'
          ? [...leakedClerkUrls, ...(hostHandle?.clerkRequests() ?? [])]
          : [],
      partnerErrors,
      violationLines
    };
  };

  const outcome = await runBody().then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error })
  );
  await cleanup();
  process.off('SIGINT', onSigint);
  process.off('SIGTERM', onSigterm);
  if (!outcome.ok) {
    const err =
      outcome.error instanceof Error
        ? outcome.error
        : new Error(String(outcome.error));
    return Promise.reject(err);
  }
  return outcome.value;
};

const main = async () => {
  const repoRoot = resolve('.');
  const args = parseArgs(process.argv.slice(2));
  if (args.reproduce !== null) {
    assert.ok(
      existsSync(args.reproduce),
      `Trace file not found: ${args.reproduce}`
    );
  }
  const chromePath = detectChromium();
  const bombadilBin = resolveBombadilBin(repoRoot);
  assert.ok(
    existsSync(bombadilBin),
    'Missing local @antithesishq/bombadil binary'
  );

  await mkdir(args.traceDir, { recursive: true });
  const needsShared = args.scenarios.some(
    (name) => SCENARIO_CONFIGS[name].mode !== 'solo'
  );
  ensureAppBuilt(repoRoot, needsShared, args.forceBuild);

  console.log(
    `Bombadil: ${readVersionLine(bombadilBin, ['--version'])} | Browser: ${readVersionLine(chromePath, ['--version'])} (${chromePath})`
  );

  let failed = false;
  for (const scenarioName of args.scenarios) {
    const result = await runScenario(
      SCENARIO_CONFIGS[scenarioName],
      repoRoot,
      chromePath,
      bombadilBin,
      args.duration,
      args.traceDir,
      args.reproduce
    );
    const hitCount = Object.values(result.coverage.checks).filter(
      Boolean
    ).length;
    const totalChecks = Object.keys(result.coverage.checks).length;
    const coverageOk =
      args.reproduce !== null || result.coverage.missing.length === 0;
    const ok =
      result.exitCode === 0 &&
      coverageOk &&
      result.leakedNetworkUrls.length === 0 &&
      result.leakedClerkUrls.length === 0 &&
      result.partnerErrors.length === 0;
    const status = ok ? 'PASS' : 'FAIL';
    console.log(
      `${status} [${result.name}] exit=${String(result.exitCode)} steps=${String(result.coverage.steps)} actions=${String(result.coverage.nonWaitActions)} coverage=${String(hitCount)}/${String(totalChecks)} time=${(result.elapsedMs / 1000).toFixed(1)}s trace=${result.tracePath}`
    );
    if (args.reproduce === null && result.coverage.missing.length > 0) {
      console.error(
        `  Missing coverage [${result.name}]: ${result.coverage.missing.join(', ')}`
      );
    }
    if (result.leakedNetworkUrls.length > 0) {
      console.error(
        `  Coordinate leakage [${result.name}]: ${result.leakedNetworkUrls.join(', ')}`
      );
    }
    if (result.leakedClerkUrls.length > 0) {
      console.error(
        `  Clerk leakage [${result.name}]: ${result.leakedClerkUrls.join(', ')}`
      );
    }
    if (result.partnerErrors.length > 0) {
      console.error(
        `  Partner control errors [${result.name}]:\n    ${result.partnerErrors.join('\n    ')}`
      );
    }
    if (result.exitCode !== 0 && result.violationLines.length > 0) {
      console.error(
        `  Violations [${result.name}]:\n    ${result.violationLines.join('\n    ')}`
      );
    }
    if (!ok) {
      if (args.reproduce === null && existsSync(result.tracePath)) {
        console.error(
          `  Reproduce [${result.name}]: bun run test:properties -- --scenario ${result.name} --reproduce ${result.tracePath}`
        );
      }
      failed = true;
    }
  }

  if (failed) process.exitCode = 1;
};

if (import.meta.main) await main();
