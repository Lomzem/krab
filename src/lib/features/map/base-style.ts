import { Duration, Effect, Exit } from 'effect';
import type {
  LayerSpecification,
  Map as MapLibre,
  SourceSpecification,
  StyleSpecification
} from 'maplibre-gl';
import { chartSource } from './chart-tiles';

const CHART_SOURCE = 'chart';

export type Base = 'chart' | 'street';

export type Accuracy = {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: { rough: boolean };
    geometry: { type: 'Polygon'; coordinates: [number, number][][] };
  }[];
};

export const ACCURACY_SOURCE = 'krab-accuracy';

const STREET_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const SEA = { light: '#c7dee3', dark: '#162926' } as const;
const STEADY = '#1f2e28';
const ROUGH = '#945600';

export type Theme = keyof typeof SEA;
export const SEA_LAYER = 'krab-sea';
export const seaColor = (theme: Theme) => SEA[theme];

const STREET = {
  light: {
    land: '#efece4',
    landuse: '#e8e4da',
    sand: '#ece5d3',
    park: '#dce5d8',
    parkEdge: '#c9d6c3',
    water: '#c7dee3',
    waterLine: '#a9cbd3',
    building: '#dfdbd2',
    buildingEdge: '#d0cbc0',
    minor: '#fbfaf7',
    major: '#f6f1e6',
    casing: '#d3cdc1',
    rail: '#b9b3a8',
    boundary: '#8f9a94',
    label: '#1f2e28',
    roadLabel: '#4d6058',
    waterLabel: '#2f5962',
    halo: '#fcfaf6',
    rasterBrightness: 1
  },
  dark: {
    land: '#34413a',
    landuse: '#39473f',
    sand: '#424c41',
    park: '#2a4538',
    parkEdge: '#375848',
    water: '#162926',
    waterLine: '#25433e',
    building: '#3f4e46',
    buildingEdge: '#4b5c53',
    minor: '#4c5e54',
    major: '#5e7368',
    casing: '#26332c',
    rail: '#66786e',
    boundary: '#869a8f',
    label: '#e6eee9',
    roadLabel: '#c6d4cc',
    waterLabel: '#9ec4be',
    halo: '#13201c',
    rasterBrightness: 0.3
  }
} as const;

type Tone = Exclude<keyof (typeof STREET)['light'], 'rasterBrightness'>;

type PaintName = Parameters<MapLibre['setPaintProperty']>[1];

export type StreetPaint = {
  id: string;
  property: PaintName;
  value: string | number;
};

const NATURAL = /wood|grass|wetland|cemetery|pitch|track|park/;
const MAJOR = /motorway|trunk|primary|secondary|tertiary|link/;

const fillTone = (group: string, id: string): Tone | null => {
  if (group === 'water') return 'water';
  if (group === 'park') return 'park';
  if (group === 'building') return 'building';
  if (group === 'landcover' || group === 'landuse') {
    if (NATURAL.test(id)) return 'park';
    return id.includes('sand') ? 'sand' : 'landuse';
  }
  return group === 'aeroway' ? 'landuse' : null;
};

const lineTone = (group: string, id: string): Tone | null => {
  if (group === 'waterway' || group === 'water') return 'waterLine';
  if (group === 'park') return 'parkEdge';
  if (group === 'boundary') return 'boundary';
  if (group === 'aeroway') return 'minor';
  if (group !== 'transportation') return null;
  if (id.includes('rail')) return 'rail';
  if (id.includes('casing')) return 'casing';
  return MAJOR.test(id) ? 'major' : 'minor';
};

const labelTone = (group: string): Tone => {
  if (group === 'water_name' || group === 'waterway') return 'waterLabel';
  return group === 'transportation_name' ? 'roadLabel' : 'label';
};

const layerPaint = (
  layer: LayerSpecification,
  theme: Theme
): [PaintName, string | number][] => {
  const tones = STREET[theme];
  if (layer.type === 'background')
    return layer.id === SEA_LAYER ? [] : [['background-color', tones.land]];
  if (layer.type === 'raster')
    return layer.source === CHART_SOURCE
      ? []
      : [['raster-brightness-max', tones.rasterBrightness]];
  if (!('source-layer' in layer) || typeof layer['source-layer'] !== 'string')
    return [];
  const group = layer['source-layer'];
  if (layer.type === 'fill') {
    const tone = fillTone(group, layer.id);
    if (!tone) return [];
    const edge = tone === 'building' ? tones.buildingEdge : tones[tone];
    return [
      ['fill-color', tones[tone]],
      ['fill-outline-color', edge]
    ];
  }
  if (layer.type === 'fill-extrusion')
    return group === 'building'
      ? [['fill-extrusion-color', tones.building]]
      : [];
  if (layer.type === 'line') {
    const tone = lineTone(group, layer.id);
    return tone ? [['line-color', tones[tone]]] : [];
  }
  if (layer.type === 'symbol')
    return [
      ['text-color', tones[labelTone(group)]],
      ['text-halo-color', tones.halo]
    ];
  return [];
};

export const streetPaint = (
  layers: readonly LayerSpecification[],
  theme: Theme
): StreetPaint[] =>
  layers.flatMap((layer) =>
    layerPaint(layer, theme).map(([property, value]) => ({
      id: layer.id,
      property,
      value
    }))
  );

const themedLayers = (
  layers: readonly LayerSpecification[],
  theme: Theme
): LayerSpecification[] =>
  layers.map((layer) => {
    const paint = layerPaint(layer, theme);
    return paint.length === 0
      ? layer
      : ({
          ...layer,
          paint: { ...layer.paint, ...Object.fromEntries(paint) }
        } as LayerSpecification);
  });

const background = (theme: Theme): LayerSpecification => ({
  id: SEA_LAYER,
  type: 'background',
  paint: { 'background-color': SEA[theme] }
});

const overlayLayers: LayerSpecification[] = [
  {
    id: 'krab-accuracy-fill',
    type: 'fill',
    source: ACCURACY_SOURCE,
    paint: {
      'fill-color': ['case', ['get', 'rough'], ROUGH, STEADY],
      'fill-opacity': 0.12
    }
  },
  {
    id: 'krab-accuracy-edge',
    type: 'line',
    source: ACCURACY_SOURCE,
    paint: {
      'line-color': ['case', ['get', 'rough'], ROUGH, STEADY],
      'line-width': 1.5,
      'line-dasharray': [3, 2]
    }
  }
];

const withOverlays = (
  sources: Record<string, SourceSpecification>,
  layers: LayerSpecification[],
  accuracy: Accuracy,
  rest: Omit<StyleSpecification, 'version' | 'sources' | 'layers'> = {}
): StyleSpecification => ({
  ...rest,
  version: 8,
  sources: {
    ...sources,
    [ACCURACY_SOURCE]: { type: 'geojson', data: accuracy }
  },
  layers: [...layers, ...overlayLayers]
});

export type Outage = 'offline' | 'unexplained' | 'not-answering';

const unreached = (): Outage => (navigator.onLine ? 'unexplained' : 'offline');

export type BaseStyle = { style: StyleSpecification; outage: Outage | null };

export const noBaseStyle = (accuracy: Accuracy, theme: Theme) =>
  withOverlays({}, [background(theme)], accuracy);

const isStyle = (value: unknown): value is StyleSpecification =>
  typeof value === 'object' &&
  value !== null &&
  'version' in value &&
  value.version === 8 &&
  'sources' in value &&
  'layers' in value &&
  Array.isArray(value.layers);

const STREET_STYLE_DEADLINE = Duration.seconds(10);

const fetchStreetStyle = Effect.timeoutOrElse(
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(STREET_STYLE, { signal });
      return response.ok ? await response.text() : null;
    },
    catch: unreached
  }),
  {
    duration: STREET_STYLE_DEADLINE,
    orElse: () => Effect.fail(unreached())
  }
);

const usableStyle = (body: string | null) =>
  body === null
    ? Effect.fail<Outage>('not-answering')
    : Effect.filterOrFail(
        Effect.try({
          try: (): unknown => JSON.parse(body),
          catch: (): Outage => 'not-answering'
        }),
        isStyle,
        (): Outage => 'not-answering'
      );

const unavailable = (
  accuracy: Accuracy,
  theme: Theme,
  outage: Outage
): BaseStyle => ({
  style: noBaseStyle(accuracy, theme),
  outage
});

const streetStyle = (
  accuracy: Accuracy,
  theme: Theme,
  signal: AbortSignal
): Promise<BaseStyle> =>
  Effect.runPromiseExit(
    Effect.match(Effect.flatMap(fetchStreetStyle, usableStyle), {
      onFailure: (outage) => unavailable(accuracy, theme, outage),
      onSuccess: ({ sources, layers, ...rest }): BaseStyle => ({
        style: withOverlays(
          sources,
          [background(theme), ...themedLayers(layers, theme)],
          accuracy,
          rest
        ),
        outage: null
      })
    }),
    { signal }
  ).then((exit) =>
    Exit.isSuccess(exit)
      ? exit.value
      : unavailable(accuracy, theme, unreached())
  );

export const baseStyle = (
  base: Base,
  accuracy: Accuracy,
  theme: Theme,
  signal: AbortSignal
): Promise<BaseStyle> =>
  base === 'chart'
    ? Promise.resolve({
        style: withOverlays(
          { [CHART_SOURCE]: chartSource },
          [
            background(theme),
            { id: 'chart', type: 'raster', source: CHART_SOURCE }
          ],
          accuracy
        ),
        outage: null
      })
    : streetStyle(accuracy, theme, signal);

export const isOverlay = (sourceId: string) => sourceId === ACCURACY_SOURCE;

const BUSY = 429;

export const tileOutage = (error: unknown): Outage | null => {
  if (typeof error !== 'object' || error === null) return null;
  if ('name' in error && error.name === 'AbortError') return null;
  if (!('status' in error) || error.status === 0) return unreached();
  const { status } = error;
  return typeof status === 'number' &&
    (status === BUSY || (status >= 500 && status <= 599))
    ? 'not-answering'
    : null;
};
