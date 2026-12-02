/**
 * Demo query builder — implements the subset of the supabase-js PostgREST builder
 * the application actually uses, backed by the in-memory demo store.
 *
 * Supported: select (incl. count/head), eq, neq, gt, gte, lt, lte, like, ilike,
 * is, in, not, or, order, limit, single, maybeSingle, insert, update, delete,
 * upsert (onConflict / ignoreDuplicates). Each call resolves to
 * `{ data, error, count? }` exactly like supabase-js.
 */

import { TABLE_DEFAULTS, demoMarkDirty, demoNextId, demoNowIso, demoTable, type Row } from "./store";

type Filter = (row: Row) => boolean;

export interface DemoPostgrestError {
  code: string;
  message: string;
  details: string | null;
  hint: string | null;
}

function err(code: string, message: string): { error: DemoPostgrestError } {
  return { error: { code, message, details: null, hint: null } };
}

function likeToRegex(pattern: string, caseInsensitive: boolean): RegExp {
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/%/g, ".*")
    .replace(/_/g, ".");
  return new RegExp(`^${escaped}$`, caseInsensitive ? "i" : "");
}

function compareValues(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const as = String(a ?? "");
  const bs = String(b ?? "");
  return as < bs ? -1 : as > bs ? 1 : 0;
}

function parseOrExpression(expression: string): Filter[] {
  // "col.op.value,col.op.value" — values may contain commas; re-join fragments
  // that don't parse as filter heads into the previous one.
  const fragments = expression.split(",");
  const tokens: string[] = [];
  for (const frag of fragments) {
    if (/^[a-z_]+\.(eq|neq|gt|gte|lt|lte|like|ilike|is)\./i.test(frag) || tokens.length === 0) {
      tokens.push(frag);
    } else {
      tokens[tokens.length - 1] += `,${frag}`;
    }
  }
  return tokens.map((token) => {
    const dot1 = token.indexOf(".");
    const dot2 = token.indexOf(".", dot1 + 1);
    const column = token.slice(0, dot1);
    const op = token.slice(dot1 + 1, dot2).toLowerCase();
    const raw = token.slice(dot2 + 1);
    return singleFilter(column, op, raw);
  });
}

function singleFilter(
  column: string,
  op: string,
  value: string | number | boolean | null | unknown[],
): Filter {
  return (row) => {
    const actual = row[column];
    switch (op) {
      case "eq":
        if (value === "null") return actual === null || actual === undefined;
        return String(actual) === String(value);
      case "neq":
        if (value === "null") return actual !== null && actual !== undefined;
        return String(actual) !== String(value);
      case "gt":
        return compareValues(actual, value) > 0;
      case "gte":
        return compareValues(actual, value) >= 0;
      case "lt":
        return compareValues(actual, value) < 0;
      case "lte":
        return compareValues(actual, value) <= 0;
      case "like":
        return likeToRegex(String(value), false).test(String(actual ?? ""));
      case "ilike":
        return likeToRegex(String(value), true).test(String(actual ?? ""));
      case "is":
        if (value === null) return actual === null || actual === undefined;
        if (value === "null") return actual === null || actual === undefined;
        return actual === value;
      case "in": {
        const list = Array.isArray(value) ? value : String(value).split(",");
        const normalized = list.map((v) => String(v).trim());
        if (actual === null || actual === undefined) return normalized.includes("null");
        return normalized.includes(String(actual));
      }
      default:
        return true;
    }
  };
}

/** Split a select spec on top-level commas (commas inside parens are kept). */
function splitTopLevel(spec: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of spec) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function applyDefaults(table: string, payload: Row): Row {
  const defaults = TABLE_DEFAULTS[table] ?? {};
  return { ...defaults, ...payload };
}

/** Tables that may be embedded by relationship name (bare `table(cols)` form). */
const BARE_EMBED_TABLES = new Set([
  "patients", "providers", "locations", "users", "clinics", "memberships",
  "appointment_types", "call_logs", "jobs", "invitations",
]);

class DemoQuery {
  private table: string;
  private rows: Row[];
  private filters: Filter[] = [];
  private orderSpec: Array<{ column: string; ascending: boolean }> = [];
  private limitCount: number | null = null;
  private wantSingle = false;
  private wantMaybeSingle = false;
  private countMode: "exact" | null = null;
  private headOnly = false;
  private selectRequested = false;
  private embedSpecs: Array<{ alias: string; table: string }> = [];
  private mutated = false; // insert/update/delete builder state

  constructor(table: string) {
    this.table = table;
    this.rows = demoTable(table);
  }

  // ── builder chain (all return `this`) ────────────────────────────

  select(columns = "*", opts?: { count?: "exact" | "planned"; head?: boolean }): this {
    this.selectRequested = true;
    if (opts?.count === "exact" || opts?.count === "planned") this.countMode = "exact";
    if (opts?.head) this.headOnly = true;
    // Parse PostgREST embedded-resource specs. Two forms are used by the app:
    //   aliased:  `patient:patients(id, first_name)`  -> row.patient
    //   by name:  `appointment_types(buffer_before_min)` -> row.appointment_types
    // Columns inside parens are ignored; the full related row is attached.
    if (columns && columns !== "*") {
      for (const part of splitTopLevel(columns)) {
        const trimmed = part.trim();
        const aliased = /^([a-z_]+):([a-z_]+)\s*\(/i.exec(trimmed);
        if (aliased) {
          this.embedSpecs.push({ alias: aliased[1], table: aliased[2] });
          continue;
        }
        const bare = /^([a-z_]+)\s*\(/i.exec(trimmed);
        if (bare && BARE_EMBED_TABLES.has(bare[1])) {
          this.embedSpecs.push({ alias: bare[1], table: bare[1] });
        }
      }
    }
    return this;
  }

  eq(column: string, value: string | number | boolean | null): this {
    this.filters.push(singleFilter(column, "eq", value as string));
    return this;
  }

  neq(column: string, value: string | number | boolean | null): this {
    this.filters.push(singleFilter(column, "neq", value as string));
    return this;
  }

  gt(column: string, value: string | number): this {
    this.filters.push(singleFilter(column, "gt", value));
    return this;
  }

  gte(column: string, value: string | number): this {
    this.filters.push(singleFilter(column, "gte", value));
    return this;
  }

  lt(column: string, value: string | number): this {
    this.filters.push(singleFilter(column, "lt", value));
    return this;
  }

  lte(column: string, value: string | number): this {
    this.filters.push(singleFilter(column, "lte", value));
    return this;
  }

  like(column: string, pattern: string): this {
    this.filters.push(singleFilter(column, "like", pattern));
    return this;
  }

  ilike(column: string, pattern: string): this {
    this.filters.push(singleFilter(column, "ilike", pattern));
    return this;
  }

  is(column: string, value: null | boolean | string): this {
    this.filters.push(singleFilter(column, "is", value as string));
    return this;
  }

  in(column: string, values: Array<string | number | boolean | null>): this {
    this.filters.push(singleFilter(column, "in", values));
    return this;
  }

  contains(column: string, values: string[]): this {
    this.filters.push((row) => {
      const actual = row[column];
      if (!Array.isArray(actual)) return false;
      return values.every((v) => actual.includes(v));
    });
    return this;
  }

  not(column: string, operator: string, value: string | number | boolean | null): this {
    const inner = singleFilter(column, operator.toLowerCase(), value as string);
    this.filters.push((row) => !inner(row));
    return this;
  }

  or(expression: string): this {
    const alternatives = parseOrExpression(expression);
    this.filters.push((row) => alternatives.some((f) => f(row)));
    return this;
  }

  order(column: string, opts?: { ascending?: boolean; nullsFirst?: boolean }): this {
    this.orderSpec.push({ column, ascending: opts?.ascending !== false });
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  single(): this {
    this.wantSingle = true;
    return this;
  }

  maybeSingle(): this {
    this.wantMaybeSingle = true;
    return this;
  }

  // ── mutations (still chainable, then awaitable) ──────────────────────────

  insert(payload: Row | Row[], _opts?: { defaultToNull?: boolean }): this {
    this.mutated = true;
    const rows = Array.isArray(payload) ? payload : [payload];
    const applied = rows.map((r) => {
      const defaults = TABLE_DEFAULTS[this.table] ?? {};
      return {
        ...defaults,
        ...r,
        id: r.id ?? demoNextId(this.table.slice(0, 2)),
        created_at: r.created_at ?? demoNowIso(),
        updated_at: demoNowIso(),
      } as Row;
    });
    this.pendingInsert = applied;
    return this;
  }

  update(payload: Row): this {
    this.mutated = true;
    this.pendingUpdate = { ...payload, updated_at: demoNowIso() };
    return this;
  }

  delete(): this {
    this.mutated = true;
    this.pendingDelete = true;
    return this;
  }

  upsert(payload: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.mutated = true;
    const rows = Array.isArray(payload) ? payload : [payload];
    const conflictKey = (opts?.onConflict ?? "id").split(",").map((k) => k.trim());
    this.pendingInsert = rows.map((r) => applyDefaults(this.table, r));
    this.upsertConflictKey = conflictKey;
    this.upsertIgnoreDuplicates = opts?.ignoreDuplicates ?? false;
    return this;
  }

  // pending mutation payloads
  private pendingInsert: Row[] | null = null;
  private pendingUpdate: Row | null = null;
  private pendingDelete = false;
  private upsertConflictKey: string[] | null = null;
  private upsertIgnoreDuplicates = false;

  private matching(): Row[] {
    let rows = this.rows.filter((row) => this.filters.every((f) => f(row)));
    if (this.orderSpec.length > 0) {
      rows = [...rows].sort((a, b) => {
        for (const { column, ascending } of this.orderSpec) {
          const av = a[column];
          const bv = b[column];
          if (av === null || av === undefined) return ascending ? 1 : -1;
          if (bv === null || bv === undefined) return ascending ? -1 : 1;
          const c = compareValues(av, bv);
          if (c !== 0) return ascending ? c : -c;
        }
        return 0;
      });
    }
    if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
    return rows;
  }

  private commit(): { data: Row[] | null; count: number | null; error: DemoPostgrestError | null } {
    if (this.pendingInsert) {
      if (this.upsertConflictKey) {
        let inserted = 0;
        for (const incoming of this.pendingInsert) {
          const idx = this.rows.findIndex((r) =>
            this.upsertConflictKey!.every((k) => String(r[k]) === String(incoming[k])),
          );
          if (idx >= 0) {
            if (!this.upsertIgnoreDuplicates) {
              this.rows[idx] = { ...this.rows[idx], ...incoming, updated_at: demoNowIso() };
            }
            // ignoreDuplicates: keep existing row, no-op
          } else {
            this.rows.push({
              ...incoming,
              id: incoming.id ?? demoNextId(this.table.slice(0, 2)),
              created_at: incoming.created_at ?? demoNowIso(),
              updated_at: demoNowIso(),
            });
            inserted++;
          }
        }
        demoMarkDirty();
        return { data: null, count: inserted || null, error: null };
      }
      this.rows.push(...this.pendingInsert);
      demoMarkDirty();
      return { data: this.pendingInsert, count: this.pendingInsert.length, error: null };
    }
    if (this.pendingUpdate) {
      const targets = this.rows.filter((row) => this.filters.every((f) => f(row)));
      for (const row of targets) Object.assign(row, this.pendingUpdate);
      if (targets.length > 0) demoMarkDirty();
      return { data: targets, count: targets.length, error: null };
    }
    if (this.pendingDelete) {
      const before = this.rows.length;
      this.rows = this.rows.filter((row) => !this.filters.every((f) => f(row)));
      const removed = before - this.rows.length;
      demoTable(this.table).length = 0;
      demoTable(this.table).push(...this.rows);
      if (removed > 0) demoMarkDirty();
      return { data: null, count: removed, error: null };
    }
    return { data: null, count: null, error: null };
  }

  // ── thenable: resolves exactly like supabase-js ──────────────────────────

  // `data` is intentionally untyped (`any`) so existing application code that
  // destructures and narrows it keeps compiling unchanged, like with supabase-js.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  then<TResult1 = { data: any; count: number | null; error: DemoPostgrestError | null }, TResult2 = never>(
    resolve?: (value: { data: any; count: number | null; error: DemoPostgrestError | null }) => TResult1 | PromiseLike<TResult1>,
    reject?: (reason: unknown) => TResult2 | PromiseLike<TResult2>,
  ): PromiseLike<TResult1 | TResult2> {
    let result: { data: any; count: number | null; error: DemoPostgrestError | null };
    try {
      if (this.mutated) {
        const mutation = this.commit();
        const rows = (mutation.data as Row[] | null) ?? this.matching();
        result = this.shape(rows, mutation.count, mutation.error);
      } else {
        const rows = this.matching();
        if (this.countMode === "exact") {
          // count of the filtered set (ignores order/limit per PostgREST head-count semantics)
          const all = this.rows.filter((row) => this.filters.every((f) => f(row)));
          result = { data: null, count: all.length, error: null };
        } else {
          result = this.shape(rows, null, null);
        }
      }
    } catch (e) {
      result = { data: null, count: null, ...err("500", e instanceof Error ? e.message : "Demo store error") };
    }
    return Promise.resolve(result).then(resolve, reject);
  }

  /** Attach embedded related rows (demo port of PostgREST resource embedding). */
  private withEmbeds(rows: Row[]): Row[] {
    if (this.embedSpecs.length === 0) return rows;
    return rows.map((row) => {
      const out = { ...row };
      for (const spec of this.embedSpecs) {
        const fk = `${spec.table.replace(/s$/, "")}_id`;
        const fkValue = row[fk];
        out[spec.alias] = fkValue
          ? (demoTable(spec.table).find((r) => String(r.id) === String(fkValue)) ?? null)
          : null;
      }
      return out;
    });
  }

  private shape(
    rows: Row[],
    count: number | null,
    error: DemoPostgrestError | null,
  ): { data: any; count: number | null; error: DemoPostgrestError | null } {
    if (error) return { data: null, count, error };
    if (this.headOnly || (this.countMode === "exact" && !this.selectRequested)) {
      return { data: null, count, error: null };
    }
    const embedded = this.withEmbeds(rows);
    if (this.wantSingle) {
      if (embedded.length === 0) {
        return { data: null, count, ...err("PGRST116", "The result contains 0 rows") };
      }
      return { data: embedded[0], count, error: null };
    }
    if (this.wantMaybeSingle) {
      return { data: embedded.length > 0 ? embedded[0] : null, count, error: null };
    }
    return { data: embedded, count, error: null };
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

export function demoFrom(table: string): DemoQuery {
  return new DemoQuery(table);
}
