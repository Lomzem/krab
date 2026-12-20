import { Schema } from 'effect';

const ZOOM = 14;
const WORLD = 2 ** ZOOM;
const MAX_TILES = 240;
const MAX_BYTES = 45_000_000;
const CACHE = 'krab-coast-v1';
const FILE = '/offline-coast';
const PLANET = 'https://tiles.openfreemap.org/planet';

export type Bounds = [number, number, number, number];

const Clip = Schema.Tuple([Schema.Int, Schema.Int, Schema.Int, Schema.Int]);
const Metadata = Schema.Struct({
  clip: Clip,
  bytes: Schema.Int,
  savedAt: Schema.Finite
});
type Clip = typeof Clip.Type;
export type Coast = typeof Metadata.Type;
const tileY = (lat: number) =>
  Math.floor(
    (WORLD * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2
  );
const tileX = (lon: number) => Math.floor(WORLD * ((lon + 180) / 360));
const latitude = (y: number) =>
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;
const longitude = (x: number) => (x / WORLD) * 360 - 180;
const valid = ([w, n, e, s]: Clip) =>
  w >= 0 &&
  n >= 0 &&
  e < WORLD &&
  s < WORLD &&
  e >= w &&
  s >= n &&
  (e - w + 1) * (s - n + 1) <= MAX_TILES;

export const coastBounds = ([w, n, e, s]: Clip): Bounds => [
  longitude(w),
  latitude(s + 1),
  longitude(e + 1),
  latitude(n)
];
export const coastTiles = (clip: Clip) => {
  if (!valid(clip)) return [];
  const [w, n, e, s] = clip;
  const keys: string[] = [];
  for (let z = ZOOM; z >= 6; z--) {
    const factor = 2 ** (ZOOM - z);
    for (let x = Math.floor(w / factor); x <= Math.floor(e / factor); x++) {
      for (let y = Math.floor(n / factor); y <= Math.floor(s / factor); y++) {
        keys.push([z, x, y].join('/'));
      }
    }
  }
  return keys;
};

export const coastArea = ([west, south, east, north]: Bounds): Clip | null => {
  const shift = 360 * Math.floor((west + 180) / 360);
  if (
    north > 85.051 ||
    south < -85.051 ||
    east - shift > 180 ||
    east <= west ||
    north <= south
  )
    return null;
  const clip = [
    tileX(west - shift),
    tileY(north),
    Math.min(WORLD - 1, tileX(east - shift)),
    tileY(south)
  ] as const;
  return valid(clip) ? clip : null;
};

export const readCoast = async () => {
  const entry = await caches.match(FILE, { cacheName: CACHE });
  if (!entry) return null;
  const meta: unknown = JSON.parse(entry.headers.get('krab-coast') ?? 'null');
  if (
    !Schema.is(Metadata)(meta) ||
    !valid(meta.clip) ||
    meta.bytes < 1 ||
    meta.bytes > MAX_BYTES
  )
    return Promise.reject(new Error('Read offline map'));
  return meta;
};

export const forgetCoast = () => caches.delete(CACHE);

const TileJSON = Schema.Struct({ tiles: Schema.Array(Schema.String) });
const template = async (signal: AbortSignal) => {
  const response = await fetch(PLANET, { signal, referrerPolicy: 'origin' });
  const info: unknown = await response.json();
  const pattern = Schema.is(TileJSON)(info) ? info.tiles.at(0) : null;
  if (
    !response.ok ||
    !pattern ||
    !/^https:\/\/tiles\.openfreemap\.org\/planet\/[\w-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(
      pattern
    )
  )
    return Promise.reject(new Error('Map source unavailable'));
  return pattern.split('{z}')[0];
};

const tileData = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { signal, referrerPolicy: 'origin' });
  const data = await response.arrayBuffer();
  if (response.status === 204) return data;
  if (!response.ok || data.byteLength === 0 || new Uint8Array(data)[0] !== 26)
    return Promise.reject(new Error('Tile unavailable'));
  return data;
};

export const downloadCoast = async (
  clip: Clip,
  signal: AbortSignal,
  progress: (tiles: number) => void
): Promise<Coast> => {
  const keys = coastTiles(clip);
  if (!keys.length) return Promise.reject(new Error('Area too large'));
  const root = await template(signal);
  const sizes = new Uint32Array(keys.length);
  const tiles: ArrayBuffer[] = [];
  let bytes = 0;
  for (let i = 0; i < keys.length; i += 4) {
    const batch = await Promise.all(
      keys.slice(i, i + 4).map((key) => tileData(root + key + '.pbf', signal))
    );
    for (const data of batch) {
      bytes += data.byteLength;
      if (bytes > MAX_BYTES) return Promise.reject(new Error('Area too large'));
      sizes[tiles.length] = data.byteLength;
      tiles.push(data);
    }
    progress(tiles.length);
  }
  if (!bytes) return Promise.reject(new Error('No map data'));
  const cache = await caches.open(CACHE);
  const coast = { clip, bytes, savedAt: Date.now() };
  const response = new Response(new Blob([sizes, ...tiles]), {
    headers: { 'krab-coast': JSON.stringify(coast) }
  });
  signal.throwIfAborted();
  await cache.put(FILE, response);
  return coast;
};

export const loadCoast = async (coast: Coast) => {
  const saved = await caches.match(FILE, { cacheName: CACHE });
  const bytes = await saved?.arrayBuffer();
  const keys = coastTiles(coast.clip);
  if (
    !bytes ||
    saved?.headers.get('krab-coast') !== JSON.stringify(coast) ||
    bytes.byteLength !== coast.bytes + keys.length * 4
  )
    return Promise.reject(new Error('Offline map missing'));
  const sizes = new Uint32Array(bytes, 0, keys.length);
  let offset = sizes.byteLength;
  const ranges = new Map<string, [number, number]>();
  for (const [index, key] of keys.entries()) {
    const end = offset + sizes[index];
    ranges.set(key, [offset, end]);
    offset = end;
  }
  if (offset !== bytes.byteLength)
    return Promise.reject(new Error('Offline map damaged'));
  return (key: string) => {
    const range = ranges.get(key);
    return range ? bytes.slice(...range) : new ArrayBuffer(0);
  };
};
