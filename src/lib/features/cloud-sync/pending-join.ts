import { Effect, Result } from 'effect';
import { normalizeInviteCode } from '#lib/features/trip/index.js';
import {
  readSetting,
  removeSetting,
  writeSetting
} from '#lib/shared/local-setting.js';

export const PENDING_JOIN_KEY = 'krab.pending-join';
export const PENDING_JOIN_TTL_MS = 15 * 60_000;

export type PendingJoin = {
  readonly code: string;
  readonly capturedAt: number;
  readonly tabId: string;
};

let memoryPendingJoin: PendingJoin | null = null;

export const formatInviteCode = (code: string): string => {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return code;
  return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
};

const extractFromUrl = (raw: string): string | null => {
  const parsed = Result.try(
    () =>
      new URL(
        raw,
        typeof location !== 'undefined'
          ? location.origin
          : 'https://krab.invalid'
      )
  );
  if (Result.isFailure(parsed)) return null;
  const param = parsed.success.searchParams.get('join');
  return param === null ? null : normalizeInviteCode(param);
};

export const extractInviteCode = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const direct = normalizeInviteCode(trimmed);
  if (direct !== null) return direct;
  if (trimmed.includes('join=')) return extractFromUrl(trimmed);
  return null;
};

const isFresh = (pending: PendingJoin, now: number): boolean => {
  const age = now - pending.capturedAt;
  return age >= 0 && age <= PENDING_JOIN_TTL_MS;
};

const parseStored = (raw: string): PendingJoin | null => {
  const parsed = Result.try(() => JSON.parse(raw) as unknown);
  if (Result.isFailure(parsed)) return null;
  const value = parsed.success;
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return null;
  const rec = value as Record<string, unknown>;
  if (
    typeof rec.code !== 'string' ||
    typeof rec.capturedAt !== 'number' ||
    !Number.isFinite(rec.capturedAt) ||
    typeof rec.tabId !== 'string'
  ) {
    return null;
  }
  const normalized = normalizeInviteCode(rec.code);
  if (normalized === null) return null;
  return { code: normalized, capturedAt: rec.capturedAt, tabId: rec.tabId };
};

export const clearPendingJoin = (): void => {
  memoryPendingJoin = null;
  removeSetting(PENDING_JOIN_KEY);
};

export const readPendingJoin = (now = Date.now()): PendingJoin | null => {
  const raw = readSetting(PENDING_JOIN_KEY);
  const fromStorage = raw !== null ? parseStored(raw) : null;
  if (raw !== null && fromStorage === null) {
    removeSetting(PENDING_JOIN_KEY);
  }
  const candidate = fromStorage ?? memoryPendingJoin;
  if (!candidate) return null;
  if (!isFresh(candidate, now)) {
    clearPendingJoin();
    return null;
  }
  memoryPendingJoin = candidate;
  return candidate;
};

export const savePendingJoin = (
  rawCode: string,
  options?: { readonly now?: () => number; readonly tabId?: string }
): PendingJoin | null => {
  const code = extractInviteCode(rawCode);
  if (code === null) return null;
  const pending: PendingJoin = {
    code,
    capturedAt: (options?.now ?? Date.now)(),
    tabId: options?.tabId ?? crypto.randomUUID()
  };
  memoryPendingJoin = pending;
  writeSetting(PENDING_JOIN_KEY, JSON.stringify(pending));
  return pending;
};

const stripJoinQueryParam = (): void => {
  if (typeof location === 'undefined' || typeof history === 'undefined') return;
  const parsed = Result.try(() => new URL(location.href));
  if (Result.isFailure(parsed)) return;
  const url = parsed.success;
  if (!url.searchParams.has('join')) return;
  url.searchParams.delete('join');
  const next = `${url.pathname}${url.search}${url.hash}`;
  Effect.runSync(
    Effect.ignore(
      Effect.try(() => {
        history.replaceState(history.state, '', next);
      })
    )
  );
};

export const capturePendingJoin = (options?: {
  readonly now?: () => number;
  readonly tabId?: string;
}): PendingJoin | null => {
  const now = options?.now ?? Date.now;
  if (typeof location === 'undefined') return readPendingJoin(now());
  const params = new URLSearchParams(location.search);
  const raw = params.get('join');
  if (raw === null) return readPendingJoin(now());
  stripJoinQueryParam();
  const saved = savePendingJoin(raw, { now, tabId: options?.tabId });
  return saved ?? readPendingJoin(now());
};
