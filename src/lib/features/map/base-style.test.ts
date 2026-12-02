import type { LayerSpecification } from 'maplibre-gl';
import { afterEach, expect, it, vi } from 'vitest';
import { baseStyle, SEA_LAYER, streetPaint, type Theme } from './base-style';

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
    'street',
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
    'background-color': '#efece4'
  });
  expect(paintOf(light, 'water')).toMatchObject({
    'fill-color': '#c7dee3',
    'fill-antialias': false
  });
  expect(paintOf(light, 'park')).toMatchObject({ 'fill-color': '#dce5d8' });
  expect(paintOf(light, 'road_minor')).toMatchObject({ 'line-width': 2 });
  expect(paintOf(light, 'label_city')).toEqual({
    'text-color': '#1f2e28',
    'text-halo-color': '#fcfaf6'
  });

  const dark = await streetFor('dark');
  expect(paintOf(dark, 'background')).toEqual({
    'background-color': '#34413a'
  });
  expect(paintOf(dark, 'water')).toMatchObject({ 'fill-color': '#162926' });
  expect(paintOf(dark, 'park')).toMatchObject({ 'fill-color': '#2a4538' });
  expect(paintOf(dark, 'road_minor')).toMatchObject({
    'line-color': '#4c5e54'
  });
  expect(paintOf(dark, 'label_city')).toEqual({
    'text-color': '#e6eee9',
    'text-halo-color': '#13201c'
  });
});

it('repaints a Street style for a scheme change but leaves the chart, sea and overlays alone', async () => {
  const chart = (
    await baseStyle(
      'chart',
      { type: 'FeatureCollection', features: [] },
      'light',
      new AbortController().signal
    )
  ).style.layers;
  expect(streetPaint(chart, 'dark')).toEqual([]);
  expect(chart.some((layer) => layer.id === SEA_LAYER)).toBe(true);

  expect(streetPaint(LIBERTY_LAYERS, 'dark')).toContainEqual({
    id: 'water',
    property: 'fill-color',
    value: '#162926'
  });
});
