import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { self } from '$app/service-worker';
import { onlineOnly } from 'virtual:online-only';
import { CACHE_PREFIX, deleteCaches } from './caches';

const CACHE = `${CACHE_PREFIX}${version}`;
const SHELL = '/';
const FETCHES = 6;
const ICON_TIMEOUT_MS = 1500;

const isDeploymentMetadata = (path: string) => path.startsWith('_');

const online = new Set(onlineOnly);
const hashed = immutable
  .map(({ path }) => `/${path}`)
  .filter((path) => !online.has(path));
const unhashed = assets
  .map(({ path }) => path)
  .filter((path) => !isDeploymentMetadata(path))
  .map((path) => `/${path}`);
const reusable = new Set(hashed);
const precached = new Set([...hashed, ...unhashed]);

const isHtml = (response: Response) =>
  (response.headers.get('content-type') ?? '').startsWith('text/html');

const fits = (path: string, response: Response) =>
  response.status === 200 &&
  !response.redirected &&
  response.url !== '' &&
  new URL(response.url).origin === self.location.origin &&
  isHtml(response) === (path === SHELL);

const download = (path: string, cache: RequestCache, signal?: AbortSignal) =>
  fetch(new Request(path, { cache, redirect: 'error', signal })).then(
    (response) =>
      fits(path, response)
        ? response
        : Promise.reject(new Error(`Unexpected response for ${path}`))
  );

const completed = (key: string) =>
  caches
    .open(key)
    .then((cache) =>
      cache.match(SHELL).then((shell) => (shell ? cache : null))
    );

const previous = () =>
  caches
    .keys()
    .then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
          .map(completed)
      )
    )
    .then(
      (found) => found.find((cache) => cache !== null) ?? null,
      () => null
    );

const inTurn = (
  paths: readonly string[],
  run: (path: string) => Promise<void>
) => {
  const queue = [...paths];
  const stop = () => queue.splice(0);
  const next = (): Promise<void> => {
    const path = queue.shift();
    if (path === undefined) return Promise.resolve();
    const ran = run(path);
    ran.then(undefined, stop);
    return ran.then(next);
  };
  return Promise.all(
    Array.from({ length: Math.min(FETCHES, queue.length) }, next)
  );
};

const fill = (cache: Cache, prior: Cache | null) => {
  const reuse = (path: string) =>
    prior ? prior.match(path) : Promise.resolve(undefined);
  const store = (path: string) =>
    reuse(path).then((kept) =>
      kept
        ? cache.put(path, kept)
        : download(path, 'default').then((response) =>
            cache.put(path, response)
          )
    );
  const refresh = (path: string) => {
    const icon = path.startsWith('/icons/');
    const signal = icon ? AbortSignal.timeout(ICON_TIMEOUT_MS) : undefined;
    const stored = download(path, 'no-cache', signal).then((response) =>
      cache.put(path, response)
    );
    return icon ? stored.catch(() => undefined) : stored;
  };
  const one = (path: string) =>
    reusable.has(path) ? store(path) : refresh(path);
  return download(SHELL, 'no-cache').then((shell) =>
    inTurn([...hashed, ...unhashed], one).then(() => cache.put(SHELL, shell))
  );
};

const install = ([cache, prior]: [Cache, Cache | null]) => {
  const filled = fill(cache, prior);
  return filled.then(undefined, () => caches.delete(CACHE)).then(() => filled);
};

const precache = () =>
  completed(CACHE).then((done) =>
    done
      ? undefined
      : Promise.all([caches.open(CACHE), previous()]).then(install)
  );

const fromCache = (path: string, request: Request) =>
  caches
    .open(CACHE)
    .then((cache) => cache.match(path))
    .catch(() => undefined)
    .then((cached) => cached ?? fetch(request));

const cachedPath = (request: Request) => {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (precached.has(url.pathname)) return url.pathname;
  return request.mode === 'navigate' ? SHELL : null;
};

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

let repair: Promise<void> | undefined;

self.addEventListener('message', (event) => {
  const port = event.ports.at(0);
  if (
    !port ||
    (event.data !== 'check-offline' && event.data !== 'retry-offline')
  )
    return;
  if (event.data === 'retry-offline') {
    repair ??= precache().finally(() => {
      repair = undefined;
    });
  }
  event.waitUntil(
    Promise.resolve(repair)
      .then(() => completed(CACHE))
      .then(
        (cache) => {
          port.postMessage(cache !== null);
        },
        () => {
          port.postMessage(false);
        }
      )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    deleteCaches((key) => key === CACHE).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const path = cachedPath(event.request);
  if (path !== null) event.respondWith(fromCache(path, event.request));
});
