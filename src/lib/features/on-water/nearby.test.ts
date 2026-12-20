import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import {
  loadSharedRuntime,
  type SharedOp,
  type SharedOutboxOp,
  type SharedSessionMeta
} from '#lib/features/trip/index.js';
import { NearbyLink } from './nearby-link.svelte';
import type { CrewSource } from './nearby';

const session: SharedSessionMeta = {
  sessionId: 'lantern',
  hostUserId: 'host',
  startedAt: 1,
  endedAt: null,
  rev: 4,
  memberRev: 2,
  rosterRev: 0,
  inviteCode: 'SECRET',
  inviteExpiresAt: 6,
  role: 'member',
  membershipGen: 1,
  displayName: 'Mira',
  memberCount: 2
};

const source = (owner: string, pending: readonly SharedOutboxOp[] = []) =>
  ({
    session,
    owner,
    pending,
    rev: session.rev,
    view: {
      sessionId: session.sessionId,
      hostUserId: 'host',
      startedAt: 1,
      endedAt: null,
      rev: session.rev,
      rosterRev: 0,
      nextPot: 1,
      nextNet: 1,
      dropCount: 0,
      totalDrops: 0,
      totalGear: 0,
      approxBytes: 0,
      gear: {},
      drops: {}
    }
  }) satisfies CrewSource & { rev: number };

const pending = (bits: number): SharedOutboxOp => ({
  owner: bits & 1 ? 'other' : 'account-a',
  sessionId: bits & 2 ? 'bay' : 'lantern',
  membershipGen: bits & 4 ? 2 : 1,
  ackedRev: bits & 8 ? 2 : undefined,
  supersededAtRev: bits & 16 ? 3 : undefined,
  opId: 'unique-operation-' + String(bits),
  createdAt: 1,
  op: {
    type: 'editDrop',
    dropId: 'red',
    patch: { notes: bits ? 'foreign-note' : 'white buoy' },
    baseFieldRevs: { notes: 0 }
  }
});

const exportFile = (link: NearbyLink) => {
  const file = link.file();
  assert(file);
  return file;
};

it('checks all ownership, session, generation and settlement combinations for a pending edit', async () => {
  for (let bits = 0; bits < 32; bits++) {
    const sender = new NearbyLink(() => source('account-a', [pending(bits)]));
    const file = exportFile(sender);
    const text = await file.text();
    expect(text).not.toMatch(/account-a|SECRET|foreign-note/);
    expect(text.includes('unique-operation-0')).toBe(bits === 0);
    expect(text.includes('white buoy')).toBe(bits === 0);
  }
});

it('checks all owner, trip, membership and crew changes while a file is in flight', async () => {
  const sender = new NearbyLink(() => source('account-a', [pending(0)]));
  const file = exportFile(sender);
  for (let bits = 0; bits < 16; bits++) {
    let current = source('account-b');
    const receiver = new NearbyLink(() => current);
    const read = receiver.open(file);
    current = {
      ...source(bits & 1 ? 'other' : 'account-b'),
      session: {
        ...session,
        sessionId: bits & 2 ? 'bay' : 'lantern',
        membershipGen: bits & 4 ? 2 : 1,
        memberRev: bits & 8 ? 3 : 2
      }
    };
    await read;
    expect(receiver.received !== null).toBe(bits === 0);
    expect(receiver.file() !== null).toBe(bits === 0);
  }
});

it('accepts receipts only for the latest export and invalidates a preview on cloud progress', async () => {
  const sender = new NearbyLink(() => source('account-a', [pending(0)]));
  const other = source('account-b');
  const receiver = new NearbyLink(() => other);
  receiver.refresh();
  await receiver.open(exportFile(sender));
  const delayed = exportFile(receiver);
  await receiver.open(exportFile(sender));
  await sender.open(delayed);
  expect(sender.receipt).not.toBe('Receipt received');
  await sender.open(exportFile(receiver));
  expect(sender.receipt).toBe('Receipt received');
  other.rev++;
  receiver.refresh();
  expect(receiver.received).toBeNull();
});

it('refuses malformed, oversized and foreign imports without replacing an existing preview', async () => {
  const sender = new NearbyLink(() => source('account-a', [pending(0)]));
  const receiver = new NearbyLink(() => source('account-b'));
  const file = exportFile(sender);
  await receiver.open(file);
  const first = receiver.received;
  assert(first);
  const rejected = [
    '{',
    'x'.repeat(1024 * 1024 + 1),
    JSON.stringify({ ...first, sessionId: 'another-trip' }),
    JSON.stringify({ ...first, memberRev: 3 }),
    JSON.stringify({ ...first, rows: [{ title: 'x', detail: {} }] }),
    JSON.stringify({ ...first, at: first.at - 1, rows: [] }),
    JSON.stringify({ ...first, rev: 0 }),
    JSON.stringify({ ...first, rows: [...first.rows, ...first.rows] }),
    JSON.stringify({
      ...first,
      rows: [{ ...first.rows[0], position: { lat: 91, lon: 0, accuracyM: 1 } }]
    }),
    JSON.stringify({
      ...first,
      type: 'offer',
      sdp: 'm=audio 9 UDP/TLS/RTP/SAVPF 111'
    }),
    JSON.stringify({
      ...first,
      rows: Array(2049).fill({ title: 'x', detail: '' })
    })
  ];
  for (const raw of rejected) {
    await receiver.open(new File([raw], 'krab.txt'));
    expect(receiver.error).toBeTruthy();
    expect(receiver.received).toBe(first);
  }
});

it('checks every order of file completion, dismissal and confirmed cloud progress', async () => {
  const sender = new NearbyLink(() => source('account-a', [pending(0)]));
  const file = exportFile(sender);
  for (const sequence of [
    ['read', 'close', 'advance'],
    ['read', 'advance', 'close'],
    ['close', 'read', 'advance'],
    ['close', 'advance', 'read'],
    ['advance', 'read', 'close'],
    ['advance', 'close', 'read']
  ]) {
    const other = source('account-b');
    const receiver = new NearbyLink(() => other);
    receiver.refresh();
    const read = receiver.open(file);
    for (const step of sequence) {
      if (step === 'read') await read;
      if (step === 'close') receiver.close();
      if (step === 'advance') {
        other.rev++;
        receiver.refresh();
      }
      expect(receiver.received !== null).toBe(
        sequence[0] === 'read' && step === 'read'
      );
    }
  }
});

it('guides crew only to the latest active mark across corrections, moves and collection', async () => {
  const runtime = await loadSharedRuntime();
  const start = 1797800160000;
  const initial = { lat: -47, lon: -128, accuracyM: 6 };
  const moved = { ...initial, lat: -47.1 };
  const correction = { lat: -47.01, lon: -128.01 };
  const sequence: SharedOp[] = [
    {
      type: 'placeDrop',
      dropId: 'red',
      gearId: 'pot',
      kind: 'pot',
      placedAt: start,
      position: initial,
      noPosition: null,
      label: '',
      depthFt: null,
      bait: '',
      notes: ''
    },
    {
      type: 'adjustSoak',
      dropId: 'red',
      placedAt: start,
      moveCount: 0,
      expectedId: null,
      at: start + 1,
      change: { type: 'correction', ...correction, reason: 'GPS' }
    },
    {
      type: 'moveDrop',
      dropId: 'red',
      moveId: 'move',
      at: start + 2,
      position: moved
    },
    { type: 'collectDrop', dropId: 'red', at: start + 3 }
  ];
  const queue: SharedOutboxOp[] = [];
  const expected = [[initial], [{ ...correction, accuracyM: 0 }], [moved], []];
  for (const [i, op] of sequence.entries()) {
    queue.push({ ...pending(0), opId: String(i), op });
    const current = source('account-a', queue);
    const sender = new NearbyLink(() => ({
      ...current,
      view: runtime.replaySharedState(current.view, queue)
    }));
    const receiver = new NearbyLink(() => source('account-b'));
    await receiver.open(exportFile(sender));
    expect(
      receiver.received?.rows.flatMap((row) =>
        row.position ? [row.position] : []
      )
    ).toEqual(expected[i]);
  }
});
