import { validAlarm, validCorrection } from '#lib/shared/soak.js';
import { Effect, Schema, Tuple } from 'effect';

const Kind = Schema.Literals(['pot', 'net']);
export type Kind = typeof Kind.Type;

const NoPosition = Schema.Literals(['denied', 'no-fix', 'skipped']);
export type NoPosition = typeof NoPosition.Type;

const Position = Schema.Struct({
  lat: Schema.Finite,
  lon: Schema.Finite,
  accuracyM: Schema.Finite
});
export type Position = typeof Position.Type;

export const Located = Schema.Union([
  Schema.Struct({ position: Position, noPosition: Schema.Null }),
  Schema.Struct({ position: Schema.Null, noPosition: NoPosition })
]);
export type Located = typeof Located.Type;

const Gear = Schema.Struct({
  id: Schema.String,
  code: Schema.optionalKey(Schema.String),
  kind: Kind,
  number: Schema.Int
});
export type Gear = typeof Gear.Type;

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const SpeciesCatch = Schema.Struct({ kept: Count, released: Count });
export type SpeciesCatch = typeof SpeciesCatch.Type;

export const Catch = Schema.Struct({
  dungeness: SpeciesCatch,
  rock: SpeciesCatch,
  unspecified: Schema.optionalKey(SpeciesCatch)
});
export type Catch = typeof Catch.Type;
export type Species = Exclude<keyof Catch, 'unspecified'>;
export type Fate = keyof SpeciesCatch;

const Retrieval = Schema.Union([
  Schema.Struct({
    liftId: Schema.optionalKey(Schema.Never),
    liftedAt: Schema.optionalKey(Schema.Never),
    collectedAt: Schema.Null,
    catch: Schema.Null
  }),
  Schema.Struct({
    liftId: Schema.NonEmptyString.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed('legacy'))
    ),
    liftedAt: Schema.Finite,
    collectedAt: Schema.Null,
    catch: Schema.Null
  }),
  Schema.Struct({
    liftId: Schema.optionalKey(Schema.Never),
    liftedAt: Schema.optionalKey(Schema.Never),
    collectedAt: Schema.Finite,
    catch: Schema.NullOr(Catch)
  })
]);

const [Placed, Unplaced] = Located.members;

const soakFields = {
  placementId: Schema.optionalKey(Schema.NonEmptyString),
  alarm: Schema.optionalKey(Schema.declare(validAlarm)),
  correction: Schema.optionalKey(Schema.declare(validCorrection))
};
const placementFields = {
  ...soakFields,
  placedAt: Schema.Finite,
  bait: Schema.optionalKey(Schema.String),
  depthFt: Schema.optionalKey(Schema.NullOr(Schema.Finite))
};

const Placement = Schema.Union([
  Schema.Struct({ ...placementFields, ...Placed.fields }),
  Schema.Struct({ ...placementFields, ...Unplaced.fields })
]);
export type Placement = typeof Placement.Type;

const dropLocated = <const Fields extends Schema.Struct.Fields>(
  located: Fields
) =>
  Retrieval.mapMembers(
    Tuple.map(
      Schema.fieldsAssign({
        id: Schema.String,
        gearId: Schema.String,
        placedAt: Schema.Finite,
        ...located,
        ...soakFields,
        label: Schema.String,
        bait: Schema.String,
        depthFt: Schema.NullOr(Schema.Finite),
        notes: Schema.String,
        undoneLiftIds: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
        moves: Schema.optionalKey(Schema.Array(Placement))
      })
    )
  );

const Drop = Schema.Union([
  dropLocated(Placed.fields),
  dropLocated(Unplaced.fields)
]);
export type Drop = typeof Drop.Type;

export const Trip = Schema.Struct({
  id: Schema.String,
  startedAt: Schema.Finite,
  endedAt: Schema.NullOr(Schema.Finite),
  gear: Schema.Array(Gear),
  drops: Schema.Array(Drop),
  next: Schema.Struct({ pot: Schema.Int, net: Schema.Int })
});
export type Trip = typeof Trip.Type;

export type Fix = Position & { at: number };

export type Clock = {
  now: () => number;
  sleepUntil: (at: number) => Effect.Effect<void>;
};

export type PositionSource = {
  latest: () => Fix | null;
  denied: () => boolean;
  subscribe: (listener: () => void) => () => void;
};

export type Trips = { active: Trip | null; past: readonly Trip[] };

export type UnreadableRecord = { readonly id: string };

export type TripDeps = {
  clock: Clock;
  positions: PositionSource;
};

export type TripOptions = {
  positions: PositionSource;
  clock?: Clock;
  idb?: IDBFactory;
  stored: (
    trips: Trips,
    recovery: {
      records: readonly UnreadableRecord[];
      activeUnreadable: boolean;
    }
  ) => void;
  blocked?: (waiting: boolean) => void;
  queued?: (pending: number) => void;
  owner?: string | null;
};

export type Move = {
  dropId: string;
  placementId: string;
  placedAt: number;
  moves: number;
};

export type DropDetails = Pick<Drop, 'label' | 'bait' | 'depthFt' | 'notes'>;

export type DropEdit = {
  details: DropDetails;
  catch: Catch | null;
  expected?: { drop: Drop; gear: Gear };
};

export type Deletion = {
  trip: Omit<Trip, 'gear' | 'drops'>;
  drop: Drop;
  gear: Gear;
};
