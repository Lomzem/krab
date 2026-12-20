import {
  EDITABLE_FIELDS,
  catchText,
  KIND_NAMES,
  gearName,
  type Catch,
  type SharedConfirmedState,
  type SharedEditableField,
  type SharedOp,
  type SharedRecoveryReason
} from '#lib/features/trip/index.js';

export const FIELD_LABELS: Record<string, string> = {
  label: 'Label',
  bait: 'Bait',
  depthFt: 'Depth',
  notes: 'Notes',
  catch: 'Catch',
  kind: 'Gear type',
  gearId: 'Gear label',
  code: 'Gear name',
  active: 'Status'
};

export const OP_LABELS: Record<SharedOp['type'], string> = {
  placeDrop: 'Drop',
  editDrop: 'Details',
  changeKind: 'Gear type',
  reassignDrop: 'Gear label',
  collectDrop: 'Collect',
  bringAboard: 'Lift',
  moveDrop: 'Move',
  adjustSoak: 'Soak change',
  deleteDrop: 'Delete',
  restoreDrop: 'Restore',
  undoDrop: 'Undo',
  undoRetrieval: 'Undo',
  undoMove: 'Undo',
  upsertRosterGear: 'Gear name',
  renameRosterGear: 'Gear name',
  removeRosterGear: 'Remove gear',
  endSession: 'End trip'
};

export const RECOVERY_REASONS: Record<SharedRecoveryReason, string> = {
  ended: 'Trip ended',
  left: 'Left trip',
  removed: 'Removed',
  expired: 'Trip expired',
  'signed-out': 'Signed out',
  deleted: 'Drop deleted',
  rejected: 'Rejected'
};

type FieldValue = string | number | Catch | null | undefined;

export const valueText = (
  field: SharedEditableField,
  value: FieldValue
): string => {
  if (value === undefined || value === null || value === '') return 'Empty';
  if (typeof value === 'object') return catchText(value);
  if (field === 'depthFt') return `${String(value)} ft`;
  return String(value);
};

export const gearNameOf = (
  view: SharedConfirmedState | null,
  dropId: string | undefined
): string | null => {
  if (dropId === undefined) return null;
  const gear = view?.gear[view.drops[dropId]?.gearId ?? ''];
  return gear ? gearName(gear) : null;
};

type OpValue = { readonly label: string; readonly text: string };

export const opValues = (op: SharedOp): readonly OpValue[] => {
  const values: OpValue[] = [];
  if (op.type === 'editDrop' || op.type === 'placeDrop') {
    const patch: Partial<Record<SharedEditableField, FieldValue>> =
      op.type === 'editDrop' ? op.patch : op;
    for (const field of EDITABLE_FIELDS) {
      const value = patch[field];
      if (value === undefined) continue;
      if (op.type === 'placeDrop' && (value === null || value === '')) continue;
      values.push({
        label: FIELD_LABELS[field] ?? 'Field',
        text: valueText(field, value)
      });
    }
  }
  if (op.type === 'adjustSoak') {
    const change = op.change;
    switch (change.type) {
      case 'correction':
        values.push(
          {
            label: 'Corrected position',
            text: [change.lat, change.lon].join(', ')
          },
          { label: 'Reason', text: change.reason }
        );
        break;
      case 'restore':
        values.push({ label: 'Position', text: 'Restore original' });
        break;
      case 'alarm':
        values.push({
          label: 'Soak alarm',
          text: change.minutes ? String(change.minutes) + ' min' : 'Off'
        });
        break;
      case 'acknowledge':
        values.push({ label: 'Soak alarm', text: 'Acknowledged' });
        break;
      case 'snooze':
        values.push({ label: 'Soak alarm', text: 'Snooze 10 min' });
        break;
    }
  }
  if ('kind' in op && op.kind) {
    values.push({ label: 'Gear type', text: KIND_NAMES[op.kind] });
  }
  if (op.type === 'upsertRosterGear' || op.type === 'renameRosterGear') {
    values.push({ label: 'Gear name', text: op.code });
  }
  if (op.type === 'reassignDrop') {
    values.push({ label: 'Gear label', text: op.targetCode });
  }
  if (op.type === 'placeDrop' || op.type === 'moveDrop') {
    const position = op.position;
    if (position)
      values.push({
        label: 'Position',
        text: `${String(position.lat)}, ${String(position.lon)}`
      });
  }
  if ('at' in op || op.type === 'placeDrop') {
    const time = op.type === 'placeDrop' ? op.placedAt : op.at;
    values.push({ label: 'Time', text: new Date(time).toLocaleString() });
  }
  return values;
};

export const writeClipboard = (value: string): Promise<boolean> =>
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(value))
    .then(
      () => true,
      () => false
    );
