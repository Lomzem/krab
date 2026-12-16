import { readSetting, writeSetting } from '#lib/shared/local-setting.js';
import type { Provider } from './clerk';

const EMAIL = 'krab-cloud-sync';
const ACCOUNT = 'krab-cloud-account';
const ATTEMPT = 'krab-social-sign-in';
const LIFETIME = 10 * 60_000;

export const accountChanged = (key: string | null) =>
  key === null || key === EMAIL || key === ACCOUNT;

export const rememberedEmail = () => readSetting(EMAIL) ?? '';
export const accountMarker = () =>
  readSetting(ACCOUNT) ?? (rememberedEmail() ? 'legacy' : '');

export const rememberedUserId = (): string | null => {
  const marker = accountMarker();
  if (!marker.startsWith('active:')) return null;
  const userId = marker.split(':').slice(2).join(':');
  return userId.length > 0 ? userId : null;
};

export const remember = (marker: string, email = '') => {
  const stored = writeSetting(ACCOUNT, marker);
  writeSetting(EMAIL, email);
  return stored;
};

export const clearAttempt = () => writeSetting(ATTEMPT, '');

export const startAttempt = (provider: Provider) => {
  const id = crypto.randomUUID();
  const marker = `${provider}:${id}:${String(Date.now())}`;
  if (!writeSetting(ATTEMPT, marker)) return null;
  const callback = new URL('/', location.origin);
  callback.searchParams.set(provider, 'callback');
  callback.searchParams.set('attempt', id);
  return { marker, callback: callback.href };
};

export const cancelAttempt = (marker: string) => {
  if (readSetting(ATTEMPT) === marker) clearAttempt();
};

export const socialReturn = (providers: readonly Provider[]) => {
  if (typeof location === 'undefined') return null;
  const query = new URLSearchParams(location.search);
  const marker = readSetting(ATTEMPT);
  if (!marker) return null;
  const [started, id, at] = marker.split(':');
  const age = Date.now() - Number(at);
  const provider = providers.find((candidate) => candidate === started);
  if (
    !provider ||
    !id ||
    !(age >= 0 && age < LIFETIME) ||
    query.getAll('attempt').length !== 1 ||
    query.get('attempt') !== id ||
    query.getAll(provider).length !== 1 ||
    query.get(provider) !== 'callback' ||
    query.has(provider === 'google' ? 'facebook' : 'google')
  ) {
    if (age >= LIFETIME || query.get('attempt') === id) cancelAttempt(marker);
    return null;
  }
  return { provider, marker };
};

export const consumeAttempt = async (provider: Provider, marker: string) => {
  const consume = () =>
    socialReturn([provider])?.marker === marker && clearAttempt();
  return 'locks' in navigator
    ? navigator.locks.request(ATTEMPT, consume)
    : consume();
};
