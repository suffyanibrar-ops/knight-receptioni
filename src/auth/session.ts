import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { dbAdmin } from "@/db/client";
import { isDemoMode } from "@/lib/demo";
import { demoAuth } from "@/db/demo/auth";
import type { ClinicRow, MembershipRow, Role, UserRow } from "@/db/types";
import { effectivePermissions, hasPermission, type Permission } from "@/auth/rbac";
import { errors } from "@/lib/errors";

export const ACTIVE_CLINIC_COOKIE = "knight_active_clinic";

/**
 * Auth client: Supabase Auth in production, the signed-cookie demo adapter in
 * demo mode. Same call surface (`getUser`, `signInWithPassword`, ...).
 */
export async function supabaseServer() {
  if (isDemoMode()) {
    return demoAuth() as unknown as ReturnType<typeof createServerClient>;
  }
  const cookieStore = await cookies();
  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component — session refresh is handled by actions/routes.
        }
      },
    },
  });
}

export interface ClinicOption {
  id: string;
  name: string;
  role: Role;
}

export interface TenantContext {
  user: User;
  userId: string;
  profile: UserRow;
  memberships: MembershipRow[];
  /** Clinics the user belongs to (names resolved for the switcher). */
  clinicOptions: ClinicOption[];
  clinic: ClinicRow;
  membership: MembershipRow;
  role: Role;
  permissions: Set<Permission>;
}

/** Authenticated Supabase user or null. */
export async function getUser(): Promise<User | null> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

/**
 * Resolve the caller's tenant context.
 * - clinic selection comes from a cookie that is re-validated against memberships
 *   on every request (never trusted blindly)
 * - throws AppError(401/403) when not authenticated or not a member
 */
export async function getTenantContext(): Promise<TenantContext> {
  const user = await getUser();
  if (!user) throw errors.unauthorized();

  const db = dbAdmin();
  const [profileRes, membershipRes] = await Promise.all([
    db.from("users").select("*").eq("id", user.id).single(),
    db
      .from("memberships")
      .select("*")
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("created_at", { ascending: true }),
  ]);

  if (profileRes.error || !profileRes.data) throw errors.unauthorized();
  const memberships = (membershipRes.data ?? []) as MembershipRow[];
  if (memberships.length === 0) {
    const err = errors.forbidden();
    throw err;
  }

  const cookieStore = await cookies();
  const wanted = cookieStore.get(ACTIVE_CLINIC_COOKIE)?.value;
  const membership =
    memberships.find((m) => m.clinic_id === wanted) ?? memberships[0];

  const ids = memberships.map((m) => m.clinic_id);
  const [clinicRes, clinicsRes] = await Promise.all([
    db.from("clinics").select("*").eq("id", membership.clinic_id).single(),
    db.from("clinics").select("id, name").in("id", ids),
  ]);
  if (clinicRes.error || !clinicRes.data) throw errors.forbidden();
  const clinic = clinicRes.data as ClinicRow;

  const nameById = new Map(
    ((clinicsRes.data ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]),
  );
  const clinicOptions: ClinicOption[] = memberships.map((m) => ({
    id: m.clinic_id,
    name: nameById.get(m.clinic_id) ?? "Clinic",
    role: m.role,
  }));

  return {
    user,
    userId: user.id,
    profile: profileRes.data as UserRow,
    memberships,
    clinicOptions,
    clinic,
    membership,
    role: membership.role,
    permissions: effectivePermissions(membership.role, membership.permissions),
  };
}

/** For pages: redirect to login when unauthenticated, to onboarding when no clinic. */
export async function requirePageTenant(): Promise<TenantContext> {
  const user = await getUser();
  if (!user) redirect("/login");
  try {
    return await getTenantContext();
  } catch {
    redirect("/onboarding");
  }
}

/** For API routes: throws AppError(401/403) — never redirects. */
export async function requireApiTenant(): Promise<TenantContext> {
  return getTenantContext();
}

export function assertPermission(ctx: TenantContext, permission: Permission): void {
  if (!hasPermission(ctx.role, permission, ctx.membership.permissions)) {
    throw errors.forbidden();
  }
}
