/**
 * Demo mode detection.
 *
 * The app normally requires a Supabase project (auth + Postgres). Demo mode replaces
 * both with an in-memory, clearly-labeled fictional data store so the product can be
 * previewed, demoed and screenshotted with zero external dependencies.
 *
 * Activation (server-side):
 *   1. KNIGHT_DEMO_MODE=1 (explicit), or
 *   2. automatic when the required Supabase environment variables are absent.
 *
 * The client-side flag NEXT_PUBLIC_DEMO_MODE drives UI labeling only.
 */

const SUPABASE_VARS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

export function isDemoMode(): boolean {
  if (process.env.KNIGHT_DEMO_MODE === "1") return true;
  if (process.env.KNIGHT_DEMO_MODE === "0") return false;
  // Auto-detect: without Supabase credentials the app cannot start at all,
  // so running the labeled demo store is the honest fallback.
  return SUPABASE_VARS.some((name) => !process.env[name]?.trim());
}

export const DEMO_LOGIN_EMAIL = "sarah@riverbend.demo";
export const DEMO_LOGIN_PASSWORD = "demo-pass-123";
