type NamedGearRow = {
  readonly name: string;
  readonly drop: { readonly id: string; readonly placedAt: number };
  readonly gear: { readonly id: string };
};

const NAMES = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
});

export const compareText = (a: string, b: string) => {
  if (a < b) return -1;
  return a > b ? 1 : 0;
};

export const compareGearNames = (a: string, b: string) =>
  NAMES.compare(a, b) || compareText(a, b);

export const compareGearRows = (a: NamedGearRow, b: NamedGearRow) =>
  compareGearNames(a.name, b.name) ||
  a.drop.placedAt - b.drop.placedAt ||
  compareText(a.gear.id, b.gear.id) ||
  compareText(a.drop.id, b.drop.id);
