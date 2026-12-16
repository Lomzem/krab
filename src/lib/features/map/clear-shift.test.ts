import { expect, it } from 'vitest';
import { clearShift, type Rect } from './clear-shift';

type Area = { width: number; height: number };

type Case = {
  drawn: Rect[];
  area: Area;
  across: boolean;
  covers: Rect[];
  kept: Rect[] | null;
};

type Seen = { ties: boolean; fallback: boolean };

const naiveOverlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

const naiveHidden =
  (shown: Rect[], view: Rect, covers: Rect[]) => (dx: number, dy: number) =>
    shown.reduce((sum, at) => {
      const box = {
        left: at.left + dx,
        right: at.right + dx,
        top: at.top + dy,
        bottom: at.bottom + dy
      };
      return (
        sum +
        (box.right - box.left) * (box.bottom - box.top) -
        naiveOverlap(box, view) +
        covers.reduce((all, block) => all + naiveOverlap(box, block), 0)
      );
    }, 0);

const naiveShift = (
  { drawn, area, across, covers, kept }: Case,
  seen: Seen
) => {
  const view = { left: 0, right: area.width, top: 0, bottom: area.height };
  const shown = drawn.filter((box) => naiveOverlap(box, view) > 0);
  if (shown.length === 0) return null;
  const hiddenAt = naiveHidden(shown, view, covers);
  const still = hiddenAt(0, 0);
  if (still === 0) return { dx: 0, dy: 0, hidden: 0 };
  const enough = kept ? naiveHidden(shown, view, kept)(0, 0) : 0;
  const blocks = [...covers, view];
  const xs = across
    ? [
        0,
        ...shown.flatMap((box) =>
          blocks.flatMap((block) => [
            block.left - box.right,
            block.right - box.left
          ])
        )
      ]
    : [0];
  const ys = [
    0,
    ...shown.flatMap((box) =>
      blocks.flatMap((block) => [
        block.top - box.bottom,
        block.bottom - box.top
      ])
    )
  ];
  const length = ({ dx, dy }: { dx: number; dy: number }) => dx ** 2 + dy ** 2;
  const tried = xs.flatMap((dx) =>
    ys.map((dy) => ({ dx, dy, hidden: hiddenAt(dx, dy) }))
  );
  const fits = tried
    .filter(({ hidden }) => hidden <= enough + 1)
    .sort((a, b) => length(a) - length(b));
  const first = fits.at(0);
  if (first)
    seen.ties ||= fits.some(
      (other) =>
        length(other) === length(first) &&
        (other.dx !== first.dx || other.dy !== first.dy)
    );
  else seen.fallback = true;
  const best =
    first ??
    tried.sort((a, b) => a.hidden - b.hidden || length(a) - length(b))[0];
  return best.hidden < still ? best : { dx: 0, dy: 0, hidden: still };
};

const random = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  right: left + width,
  top,
  bottom: top + height
});

const PHONE = { width: 390, height: 844 };

const CAPSULE = rect(-8, -8, 406, 76);
const CAMERA = rect(322, 600, 76, 160);
const CHIP = rect(-8, 780, 240, 72);

const expectParity = (shape: Case) => {
  const seen = { ties: false, fallback: false };
  expect(
    clearShift(shape.drawn, shape.area, shape.across, shape.covers, shape.kept)
  ).toEqual(naiveShift(shape, seen));
  return seen;
};

it('moves a pot out from under a cover by the shortest vertical shift', () => {
  const area = { width: 100, height: 100 };
  const bar = rect(0, 0, 100, 20);
  expect(clearShift([rect(40, 10, 20, 20)], area, false, [bar], null)).toEqual({
    dx: 0,
    dy: 10,
    hidden: 0
  });
  expect(clearShift([rect(40, 30, 20, 20)], area, false, [bar], null)).toEqual({
    dx: 0,
    dy: 0,
    hidden: 0
  });
  expect(
    clearShift([rect(140, 30, 20, 20)], area, true, [bar], null)
  ).toBeNull();
});

it('prefers a diagonal shift of 3 and 3 over a straight shift of 5', () => {
  const area = { width: 100, height: 100 };
  const covers = [rect(39, 37, 6, 12), rect(42, 40, 5, 7)];
  expect(clearShift([rect(42, 44, 4, 3)], area, true, covers, null)).toEqual({
    dx: 3,
    dy: 3,
    hidden: 0
  });
});

it('breaks a tie between 5 and 0 and 3 and 4 by the earlier candidate', () => {
  const area = { width: 100, height: 100 };
  const covers = [rect(48, 50, 4, 7), rect(50, 46, 11, 10)];
  const shape = {
    drawn: [rect(48, 49, 5, 5)],
    area,
    across: true,
    covers,
    kept: null
  };
  expect(expectParity(shape).ties).toBe(true);
  expect(clearShift(shape.drawn, area, true, covers, null)).toEqual({
    dx: -5,
    dy: 0,
    hidden: 0
  });
});

it('matches the exhaustive search on aligned rows of 32 and 64 pins', () => {
  for (const count of [32, 64]) {
    const drawn = Array.from({ length: count }, (_, index) =>
      rect(10 + (index % 4) * 92, 40 + Math.floor(index / 4) * 46, 60, 30)
    );
    for (const across of [false, true]) {
      expectParity({
        drawn,
        area: PHONE,
        across,
        covers: [CAPSULE, CHIP],
        kept: null
      });
      expectParity({
        drawn,
        area: PHONE,
        across,
        covers: [CAPSULE, CAMERA, CHIP],
        kept: [CAPSULE, CHIP]
      });
    }
  }
});

it('matches the exhaustive search on irregular scatters of 20, 50 and 100 pins', () => {
  const next = random(20_261_216);
  for (const count of [20, 50, 100]) {
    const drawn = Array.from({ length: count }, () =>
      rect(next() * 420 - 30, next() * 880 - 20, 40 + next() * 40, 30)
    );
    expectParity({
      drawn,
      area: PHONE,
      across: false,
      covers: [CAPSULE, CHIP],
      kept: null
    });
    if (count <= 50)
      expectParity({
        drawn,
        area: PHONE,
        across: true,
        covers: [CAPSULE, CAMERA, CHIP],
        kept: [CAPSULE, CHIP]
      });
  }
});

it('matches the exhaustive search on 600 mixed cases, including ties, fallbacks, exempt covers and still pins', () => {
  const next = random(7);
  const whole = (low: number, high: number) =>
    low + Math.floor(next() * (high - low + 1));
  const coord = (low: number, high: number) =>
    next() < 0.7 ? whole(low, high) : low + next() * (high - low);
  const outcomes = {
    ties: 0,
    fallback: 0,
    none: 0,
    still: 0,
    moved: 0,
    exempt: 0,
    vertical: 0
  };
  for (let round = 0; round < 600; round += 1) {
    const area = { width: whole(20, 60), height: whole(20, 60) };
    const covers = Array.from({ length: whole(0, 4) }, () =>
      rect(
        coord(-5, area.width),
        coord(-5, area.height),
        whole(2, 20),
        whole(2, 20)
      )
    );
    const drawn = Array.from({ length: whole(1, 6) }, () =>
      rect(
        coord(-15, area.width + 5),
        coord(-15, area.height + 5),
        whole(2, 12),
        whole(2, 12)
      )
    );
    const pin = drawn.at(0);
    const margin = whole(0, 4);
    if (pin && next() < 0.8)
      covers.push(
        rect(
          pin.left - margin,
          pin.top - margin,
          pin.right - pin.left + 2 * margin,
          pin.bottom - pin.top + 2 * margin
        )
      );
    const exempt = covers.length > 0 && next() < 0.4;
    const kept = exempt ? covers.slice(1) : null;
    const across = next() < 0.6;
    const seen = expectParity({ drawn, area, across, covers, kept });
    const shift = clearShift(drawn, area, across, covers, kept);
    if (seen.ties) outcomes.ties += 1;
    if (seen.fallback) outcomes.fallback += 1;
    if (exempt) outcomes.exempt += 1;
    if (!across) outcomes.vertical += 1;
    if (shift === null) outcomes.none += 1;
    else if (shift.dx === 0 && shift.dy === 0) outcomes.still += 1;
    else outcomes.moved += 1;
  }
  for (const [kind, count] of Object.entries(outcomes))
    expect(count, kind).toBeGreaterThan(10);
});
