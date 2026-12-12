import {
  FATES,
  SPECIES,
  type Catch,
  type Drop,
  type DropDetails,
  type DropEdit,
  type Fate,
  type Kind,
  type Species
} from '#lib/features/trip/index.js';
import { baitKey } from './bait-options';

export type DetailsDraft = {
  label: string;
  bait: string;
  depth: string;
  notes: string;
};

export const emptyDraft = (): DetailsDraft => ({
  label: '',
  bait: '',
  depth: '',
  notes: ''
});

export const draftOf = (details: DropDetails): DetailsDraft => ({
  label: details.label,
  bait: details.bait,
  depth: details.depthFt === null ? '' : String(details.depthFt),
  notes: details.notes
});

export type CatchCount = `${Species}-${Fate}`;

export const CATCH_COUNTS = SPECIES.flatMap((species) =>
  FATES.map((fate) => ({ species, fate, key: `${species}-${fate}` as const }))
);

export type CatchDraft = Record<CatchCount, string> &
  Pick<Catch, 'unspecified'>;

const earlierCounts = ({ unspecified }: Pick<Catch, 'unspecified'>) =>
  unspecified ? { unspecified } : {};

export const countsDraft = (recorded: Catch): CatchDraft => ({
  ...earlierCounts(recorded),
  'dungeness-kept': String(recorded.dungeness.kept),
  'dungeness-released': String(recorded.dungeness.released),
  'rock-kept': String(recorded.rock.kept),
  'rock-released': String(recorded.rock.released)
});

export const catchDraftOf = (recorded: Catch | null) =>
  recorded && countsDraft(recorded);

export type GearDraft = {
  details: DetailsDraft;
  catch: CatchDraft | null;
  kind: Kind;
  baitQuery: string;
};

type InvalidDetail = 'bait' | 'depth';

export type InvalidField = InvalidDetail | CatchCount;

export type CheckedDraft =
  | { valid: true; edit: DropEdit; kind: Kind | null }
  | { valid: false; invalid: readonly InvalidField[] };

const depthOf = (text: string): { depthFt: number | null } | null => {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return { depthFt: null };
  const depthFt = Number(trimmed);
  return Number.isFinite(depthFt) && depthFt >= 0 ? { depthFt } : null;
};

export const depthAccepted = (text: string) => depthOf(text) !== null;

export const countOf = (text: string) => {
  const trimmed = text.trim();
  const count = Number(trimmed);
  return /^\d+$/.test(trimmed) && Number.isSafeInteger(count) ? count : null;
};

const speciesOf = (typed: CatchDraft, species: Species) => {
  const kept = countOf(typed[`${species}-kept`]);
  const released = countOf(typed[`${species}-released`]);
  return kept === null || released === null ? null : { kept, released };
};

const catchOf = (
  typed: CatchDraft | null
):
  | { valid: true; catch: Catch | null }
  | { valid: false; invalid: CatchCount[] } => {
  if (typed === null) return { valid: true, catch: null };
  const dungeness = speciesOf(typed, 'dungeness');
  const rock = speciesOf(typed, 'rock');
  if (dungeness && rock) {
    return { valid: true, catch: { dungeness, rock, ...earlierCounts(typed) } };
  }
  return {
    valid: false,
    invalid: CATCH_COUNTS.flatMap(({ key }) =>
      countOf(typed[key]) === null ? [key] : []
    )
  };
};

export type DetailsCheck =
  | { valid: true; details: DropDetails }
  | { valid: false; invalid: InvalidDetail[] };

export const checkDetails = (
  details: DetailsDraft,
  baitQuery: string
): DetailsCheck => {
  const searching = baitKey(baitQuery) !== '';
  const depth = depthOf(details.depth);
  if (!searching && depth) {
    const { label, bait, notes } = details;
    return {
      valid: true,
      details: { label, bait, depthFt: depth.depthFt, notes }
    };
  }
  return {
    valid: false,
    invalid: [
      ...(searching ? (['bait'] as const) : []),
      ...(depth ? [] : (['depth'] as const))
    ]
  };
};

export const checkDraft = (draft: GearDraft, stored: Kind): CheckedDraft => {
  const details = checkDetails(draft.details, draft.baitQuery);
  const recorded = catchOf(draft.catch);
  if (details.valid && recorded.valid) {
    return {
      valid: true,
      edit: { details: details.details, catch: recorded.catch },
      kind: draft.kind === stored ? null : draft.kind
    };
  }
  return {
    valid: false,
    invalid: [
      ...(details.valid ? [] : details.invalid),
      ...(recorded.valid ? [] : recorded.invalid)
    ]
  };
};

export const draftChanged = (drop: Drop, stored: Kind, draft: GearDraft) => {
  const details = draftOf(drop);
  const recorded = catchDraftOf(drop.catch);
  const fields = Object.keys(details) as (keyof DetailsDraft)[];
  return (
    draft.kind !== stored ||
    baitKey(draft.baitQuery) !== '' ||
    fields.some((field) => details[field] !== draft.details[field]) ||
    FATES.some(
      (fate) =>
        draft.catch?.unspecified?.[fate] !== recorded?.unspecified?.[fate]
    ) ||
    CATCH_COUNTS.some(({ key }) => draft.catch?.[key] !== recorded?.[key])
  );
};
