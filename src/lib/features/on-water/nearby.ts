import { Result, Schema } from 'effect';
import {
  gearName,
  SHARED_LIMITS,
  type SharedConfirmedState,
  type SharedOutboxOp,
  type SharedSessionMeta
} from '#lib/features/trip/index.js';
import { OP_LABELS, gearNameOf, opValues } from './crew-text';

export const FILE_LIMIT = 1024 * 1024;

const envelope = {
  format: Schema.Literal('krab-crew-1'),
  sessionId: Schema.NonEmptyString,
  memberRev: Schema.Int,
  from: Schema.NonEmptyString
};

const Changes = Schema.Struct({
  ...envelope,
  type: Schema.Literal('changes'),
  id: Schema.NonEmptyString,
  sequence: Schema.Int,
  receipts: Schema.Array(Schema.NonEmptyString),
  name: Schema.String,
  at: Schema.Int,
  rev: Schema.Int,
  rows: Schema.Array(
    Schema.Struct({
      opId: Schema.NonEmptyString,
      target: Schema.Literals(['drop', 'gear', 'session']),
      targetId: Schema.NonEmptyString,
      position: Schema.NullOr(
        Schema.Struct({
          lat: Schema.Finite,
          lon: Schema.Finite,
          accuracyM: Schema.Finite
        })
      ),
      title: Schema.String,
      detail: Schema.String
    })
  )
});

const Signal = Schema.Struct({
  ...envelope,
  type: Schema.Literals(['offer', 'answer']),
  sdp: Schema.NonEmptyString
});

const Packet = Schema.Union([Changes, Signal]);
const isPacket = Schema.is(Packet);
export type Changes = typeof Changes.Type;
export type Signal = typeof Signal.Type;
export type Packet = typeof Packet.Type;

export type CrewSource = {
  session: SharedSessionMeta;
  owner: string;
  pending: readonly SharedOutboxOp[];
  view: SharedConfirmedState;
  confirmed: SharedConfirmedState;
};

const targetOf = (op: SharedOutboxOp['op'], sessionId: string) => {
  if ('dropId' in op) return { target: 'drop' as const, targetId: op.dropId };
  if ('gearId' in op) return { target: 'gear' as const, targetId: op.gearId };
  return { target: 'session' as const, targetId: sessionId };
};

export const changesFor = ({
  session,
  owner,
  pending,
  view
}: CrewSource): Changes['rows'] =>
  pending
    .filter(
      (item) =>
        item.owner === owner &&
        item.sessionId === session.sessionId &&
        item.membershipGen === session.membershipGen &&
        item.ackedRev === undefined &&
        item.supersededAtRev === undefined
    )
    .map(({ opId, op }) => {
      const drop = 'dropId' in op ? view.drops[op.dropId] : undefined;
      const latestMark =
        drop && (drop.correction?.id ?? drop.lastMoveOpId ?? drop.createdOpId);
      const gear = 'gearId' in op ? view.gear[op.gearId] : undefined;
      const name = gear
        ? gearName(gear)
        : gearNameOf(view, 'dropId' in op ? op.dropId : undefined);
      const detail = opValues(op)
        .map(({ label, text }) => [label, text].join(' · '))
        .join('\n');
      return {
        opId,
        ...targetOf(op, session.sessionId),
        position: drop?.active && latestMark === opId ? drop.position : null,
        title: [name ?? 'Gear', OP_LABELS[op.type]].join(' · '),
        detail
      };
    });

export const unresolved = (
  packet: Changes,
  { confirmed, session }: CrewSource
): Changes => {
  const recent = new Set(session.recentOpIds);
  const historyStart = confirmed.rev - recent.size;
  const rows = packet.rows.filter(({ opId, target, targetId }) => {
    if (recent.has(opId)) return false;
    if (target === 'session') return confirmed.endedAt === null;
    const drop = target === 'drop' ? confirmed.drops[targetId] : undefined;
    if (
      drop &&
      [
        drop.createdOpId,
        drop.lastMoveOpId,
        drop.lastRetrievalOpId,
        drop.alarm?.id,
        drop.correction?.id
      ].includes(opId)
    )
      return false;
    if (packet.rev >= historyStart) return true;
    const record = target === 'gear' ? confirmed.gear[targetId] : drop;
    return !record || record.rev <= packet.rev;
  });
  return rows.length === packet.rows.length ? packet : { ...packet, rows };
};

export const readPacket = (
  raw: unknown,
  session: SharedSessionMeta,
  self: string
): Packet | null => {
  if (typeof raw !== 'string' || raw.length > FILE_LIMIT) return null;
  const parsed = Result.try(() => JSON.parse(raw) as unknown);
  if (Result.isFailure(parsed)) return null;
  const packet = parsed.success;
  if (
    !isPacket(packet) ||
    packet.sessionId !== session.sessionId ||
    packet.memberRev !== session.memberRev ||
    packet.from === self ||
    packet.from.length > 64 ||
    session.endedAt !== null
  )
    return null;
  if (packet.type === 'changes') {
    if (
      packet.name.length > 100 ||
      packet.rows.length > 2048 ||
      packet.id.length > 64 ||
      packet.sequence < 1 ||
      packet.rev < 0 ||
      new Set(packet.rows.map((row) => row.opId)).size !== packet.rows.length ||
      packet.rows.some(
        ({ opId, position, targetId }) =>
          targetId.length > SHARED_LIMITS.maxIdChars ||
          opId.length > SHARED_LIMITS.maxIdChars ||
          (position !== null &&
            (Math.abs(position.lat) > 90 ||
              Math.abs(position.lon) > 180 ||
              position.accuracyM < 0))
      ) ||
      packet.at < 0 ||
      packet.at > 8.64e15 ||
      packet.receipts.length > SHARED_LIMITS.maxMembers ||
      packet.receipts.some((id) => id.length > 64)
    )
      return null;
  } else if (
    packet.sdp.length > 16384 ||
    !/^m=application /m.test(packet.sdp) ||
    /^m=(?!application )/m.test(packet.sdp)
  )
    return null;
  return packet;
};
