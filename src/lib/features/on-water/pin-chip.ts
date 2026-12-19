import type { Box, MapPlace } from '#lib/features/map/index.js';
import type { Day, GearRow, Kind } from '#lib/features/trip/index.js';
import type { LatLon } from '#lib/shared/lat-lon.js';

export type Layer = 'in-water' | 'collected' | 'past';

export const LAYER_PRIORITY: Record<Layer, number> = {
  past: 2,
  collected: 3,
  'in-water': 4
};

export type ChipFace = {
  kind: Kind;
  layer: Layer;
  mark: string | number | null;
  day: Day | null;
  uncollected: boolean;
  rough?: GearRow['rough'];
};

type Metrics = {
  pad: { left: number; right: number; y: number };
  icon: number;
  text: number;
  day: number;
};

export const CHIP_METRICS: Record<Layer, Metrics> = {
  'in-water': { pad: { left: 4, right: 4, y: 4 }, icon: 17, text: 14, day: 15 },
  collected: { pad: { left: 2, right: 4, y: 2 }, icon: 15, text: 14, day: 14 },
  past: { pad: { left: 2, right: 4, y: 2 }, icon: 15, text: 14, day: 14 }
};

export const ROUGH_WIDTH = 14;
export const MARK_SIZE = 14;
export const SELECTED_RING =
  'ring-3 ring-map-selected ring-offset-2 ring-offset-map-paper [--map-ring-inner:5px]';
export const TIME_LABEL = { top: 15, size: 12, line: 15 };

const BORDER = 2;
const GAP = 2;
const DAY_GAP = 4;
const MARK_REACH = 8;
const DIGIT_EM = 0.63;
const DAY_EM = 2;
const PLUS_EM = 0.62;
const SEGMENT_PAD = 4;
const MIN_SEGMENT_DIGITS = 2;
const SLACK = 1;
const TAP_HALF = 22;

const digits = (value: number) => String(value).length;

const letters = new Intl.Segmenter();

const excerpt = (text: string[]) =>
  text.length <= 5
    ? text.join('').trim()
    : `${text[0]}…${text.slice(-3).join('')}`;

export const gearMarks = (
  names: readonly string[],
  surface: 'pin' | 'strip' = 'pin'
) => {
  const shown = new Map<string, string>();
  const shortened: string[][] = [];
  const limit = surface === 'strip' ? 10 : 7;
  for (const name of [...new Set(names)].sort()) {
    const text = Array.from(letters.segment(name), ({ segment }) => segment);
    if (text.length <= limit) shown.set(name, name);
    else shortened.push(text);
  }
  const groups = Map.groupBy(
    shortened,
    (text) => `${text.slice(0, 4).join('')}…${text.slice(-2).join('')}`
  );
  const used = new Set(shown.values());
  let fallback = 0;
  for (const [mark, group] of groups) {
    let start = 0;
    let end = 0;
    if (group.length > 1) {
      while (group.every((text) => text[start] === group[0][start])) start++;
      while (group.every((text) => text.at(-end - 1) === group[0].at(-end - 1)))
        end++;
    }
    for (const text of group) {
      let candidate = mark;
      if (group.length > 1)
        candidate = excerpt(
          text.slice(start, Math.max(start + 5, text.length - end))
        );

      while (!candidate || used.has(candidate))
        candidate = `#${String(++fallback)}`;
      shown.set(text.join(''), candidate);
      used.add(candidate);
    }
  }
  return shown;
};

export const pinItems = <T extends ChipFace>(items: readonly T[]) => {
  const shown = gearMarks(
    items.flatMap(({ mark }) => (typeof mark === 'string' ? [mark] : []))
  );
  return items.map((item) => {
    const mark = typeof item.mark === 'string' && shown.get(item.mark);
    return mark ? { ...item, mark } : item;
  });
};

export const nameWidth = (name: string) => Math.min(76, name.length * 16);

const faceSize = (face: ChipFace) => {
  const metrics = CHIP_METRICS[face.layer];
  const pad = face.mark === null ? metrics.pad.left : metrics.pad.right;
  const mark =
    face.mark === null
      ? 0
      : GAP +
        (typeof face.mark === 'string'
          ? nameWidth(face.mark)
          : digits(face.mark) * DIGIT_EM * metrics.text);
  const day = face.day
    ? GAP +
      DAY_GAP +
      metrics.day +
      GAP +
      (DAY_EM + digits(face.day.number) * DIGIT_EM) * metrics.text
    : 0;
  return {
    width:
      2 * BORDER +
      metrics.pad.left +
      pad +
      metrics.icon +
      mark +
      day +
      (face.rough ? GAP + ROUGH_WIDTH : 0),
    height:
      2 * BORDER +
      2 * metrics.pad.y +
      Math.max(metrics.icon, face.day ? metrics.day : 0, metrics.text)
  };
};

const segmentWidth = (layer: Layer, more: number) =>
  2 * BORDER +
  2 * SEGMENT_PAD +
  (PLUS_EM + Math.max(MIN_SEGMENT_DIGITS, digits(more)) * DIGIT_EM) *
    CHIP_METRICS[layer].text;

export const chipBoxes = (
  face: ChipFace,
  timeLabel: string | null
): Pick<MapPlace, 'alone' | 'leading'> => {
  const { width, height } = faceSize(face);
  const half = width / 2 + SLACK;
  const labelHalf = timeLabel
    ? (timeLabel.length * DIGIT_EM * TIME_LABEL.size + 8) / 2 + SLACK
    : 0;
  const up = height / 2 + SLACK + (face.uncollected ? MARK_REACH : 0);
  const down = timeLabel
    ? TIME_LABEL.top + TIME_LABEL.line + SLACK
    : height / 2 + SLACK;
  const alone: Box = {
    left: Math.max(half, labelHalf, TAP_HALF),
    right: Math.max(
      half + (face.uncollected ? MARK_REACH : 0),
      labelHalf,
      TAP_HALF
    ),
    up: Math.max(up, TAP_HALF),
    down: Math.max(down, TAP_HALF)
  };
  return {
    alone,
    leading: (more) => ({
      ...alone,
      right: Math.max(
        alone.right,
        half + segmentWidth(face.layer, more) + MARK_REACH
      ),
      up: Math.max(height / 2 + SLACK + MARK_REACH, TAP_HALF),
      down: Math.max(height / 2 + SLACK, TAP_HALF)
    })
  };
};

type Placed = ChipFace & { id: string; at: LatLon; time: string | null };

const markShape = (mark: ChipFace['mark']) => {
  if (mark === null) return 'none';
  return typeof mark === 'string'
    ? `name ${String(nameWidth(mark))}`
    : `number ${String(digits(mark))}`;
};

const footprintOf = (item: Placed) =>
  [
    item.id,
    item.at.lat,
    item.at.lon,
    item.layer,
    markShape(item.mark),
    item.day ? digits(item.day.number) : 0,
    item.uncollected,
    Boolean(item.rough),
    item.time === null ? -1 : item.time.length
  ].join(' ');

export const chipPlaces = () => {
  let shape: string | null = null;
  let places: MapPlace[] = [];
  return (items: readonly Placed[]): MapPlace[] => {
    const next = items.map(footprintOf).join('\n');
    if (next === shape) return places;
    shape = next;
    places = items.map((item) => ({
      id: item.id,
      at: item.at,
      priority: LAYER_PRIORITY[item.layer],
      ...chipBoxes(item, item.time)
    }));
    return places;
  };
};
