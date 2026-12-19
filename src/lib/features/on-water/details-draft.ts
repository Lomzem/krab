import {
  FATES,
  SPECIES,
  validDepth,
  type Catch,
  type Drop,
  type DropDetails,
  type DropEdit,
  type Fate,
  type Kind,
  type Species
} from '#lib/features/trip/index.js';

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
};

export type InvalidField = 'depth' | CatchCount;

export type CheckedDraft =
  | { valid: true; edit: DropEdit; kind: Kind | null }
  | { valid: false; invalid: readonly InvalidField[] };

export const depthOf = (text: string): { depthFt: number | null } | null => {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return { depthFt: null };
  const depthFt = Number(trimmed);
  return validDepth(depthFt) ? { depthFt } : null;
};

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

export const checkDetails = (details: DetailsDraft): DropDetails | null => {
  const depth = depthOf(details.depth);
  if (!depth) return null;
  const { label, bait, notes } = details;
  return { label, bait, depthFt: depth.depthFt, notes };
};

export const checkDraft = (draft: GearDraft, stored: Kind): CheckedDraft => {
  const details = checkDetails(draft.details);
  const recorded = catchOf(draft.catch);
  if (details && recorded.valid) {
    return {
      valid: true,
      edit: { details, catch: recorded.catch },
      kind: draft.kind === stored ? null : draft.kind
    };
  }
  return {
    valid: false,
    invalid: [
      ...(details ? [] : (['depth'] as const)),
      ...(recorded.valid ? [] : recorded.invalid)
    ]
  };
};

export const catchChanged = (drop: Drop, typed: CatchDraft | null) => {
  const recorded = catchDraftOf(drop.catch);
  return (
    FATES.some(
      (fate) => typed?.unspecified?.[fate] !== recorded?.unspecified?.[fate]
    ) || CATCH_COUNTS.some(({ key }) => typed?.[key] !== recorded?.[key])
  );
};

export const draftChanged = (drop: Drop, stored: Kind, draft: GearDraft) => {
  const details = draftOf(drop);
  const fields = Object.keys(details) as (keyof DetailsDraft)[];
  return (
    draft.kind !== stored ||
    fields.some((field) => details[field] !== draft.details[field]) ||
    catchChanged(drop, draft.catch)
  );
};
