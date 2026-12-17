export type FakeDbValue = string | number | boolean | null | object | undefined;
export type FakeDbRow = { _id: string; _creationTime: number } & Record<
  string,
  FakeDbValue
>;
export type FakeConvexHandler = (
  ctx: unknown,
  args: unknown
) => Promise<unknown>;

type Condition = { field: string; op: 'eq' | 'gt' | 'lt'; value: FakeDbValue };

const INDEXES: Record<string, readonly string[]> = {
  by_user_trip: ['userId', 'tripId'],
  by_user_revision: ['userId', 'serverRevision'],
  by_user: ['userId'],
  by_user_batch: ['userId', 'batchId'],
  by_user_created: ['userId', 'createdAt'],
  by_session: ['sessionId'],
  by_invite: ['inviteCode'],
  by_session_user: ['sessionId', 'userId'],
  by_user_status: ['userId', 'status'],
  by_session_gear: ['sessionId', 'gearId'],
  by_session_code: ['sessionId', 'codeKey'],
  by_session_drop: ['sessionId', 'dropId'],
  by_session_gear_active: ['sessionId', 'gearId', 'active'],
  by_session_rev: ['sessionId', 'rev'],
  by_session_op: ['sessionId', 'opId'],
  by_prefix: ['codePrefix'],
  by_hash: ['tokenHash'],
  by_join_op: ['joinOpId'],
  by_guest_session: ['guestId', 'sessionId'],
  by_key: ['key']
};

const stripUndefined = (
  doc: Record<string, FakeDbValue>
): Record<string, FakeDbValue> => {
  const cleaned: Record<string, FakeDbValue> = {};
  for (const [key, val] of Object.entries(doc)) {
    if (val !== undefined) cleaned[key] = val;
  }
  return cleaned;
};

const compareVal = (a: FakeDbValue, b: FakeDbValue): number => {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : 1;
  return 0;
};

const holds = (row: FakeDbRow, { field, op, value }: Condition): boolean => {
  if (op === 'eq') return row[field] === value;
  const order = compareVal(row[field], value);
  return op === 'gt' ? order > 0 : order < 0;
};

export const handlerOf = (fn: unknown): FakeConvexHandler =>
  Reflect.get(fn as object, '_handler') as FakeConvexHandler;

export const createFakeConvexDb = () => {
  const tables = new Map<string, FakeDbRow[]>();
  let seq = 0;
  const rowsOf = (table: string) => tables.get(table) ?? [];
  const sorter = (index: string) => (a: FakeDbRow, b: FakeDbRow) => {
    for (const field of INDEXES[index] ?? []) {
      const diff = compareVal(a[field], b[field]);
      if (diff !== 0) return diff;
    }
    return a._creationTime - b._creationTime;
  };
  const matching = (table: string, index: string, conditions: Condition[]) =>
    rowsOf(table)
      .filter((row) => conditions.every((cond) => holds(row, cond)))
      .toSorted(sorter(index));
  const query = (table: string) => ({
    withIndex: (index: string, build: (q: unknown) => unknown) => {
      const conditions: Condition[] = [];
      const range = {
        eq: (field: string, value: FakeDbValue) => {
          conditions.push({ field, op: 'eq', value });
          return range;
        },
        gt: (field: string, value: FakeDbValue) => {
          conditions.push({ field, op: 'gt', value });
          return range;
        },
        lt: (field: string, value: FakeDbValue) => {
          conditions.push({ field, op: 'lt', value });
          return range;
        }
      };
      build(range);
      const found = () => matching(table, index, conditions);
      return {
        unique: () => Promise.resolve(found()[0] ?? null),
        take: (count: number) => Promise.resolve(found().slice(0, count)),
        collect: () => Promise.resolve(found())
      };
    }
  });
  const replaceRow = (table: string, id: string, next: FakeDbRow | null) => {
    tables.set(
      table,
      rowsOf(table).flatMap((row) => {
        if (row._id !== id) return [row];
        return next ? [next] : [];
      })
    );
    return Promise.resolve();
  };
  const find = (table: string, id: string) =>
    rowsOf(table).find((row) => row._id === id);

  return {
    rowsOf,
    db: {
      query,
      insert: (table: string, document: Record<string, FakeDbValue>) => {
        seq += 1;
        const row: FakeDbRow = {
          ...stripUndefined(document),
          _id: `${table}:${String(seq)}`,
          _creationTime: seq
        };
        tables.set(table, [...rowsOf(table), row]);
        return Promise.resolve(row._id);
      },
      replace: (
        table: string,
        id: string,
        document: Record<string, FakeDbValue>
      ) => {
        const row = find(table, id);
        return replaceRow(
          table,
          id,
          row
            ? {
                ...stripUndefined(document),
                _id: id,
                _creationTime: row._creationTime
              }
            : null
        );
      },
      patch: (
        table: string,
        id: string,
        value: Record<string, FakeDbValue>
      ) => {
        const row = find(table, id);
        if (!row) return Promise.resolve();
        const merged: Record<string, FakeDbValue> = { ...row };
        for (const [key, val] of Object.entries(value)) {
          merged[key] = val;
        }
        return replaceRow(table, id, {
          ...stripUndefined(merged),
          _id: id,
          _creationTime: row._creationTime
        });
      },
      delete: (table: string, id: string) => replaceRow(table, id, null)
    }
  };
};
