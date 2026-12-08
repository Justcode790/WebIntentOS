/** Converts Mongoose lean documents into plain JSON-safe structures. */
export function plain<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => {
      if (v && typeof v === 'object' && '_bsontype' in v) return String(v);
      if (v instanceof Date) return v.toISOString();
      if (v instanceof Map) return Object.fromEntries(v);
      return v;
    }),
  ) as T;
}

export function oid(value: unknown): string {
  return String(value);
}
