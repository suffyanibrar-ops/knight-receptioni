/**
 * Demo data store — in-memory tables with optional JSON persistence.
 *
 * Activated only in demo mode (no Supabase credentials / KNIGHT_DEMO_MODE=1).
 * Holds a fictional, clearly-labeled clinic so the product can be explored
 * end-to-end without external services. NOT for real patient data.
 *
 * The store is a `globalThis` singleton so hot reloads and separate module
 * registries inside one server process share the same data; a JSON snapshot
 * under `.demo-data/` survives process restarts.
 */

export type Row = Record<string, unknown>;

const STORE_VERSION = 3;
const PERSIST_DIR = ".demo-data";
const PERSIST_FILE = `${PERSIST_DIR}/store.json`;

interface StoreShape {
  version: number;
  seededAt: string;
  tables: Record<string, Row[]>;
  /** demo credentials, never returned through table queries */
  credentials: Record<string, string>;
}

// ── helpers ────────────────────────────────────────────────────────────────

function uuid(): string {
  return crypto.randomUUID();
}

function isoNow(): string {
  return new Date().toISOString();
}

function fixedUuid(hex12: string): string {
  const h = hex12.replace(/[^0-9a-fA-F]/g, "").padStart(12, "0").slice(-12);
  return `00000000-0000-4000-8000-${h}`;
}


/** Offset (minutes) a timezone is away from UTC at a given instant. */
function tzOffsetMinutes(tz: string, instantMs: number): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    timeZoneName: "longOffset",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
  const parts = dtf.formatToParts(new Date(instantMs));
  const name = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT+00:00";
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (parseInt(m[2], 10) * 60 + (m[3] ? parseInt(m[3], 10) : 0));
}

/**
 * Construct a UTC instant for a wall-clock time in a timezone (DST-safe).
 * Returns ISO string.
 */
function zonedIso(tz: string, y: number, mo: number, d: number, h: number, mi: number): string {
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  let guess = naive - tzOffsetMinutes(tz, naive) * 60_000;
  guess = naive - tzOffsetMinutes(tz, guess) * 60_000;
  return new Date(guess).toISOString();
}

/** Date N days from now at a given wall-clock time in the clinic timezone. */
function clinicDay(daysFromNow: number, hour: number, minute = 0, tz = "America/New_York"): string {
  const now = new Date();
  const target = new Date(now.getTime() + daysFromNow * 86_400_000);
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const [y, mo, d] = dtf.format(target).split("-").map((v) => parseInt(v, 10));
  return zonedIso(tz, y, mo, d, hour, minute);
}

// ── singleton ──────────────────────────────────────────────────────────────

const g = globalThis as unknown as { __knightDemoStore?: StoreShape };

function loadPersisted(): StoreShape | null {
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const fs = require("fs") as typeof import("fs");
    const path = require("path") as typeof import("path");
    /* eslint-enable @typescript-eslint/no-require-imports */
    const file = path.join(process.cwd(), PERSIST_FILE);
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as StoreShape;
    if (parsed?.version !== STORE_VERSION || !parsed.tables) return null;
    return parsed;
  } catch {
    return null;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persistSnapshot(store: StoreShape): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      /* eslint-disable @typescript-eslint/no-require-imports */
      const fs = require("fs") as typeof import("fs");
      const path = require("path") as typeof import("path");
      /* eslint-enable @typescript-eslint/no-require-imports */
      const dir = path.join(process.cwd(), PERSIST_DIR);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "store.json");
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store));
      fs.renameSync(tmp, file);
    } catch {
      // persistence is best-effort; demo resets are acceptable
    }
  }, 200);
}

// ── seed ───────────────────────────────────────────────────────────────────

function seed(): StoreShape {
  const now = isoNow();
  const T: Record<string, Row[]> = {};
  const credentials: Record<string, string> = {};

  const CLINIC_TZ = "America/New_York";

  // Tenancy ────────────────────────────────────────────────────────────────
  const clinicId = "c1a7e2d0-0000-4000-8000-000000000001";
  T.clinics = [{
    id: clinicId,
    name: "Riverbend Family Dental (Demo)",
    timezone: CLINIC_TZ,
    status: "active",
    settings: {
      hours: {
        "0": null, "6": null,
        "1": { open: "09:00", close: "17:00" },
        "2": { open: "09:00", close: "17:00" },
        "3": { open: "09:00", close: "17:00" },
        "4": { open: "09:00", close: "17:00" },
        "5": { open: "09:00", close: "16:00" },
      },
      contact_email: "frontdesk@riverbend.demo",
      contact_phone: "+1 (540) 555-0142",
      address: "418 Riverbend Ave, Suite 210, Charlottesville, VA",
    },
    onboarding_state: {},
    created_at: clinicDay(-120, 9),
    updated_at: now,
  }];

  const users: Array<[string, string, string, string]> = [
    // id, email, full_name, role
    [fixedUuid("a01"), "sarah@riverbend.demo", "Sarah Chen", "owner"],
    [fixedUuid("a02"), "marcus@riverbend.demo", "Marcus Webb", "admin"],
    [fixedUuid("a03"), "dana@riverbend.demo", "Dana Patel", "receptionist"],
  ];
  T.users = users.map(([id, email, name], i) => ({
    id, email, full_name: name, status: "active", mfa_enabled: false,
    created_at: clinicDay(-120 + i, 9), updated_at: now,
  }));
  credentials["sarah@riverbend.demo"] = "demo-pass-123";
  credentials["marcus@riverbend.demo"] = "demo-pass-123";
  credentials["dana@riverbend.demo"] = "demo-pass-123";

  T.memberships = users.map(([id, , , role], i) => ({
    id: uuid(),
    clinic_id: clinicId,
    user_id: id,
    role,
    status: "active",
    permissions: {},
    created_at: clinicDay(-120 + i, 9),
    updated_at: now,
  }));

  T.invitations = [];
  T.audit_events = [
    { id: uuid(), clinic_id: clinicId, actor_user_id: fixedUuid("a01"), action: "clinic.created", entity_type: "clinic", entity_id: clinicId, metadata: { name: "Riverbend Family Dental (Demo)" }, created_at: clinicDay(-120, 9) },
    { id: uuid(), clinic_id: clinicId, actor_user_id: fixedUuid("a01"), action: "provider.created", entity_type: "provider", entity_id: fixedUuid("c01"), metadata: { name: "Dr. Alison Reyes" }, created_at: clinicDay(-90, 10) },
    { id: uuid(), clinic_id: clinicId, actor_user_id: fixedUuid("a02"), action: "ai_config.published", entity_type: "ai_config", entity_id: fixedUuid("100000000001"), metadata: { version: 1 }, created_at: clinicDay(-30, 11) },
  ];

  // Scheduling ──────────────────────────────────────────────────────────────
  const locId = fixedUuid("b01");
  T.locations = [{
    id: locId,
    clinic_id: clinicId,
    name: "Riverbend Family Dental — Main Street",
    address: "418 Riverbend Ave, Suite 210, Charlottesville, VA",
    phone: "+1 (540) 555-0142",
    timezone: null,
    hours: null,
    active: true,
    created_at: clinicDay(-120, 9), updated_at: now,
  }];

  T.providers = [
    {
      id: fixedUuid("c01"), clinic_id: clinicId, name: "Dr. Alison Reyes",
      title: "DMD", specialty: "General & Preventive Dentistry",
      email: "a.reyes@riverbend.demo", phone: "+1 (540) 555-0171",
      npi: "1234567890", color: "#1f7a5c", active: true,
      created_at: clinicDay(-90, 9), updated_at: now,
    },
    {
      id: fixedUuid("c02"), clinic_id: clinicId, name: "Dr. James Okafor",
      title: "DDS", specialty: "Cosmetic & Restorative Dentistry",
      email: "j.okafor@riverbend.demo", phone: "+1 (540) 555-0182",
      npi: "1987654321", color: "#1d6fa5", active: true,
      created_at: clinicDay(-90, 9), updated_at: now,
    },
  ];

  T.provider_locations = [
    { provider_id: fixedUuid("c01"), location_id: locId },
    { provider_id: fixedUuid("c02"), location_id: locId },
  ];

  const schedules: Row[] = [];
  for (const p of [fixedUuid("c01"), fixedUuid("c02")]) {
    for (let wd = 1; wd <= 5; wd++) {
      schedules.push({
        id: uuid(), clinic_id: clinicId, provider_id: p, location_id: locId,
        weekday: wd, start_time: "09:00", end_time: "17:00", kind: "working",
        created_at: clinicDay(-90, 9),
      });
      schedules.push({
        id: uuid(), clinic_id: clinicId, provider_id: p, location_id: locId,
        weekday: wd, start_time: "12:00", end_time: "13:00", kind: "break",
        created_at: clinicDay(-90, 9),
      });
    }
  }
  T.provider_schedules = schedules;

  T.schedule_exceptions = [
    {
      id: fixedUuid("f0000000f001"), clinic_id: clinicId, provider_id: fixedUuid("c02"),
      date: clinicDay(21, 12).slice(0, 10), kind: "vacation",
      start_time: null, end_time: null, reason: "ADA conference travel", created_at: clinicDay(-14, 9),
    },
  ];

  T.appointment_types = [
    { id: fixedUuid("d01"), clinic_id: clinicId, name: "New Patient Exam", duration_min: 60, buffer_before_min: 0, buffer_after_min: 15, lead_time_hours: 24, horizon_days: 90, new_patient_allowed: true, requires_confirmation: true, cancel_cutoff_hours: 24, active: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("d02"), clinic_id: clinicId, name: "Cleaning (Prophylaxis)", duration_min: 30, buffer_before_min: 0, buffer_after_min: 10, lead_time_hours: 24, horizon_days: 90, new_patient_allowed: true, requires_confirmation: false, cancel_cutoff_hours: 24, active: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("d03"), clinic_id: clinicId, name: "Filling", duration_min: 45, buffer_before_min: 10, buffer_after_min: 10, lead_time_hours: 12, horizon_days: 90, new_patient_allowed: false, requires_confirmation: false, cancel_cutoff_hours: 24, active: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("d04"), clinic_id: clinicId, name: "Consultation", duration_min: 20, buffer_before_min: 0, buffer_after_min: 0, lead_time_hours: 2, horizon_days: 60, new_patient_allowed: true, requires_confirmation: false, cancel_cutoff_hours: 4, active: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("d05"), clinic_id: clinicId, name: "Emergency Visit", duration_min: 30, buffer_before_min: 0, buffer_after_min: 15, lead_time_hours: 0, horizon_days: 14, new_patient_allowed: true, requires_confirmation: false, cancel_cutoff_hours: 1, active: true, created_at: clinicDay(-90, 9), updated_at: now },
  ];

  const patientSeed: Array<[string, string, string, string, string, string]> = [
    // id, first, last, dob, phone, email
    [fixedUuid("e01"), "Ava", "Morgan", "1991-03-14", "+1 (434) 555-0121", "ava.morgan@example.com"],
    [fixedUuid("e02"), "Liam", "Brooks", "1985-07-22", "+1 (434) 555-0134", "liam.brooks@example.com"],
    [fixedUuid("e03"), "Emma", "Tanaka", "1978-11-02", "+1 (434) 555-0147", "emma.tanaka@example.com"],
    [fixedUuid("e04"), "Noah", "Garcia", "2001-01-30", "+1 (434) 555-0158", "noah.garcia@example.com"],
    [fixedUuid("e05"), "Olivia", "Washington", "1969-05-19", "+1 (434) 555-0163", "olivia.washington@example.com"],
    [fixedUuid("e06"), "Ethan", "Kim", "1996-09-08", "+1 (434) 555-0175", "ethan.kim@example.com"],
    [fixedUuid("e07"), "Sophia", "Rossi", "1988-12-17", "+1 (434) 555-0189", "sophia.rossi@example.com"],
    [fixedUuid("e08"), "Mason", "Adams", "1974-04-11", "+1 (434) 555-0192", "mason.adams@example.com"],
    [fixedUuid("e09"), "Isabella", "Hughes", "1999-08-25", "+1 (434) 555-0203", "bella.hughes@example.com"],
    [fixedUuid("e0a"), "Jackson", "Foster", "1962-02-06", "+1 (434) 555-0214", "jack.foster@example.com"],
    [fixedUuid("e0b"), "Mia", "Nguyen", "1993-06-30", "+1 (434) 555-0228", "mia.nguyen@example.com"],
    [fixedUuid("e0c"), "Lucas", "Pearson", "1983-10-12", "+1 (434) 555-0239", "lucas.pearson@example.com"],
    [fixedUuid("e0d"), "Amelia", "Carter", "2005-03-03", "+1 (434) 555-0241", "amelia.carter@example.com"],
    [fixedUuid("e0e"), "Henry", "Delgado", "1971-07-29", "+1 (434) 555-0256", "henry.delgado@example.com"],
  ];
  T.patients = patientSeed.map(([id, first, last, dob, phone, email], i) => ({
    id, clinic_id: clinicId, first_name: first, last_name: last, dob,
    phone, email, status: "active",
    contact_pref: (["phone", "sms", "email"] as const)[i % 3],
    sms_consent: true,
    source: i % 4 === 3 ? "ai" : "staff",
    verified_at: i % 5 === 0 ? null : clinicDay(-60 + i, 10),
    notes: i === 4 ? "Prefers morning appointments. Allergic to latex." : "",
    created_at: clinicDay(-90 + i * 2, 10), updated_at: now,
  }));

  // Appointments: past weeks (completed/no_show/cancelled), today, upcoming.
  const appts: Row[] = [];
  const events: Row[] = [];
  const addAppt = (opts: {
    day: number; hour: number; min: number; provider: string; patient: string;
    type: string; status: string; source?: string; reason?: string; cancelReason?: string;
  }) => {
    const type = T.appointment_types.find((t) => t.id === opts.type) as Row;
    const starts = clinicDay(opts.day, opts.hour, opts.min);
    const ends = new Date(new Date(starts).getTime() + (type.duration_min as number) * 60_000).toISOString();
    const id = uuid();
    appts.push({
      id, clinic_id: clinicId, patient_id: opts.patient, provider_id: opts.provider,
      location_id: locId, appointment_type_id: opts.type,
      starts_at: starts, ends_at: ends, status: opts.status,
      source: opts.source ?? "staff", reason: opts.reason ?? "",
      cancel_reason: opts.cancelReason ?? "",
      cancelled_at: opts.status === "cancelled" ? starts : null,
      confirmed_at: ["confirmed", "checked_in", "completed"].includes(opts.status) ? clinicDay(opts.day - 2, 12) : null,
      created_by: opts.source === "ai" ? null : fixedUuid("a03"),
      created_at: clinicDay(Math.min(opts.day - 3, -1), 10), updated_at: now,
    });
    events.push({
      id: uuid(), clinic_id: clinicId, appointment_id: id,
      from_status: null, to_status: "confirmed",
      actor_type: opts.source === "ai" ? "ai" : "staff",
      actor_user_id: opts.source === "ai" ? null : fixedUuid("a03"),
      reason: "", created_at: clinicDay(Math.min(opts.day - 3, -1), 10),
    });
    if (!["requested", "confirmed"].includes(opts.status)) {
      events.push({
        id: uuid(), clinic_id: clinicId, appointment_id: id,
        from_status: "confirmed", to_status: opts.status,
        actor_type: "staff", actor_user_id: fixedUuid("a03"), reason: opts.cancelReason ?? "",
        created_at: starts,
      });
    }
  };

  const prov = (i: number) => (i % 2 === 0 ? fixedUuid("c01") : fixedUuid("c02"));
  const history: Array<[number, number, number, string, string, string, string]> = [
    [-21, 9, 0, fixedUuid("d02"), fixedUuid("e03"), "completed", "staff"],
    [-21, 10, 30, fixedUuid("d03"), fixedUuid("e08"), "completed", "ai"],
    [-20, 14, 0, fixedUuid("d04"), fixedUuid("e04"), "completed", "staff"],
    [-18, 11, 0, fixedUuid("d02"), fixedUuid("e01"), "completed", "staff"],
    [-17, 9, 30, fixedUuid("d01"), fixedUuid("e06"), "completed", "ai"],
    [-15, 13, 30, fixedUuid("d03"), fixedUuid("e02"), "no_show", "staff"],
    [-14, 10, 0, fixedUuid("d02"), fixedUuid("e09"), "completed", "staff"],
    [-13, 15, 0, fixedUuid("d04"), fixedUuid("e07"), "cancelled", "staff"],
    [-11, 9, 0, fixedUuid("d02"), fixedUuid("e0a"), "completed", "staff"],
    [-10, 14, 30, fixedUuid("d05"), fixedUuid("e0b"), "completed", "ai"],
    [-8, 11, 30, fixedUuid("d02"), fixedUuid("e0c"), "completed", "staff"],
    [-7, 9, 30, fixedUuid("d01"), fixedUuid("e0d"), "completed", "ai"],
    [-5, 10, 0, fixedUuid("d03"), fixedUuid("e05"), "completed", "staff"],
    [-4, 16, 0, fixedUuid("d04"), fixedUuid("e0e"), "completed", "staff"],
    [-2, 9, 30, fixedUuid("d02"), fixedUuid("e01"), "completed", "staff"],
    [-1, 13, 0, fixedUuid("d04"), fixedUuid("e04"), "completed", "ai"],
  ];
  for (const [day, hour, min, type, patient, status, source] of history) {
    addAppt({ day, hour, min, provider: prov(day + min), patient, type, status, source });
  }

  // Today — a believable working day.
  addAppt({ day: 0, hour: 9, min: 0, provider: fixedUuid("c01"), patient: fixedUuid("e03"), type: fixedUuid("d02"), status: "completed", source: "staff" });
  addAppt({ day: 0, hour: 10, min: 0, provider: fixedUuid("c01"), patient: fixedUuid("e02"), type: fixedUuid("d03"), status: "checked_in", source: "staff" });
  addAppt({ day: 0, hour: 11, min: 0, provider: fixedUuid("c02"), patient: fixedUuid("e06"), type: fixedUuid("d04"), status: "confirmed", source: "ai", reason: "Tooth sensitivity, upper right" });
  addAppt({ day: 0, hour: 13, min: 30, provider: fixedUuid("c01"), patient: fixedUuid("e09"), type: fixedUuid("d02"), status: "confirmed", source: "staff" });
  addAppt({ day: 0, hour: 14, min: 30, provider: fixedUuid("c02"), patient: fixedUuid("e08"), type: fixedUuid("d05"), status: "confirmed", source: "ai", reason: "Chipped front tooth" });
  addAppt({ day: 0, hour: 15, min: 30, provider: fixedUuid("c01"), patient: fixedUuid("e07"), type: fixedUuid("d04"), status: "confirmed", source: "ai" });

  const upcoming: Array<[number, number, number, string, string, string, string, string?]> = [
    [1, 9, 30, fixedUuid("d02"), fixedUuid("e0a"), "confirmed", "staff"],
    [1, 11, 0, fixedUuid("d01"), fixedUuid("e0b"), "confirmed", "ai", "New patient — moved from out of state"],
    [1, 14, 0, fixedUuid("d04"), fixedUuid("e0c"), "confirmed", "staff"],
    [2, 10, 0, fixedUuid("d03"), fixedUuid("e0d"), "confirmed", "staff"],
    [2, 15, 0, fixedUuid("d02"), fixedUuid("e05"), "confirmed", "ai"],
    [3, 9, 0, fixedUuid("d02"), fixedUuid("e04"), "confirmed", "staff"],
    [3, 13, 30, fixedUuid("d04"), fixedUuid("e0e"), "confirmed", "ai", "Second opinion on crown"],
    [4, 10, 30, fixedUuid("d05"), fixedUuid("e01"), "confirmed", "ai", "Broken molar, pain 7/10"],
    [8, 11, 30, fixedUuid("d02"), fixedUuid("e02"), "confirmed", "staff"],
    [9, 14, 0, fixedUuid("d04"), fixedUuid("e03"), "confirmed", "staff"],
    [10, 9, 0, fixedUuid("d02"), fixedUuid("e06"), "confirmed", "ai"],
    [14, 10, 0, fixedUuid("d02"), fixedUuid("e09"), "confirmed", "staff"],
    [17, 13, 0, fixedUuid("d01"), fixedUuid("e07"), "confirmed", "staff"],
    [21, 9, 30, fixedUuid("d02"), fixedUuid("e08"), "confirmed", "staff"],
  ];
  for (const [day, hour, min, type, patient, status, source, reason] of upcoming) {
    addAppt({ day, hour, min, provider: prov(day + hour), patient, type, status, source, reason });
  }

  T.appointments = appts;
  T.appointment_events = events;

  // AI receptionist ─────────────────────────────────────────────────────────
  T.ai_configs = [
    {
      id: fixedUuid("100000000001"), clinic_id: clinicId, status: "published", version: 1,
      agent_name: "Riverbend Front Desk",
      greeting: "Thank you for calling Riverbend Family Dental, this is the Riverbend Front Desk assistant. How can I help you today?",
      voice_provider: "mock", voice_id: "mock-voice-neutral", voice_settings: { speed: 1.0 },
      rules: {
        escalation: { transfer_to_staff_number: "+1 (540) 555-0142", triggers: ["patient upset", "clinical question", "billing dispute"] },
        after_hours: { message: "We are closed. Leave a message and we will call you back first thing in the morning.", take_message: true },
        behaviors: { confirm_caller_identity: true, double_check_dates: true, offer_sms_confirmation: true },
      },
      retell_agent_id: null, retell_llm_id: null,
      published_at: clinicDay(-30, 11), published_by: fixedUuid("a02"),
      created_at: clinicDay(-35, 9), created_by: fixedUuid("a02"), updated_at: now,
    },
    {
      id: fixedUuid("100000000002"), clinic_id: clinicId, status: "draft", version: 2,
      agent_name: "Riverbend Front Desk",
      greeting: "Thanks for calling Riverbend Family Dental! I'm the virtual front desk — I can book, move, or answer questions about your visit. What can I do for you?",
      voice_provider: "mock", voice_id: "mock-voice-warm", voice_settings: { speed: 1.05 },
      rules: {
        escalation: { transfer_to_staff_number: "+1 (540) 555-0142", triggers: ["patient upset", "clinical question", "billing dispute", "insurance verification"] },
        after_hours: { message: "We are closed. Leave a message and we will call you back first thing in the morning.", take_message: true },
        behaviors: { confirm_caller_identity: true, double_check_dates: true, offer_sms_confirmation: true, ask_for_email: true },
      },
      retell_agent_id: null, retell_llm_id: null,
      published_at: null, published_by: null,
      created_at: clinicDay(-3, 15), created_by: fixedUuid("a01"), updated_at: now,
    },
  ];

  T.integration_settings = [
    { id: uuid(), clinic_id: clinicId, provider: "retell", config: {}, active: false, created_at: now, updated_at: now },
    { id: uuid(), clinic_id: clinicId, provider: "twilio", config: {}, active: false, created_at: now, updated_at: now },
    { id: uuid(), clinic_id: clinicId, provider: "sms", config: {}, active: false, created_at: now, updated_at: now },
    { id: uuid(), clinic_id: clinicId, provider: "email", config: {}, active: false, created_at: now, updated_at: now },
  ];

  // Calls ───────────────────────────────────────────────────────────────────
  T.call_logs = [];
  T.call_events = [];

  const mkCall = (opts: {
    day: number; hour: number; min: number; from: string; direction?: string;
    status: string; outcome: string; patient?: string; appt?: string;
    summary?: Row; duration?: number; source?: string;
  }): string => {
    const id = `cl-${uuid().slice(0, 8)}`;
    const started = clinicDay(opts.day, opts.hour, opts.min);
    const dur = opts.duration ?? 95;
    const ended = new Date(new Date(started).getTime() + dur * 60_000).toISOString();
    T.call_logs.push({
      id, clinic_id: clinicId,
      external_id: `mock-${id}`,
      direction: opts.direction ?? "inbound",
      from_number: opts.from, to_number: "+1 (540) 555-0142",
      status: opts.status, started_at: started, ended_at: opts.status === "in_progress" ? null : ended,
      duration_sec: opts.status === "in_progress" ? null : dur,
      recording_url: null,
      summary: opts.summary ?? {},
      outcome: opts.outcome,
      patient_id: opts.patient ?? null, appointment_id: opts.appt ?? null,
      source: opts.source ?? "mock", raw: {},
      created_at: started, updated_at: now,
    });
    T.call_events.push(
      { id: uuid(), clinic_id: clinicId, call_log_id: id, event_type: "call_started", payload: { from: opts.from }, occurred_at: started, created_at: started },
      { id: uuid(), clinic_id: clinicId, call_log_id: id, event_type: "call_ended", payload: { outcome: opts.outcome }, occurred_at: ended, created_at: ended },
    );
    return id;
  };

  mkCall({
    day: -10, hour: 9, min: 12, from: "+1 (434) 555-0121", status: "completed", outcome: "booked",
    patient: fixedUuid("e01"), duration: 142,
    summary: {
      facts: { caller_name: "Ava Morgan", reason: "Cleaning", preferred_day: "morning" },
      statements: ["Caller requested a six-month cleaning.", "Prefers mornings before work."],
      actions: ["Offered Thursday 9:30 slot", "Caller accepted", "Booking created"],
      followups: [],
    },
  });
  mkCall({
    day: -10, hour: 15, min: 40, from: "+1 (434) 555-0228", status: "completed", outcome: "question_answered",
    patient: fixedUuid("e0b"), duration: 64,
    summary: {
      facts: { topic: "insurance" },
      statements: ["Asked whether Delta Dental PPO is accepted."],
      actions: ["Answered from knowledge base: yes, in-network"],
      followups: [],
    },
  });
  mkCall({
    day: -8, hour: 8, min: 47, from: "+1 (434) 555-0147", status: "completed", outcome: "rescheduled",
    patient: fixedUuid("e03"), duration: 121,
    summary: {
      facts: { caller_name: "Emma Tanaka", reason: "move cleaning to later week" },
      statements: ["Caller has a work conflict on the booked day."],
      actions: ["Rescheduled to the following week same time"],
      followups: [],
    },
  });
  mkCall({
    day: -6, hour: 17, min: 3, from: "+1 (434) 555-0299", status: "voicemail", outcome: "missed_call",
    duration: 22,
    summary: { facts: {}, statements: ["Voicemail: asked for a same-week emergency slot."], actions: ["Missed-call recovery SMS queued"], followups: ["Call back about emergency slot"] },
  });
  mkCall({
    day: -5, hour: 10, min: 20, from: "+1 (434) 555-0299", status: "completed", outcome: "booked",
    patient: fixedUuid("e0b"), duration: 168,
    summary: {
      facts: { caller_name: "Mia Nguyen", reason: "broken molar, pain 7/10" },
      statements: ["Callback from voicemail.", "Reported pain 7/10 on lower left molar."],
      actions: ["Booked emergency visit", "Confirmed SMS sent"],
      followups: [],
    },
  });
  mkCall({
    day: -4, hour: 13, min: 5, from: "+1 (434) 555-0189", status: "completed", outcome: "question_answered",
    patient: fixedUuid("e07"), duration: 87,
    summary: {
      facts: { caller_name: "Sophia Rossi", topic: "parking" },
      statements: ["Asked about parking at the Main Street office."],
      actions: ["Answered from knowledge base: free garage parking on 2nd level"],
      followups: [],
    },
  });
  mkCall({
    day: -3, hour: 11, min: 15, from: "+1 (434) 555-0163", status: "completed", outcome: "transfer_to_staff",
    patient: fixedUuid("e05"), duration: 203,
    summary: {
      facts: { caller_name: "Olivia Washington", topic: "billing dispute" },
      statements: ["Questioned a $86 balance from March.", "Became frustrated after two explanations."],
      actions: ["Transferred live call to front desk per escalation rule"],
      followups: ["Front desk to review March statement balance"],
    },
  });
  mkCall({
    day: -1, hour: 9, min: 30, from: "+1 (434) 555-0241", status: "completed", outcome: "booked",
    patient: fixedUuid("e0d"), duration: 111,
    summary: {
      facts: { caller_name: "Amelia Carter (parent Amanda)", reason: "new patient exam" },
      statements: ["Parent called for teenage daughter.", "Wants after-school slot."],
      actions: ["Booked new patient exam", "Forms link texted"],
      followups: [],
    },
  });
  mkCall({
    day: -1, hour: 14, min: 44, from: "+1 (434) 555-0311", status: "no_answer", outcome: "no_answer", duration: 18,
    summary: { facts: {}, statements: [], actions: [], followups: [] },
  });
  mkCall({
    day: 0, hour: 8, min: 42, from: "+1 (434) 555-0256", status: "completed", outcome: "cancelled",
    patient: fixedUuid("e0e"), duration: 96,
    summary: {
      facts: { caller_name: "Henry Delgado" },
      statements: ["Cancelled Thursday consult; traveling for work."],
      actions: ["Cancelled appointment", "Offered next-week slots"],
      followups: [],
    },
  });
  mkCall({
    day: 0, hour: 10, min: 18, from: "+1 (434) 555-0203", status: "in_progress", outcome: "",
    patient: fixedUuid("e09"), duration: 0,
    summary: { facts: {}, statements: [], actions: [], followups: [] },
  });

  // Follow-ups ──────────────────────────────────────────────────────────────
  T.followup_tasks = [
    { id: fixedUuid("200000000001"), clinic_id: clinicId, title: "Review March statement balance with O. Washington", notes: "Billing dispute escalated from AI call. Pull ledger before calling back.", due_at: clinicDay(-1, 16), status: "open", assignee_user_id: fixedUuid("a02"), patient_id: fixedUuid("e05"), appointment_id: null, source: "ai", created_by: null, created_at: clinicDay(-4, 14), updated_at: now },
    { id: fixedUuid("200000000002"), clinic_id: clinicId, title: "Verify insurance eligibility for M. Adams (new plan)", notes: "Delta PPO group number changed on last visit.", due_at: clinicDay(1, 10), status: "open", assignee_user_id: fixedUuid("a03"), patient_id: fixedUuid("e08"), appointment_id: null, source: "staff", created_by: fixedUuid("a03"), created_at: clinicDay(-2, 11), updated_at: now },
    { id: fixedUuid("200000000003"), clinic_id: clinicId, title: "Call back re: same-week emergency slot", notes: "Recovered via missed-call SMS; booked next day.", due_at: clinicDay(-5, 12), status: "done", assignee_user_id: fixedUuid("a03"), patient_id: fixedUuid("e0b"), appointment_id: null, source: "ai", created_by: null, created_at: clinicDay(-6, 17), updated_at: now },
    { id: fixedUuid("200000000004"), clinic_id: clinicId, title: "Send new-patient forms link to A. Carter household", notes: "Teen patient, parent manages paperwork.", due_at: clinicDay(0, 17), status: "open", assignee_user_id: fixedUuid("a03"), patient_id: fixedUuid("e0d"), appointment_id: null, source: "ai", created_by: null, created_at: clinicDay(-1, 15), updated_at: now },
    { id: fixedUuid("200000000005"), clinic_id: clinicId, title: "Confirm H. Delgado reschedule preference", notes: "Cancelled consult; wants next-week options by email.", due_at: clinicDay(2, 12), status: "open", assignee_user_id: fixedUuid("a01"), patient_id: fixedUuid("e0e"), appointment_id: null, source: "staff", created_by: fixedUuid("a01"), created_at: clinicDay(0, 9), updated_at: now },
    { id: fixedUuid("200000000006"), clinic_id: clinicId, title: "Archive 2024 recall reminder batch", notes: "Annual housekeeping.", due_at: clinicDay(-30, 12), status: "cancelled", assignee_user_id: fixedUuid("a02"), patient_id: null, appointment_id: null, source: "staff", created_by: fixedUuid("a02"), created_at: clinicDay(-45, 9), updated_at: now },
  ];

  // Knowledge base ──────────────────────────────────────────────────────────
  T.kb_articles = [
    { id: fixedUuid("300000000001"), clinic_id: clinicId, title: "Office hours and holidays", category: "general", body: "We are open Monday through Friday. Monday–Thursday 9:00 AM–5:00 PM, Friday 9:00 AM–4:00 PM. Closed weekends. Holiday closures are posted two weeks in advance: New Year's Day, Independence Day, Thanksgiving and the day after, and Christmas Eve through New Year's weekend.", status: "published", tags: ["hours", "holidays"], created_by: fixedUuid("a01"), created_at: clinicDay(-80, 9), updated_at: clinicDay(-10, 9), published_at: clinicDay(-80, 10) },
    { id: fixedUuid("300000000002"), clinic_id: clinicId, title: "Insurance plans we accept", category: "billing", body: "In-network with Delta Dental PPO, Cigna PPO, MetLife PPO, Aetna PPO, and Guardian. We file claims on your behalf. Out-of-network patients receive itemized receipts for reimbursement. Copays are due at time of service. We do not accept HMO plans or Medicaid.", status: "published", tags: ["insurance", "billing"], created_by: fixedUuid("a02"), created_at: clinicDay(-75, 9), updated_at: now, published_at: clinicDay(-75, 10) },
    { id: fixedUuid("300000000003"), clinic_id: clinicId, title: "Parking and directions", category: "general", body: "Free covered parking in the Riverbend Garage — take the elevator to level 2 for direct access to Suite 210. Street parking on Riverbend Ave is metered (2-hour max). We are two blocks from the Downtown Transit Center, served by routes 7 and 12.", status: "published", tags: ["parking", "directions"], created_by: fixedUuid("a01"), created_at: clinicDay(-70, 9), updated_at: now, published_at: clinicDay(-70, 10) },
    { id: fixedUuid("300000000004"), clinic_id: clinicId, title: "New patient onboarding", category: "patients", body: "New patients complete a health history and consent packet — allow 15 minutes before the exam; forms are also texted at booking. Bring photo ID, insurance card, and a list of current medications. First visit includes digital X-rays, gum measurements, and a treatment plan review. Most insurance plans cover 100% of preventive visits twice per year.", status: "published", tags: ["new patients", "forms"], created_by: fixedUuid("a03"), created_at: clinicDay(-60, 9), updated_at: now, published_at: clinicDay(-60, 10) },
    { id: fixedUuid("300000000005"), clinic_id: clinicId, title: "Dental emergency protocol", category: "clinical", body: "Same-day emergency slots are held each morning at 8:30 and 1:30. Severe pain, swelling, trauma, or a knocked-out tooth is seen same day — call as early as possible. After hours, the answering service pages the on-call dentist; page response is under 30 minutes. Knocked-out teeth: keep the tooth moist in milk, do not scrub the root.", status: "published", tags: ["emergency"], created_by: fixedUuid("a01"), created_at: clinicDay(-55, 9), updated_at: now, published_at: clinicDay(-55, 10) },
    { id: fixedUuid("300000000006"), clinic_id: clinicId, title: "Payment plans and financing (draft)", category: "billing", body: "Draft — confirm current terms with the billing vendor before publishing. Interest-free payment plans over 3 months for treatment over $500. Third-party financing available through Sunbit and CareCredit. Ask the front desk for an application.", status: "draft", tags: ["financing"], created_by: fixedUuid("a02"), created_at: clinicDay(-6, 14), updated_at: clinicDay(-2, 11), published_at: null },
  ];

  // Communication ───────────────────────────────────────────────────────────
  T.message_templates = [
    { id: fixedUuid("400000000001"), clinic_id: clinicId, template_key: "appointment_confirmation", channel: "email", subject: "Appointment confirmed — {{clinic_name}}", body: "Hi {{patient_name}},\n\nYour appointment at {{clinic_name}} is confirmed.\n\n  When:   {{starts_at}}\n  With:   {{provider_name}}\n  Where:  {{location_name}}\n\nIf you need to reschedule or cancel, reply to this message or call us.\n\n— {{clinic_name}}", enabled: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("400000000002"), clinic_id: clinicId, template_key: "appointment_confirmation", channel: "sms", subject: null, body: "{{clinic_name}}: Appointment confirmed for {{starts_at}} with {{provider_name}}. Reply or call to change it.", enabled: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("400000000003"), clinic_id: clinicId, template_key: "reminder_24h", channel: "email", subject: "Reminder: your appointment tomorrow — {{clinic_name}}", body: "Hi {{patient_name}},\n\nThis is a reminder of your appointment at {{clinic_name}}:\n\n  When:   {{starts_at}}\n  With:   {{provider_name}}\n  Where:  {{location_name}}\n\nSee you then — call us if anything has changed.\n\n— {{clinic_name}}", enabled: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("400000000004"), clinic_id: clinicId, template_key: "reminder_24h", channel: "sms", subject: null, body: "Reminder: {{clinic_name}} appt {{starts_at}} with {{provider_name}}. Call us if plans change.", enabled: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("400000000005"), clinic_id: clinicId, template_key: "reminder_48h", channel: "sms", subject: null, body: "{{clinic_name}}: Heads up — appointment {{starts_at}} with {{provider_name}}. Reply or call to reschedule.", enabled: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("400000000006"), clinic_id: clinicId, template_key: "cancellation", channel: "email", subject: "Appointment cancelled — {{clinic_name}}", body: "Hi {{patient_name}},\n\nYour appointment at {{clinic_name}} on {{starts_at}} has been cancelled.\n\nIf this wasn't expected, call us and we'll get you rebooked.\n\n— {{clinic_name}}", enabled: true, created_at: clinicDay(-90, 9), updated_at: now },
    { id: fixedUuid("400000000007"), clinic_id: clinicId, template_key: "missed_call", channel: "sms", subject: null, body: "{{clinic_name}}: Sorry we missed your call. Reply here or call us back at {{clinic_phone}} and we'll help right away.", enabled: true, created_at: clinicDay(-90, 9), updated_at: now },
  ];

  const mkMsg = (opts: { day: number; hour: number; min: number; channel: string; key: string; to: string; patient?: string; appt?: string; subject?: string | null; body: string; status: string; provider?: string; error?: string }) => {
    const created = clinicDay(opts.day, opts.hour, opts.min);
    T.messages.push({
      id: uuid(), clinic_id: clinicId, channel: opts.channel, template_key: opts.key,
      to_address: opts.to, patient_id: opts.patient ?? null, appointment_id: opts.appt ?? null,
      subject: opts.subject ?? null, body: opts.body,
      status: opts.status, provider: opts.provider ?? "mock",
      provider_ref: opts.status === "sent" ? `mock-${uuid().slice(0, 8)}` : null,
      error: opts.error ?? null, job_id: null,
      created_at: created, sent_at: opts.status === "sent" ? created : null,
    });
  };

  T.messages = [];
  mkMsg({ day: -10, hour: 9, min: 15, channel: "email", key: "appointment_confirmation", to: "ava.morgan@example.com", patient: fixedUuid("e01"), subject: "Appointment confirmed — Riverbend Family Dental (Demo)", body: "Hi Ava,\n\nYour cleaning at Riverbend Family Dental (Demo) is confirmed.\n\n  When:   Thursday, 9:30 AM\n  With:   Dr. Alison Reyes\n  Where:  Riverbend Family Dental — Main Street\n\n— Riverbend Family Dental (Demo)", status: "sent" });
  mkMsg({ day: -10, hour: 9, min: 15, channel: "sms", key: "appointment_confirmation", to: "+1 (434) 555-0121", patient: fixedUuid("e01"), body: "Riverbend Family Dental (Demo): Appointment confirmed for Thursday 9:30 AM with Dr. Alison Reyes. Reply or call to change it.", status: "sent" });
  mkMsg({ day: -8, hour: 8, min: 50, channel: "sms", key: "appointment_confirmation", to: "+1 (434) 555-0147", patient: fixedUuid("e03"), body: "Riverbend Family Dental (Demo): Appointment rescheduled. New time: next Thursday 9:00 AM with Dr. James Okafor.", status: "sent" });
  mkMsg({ day: -6, hour: 17, min: 6, channel: "sms", key: "missed_call", to: "+1 (434) 555-0299", body: "Riverbend Family Dental (Demo): Sorry we missed your call. Reply here or call us back at +1 (540) 555-0142 and we'll help right away.", status: "sent" });
  mkMsg({ day: -5, hour: 10, min: 25, channel: "sms", key: "appointment_confirmation", to: "+1 (434) 555-0228", patient: fixedUuid("e0b"), body: "Riverbend Family Dental (Demo): Emergency visit booked for tomorrow 10:30 AM with Dr. Alison Reyes.", status: "sent" });
  mkMsg({ day: -4, hour: 13, min: 10, channel: "email", key: "reminder_24h", to: "olivia.washington@example.com", patient: fixedUuid("e05"), subject: "Reminder: your appointment tomorrow — Riverbend Family Dental (Demo)", body: "Hi Olivia,\n\nThis is a reminder of your appointment at Riverbend Family Dental (Demo):\n\n  When:   Tomorrow, 10:00 AM\n  With:   Dr. Alison Reyes\n  Where:  Riverbend Family Dental — Main Street\n\nSee you then.\n\n— Riverbend Family Dental (Demo)", status: "sent" });
  mkMsg({ day: -2, hour: 16, min: 45, channel: "email", key: "appointment_confirmation", to: "amelia.carter@example.com", patient: fixedUuid("e0d"), subject: "Appointment confirmed — Riverbend Family Dental (Demo)", body: "Hi Amanda,\n\nAmelia's new-patient exam is confirmed.\n\n  When:   Next Tuesday, 3:30 PM\n  With:   Dr. James Okafor\n  Where:  Riverbend Family Dental — Main Street\n\n— Riverbend Family Dental (Demo)", status: "failed", error: "Resend HTTP 422: recipient domain rejected (demo failure for label honesty)" });
  mkMsg({ day: -2, hour: 16, min: 46, channel: "sms", key: "appointment_confirmation", to: "+1 (434) 555-0241", patient: fixedUuid("e0d"), body: "Riverbend Family Dental (Demo): New patient exam confirmed for next Tuesday 3:30 PM with Dr. James Okafor.", status: "sent" });
  mkMsg({ day: -1, hour: 15, min: 2, channel: "email", key: "reminder_24h", to: "liam.brooks@example.com", patient: fixedUuid("e02"), subject: "Reminder: your appointment tomorrow — Riverbend Family Dental (Demo)", body: "Hi Liam,\n\nThis is a reminder of your filling appointment tomorrow at 10:00 AM with Dr. Alison Reyes.\n\n— Riverbend Family Dental (Demo)", status: "sent" });

  // Jobs: mostly drained, one dead (matches the failed message), two pending.
  T.jobs = [
    { id: fixedUuid("500000000001"), clinic_id: clinicId, kind: "send_email", payload: { message_id: "seeded" }, run_at: clinicDay(-10, 9), status: "done", attempts: 1, max_attempts: 5, last_error: null, dedupe_key: null, created_at: clinicDay(-10, 9), updated_at: clinicDay(-10, 9) },
    { id: fixedUuid("500000000002"), clinic_id: clinicId, kind: "send_sms", payload: { message_id: "seeded" }, run_at: clinicDay(-5, 10), status: "done", attempts: 1, max_attempts: 5, last_error: null, dedupe_key: null, created_at: clinicDay(-5, 10), updated_at: clinicDay(-5, 10) },
    { id: fixedUuid("500000000003"), clinic_id: clinicId, kind: "send_email", payload: { message_id: "seeded", to: "amelia.carter@example.com" }, run_at: clinicDay(-2, 16), status: "dead", attempts: 5, max_attempts: 5, last_error: "Resend HTTP 422: recipient domain rejected (demo failure for label honesty)", dedupe_key: null, created_at: clinicDay(-2, 16), updated_at: clinicDay(-2, 15) },
    { id: fixedUuid("500000000004"), clinic_id: clinicId, kind: "reminder_24h", payload: { appointment_id: "seeded" }, run_at: clinicDay(1, 9), status: "pending", attempts: 0, max_attempts: 5, last_error: null, dedupe_key: "reminder_24h:seeded-upcoming", created_at: now, updated_at: now },
    { id: fixedUuid("500000000005"), clinic_id: clinicId, kind: "reminder_48h", payload: { appointment_id: "seeded" }, run_at: clinicDay(2, 9), status: "pending", attempts: 0, max_attempts: 5, last_error: null, dedupe_key: "reminder_48h:seeded-upcoming", created_at: now, updated_at: now },
  ];

  T.webhook_events = [];

  return {
    version: STORE_VERSION,
    seededAt: now,
    tables: T,
    credentials,
  };
}

// ── public access ──────────────────────────────────────────────────────────

function ensureStore(): StoreShape {
  if (!g.__knightDemoStore) {
    g.__knightDemoStore = loadPersisted() ?? seed();
  }
  return g.__knightDemoStore;
}

export function demoTables(): Record<string, Row[]> {
  return ensureStore().tables;
}

export function demoCredentials(): Record<string, string> {
  return ensureStore().credentials;
}

export function demoTable(name: string): Row[] {
  const tables = demoTables();
  if (!tables[name]) tables[name] = [];
  return tables[name];
}

/** Called by mutation paths to schedule the JSON snapshot. */
export function demoMarkDirty(): void {
  persistSnapshot(ensureStore());
}

export function demoNextId(_prefix = "d"): string {
  // Full UUID so any z.string().uuid() validation on entity ids passes in demo mode.
  return crypto.randomUUID();
}

export function demoNowIso(): string {
  return isoNow();
}

export { clinicDay as demoClinicDay };

// Column defaults that Postgres would normally apply (subset used by the app).
export const TABLE_DEFAULTS: Record<string, Row> = {
  clinics: { status: "setup", settings: {}, onboarding_state: {}, timezone: "America/New_York" },
  users: { full_name: "", status: "active", mfa_enabled: false },
  memberships: { status: "active", permissions: {}, role: "viewer" },
  invitations: { accepted_at: null },
  audit_events: { metadata: {} },
  locations: { active: true, address: "", phone: "", timezone: null, hours: null },
  providers: { active: true, title: "", specialty: "", email: "", phone: "", npi: "", color: "" },
  provider_schedules: { kind: "working", location_id: null },
  schedule_exceptions: { kind: "blocked", reason: "", start_time: null, end_time: null },
  appointment_types: { duration_min: 30, buffer_before_min: 0, buffer_after_min: 0, lead_time_hours: 0, horizon_days: 90, new_patient_allowed: true, requires_confirmation: false, cancel_cutoff_hours: 24, active: true },
  patients: { status: "active", contact_pref: "phone", sms_consent: true, source: "staff", email: "", verified_at: null, notes: "" },
  appointments: { status: "confirmed", source: "staff", reason: "", cancel_reason: "", cancelled_at: null, confirmed_at: null, created_by: null },
  appointment_events: { actor_type: "staff", actor_user_id: null, from_status: null, reason: "" },
  jobs: { status: "pending", payload: {}, attempts: 0, max_attempts: 5, last_error: null, dedupe_key: null },
  messages: { status: "queued", provider: "mock", subject: null, patient_id: null, appointment_id: null, provider_ref: null, error: null, job_id: null, sent_at: null },
  message_templates: { enabled: true, subject: null },
  ai_configs: { status: "draft", version: 1, agent_name: "Knight Receptionist", greeting: "", voice_provider: "mock", voice_id: "mock-voice-neutral", voice_settings: {}, rules: {}, retell_agent_id: null, retell_llm_id: null, published_at: null, published_by: null, created_by: null },
  integration_settings: { config: {}, active: false },
  call_logs: { direction: "inbound", status: "queued", from_number: "", to_number: "", started_at: null, ended_at: null, duration_sec: null, recording_url: null, summary: {}, outcome: "", patient_id: null, appointment_id: null, source: "mock", raw: {} },
  call_events: { payload: {} },
  webhook_events: { status: "processed", payload: {}, event_type: "", external_id: "", clinic_id: null },
  followup_tasks: { status: "open", notes: "", source: "staff", assignee_user_id: null, patient_id: null, appointment_id: null, created_by: null, due_at: null },
  kb_articles: { category: "general", status: "draft", tags: [], created_by: null, published_at: null },
};
