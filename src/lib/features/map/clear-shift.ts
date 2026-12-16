export type Rect = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type Shift = { dx: number; dy: number; hidden: number };

type Offset = { value: number; square: number; index: number };

type Candidate = Shift & { length: number; x: number; y: number };

const spanOf = (low: number, high: number, from: number, to: number) =>
  Math.max(0, Math.min(high, to) - Math.max(low, from));

export const overlapOf = (a: Rect, b: Rect) =>
  spanOf(a.left, a.right, b.left, b.right) *
  spanOf(a.top, a.bottom, b.top, b.bottom);

const hiddenOf =
  (shown: readonly Rect[], view: Rect, covers: readonly Rect[]) =>
  (dx: number, dy: number) => {
    let sum = 0;
    for (const at of shown) {
      const left = at.left + dx;
      const right = at.right + dx;
      const top = at.top + dy;
      const bottom = at.bottom + dy;
      let covered = 0;
      for (const block of covers) {
        covered +=
          spanOf(left, right, block.left, block.right) *
          spanOf(top, bottom, block.top, block.bottom);
      }
      sum =
        sum +
        (right - left) * (bottom - top) -
        spanOf(left, right, view.left, view.right) *
          spanOf(top, bottom, view.top, view.bottom) +
        covered;
    }
    return sum;
  };

const offsetsOf = (
  shown: readonly Rect[],
  blocks: readonly Rect[],
  low: 'left' | 'top',
  high: 'right' | 'bottom'
) => {
  const seen = new Set<number>([0]);
  for (const box of shown) {
    for (const block of blocks) {
      seen.add(block[low] - box[high]);
      seen.add(block[high] - box[low]);
    }
  }
  return [...seen];
};

const bySquare = (offsets: readonly number[]): Offset[] =>
  offsets
    .map((value, index) => ({ value, square: value * value, index }))
    .sort((a, b) => a.square - b.square || a.index - b.index);

const earlier = (a: Candidate, x: number, y: number) =>
  a.x < x || (a.x === x && a.y < y);

const fewerHidden = (a: Candidate, b: Candidate) =>
  a.hidden < b.hidden ||
  (a.hidden === b.hidden &&
    (a.length < b.length || (a.length === b.length && earlier(a, b.x, b.y))));

export const clearShift = (
  drawn: readonly Rect[],
  area: { width: number; height: number },
  across: boolean,
  covers: readonly Rect[],
  kept: readonly Rect[] | null
): Shift | null => {
  const view = { left: 0, right: area.width, top: 0, bottom: area.height };
  const shown = drawn.filter((box) => overlapOf(box, view) > 0);
  if (shown.length === 0) return null;
  const hiddenAt = hiddenOf(shown, view, covers);
  const still = hiddenAt(0, 0);
  if (still === 0) return { dx: 0, dy: 0, hidden: 0 };
  const allowed = (kept ? hiddenOf(shown, view, kept)(0, 0) : 0) + 1;
  const blocks = [...covers, view];
  const xs = bySquare(across ? offsetsOf(shown, blocks, 'left', 'right') : [0]);
  const ys = bySquare(offsetsOf(shown, blocks, 'top', 'bottom'));
  let fit: Candidate | null = null;
  let least: Candidate | null = null;
  for (const x of xs) {
    if (fit && x.square > fit.length) break;
    for (const y of ys) {
      const length = x.square + y.square;
      if (fit && length > fit.length) break;
      if (fit && length === fit.length && earlier(fit, x.index, y.index))
        continue;
      const candidate: Candidate = {
        dx: x.value,
        dy: y.value,
        hidden: hiddenAt(x.value, y.value),
        length,
        x: x.index,
        y: y.index
      };
      if (candidate.hidden <= allowed) fit = candidate;
      else if (!fit && (!least || fewerHidden(candidate, least)))
        least = candidate;
    }
  }
  const best = fit ?? least;
  return best && best.hidden < still
    ? { dx: best.dx, dy: best.dy, hidden: best.hidden }
    : { dx: 0, dy: 0, hidden: still };
};
