"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { dbAdmin } from "@/db/client";
import { env } from "@/lib/env";
import { errors } from "@/lib/errors";
import { isDemoMode } from "@/lib/demo";
import { ACTIVE_CLINIC_COOKIE, supabaseServer } from "@/auth/session";
import { createClinic, listMembershipsForUser } from "@/core/tenancy";
import { writeAudit } from "@/core/audit";

export interface AuthState {
  error?: string;
  success?: string;
}

const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.");
const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(128, "Password is too long.");

const signUpSchema = z.object({
  fullName: z.string().trim().min(1, "Enter your name.").max(120),
  email: emailSchema,
  password: passwordSchema,
});

const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password."),
});

async function setActiveClinicCookie(clinicId: string) {
  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_CLINIC_COOKIE, clinicId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

async function ensureUserRow(userId: string, email: string, fullName: string) {
  const { error } = await dbAdmin()
    .from("users")
    .upsert({ id: userId, email, full_name: fullName }, { onConflict: "id", ignoreDuplicates: true });
  if (error) console.error("[auth] ensureUserRow failed", error.message);
}

export async function signUp(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = signUpSchema.safeParse({
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }
  const { fullName, email, password } = parsed.data;

  const supabase = await supabaseServer();
  const { data: created, error: createError } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: fullName },
      emailRedirectTo: `${env.appUrl}/auth/callback?next=/onboarding`,
    },
  });
  if (createError || !created.user) {
    const msg = createError?.message ?? "";
    if (msg.toLowerCase().includes("already registered") || msg.toLowerCase().includes("already exists")) {
      return { error: "An account with this email already exists. Try signing in instead." };
    }
    console.error("[auth] signUp failed", msg);
    return { error: "Could not create your account. Please try again." };
  }

  await ensureUserRow(created.user.id, email, fullName);

  // Never bypass email verification. Supabase sends the confirmation email and
  // the callback exchanges its one-time code for a verified session.
  if (!created.session) {
    return { success: "Account created. Check your email and confirm your address before signing in." };
  }
  redirect("/onboarding");
}

export async function signIn(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  }

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error || !data.user) {
    return { error: "Email or password is incorrect." };
  }

  await ensureUserRow(data.user.id, parsed.data.email, (data.user.user_metadata?.full_name as string) ?? "");

  const memberships = await listMembershipsForUser(data.user.id);
  if (memberships.length > 0) {
    await setActiveClinicCookie(memberships[0].clinic_id);
    redirect("/overview");
  }
  redirect("/onboarding");
}

export async function signOut(): Promise<void> {
  const supabase = await supabaseServer();
  await supabase.auth.signOut().catch(() => undefined);
  const cookieStore = await cookies();
  cookieStore.delete(ACTIVE_CLINIC_COOKIE);
  redirect("/login");
}

export async function requestPasswordReset(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = z.object({ email: emailSchema }).safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: "Enter a valid email address." };

  const supabase = await supabaseServer();
  await supabase.auth
    .resetPasswordForEmail(parsed.data.email, { redirectTo: `${env.appUrl}/reset-password` })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : "reset email failed";
      console.error("[auth] reset email failed", message);
    });

  // Same response whether or not the account exists (no account enumeration).
  if (isDemoMode()) {
    return {
      success:
        "Demo mode: no email is sent. Use the demo account shown on the sign-in page, or just create a new account — demo signups are pre-confirmed.",
    };
  }
  return {
    success:
      "If an account exists for that email, a reset link is on its way. Note: email delivery requires SMTP to be configured (see .env.example).",
  };
}

export async function updatePassword(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = z
    .object({ password: passwordSchema, confirm: z.string() })
    .safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  if (parsed.data.password !== parsed.data.confirm) return { error: "Passwords do not match." };

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.message.includes("session") || error.message.includes("expired")) {
      return { error: "This reset link is invalid or expired. Request a new one." };
    }
    return { error: "Could not update your password. Please try again." };
  }
  redirect("/login");
}

const createClinicSchema = z.object({
  name: z.string().trim().min(2, "Enter your clinic name.").max(120),
  timezone: z.string().min(1, "Choose a timezone."),
  contactPhone: z.string().trim().max(30).optional(),
  contactEmail: z.string().trim().toLowerCase().email().optional().or(z.literal("")),
});

export async function createClinicAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = createClinicSchema.safeParse({
    name: formData.get("name"),
    timezone: formData.get("timezone"),
    contactPhone: formData.get("contactPhone") ?? "",
    contactEmail: formData.get("contactEmail") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };

  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // One clinic per user for now keeps tenant selection trivial; multiple clinics
  // per account arrive with the multi-location administration phase.
  const existing = await listMembershipsForUser(user.id);
  if (existing.length > 0) {
    await setActiveClinicCookie(existing[0].clinic_id);
    redirect("/overview");
  }

  try {
    const clinic = await createClinic({
      userId: user.id,
      name: parsed.data.name,
      timezone: parsed.data.timezone,
      contactEmail: parsed.data.contactEmail,
      contactPhone: parsed.data.contactPhone,
    });
    await setActiveClinicCookie(clinic.id);
  } catch (err) {
    console.error("[onboarding] createClinic failed", err);
    return { error: errors.internal().message };
  }

  redirect("/overview");
}

export async function switchClinicAction(clinicId: string): Promise<{ ok: boolean }> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  const memberships = await listMembershipsForUser(user.id);
  if (!memberships.some((m) => m.clinic_id === clinicId)) return { ok: false };

  await setActiveClinicCookie(clinicId);
  await writeAudit({
    clinicId,
    actorUserId: user.id,
    action: "clinic.switched",
    entityType: "clinic",
    entityId: clinicId,
  });
  return { ok: true };
}
