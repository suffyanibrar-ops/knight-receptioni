import type { Metadata } from "next";
import { AuthForm } from "@/auth/auth-form";
import { DEMO_LOGIN_EMAIL, DEMO_LOGIN_PASSWORD } from "@/lib/demo";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  const demo = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
  return (
    <>
      <h1 className="text-lg font-semibold tracking-tight">Welcome back</h1>
      <p className="mb-5 mt-1 text-[13.5px] text-ink-2">Sign in to your clinic workspace.</p>
      {demo && (
        <div className="mb-4 rounded-lg border border-warn/30 bg-warn-soft px-3.5 py-3 text-[12.5px] leading-relaxed text-warn">
          <p className="font-semibold">Demo build — fictional data only</p>
          <p className="mt-1">
            Sign in with <code className="rounded bg-surface px-1 py-0.5">{DEMO_LOGIN_EMAIL}</code> /{" "}
            <code className="rounded bg-surface px-1 py-0.5">{DEMO_LOGIN_PASSWORD}</code>, or create a
            new account. Data resets on restart and no email is sent.
          </p>
        </div>
      )}
      <AuthForm mode="login" />
    </>
  );
}
