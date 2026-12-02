"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dropdown, DropdownItem } from "@/ui/dropdown";
import { useToast } from "@/ui";
import { signOut, switchClinicAction } from "@/auth/actions";
import {
  IconBell,
  IconChevron,
  IconLogout,
  IconSun,
  IconMoon,
  IconBuilding,
  IconCheck,
} from "@/ui/icons";
import { useCommandPalette } from "@/app/(app)/command-palette";
import { useTheme } from "@/app/(app)/theme-provider";
import { PRIMARY_NAV } from "@/app/(app)/nav";

export interface ClinicOption {
  id: string;
  name: string;
  role: string;
}

interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  detail: string;
  tone: "red" | "amber" | "blue" | "neutral";
  href: string;
  occurred_at: string;
}

const TONE_DOT: Record<NotificationItem["tone"], string> = {
  red: "bg-danger",
  amber: "bg-warn",
  blue: "bg-info",
  neutral: "bg-ink-3",
};

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function NotificationsBell() {
  const [items, setItems] = React.useState<NotificationItem[]>([]);
  const [unread, setUnread] = React.useState(0);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/v1/notifications?days=7&limit=12");
      if (!res.ok) return;
      const data = (await res.json()) as { items?: NotificationItem[]; unreadCount?: number };
      setItems(data.items ?? []);
      setUnread(data.unreadCount ?? 0);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
    // Refresh every 60s so the bell reflects real backend activity.
    const t = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  return (
    <Dropdown
      width="w-80"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={() => {
            void load();
            toggle();
          }}
          aria-expanded={open}
          aria-label={unread > 0 ? `Notifications, ${unread} need attention` : "Notifications"}
          className="relative flex size-9 items-center justify-center rounded-lg text-ink-2 transition-all hover:bg-surface-2 hover:text-ink hover:shadow-sm"
        >
          <IconBell className="size-[18px]" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex min-w-[16px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white shadow-sm">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
      )}
    >
      {() =>
        loading ? (
          <div className="px-3 py-6 text-center">
            <p className="text-[13.5px] font-medium text-ink">Loading…</p>
          </div>
        ) : items.length === 0 ? (
          <div className="px-3 py-6 text-center">
            <p className="text-[13.5px] font-medium text-ink">You&apos;re all caught up</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">
              No failed jobs, missed calls or overdue follow-ups in the last 7 days.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between px-3 pb-1 pt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                Notifications
              </p>
              <span className="text-[11px] text-ink-3">{items.length} in 7 days</span>
            </div>
            <ul className="max-h-[360px] overflow-y-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.href}
                    className="group flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-surface-2"
                  >
                    <span className={`mt-1.5 size-2 shrink-0 rounded-full ${TONE_DOT[n.tone]}`} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-ink">{n.title}</span>
                        <span className="shrink-0 text-[10.5px] text-ink-3">{relativeTime(n.occurred_at)}</span>
                      </span>
                      <span className="mt-0.5 line-clamp-2 block truncate text-[12px] text-ink-2">{n.detail}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="border-t border-line">
              <Link
                href="/settings/notifications"
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[13.5px] text-ink transition-colors hover:bg-surface-2"
              >
                Manage templates &amp; channels
              </Link>
            </div>
          </>
        )
      }
    </Dropdown>
  );
}

export function Topbar({
  userName,
  userEmail,
  clinics,
  activeClinicId,
}: {
  userName: string;
  userEmail: string;
  clinics: ClinicOption[];
  activeClinicId: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { trigger } = useCommandPalette();
  const { theme, toggle } = useTheme();
  const active = clinics.find((c) => c.id === activeClinicId) ?? clinics[0];

  const switchTo = async (id: string) => {
    const res = await switchClinicAction(id);
    if (res.ok) {
      router.refresh();
    } else {
      toast("Could not switch clinic.", "error");
    }
  };

  const ThemeToggle = (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Light mode" : "Dark mode"}
      className="flex size-9 items-center justify-center rounded-lg text-ink-2 transition-all hover:bg-surface-2 hover:text-ink hover:shadow-sm"
    >
      {theme === "dark" ? <IconSun className="size-[18px]" /> : <IconMoon className="size-[18px]" />}
    </button>
  );

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur-md sm:px-6">
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2 md:hidden">
          <Link href="/overview" aria-label="Home">
            <span className="grad-accent flex size-7 items-center justify-center rounded-md text-[12px] font-bold text-white">
              K
            </span>
          </Link>
          <Dropdown
            width="w-64"
            trigger={({ toggle, open }) => (
              <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                aria-label="Open navigation"
                className="flex size-9 items-center justify-center rounded-lg text-ink-2 transition-colors hover:bg-surface-2"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                  <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
                </svg>
              </button>
            )}
          >
            {(close) => (
              <>
                <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                  Navigate
                </p>
                {PRIMARY_NAV.map((item) => (
                  <DropdownItem key={item.key} onClick={close}>
                    <Link href={item.href} className="flex-1">
                      {item.label}
                    </Link>
                  </DropdownItem>
                ))}
                <div className="my-1 border-t border-line" />
                <DropdownItem onClick={close}>
                  <Link href="/settings/clinic" className="flex-1">
                    Settings
                  </Link>
                </DropdownItem>
              </>
            )}
          </Dropdown>
        </div>
        {/* Global search → command palette (⌘K) */}
        {trigger}
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Demo-mode label: data is fictional and resets on restart */}
        {process.env.NEXT_PUBLIC_DEMO_MODE === "1" && (
          <span
            title="Demo mode — fictional data, resets on restart"
            className="hidden rounded-full border border-warn/30 bg-warn-soft px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wide text-warn sm:inline-block"
          >
            Demo data
          </span>
        )}
        <div className="hidden sm:block">{ThemeToggle}</div>

        {/* Clinic switcher */}
        <Dropdown
          width="w-72"
          trigger={({ toggle, open }) => (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-haspopup="menu"
              className="flex h-9 max-w-[220px] items-center gap-2 rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-ink shadow-sm transition-all hover:bg-surface-2 hover:shadow"
            >
              <IconBuilding className="size-4 shrink-0 text-ink-2" />
              <span className="truncate">{active?.name ?? "No clinic"}</span>
              <IconChevron className={`size-3.5 shrink-0 text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} />
            </button>
          )}
        >
          {(close) => (
            <>
              <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                Clinics
              </p>
              {clinics.map((c) => (
                <DropdownItem
                  key={c.id}
                  onClick={() => {
                    close();
                    if (c.id !== activeClinicId) void switchTo(c.id);
                  }}
                >
                  <span className="flex-1 truncate">{c.name}</span>
                  {c.id === activeClinicId && <IconCheck className="size-4 text-accent" />}
                </DropdownItem>
              ))}
            </>
          )}
        </Dropdown>

        {/* Live notifications */}
        <NotificationsBell />

        {/* User menu */}
        <Dropdown
          width="w-64"
          trigger={({ toggle, open }) => (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-haspopup="menu"
              className="grad-accent flex size-9 items-center justify-center rounded-full text-[12.5px] font-semibold text-white shadow-sm transition-transform hover:scale-105"
              title={userName}
            >
              {userName
                .split(" ")
                .map((p) => p[0])
                .slice(0, 2)
                .join("")
                .toUpperCase() || "?"}
            </button>
          )}
        >
          {(close) => (
            <>
              <div className="border-b border-line px-3 py-2.5">
                <p className="truncate text-[13.5px] font-medium text-ink">{userName}</p>
                <p className="truncate text-[12px] text-ink-2">{userEmail}</p>
              </div>
              <div className="flex items-center gap-1.5 px-3 py-2.5">
                {ThemeToggle}
                <span className="text-[12.5px] text-ink-2">{theme === "dark" ? "Dark" : "Light"} theme</span>
              </div>
              <div className="pt-1">
                <DropdownItem
                  onClick={() => {
                    close();
                    void signOut();
                  }}
                  danger
                >
                  <IconLogout className="size-4" />
                  Sign out
                </DropdownItem>
              </div>
            </>
          )}
        </Dropdown>
      </div>
    </header>
  );
}
