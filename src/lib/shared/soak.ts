type Mark = {
  readonly lat: number;
  readonly lon: number;
  readonly accuracyM: number;
};
type Missing = 'denied' | 'skipped' | 'no-fix';
type Original =
  | { readonly position: Mark; readonly noPosition: null }
  | { readonly position: null; readonly noPosition: Missing };

type Stamp = { readonly id: string; readonly at: number };
type Alarm = Stamp & {
  readonly minutes: number | null;
  readonly acknowledged?: true;
  readonly snoozedUntil?: number;
};
type Correction = Stamp & {
  readonly original: Original;
  readonly reason: string;
  readonly restored?: true;
};
export type SoakFields = {
  readonly placementId?: string;
  readonly alarm?: Alarm;
  readonly correction?: Correction;
};

type Soak = SoakFields & {
  readonly placedAt: number;
  readonly moves?: readonly unknown[];
  readonly position: Mark | null;
  readonly noPosition: Missing | null;
};

export type SoakChange =
  | { readonly type: 'alarm'; readonly minutes: number | null }
  | { readonly type: 'acknowledge' }
  | { readonly type: 'snooze' }
  | {
      readonly type: 'correction';
      readonly lat: number;
      readonly lon: number;
      readonly reason: string;
    }
  | { readonly type: 'restore' };

export type AdjustSoakOp = {
  readonly type: 'adjustSoak';
  readonly dropId: string;
  readonly placedAt: number;
  readonly moveCount: number;
  readonly placementId?: string;
  readonly expectedId: string | null;
  readonly at: number;
  readonly change: SoakChange;
};

const isCorrection = (change: SoakChange) =>
  change.type === 'correction' || change.type === 'restore';

const revision = (drop: Soak, change: SoakChange) =>
  (isCorrection(change) ? drop.correction?.id : drop.alarm?.id) ?? null;

export const adjustment = (
  drop: Soak & { readonly id: string },
  change: SoakChange,
  at: number
): AdjustSoakOp => ({
  type: 'adjustSoak',
  dropId: drop.id,
  placedAt: drop.placedAt,
  moveCount: drop.moves?.length ?? 0,
  ...(drop.placementId && { placementId: drop.placementId }),
  expectedId: revision(drop, change),
  at,
  change
});

const timestamp = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 8.64e15;
const validId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 128;
const validMinutes = (n: unknown) =>
  n === null ||
  (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10080);
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const validCoordinates = (v: Record<string, unknown>) =>
  typeof v.lat === 'number' &&
  Math.abs(v.lat) <= 90 &&
  typeof v.lon === 'number' &&
  Math.abs(v.lon) <= 180;
const validReason = (reason: unknown) =>
  typeof reason === 'string' &&
  reason.trim().length > 0 &&
  reason.length <= 120;

export const isSoakAdjustment = (op: unknown): op is AdjustSoakOp => {
  if (
    !object(op) ||
    op.type !== 'adjustSoak' ||
    !validId(op.dropId) ||
    !timestamp(op.at) ||
    !timestamp(op.placedAt) ||
    (op.placementId !== undefined && !validId(op.placementId)) ||
    typeof op.moveCount !== 'number' ||
    !Number.isInteger(op.moveCount) ||
    op.moveCount < 0 ||
    !(op.expectedId === null || validId(op.expectedId)) ||
    !object(op.change)
  )
    return false;
  const change = op.change;
  if (change.type === 'alarm') return validMinutes(change.minutes);
  if (change.type === 'correction')
    return validCoordinates(change) && validReason(change.reason);
  return (
    change.type === 'acknowledge' ||
    change.type === 'snooze' ||
    change.type === 'restore'
  );
};

export const validAlarm = (v: unknown): v is Alarm =>
  object(v) &&
  validId(v.id) &&
  timestamp(v.at) &&
  validMinutes(v.minutes) &&
  (v.acknowledged === undefined || v.acknowledged === true) &&
  (v.snoozedUntil === undefined || timestamp(v.snoozedUntil));

export const validCorrection = (v: unknown): v is Correction => {
  if (
    !object(v) ||
    !validId(v.id) ||
    !timestamp(v.at) ||
    !validReason(v.reason) ||
    (v.restored !== undefined && v.restored !== true) ||
    !object(v.original)
  )
    return false;
  const { position, noPosition } = v.original;
  if (position === null)
    return (
      noPosition === 'denied' ||
      noPosition === 'skipped' ||
      noPosition === 'no-fix'
    );
  return (
    noPosition === null &&
    object(position) &&
    validCoordinates(position) &&
    typeof position.accuracyM === 'number' &&
    Number.isFinite(position.accuracyM) &&
    position.accuracyM >= 0
  );
};

export const soakFields = ({
  placementId,
  alarm,
  correction
}: SoakFields): SoakFields => ({
  ...(placementId && { placementId }),
  ...(alarm && { alarm }),
  ...(correction && { correction })
});

export const soakTarget = (drop: Pick<Soak, 'alarm' | 'placedAt'>) =>
  drop.alarm?.minutes ? drop.placedAt + drop.alarm.minutes * 60000 : null;

export const alarmTime = (drop: Pick<Soak, 'alarm' | 'placedAt'>) => {
  const target = soakTarget(drop);
  if (target === null || drop.alarm?.acknowledged) return null;
  return Math.max(target, drop.alarm?.snoozedUntil ?? target);
};

const originalOf = ({
  position,
  noPosition,
  correction
}: Soak): Original | null => {
  if (correction) return correction.original;
  if (position) return { position, noPosition: null };
  return noPosition ? { position: null, noPosition } : null;
};

type ChangeResult = { alarm: Alarm } | (Original & { correction: Correction });

export const adjustSoak = (
  drop: Soak,
  op: AdjustSoakOp,
  id: string
): ChangeResult | null => {
  if (
    !isSoakAdjustment(op) ||
    op.placedAt !== drop.placedAt ||
    op.placementId !== drop.placementId ||
    op.moveCount !== (drop.moves?.length ?? 0) ||
    op.expectedId !== revision(drop, op.change)
  )
    return null;
  const { change, at } = op;
  const { alarm, correction } = drop;
  switch (change.type) {
    case 'alarm':
      return { alarm: { id, at, minutes: change.minutes } };
    case 'acknowledge':
    case 'snooze': {
      const target = soakTarget(drop);
      if (!alarm || target === null || at < target) return null;
      if (change.type === 'acknowledge')
        return { alarm: { ...alarm, acknowledged: true } };
      return {
        alarm: {
          ...alarm,
          snoozedUntil: Math.max(alarm.snoozedUntil ?? target, at + 600000)
        }
      };
    }
    case 'correction': {
      const original = originalOf(drop);
      if (!original) return null;
      return {
        position: { lat: change.lat, lon: change.lon, accuracyM: 0 },
        noPosition: null,
        correction: { id, at, original, reason: change.reason.trim() }
      };
    }
    case 'restore':
      if (!correction || correction.restored) return null;
      return {
        ...correction.original,
        correction: { ...correction, id, at, restored: true }
      };
  }
};
