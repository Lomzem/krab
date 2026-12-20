import { expect, it, vi, afterEach } from 'vitest';
import {
  coastArea,
  coastBounds,
  coastTiles,
  downloadCoast,
  readCoast,
  loadCoast
} from './coast';

it('covers each zoom of every small tile rectangle across parent boundaries', () => {
  for (let x = 8190; x <= 8194; x++) {
    for (let y = 8190; y <= 8194; y++) {
      for (let size = 0; size < 16; size++) {
        checkCoverage(x, y, size % 4, Math.floor(size / 4));
      }
    }
  }
});

function checkCoverage(x: number, y: number, w: number, h: number) {
  const clip = [x, y, x + w, y + h] as const;
  const keys = coastTiles(clip);
  const required = new Set<string>();
  for (let dx = 0; dx <= w; dx++) {
    for (let dy = 0; dy <= h; dy++) {
      for (let shift = 0; shift <= 8; shift++) {
        required.add(
          [14 - shift, (x + dx) >> shift, (y + dy) >> shift].join('/')
        );
      }
    }
  }
  expect(keys.length).toBe(required.size);
  expect(new Set(keys)).toEqual(required);
  const [west, south, east, north] = coastBounds(clip);
  expect(
    coastArea([
      west + 0.00001,
      south + 0.00001,
      east - 0.00001,
      north - 0.00001
    ])
  ).toEqual(clip);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('serves every saved zoom without a network and preserves the last map after a failed replacement', async () => {
  const clip = [8192, 8192, 8193, 8193] as const;
  let file: Response | undefined;
  const put = (_key: string, entry: Response) => {
    file = entry;
  };
  vi.stubGlobal('caches', {
    match: () => file?.clone(),
    open: () => ({ put })
  });
  const signal = new AbortController().signal;
  let fail = false;
  vi.stubGlobal('fetch', (url: string) => {
    if (url.endsWith('/planet'))
      return Response.json({ tiles: [url + '/sample/{z}/{x}/{y}.pbf'] });
    if (fail) return new Response('', { status: 500 });
    if (url.endsWith('/14/8193/8193.pbf'))
      return new Response(null, { status: 204 });
    return new Response(new Uint8Array([26, Number(url.split('/').at(-3))]));
  });
  const saved = await downloadCoast(clip, signal, () => undefined);
  fail = true;
  await expect(downloadCoast(clip, signal, () => undefined)).rejects.toThrow();
  expect(await readCoast()).toEqual(saved);
  const read = await loadCoast(saved);
  for (const key of coastTiles(clip))
    expect(new Uint8Array(read(key))[1]).toBe(
      key === '14/8193/8193' ? undefined : Number(key.split('/')[0])
    );
  expect(read('14/100/100').byteLength).toBe(0);
});

it('rejects unbounded areas and invalid latitudes before asking the provider', () => {
  expect(coastArea([-179, -80, 179, 80])).toBeNull();
  expect(coastArea([20, -90, 21, -86])).toBeNull();
  expect(coastTiles([0, 0, 15, 15])).toEqual([]);
});
