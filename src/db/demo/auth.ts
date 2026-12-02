/**
 * Demo auth adapter — cookie-session backed replacement for Supabase Auth,
 * active only in demo mode. Sessions are signed with HMAC-SHA256; credentials
 * live in the in-memory demo store (fictional accounts only).
 */

import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "crypto";
import { demoCredentials, demoNowIso, demoTable, type Row } from "./store";

const SESSION_COOKIE = "knight_demo_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

function secret(): string {
  return process.env.SESSION_SECRET?.trim() || "knight-demo-session-secret";
}

interface SessionPayload {
  userId: string;
  email: string;
  fullName: string;
  issuedAt: number;
}

function sign(value: string): string {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

function encodeSession(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function decodeSession(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = sign(body);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (Date.now() - payload.issuedAt > SESSION_MAX_AGE * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

/** supabase-js User shape subset used by the application. */
export interface DemoUser {
  id: string;
  email: string;
  aud: string;
  created_at: string;
  user_metadata: { full_name?: string };
}

function toUser(row: Row): DemoUser {
  return {
    id: String(row.id),
    email: String(row.email),
    aud: "authenticated",
    created_at: String(row.created_at ?? demoNowIso()),
    user_metadata: { full_name: String(row.full_name ?? "") },
  };
}

async function writeSessionCookie(payload: SessionPayload | null): Promise<void> {
  const store = await cookies();
  if (payload === null) {
    store.delete(SESSION_COOKIE);
    return;
  }
  store.set(SESSION_COOKIE, encodeSession(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
}

async function currentSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  return decodeSession(store.get(SESSION_COOKIE)?.value);
}

interface AuthResult<T> {
  data: T;
  error: { message: string; status?: number } | null;
}

/**
 * Demo auth client. Method signatures mirror the supabase-js GoTrueClient calls
 * used by the app (signUp, signInWithPassword, getUser, signOut,
 * resetPasswordForEmail, updateUser, exchangeCodeForSession).
 */
export function demoAuth() {
  return {
    auth: {
      async getUser(): Promise<AuthResult<{ user: DemoUser | null }>> {
        const session = await currentSession();
        if (!session) return { data: { user: null }, error: null };
        const row = demoTable("users").find((u) => u.id === session.userId);
        if (!row) return { data: { user: null }, error: null };
        return { data: { user: toUser(row) }, error: null };
      },

      async signUp(input: {
        email: string;
        password: string;
        options?: { data?: { full_name?: string } };
      }): Promise<AuthResult<{ user: DemoUser | null; session: { access_token: string } | null }>> {
        const email = input.email.toLowerCase().trim();
        const users = demoTable("users");
        if (users.some((u) => String(u.email).toLowerCase() === email)) {
          return { data: { user: null, session: null }, error: { message: "User already registered", status: 422 } };
        }
        const fullName = input.options?.data?.full_name ?? "";
        const user: Row = {
          id: crypto.randomUUID(),
          email,
          full_name: fullName,
          status: "active",
          mfa_enabled: false,
          created_at: demoNowIso(),
          updated_at: demoNowIso(),
        };
        users.push(user);
        demoCredentials()[email] = input.password;
        // Demo mode auto-confirms the address (no mail provider) — the UI labels this clearly.
        await writeSessionCookie({ userId: String(user.id), email, fullName, issuedAt: Date.now() });
        return { data: { user: toUser(user), session: { access_token: "demo-session" } }, error: null };
      },

      async signInWithPassword(input: {
        email: string;
        password: string;
      }): Promise<AuthResult<{ user: DemoUser | null; session: { access_token: string } | null }>> {
        const email = input.email.toLowerCase().trim();
        const credentials = demoCredentials();
        const expected = credentials[email];
        if (!expected || expected !== input.password) {
          return { data: { user: null, session: null }, error: { message: "Invalid login credentials", status: 400 } };
        }
        const row = demoTable("users").find((u) => String(u.email).toLowerCase() === email);
        if (!row) return { data: { user: null, session: null }, error: { message: "Invalid login credentials", status: 400 } };
        const fullName = String(row.full_name ?? "");
        await writeSessionCookie({ userId: String(row.id), email, fullName, issuedAt: Date.now() });
        return { data: { user: toUser(row), session: { access_token: "demo-session" } }, error: null };
      },

      async signOut(): Promise<{ error: null }> {
        await writeSessionCookie(null);
        return { error: null };
      },

      async resetPasswordForEmail(_email: string, _opts?: { redirectTo?: string }): Promise<{ data: unknown; error: null }> {
        // No mail provider in demo mode; respond success and let the UI explain.
        return { data: null, error: null };
      },

      async updateUser(input: { password: string }): Promise<AuthResult<{ user: DemoUser | null }>> {
        const session = await currentSession();
        if (!session) return { data: { user: null }, error: { message: "Not signed in", status: 401 } };
        demoCredentials()[session.email] = input.password;
        const row = demoTable("users").find((u) => u.id === session.userId);
        return { data: { user: row ? toUser(row) : null }, error: null };
      },

      async exchangeCodeForSession(_code: string): Promise<{ data: unknown; error: { message: string } | null }> {
        // One-time-code flows do not exist in demo mode.
        return { data: null, error: { message: "Email confirmation is not used in demo mode." } };
      },
    },
  };
}
