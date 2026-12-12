import assert from 'node:assert/strict';

async function get(path: string, type: RegExp, cache?: string) {
  const response = await fetch(`https://krab.lomzem.dev${path}`, {
    redirect: 'error'
  });
  assert.equal(
    response.status,
    200,
    `${path} returned ${String(response.status)}`
  );
  assert.match(
    response.headers.get('content-type') ?? '',
    type,
    `${path} MIME type`
  );
  if (cache) {
    const directives = response.headers
      .get('cache-control')
      ?.toLowerCase()
      .split(/,\s*/);
    assert.deepEqual(
      new Set(directives),
      new Set(cache.split(', ')),
      `${path} Cache-Control`
    );
  }
  const body = (await response.text()).trim();
  assert(body, `${path} is empty`);
  return body;
}

const shell = await get('/', /^text\/html(?:;|$)/i);
const asset = shell.match(/["'](\/_app\/immutable\/[\w./-]+\.js)["']/)?.[1];
assert(asset, 'No immutable script in the app shell');

const javascript = /^(?:text|application)\/javascript(?:;|$)/i;
const worker = await get('/service-worker.js', javascript, 'no-cache');
assert(worker.includes('krab-shell-'), 'Missing Krab worker cache prefix');
assert.match(
  worker,
  /addEventListener\(\s*['"`]activate['"`]/,
  'Missing worker activation'
);
const script = await get(
  asset,
  javascript,
  'public, max-age=31536000, immutable'
);
assert(
  !worker.startsWith('<') && !script.startsWith('<'),
  'HTML fallback served as JavaScript'
);
