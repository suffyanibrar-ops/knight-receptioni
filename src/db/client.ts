import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { isDemoMode } from "@/lib/demo";
import { demoFrom } from "@/db/demo/query";
import { demoRpc } from "@/db/demo/rpc";

/**
 * Server-side database access.
 *
 * The sandbox environment cannot reach the Postgres wire protocol (IPv6-only host),
 * so the primary data layer is PostgREST over HTTPS using the service-role key.
 * Complex transactional SQL (booking engine, aggregations) is exposed as Postgres
 * functions and invoked via RPC — each RPC call runs atomically in one transaction.
 *
 * The service-role client must ONLY be instantiated in server code (route handlers,
 * server actions, server components, jobs). It bypasses RLS by design; tenant
 * isolation is enforced in the service layer (every query is clinic-scoped).
 *
 * Demo mode: when Supabase credentials are absent (or KNIGHT_DEMO_MODE=1), a fully
 * compatible in-memory store (src/db/demo) is used instead so the app can run and
 * be previewed without external services. See src/lib/demo.ts.
 */

let adminClient: SupabaseClient | null = null;

export function dbAdmin(): SupabaseClient {
  if (isDemoMode()) {
    return demoFacade();
  }
  if (!adminClient) {
    adminClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { "X-Client-Info": "knight-reception-server" } },
    });
  }
  return adminClient;
}

/** Run a SQL function (single atomic transaction on the database side). */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isDemoMode()) {
    return demoRpc<T>(fn, args);
  }
  const { data, error } = await dbAdmin().rpc(fn, args);
  if (error) {
    const message = (error as { message?: string }).message ?? "Database function failed.";
    // Surface friendly constraint messages (e.g. overlap guard) to callers.
    const err = new Error(message) as Error & { code?: string };
    err.code = error.code;
    throw err;
  }
  return data as T;
}

// ── demo facade ────────────────────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * SupabaseClient-compatible facade over the demo store. Typed through `any` so
 * the service layer compiles unchanged; in demo mode no network calls are made.
 */
type DemoFacade = SupabaseClient & { __knightDemo?: true };

function demoFacade(): SupabaseClient {
  const g = globalThis as unknown as { __knightDemoClient?: DemoFacade };
  if (!g.__knightDemoClient) {
    const facade: any = {
      from: (table: string) => demoFrom(table),
      rpc: async () => ({ data: null, error: null }),
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    };
    facade.__knightDemo = true;
    g.__knightDemoClient = facade as DemoFacade;
  }
  return g.__knightDemoClient;
}

/* eslint-enable @typescript-eslint/no-explicit-any */
