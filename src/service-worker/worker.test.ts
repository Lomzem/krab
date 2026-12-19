import { afterEach, expect, test, vi } from 'vitest';

const ORIGIN = 'https://krab.test';

type Handler = (event: object) => void;

type Manifest = {
  immutable: string[];
  assets: string[];
  onlineOnly: string[];
};

const worker = async (
  entry: () => Promise<unknown>,
  unregister: () => Promise<boolean> = () => Promise.resolve(true),
  manifest: Manifest = {
    immutable: [],
    assets: ['icons/icon-192.png'],
    onlineOnly: []
  }
) => {
  const handlers = new Map<string, Handler>();
  const world = { unregistered: 0 };
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (type: string, handler: Handler) => {
      handlers.set(type, handler);
    },
    clients: { claim: () => Promise.resolve() },
    registration: {
      unregister: () => {
        world.unregistered += 1;
        return unregister();
      }
    },
    skipWaiting: () => Promise.resolve()
  };
  vi.resetModules();
  vi.doMock('$app/service-worker', () => ({ self }));
  vi.doMock('$app/env', () => ({ version: 'test' }));
  vi.doMock('$app/manifest', () => ({
    assets: manifest.assets.map((path) => ({ path })),
    immutable: manifest.immutable.map((path) => ({ path }))
  }));
  vi.doMock('virtual:online-only', () => ({
    onlineOnly: manifest.onlineOnly
  }));
  await entry();
  const dispatch = (type: string, event: object) => {
    let settled: Promise<unknown> = Promise.resolve();
    const handler = handlers.get(type);
    handler?.({
      ...event,
      waitUntil: (work: Promise<unknown>) => {
        settled = work;
      },
      respondWith: (response: Promise<Response>) => {
        settled = response;
      }
    });
    return settled;
  };
  return { world, dispatch };
};

const navigation = (path: string) =>
  Object.defineProperty(new Request(`${ORIGIN}${path}`), 'mode', {
    value: 'navigate'
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

const unusable = new Error('cache storage unavailable');
const offline = new TypeError('network unreachable');
const shell = new Response('<!doctype html>', {
  headers: { 'content-type': 'text/html' }
});

test.each([
  {
    how: 'opening the cache rejects',
    open: () => Promise.reject(unusable),
    network: 'up',
    answer: shell
  },
  {
    how: 'reading the cache rejects',
    open: () => Promise.resolve({ match: () => Promise.reject(unusable) }),
    network: 'up',
    answer: shell
  },
  {
    how: 'opening the cache rejects and the network is down',
    open: () => Promise.reject(unusable),
    network: 'down',
    answer: offline
  }
])(
  'when $how, a navigation asks the network once and gets its answer',
  async ({ open, network, answer }) => {
    const requested: string[] = [];
    vi.stubGlobal('caches', { open });
    vi.stubGlobal('fetch', (request: Request) => {
      requested.push(request.url);
      return network === 'up'
        ? Promise.resolve(shell)
        : Promise.reject(offline);
    });
    const { dispatch } = await worker(() => import('./index'));

    const responded = dispatch('fetch', { request: navigation('/trip') });

    expect(await responded.catch((error: unknown) => error)).toBe(answer);
    expect(requested).toEqual([`${ORIGIN}/trip`]);
  }
);

test.each([
  {
    how: 'cache deletion succeeds',
    keys: () => Promise.resolve(['krab-shell-old', 'another-app']),
    failure: null
  },
  {
    how: 'listing caches fails',
    keys: () => Promise.reject(unusable),
    failure: unusable
  },
  {
    how: 'listing caches and unregistering both fail',
    keys: () => Promise.reject(unusable),
    failure: unusable,
    unregister: () => Promise.reject(new Error('unregister refused'))
  }
])(
  'the recovery worker unregisters when $how, and a deletion failure stays visible',
  async ({ keys, failure, unregister }) => {
    const deleted: string[] = [];
    vi.stubGlobal('caches', {
      keys,
      delete: (key: string) => {
        deleted.push(key);
        return Promise.resolve(true);
      }
    });
    const { world, dispatch } = await worker(
      () => import('./kill-switch'),
      unregister
    );

    const activated = dispatch('activate', {});

    expect(
      await activated.then(
        () => null,
        (error: unknown) => error
      )
    ).toBe(failure);
    expect(world.unregistered).toBe(1);
    expect(deleted).toEqual(failure ? [] : ['krab-shell-old']);
  }
);

const served = (path: string, type: string) =>
  Object.defineProperty(
    new Response(path, { headers: { 'content-type': type } }),
    'url',
    { value: `${ORIGIN}${path}` }
  );

const typeOf = (path: string) =>
  path === '/' ? 'text/html' : 'text/javascript';

const storage = (initial: Record<string, string[]>, rejectedPath?: string) => {
  const stores = new Map(
    Object.entries(initial).map(([name, paths]) => [
      name,
      new Map(paths.map((path) => [path, served(path, typeOf(path))]))
    ])
  );
  const writes: string[] = [];
  const deleted: string[] = [];
  const open = (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return Promise.resolve({
      match: (path: string) => Promise.resolve(store.get(path)),
      put: (path: string, response: Response) => {
        if (path === rejectedPath) return Promise.reject(unusable);
        writes.push(`${name} ${path}`);
        store.set(path, response);
        return Promise.resolve();
      }
    });
  };
  vi.stubGlobal('caches', {
    open,
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name: string) => {
      deleted.push(name);
      return Promise.resolve(stores.delete(name));
    }
  });
  return { stores, writes, deleted };
};

const network = (
  answer: (path: string) => Response | Error = (path) =>
    served(path, typeOf(path))
) => {
  const requests: { path: string; cache: RequestCache }[] = [];
  const most = { now: 0, peak: 0 };
  vi.stubGlobal(
    'Request',
    class {
      readonly url: string;
      readonly cache: RequestCache;
      constructor(path: string, init: RequestInit) {
        this.url = new URL(path, ORIGIN).href;
        this.cache = init.cache ?? 'default';
      }
    }
  );
  vi.stubGlobal('fetch', (request: Request) => {
    const path = new URL(request.url).pathname;
    requests.push({ path, cache: request.cache });
    most.now += 1;
    most.peak = Math.max(most.peak, most.now);
    return new Promise<Response>((resolve, reject) => {
      setTimeout(() => {
        most.now -= 1;
        const response = answer(path);
        if (response instanceof Error) reject(response);
        else resolve(response);
      }, 0);
    });
  });
  return { requests, most };
};

const immutablePath = (name: string) => `_app/immutable/chunks/${name}.js`;

test('an update copies unchanged hashed files from the last finished build, downloads only new ones, refreshes the shell and static files, and stores the shell last', async () => {
  const cached = storage({
    'krab-shell-old': ['/', `/${immutablePath('kept')}`],
    'krab-shell-unfinished': [`/${immutablePath('changed')}`]
  });
  const priorKept = cached.stores
    .get('krab-shell-old')
    ?.get(`/${immutablePath('kept')}`);
  const { requests } = network();
  const { dispatch } = await worker(() => import('./index'), undefined, {
    immutable: ['kept', 'changed', 'added', 'cloud'].map(immutablePath),
    assets: ['icons/icon-192.png', '_headers'],
    onlineOnly: [`/${immutablePath('cloud')}`]
  });

  await dispatch('install', {});

  expect(requests).toEqual(
    expect.arrayContaining([
      { path: `/${immutablePath('changed')}`, cache: 'default' },
      { path: `/${immutablePath('added')}`, cache: 'default' },
      { path: '/icons/icon-192.png', cache: 'no-cache' },
      { path: '/', cache: 'no-cache' }
    ])
  );
  expect(requests).toHaveLength(4);
  const installed = cached.stores.get('krab-shell-test');
  expect(installed?.get(`/${immutablePath('kept')}`)).toBe(priorKept);
  expect([...(installed?.keys() ?? [])].sort()).toEqual(
    [
      '/',
      '/icons/icon-192.png',
      ...['kept', 'changed', 'added'].map((name) => `/${immutablePath(name)}`)
    ].sort()
  );
  expect(cached.writes.at(-1)).toBe('krab-shell-test /');
  expect(cached.stores.get('krab-shell-old')?.size).toBe(2);
  expect(cached.deleted).toEqual([]);
});

test('a failed icon cache write still leaves the offline shell and its scripts available', async () => {
  const icon = 'icons/google.svg';
  const cached = storage({}, `/${icon}`);
  network();
  const { dispatch } = await worker(() => import('./index'), undefined, {
    immutable: [immutablePath('app')],
    assets: [icon],
    onlineOnly: []
  });

  await dispatch('install', {});

  const installed = cached.stores.get('krab-shell-test');
  expect(installed?.has('/')).toBe(true);
  expect(installed?.has(`/${immutablePath('app')}`)).toBe(true);
  expect(installed?.has(`/${icon}`)).toBe(false);
});

test('a first install downloads at most six files at once', async () => {
  storage({});
  const { requests, most } = network();
  const names = Array.from(
    { length: 30 },
    (_, index) => `chunk-${String(index)}`
  );
  const { dispatch } = await worker(() => import('./index'), undefined, {
    immutable: names.map(immutablePath),
    assets: [],
    onlineOnly: []
  });

  await dispatch('install', {});

  expect(requests).toHaveLength(31);
  expect(most.peak).toBe(6);
});

test.each([
  {
    how: 'a hashed file is unreachable',
    fails: '/_app/immutable/chunks/added.js',
    answer: new TypeError('network unreachable')
  },
  {
    how: 'a hashed file is missing',
    fails: '/_app/immutable/chunks/added.js',
    answer: Object.defineProperty(new Response('', { status: 404 }), 'url', {
      value: `${ORIGIN}/_app/immutable/chunks/added.js`
    })
  },
  {
    how: 'the shell is not HTML',
    fails: '/',
    answer: served('/', 'text/plain')
  }
])(
  'when $how, the install fails and deletes only its own unfinished cache',
  async ({ fails, answer }) => {
    const cached = storage({
      'krab-shell-old': ['/', `/${immutablePath('kept')}`]
    });
    network((path) => (path === fails ? answer : served(path, typeOf(path))));
    const { dispatch } = await worker(() => import('./index'), undefined, {
      immutable: ['kept', 'added'].map(immutablePath),
      assets: [],
      onlineOnly: []
    });

    const installed = await dispatch('install', {}).then(
      () => 'installed',
      () => 'failed'
    );

    expect(installed).toBe('failed');
    expect(cached.deleted).toEqual(['krab-shell-test']);
    expect(cached.stores.has('krab-shell-test')).toBe(false);
    expect(cached.stores.get('krab-shell-old')?.size).toBe(2);
    expect(cached.writes).not.toContain('krab-shell-test /');
  }
);

test('a failed download stops the install from starting more downloads after the shell and six files', async () => {
  const cached = storage({});
  const first = `/${immutablePath('chunk-0')}`;
  const { requests } = network((path) =>
    path === first
      ? new TypeError('network unreachable')
      : served(path, typeOf(path))
  );
  const { dispatch } = await worker(() => import('./index'), undefined, {
    immutable: Array.from({ length: 30 }, (_, index) =>
      immutablePath(`chunk-${String(index)}`)
    ),
    assets: [],
    onlineOnly: []
  });

  const installed = await dispatch('install', {}).then(
    () => 'installed',
    () => 'failed'
  );

  await new Promise((settled) => setTimeout(settled, 20));
  expect(installed).toBe('failed');
  expect(requests).toHaveLength(7);
  expect(cached.deleted).toEqual(['krab-shell-test']);
});
