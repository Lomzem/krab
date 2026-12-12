import { Duration, Effect, Exit } from 'effect';
import type {
  LayerSpecification,
  Map as MapLibre,
  SourceSpecification,
  StyleSpecification
} from 'maplibre-gl';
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
const SEA = { light: '#cfe2ec', dark: '#112230' } as const;
const STEADY = '#3077bf';
const ROUGH = '#a56800';

export type Theme = keyof typeof SEA;
export const SEA_LAYER = 'krab-sea';
export const seaColor = (theme: Theme) => SEA[theme];

const STREET = {
  light: {
    land: '#eeece6',
    landuse: '#e6e4de',
    sand: '#efe4cb',
    park: '#dee3d8',
    parkEdge: '#c3cdbd',
    water: SEA.light,
    waterLine: '#527c94',
    building: '#dbdad6',
    buildingEdge: '#c9c8c3',
    minor: '#faf9f6',
    major: '#fffdf8',
    casing: '#cccac4',
    rail: '#b5b4b0',
    boundary: '#90949a',
    label: '#22262c',
    roadLabel: '#484f59',
    waterLabel: '#274e68',
    halo: '#faf9f6',
    rasterBrightness: 1
  },
  dark: {
    land: '#24282e',
    landuse: '#2c3036',
    sand: '#383630',
    park: '#222c2a',
    parkEdge: '#394841',
    water: SEA.dark,
    waterLine: '#59849c',
    building: '#343940',
    buildingEdge: '#41464e',
    minor: '#424850',
    major: '#565e69',
    casing: '#1b1f24',
    rail: '#656b75',
    boundary: '#838b95',
    label: '#eceef1',
    roadLabel: '#d2d7df',
    waterLabel: '#b1d3ea',
    halo: '#14181d',
    rasterBrightness: 0.3
  }
} as const;

type Tone = Exclude<keyof (typeof STREET)['light'], 'rasterBrightness'>;

type PaintName = Parameters<MapLibre['setPaintProperty']>[1];

export type StreetPaint = {
  id: string;
  property: PaintName;
  value: string | number | boolean;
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
): [PaintName, StreetPaint['value']][] => {
  const tones = STREET[theme];
  if (layer.type === 'background')
    return layer.id === SEA_LAYER ? [] : [['background-color', tones.land]];
  if (layer.type === 'raster')
    return [['raster-brightness-max', tones.rasterBrightness]];
  if (!('source-layer' in layer) || typeof layer['source-layer'] !== 'string')
    return [];
  const group = layer['source-layer'];
  if (layer.type === 'fill') {
    const tone = fillTone(group, layer.id);
    if (!tone) return [];
    if (tone === 'water')
      return [
        ['fill-color', tones.water],
        ['fill-antialias', true],
        ['fill-outline-color', tones.waterLine]
      ];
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

export const baseStyle = (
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
