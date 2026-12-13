/**
 * Thin wrapper around D1 that counts calls. Cloudflare's free plan limits
 * the number of subrequests (D1 calls included) per invocation, so the
 * scheduled job uses this counter to stop early and continue next minute.
 */
export class Db {
  calls = 0;
  constructor(readonly d1: D1Database) {}

  prepare(sql: string, ...params: unknown[]): D1PreparedStatement {
    return this.d1.prepare(sql).bind(...params.map(normalize));
  }

  async first<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | null> {
    this.calls++;
    return this.prepare(sql, ...params).first<T>();
  }

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    this.calls++;
    const res = await this.prepare(sql, ...params).all<T>();
    return res.results ?? [];
  }

  /** Runs a write. Returns the number of changed rows. */
  async run(sql: string, ...params: unknown[]): Promise<{ changes: number; lastRowId: number }> {
    this.calls++;
    const res = await this.prepare(sql, ...params).run();
    return { changes: res.meta.changes ?? 0, lastRowId: Number(res.meta.last_row_id ?? 0) };
  }

  /** Runs several statements atomically (one transaction, one subrequest). */
  async batch(stmts: D1PreparedStatement[]): Promise<D1Result[]> {
    this.calls++;
    return this.d1.batch(stmts);
  }
}

function normalize(v: unknown): unknown {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}
