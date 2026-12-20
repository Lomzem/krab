import { soakEndedAt, type Drop, type Trip } from '#lib/features/trip/index.js';

const cell = (value: string | number | null | undefined) => {
  if (value == null) return '';
  if (typeof value === 'number') return String(value);
  const unsafe = /^[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-]|^[\t\r\n]/u.test(value);
  const text = unsafe ? `'${value}` : value;
  return /[,;"\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const utc = (at: number | null) =>
  at === null ? '' : new Date(at).toISOString();

const status = (trip: Trip, drop: Drop, relocated: boolean) => {
  if (relocated) return 'relocated';
  if (drop.liftedAt !== undefined) return 'lifted';
  if (drop.collectedAt !== null) return 'collected';
  return trip.endedAt === null ? 'active' : 'uncollected';
};

function* rows(trip: Trip) {
  const byId = new Map(trip.gear.map((gear) => [gear.id, gear]));
  for (const drop of trip.drops) {
    const gear = byId.get(drop.gearId);
    const soaks = [...(drop.moves ?? []), drop];
    for (const [index, soak] of soaks.entries()) {
      const next = soaks.at(index + 1);
      const recorded = next ? null : drop.catch;
      const { bait = drop.bait, depthFt = drop.depthFt } = soak;
      yield {
        trip_id: trip.id,
        trip_started_utc: utc(trip.startedAt),
        trip_ended_utc: utc(trip.endedAt),
        gear_id: drop.gearId,
        gear_code: gear?.code,
        kind: gear?.kind,
        gear_number: gear?.number,
        drop_id: drop.id,
        soak_number: index + 1,
        label: drop.label,
        placed_utc: utc(soak.placedAt),
        soak_ended_utc: utc(next?.placedAt ?? soakEndedAt(drop)),
        status: status(trip, drop, Boolean(next)),
        latitude: soak.position?.lat,
        longitude: soak.position?.lon,
        accuracy_m:
          soak.correction && !soak.correction.restored
            ? undefined
            : soak.position?.accuracyM,
        no_position: soak.noPosition,
        bait,
        depth_ft: depthFt,
        notes: drop.notes,
        dungeness_kept: recorded?.dungeness.kept,
        dungeness_released: recorded?.dungeness.released,
        rock_kept: recorded?.rock.kept,
        rock_released: recorded?.rock.released,
        unspecified_kept: recorded?.unspecified?.kept,
        unspecified_released: recorded?.unspecified?.released
      };
    }
  }
}

const COORDINATES = new Set(['latitude', 'longitude', 'accuracy_m']);

export const tripsCsv = (trips: readonly Trip[], coordinates = true) => {
  const lines: string[] = [];
  for (const trip of trips) {
    for (const row of rows(trip)) {
      const cells = Object.entries(row).filter(
        ([column]) => coordinates || !COORDINATES.has(column)
      );
      if (lines.length === 0)
        lines.push(cells.map(([column]) => column).join(','));
      lines.push(cells.map(([, value]) => cell(value)).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
};
