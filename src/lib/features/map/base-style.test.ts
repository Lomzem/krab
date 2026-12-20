import type { LayerSpecification } from 'maplibre-gl';
import { afterEach, expect, it, vi } from 'vitest';
import {
  ACCURACY_SOURCE,
  TRACK_SOURCE,
  trackData,
  baseStyle,
  SEA_LAYER,
  streetPaint,
  type Accuracy,
  type Theme
} from './base-style';

const LIBERTY_LAYERS: LayerSpecification[] = [
  {
    id: 'background',
    type: 'background',
    paint: { 'background-color': '#f8f4f0' }
  },
  {
    id: 'water',
    type: 'fill',
    source: 'openmaptiles',
    'source-layer': 'water',
    paint: { 'fill-color': 'rgb(158,189,255)', 'fill-antialias': false }
  },
  {
    id: 'park',
    type: 'fill',
    source: 'openmaptiles',
    'source-layer': 'park',
    paint: { 'fill-color': '#d8e8c8' }
  },
  {
    id: 'road_minor',
    type: 'line',
    source: 'openmaptiles',
    'source-layer': 'transportation',
    paint: { 'line-color': '#fff', 'line-width': 2 }
  },
  {
    id: 'label_city',
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'place',
    paint: { 'text-color': '#000', 'text-halo-color': '#fff' }
  },
  {
    id: 'label_bay',
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'water_name'
  }
];

const paintOf = (layers: LayerSpecification[], id: string) =>
  layers.find((layer) => layer.id === id)?.paint;

const streetFor = async (theme: Theme) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        Response.json({ version: 8, sources: {}, layers: LIBERTY_LAYERS })
      )
    )
  );
  const { style } = await baseStyle(
    { type: 'FeatureCollection', features: [] },
    theme,
    new AbortController().signal
  );
  return style.layers;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it('paints Street land, water, parks and labels in coastal colors for each theme', async () => {
  const light = await streetFor('light');
  expect(paintOf(light, 'background')).toEqual({
    'background-color': '#eeece6'
  });
  expect(paintOf(light, 'water')).toMatchObject({
    'fill-color': '#cfe2ec',
    'fill-outline-color': '#527c94',
    'fill-antialias': true
  });
  expect(paintOf(light, 'park')).toMatchObject({ 'fill-color': '#dee3d8' });
  expect(paintOf(light, 'road_minor')).toMatchObject({ 'line-width': 2 });
  expect(paintOf(light, 'label_city')).toEqual({
    'text-color': '#22262c',
    'text-halo-color': '#faf9f6'
  });
  expect(paintOf(light, 'label_bay')).toEqual({
    'text-color': '#274e68',
    'text-halo-color': '#faf9f6'
  });

  const dark = await streetFor('dark');
  expect(paintOf(dark, 'background')).toEqual({
    'background-color': '#24282e'
  });
  expect(paintOf(dark, 'water')).toMatchObject({
    'fill-color': '#112230',
    'fill-outline-color': '#59849c',
    'fill-antialias': true
  });
  expect(paintOf(dark, 'park')).toMatchObject({ 'fill-color': '#222c2a' });
  expect(paintOf(dark, 'road_minor')).toMatchObject({
    'line-color': '#424850'
  });
  expect(paintOf(dark, 'label_city')).toEqual({
    'text-color': '#eceef1',
    'text-halo-color': '#14181d'
  });
  expect(paintOf(dark, 'label_bay')).toEqual({
    'text-color': '#b1d3ea',
    'text-halo-color': '#14181d'
  });
});

it('repaints Street layers for a scheme change but leaves the sea and accuracy overlay alone', async () => {
  const street = await streetFor('light');
  const repainted = new Set(streetPaint(street, 'dark').map(({ id }) => id));
  expect(street.some((layer) => layer.id === SEA_LAYER)).toBe(true);
  expect(repainted.has(SEA_LAYER)).toBe(false);
  expect(
    street.filter(
      (layer) => 'source' in layer && layer.source === ACCURACY_SOURCE
    )
  ).toHaveLength(2);
  expect(
    street.some(
      (layer) =>
        'source' in layer &&
        layer.source === ACCURACY_SOURCE &&
        repainted.has(layer.id)
    )
  ).toBe(false);

  expect(streetPaint(LIBERTY_LAYERS, 'dark')).toContainEqual({
    id: 'water',
    property: 'fill-color',
    value: '#112230'
  });
  expect(streetPaint(LIBERTY_LAYERS, 'dark')).toContainEqual({
    id: 'water',
    property: 'fill-outline-color',
    value: '#59849c'
  });
});

it('falls back to a plain sea with the accuracy overlay when Street does not answer', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(null, { status: 503 })))
  );
  const ring: [number, number][] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [0, 0]
  ];
  const accuracy: Accuracy = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { rough: true },
        geometry: { type: 'Polygon', coordinates: [ring] }
      }
    ]
  };
  const { style, outage } = await baseStyle(
    structuredClone(accuracy),
    'dark',
    new AbortController().signal
  );
  expect(outage).toBe('not-answering');
  expect(style.version).toBe(8);
  expect(style.sources).toEqual({
    [TRACK_SOURCE]: {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] }
    },
    [ACCURACY_SOURCE]: { type: 'geojson', data: accuracy }
  });
  expect(style.layers).toMatchObject([
    {
      id: SEA_LAYER,
      type: 'background',
      paint: { 'background-color': '#112230' }
    },
    { id: 'krab-trail', type: 'line', source: TRACK_SOURCE },
    { id: 'krab-launch', type: 'circle', source: TRACK_SOURCE },
    { id: 'krab-accuracy-fill', type: 'fill', source: ACCURACY_SOURCE },
    {
      id: 'krab-accuracy-edge',
      type: 'line',
      source: ACCURACY_SOURCE,
      paint: { 'line-color': ['case', ['get', 'rough'], '#a56800', '#3077bf'] }
    }
  ]);
  expect(streetPaint(style.layers, 'light')).toEqual([]);
});

it('draws separate boat paths on each side of a GPS gap and a single launch point', () => {
  const points = [1, 2, 8, 9].map((lon) => ({
    lat: 3,
    lon,
    gap: lon === 1 || lon === 8
  }));
  expect(trackData(points).features.map((f) => f.geometry.coordinates)).toEqual(
    [
      [1, 3],
      [
        [1, 3],
        [2, 3]
      ],
      [
        [8, 3],
        [9, 3]
      ]
    ]
  );
});
