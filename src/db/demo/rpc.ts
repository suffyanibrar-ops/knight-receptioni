/**
 * Demo RPCs — in-memory ports of the authoritative SQL booking functions
 * (supabase/migrations/0003_booking_functions.sql) for demo mode.
 *
 * Same validation order and error codes as the SQL functions: entity lookup →
 * provider/location link → schedule/break/exception checks → buffered overlap
 * re-check → insert + event row. The Postgres exclusion constraint is the
 * production backstop; here the overlap check is the only guard (single process).
 */

import { demoMarkDirty, demoNowIso, demoTable, type Row } from "./store";

const ACTIVE_STATUSES = ["requested", "pending", "confirmed", "checked_in"];

function fail(code: string): never {
  throw new Error(code);
}

function localDateParts(iso: string, timezone: string): { y: number; mo: number; d: number; dow: number; hhmm: string } {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
    weekday: "short",
  });
  const parts = dtf.formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekdays: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    y: parseInt(get("year"), 10),
    mo: parseInt(get("month"), 10),
    d: parseInt(get("day"), 10),
    dow: weekdays[get("weekday")] ?? 0,
    hhmm: `${get("hour") === "24" ? "00" : get("hour")}:${get("minute")}`,
  };
}

function toUtc(dateStr: string, timezone: string, hhmm: string): number {
  // Construct the UTC instant of `dateStr` (YYYY-MM-DD) + hhmm in the clinic timezone.
  const [y, mo, d] = dateStr.split("-").map((v) => parseInt(v, 10));
  const [h, mi] = hhmm.split(":").map((v) => parseInt(v, 10));
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const offsetOf = (ms: number): number => {
    const dtf = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longOffset" });
    const name = dtf.formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value ?? "GMT+00:00";
    const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
    if (!m) return 0;
    const sign = m[1] === "-" ? -1 : 1;
    return sign * (parseInt(m[2], 10) * 60 + (m[3] ? parseInt(m[3], 10) : 0));
  };
  let guess = naive - offsetOf(naive) * 60_000;
  guess = naive - offsetOf(guess) * 60_000;
  return guess;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function bufferedRange(row: Row, types: Map<string, Row>): { start: number; end: number } {
  const type = types.get(String(row.appointment_type_id));
  const before = Number(type?.buffer_before_min ?? 0);
  const after = Number(type?.buffer_after_min ?? 0);
  const start = new Date(String(row.starts_at)).getTime() - before * 60_000;
  const end = new Date(String(row.ends_at)).getTime() + after * 60_000;
  return { start, end };
}

export async function demoRpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  switch (fn) {
    case "book_appointment":
      return demoBookAppointment(args) as T;
    case "reschedule_appointment":
      return demoRescheduleAppointment(args) as T;
    default:
      throw new Error(`RPC "${fn}" is not implemented in demo mode.`);
  }
}

function demoBookAppointment(args: Record<string, unknown>): unknown {
  const clinicId = String(args.p_clinic_id);
  const providerId = String(args.p_provider_id);
  const locationId = String(args.p_location_id);
  const typeId = String(args.p_appointment_type_id);
  const patientId = String(args.p_patient_id);
  const startsAt = String(args.p_starts_at);
  const source = String(args.p_source ?? "staff");
  const createdBy = args.p_created_by ? String(args.p_created_by) : null;
  const reason = String(args.p_reason ?? "");

  const clinic = demoTable("clinics").find((c) => c.id === clinicId);
  if (!clinic) fail("CLINIC_NOT_FOUND");
  const timezone = String(clinic!.timezone ?? "America/New_York");

  const type = demoTable("appointment_types").find(
    (t) => t.id === typeId && t.clinic_id === clinicId && t.active === true,
  );
  if (!type) fail("TYPE_NOT_FOUND");

  const provider = demoTable("providers").find(
    (p) => p.id === providerId && p.clinic_id === clinicId && p.active === true,
  );
  if (!provider) fail("PROVIDER_NOT_FOUND");

  const location = demoTable("locations").find(
    (l) => l.id === locationId && l.clinic_id === clinicId && l.active === true,
  );
  if (!location) fail("LOCATION_NOT_FOUND");

  const patient = demoTable("patients").find((p) => p.id === patientId && p.clinic_id === clinicId);
  if (!patient) fail("PATIENT_NOT_FOUND");

  const linked = demoTable("provider_locations").some(
    (pl) => pl.provider_id === providerId && pl.location_id === locationId,
  );
  if (!linked) fail("PROVIDER_NOT_AT_LOCATION");

  const startMs = new Date(startsAt).getTime();
  const endMs = startMs + Number(type!.duration_min) * 60_000;
  const day = localDateParts(startsAt, timezone);
  const dateStr = `${day.y}-${String(day.mo).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`;

  // Lead time / horizon.
  const now = Date.now();
  if (startMs < now + Number(type!.lead_time_hours) * 3_600_000) fail("TOO_SOON");
  if (startMs > now + Number(type!.horizon_days) * 86_400_000) fail("TOO_FAR");

  // Working hours for that weekday.
  const working = demoTable("provider_schedules").some(
    (s) => s.provider_id === providerId && Number(s.weekday) === day.dow && s.kind === "working"
      && String(s.start_time) <= day.hhmm
      && String(s.end_time) >= minutesToHHMM(day.hhmm, Number(type!.duration_min)),
  );
  if (!working) fail("OUTSIDE_SCHEDULE");

  // Breaks.
  const inBreak = demoTable("provider_schedules").some((s) => {
    if (s.provider_id !== providerId || Number(s.weekday) !== day.dow || s.kind !== "break") return false;
    const bStart = toUtc(dateStr, timezone, String(s.start_time));
    const bEnd = toUtc(dateStr, timezone, String(s.end_time));
    return overlaps(startMs, endMs, bStart, bEnd);
  });
  if (inBreak) fail("IN_BREAK");

  // Exceptions (full-day or ranged).
  const blocked = demoTable("schedule_exceptions").some((e) => {
    if (e.provider_id !== providerId || String(e.date) !== dateStr) return false;
    if (e.start_time === null || e.end_time === null) return true;
    const eStart = toUtc(dateStr, timezone, String(e.start_time));
    const eEnd = toUtc(dateStr, timezone, String(e.end_time));
    return overlaps(startMs, endMs, eStart, eEnd);
  });
  if (blocked) fail("BLOCKED");

  // Buffered overlap re-check against active appointments.
  const types = new Map(demoTable("appointment_types").map((t) => [String(t.id), t]));
  const conflict = demoTable("appointments").some((a) => {
    if (a.provider_id !== providerId || !ACTIVE_STATUSES.includes(String(a.status))) return false;
    const other = bufferedRange(a, types);
    const mine = {
      start: startMs - Number(type!.buffer_before_min) * 60_000,
      end: endMs + Number(type!.buffer_after_min) * 60_000,
    };
    return overlaps(mine.start, mine.end, other.start, other.end);
  });
  if (conflict) fail("SLOT_TAKEN");

  const status = type!.requires_confirmation === true ? "pending" : "confirmed";
  const id = crypto.randomUUID();
  demoTable("appointments").push({
    id, clinic_id: clinicId, patient_id: patientId, provider_id: providerId,
    location_id: locationId, appointment_type_id: typeId,
    starts_at: startsAt, ends_at: new Date(endMs).toISOString(),
    status, source, reason,
    cancel_reason: "", cancelled_at: null,
    confirmed_at: status === "confirmed" ? demoNowIso() : null,
    created_by: createdBy,
    created_at: demoNowIso(), updated_at: demoNowIso(),
  });
  demoTable("appointment_events").push({
    id: crypto.randomUUID(), clinic_id: clinicId, appointment_id: id,
    from_status: null, to_status: status,
    actor_type: ["ai", "phone"].includes(source) ? "ai" : "staff",
    actor_user_id: createdBy, reason: "", created_at: demoNowIso(),
  });
  demoMarkDirty();

  return { appointment_id: id, status, starts_at: startsAt, ends_at: new Date(endMs).toISOString() };
}

function minutesToHHMM(base: string, addMinutes: number): string {
  const [h, m] = base.split(":").map((v) => parseInt(v, 10));
  const total = h * 60 + m + addMinutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function demoRescheduleAppointment(args: Record<string, unknown>): unknown {
  const clinicId = String(args.p_clinic_id);
  const appointmentId = String(args.p_appointment_id);
  const newStartsAt = String(args.p_new_starts_at);

  const appt = demoTable("appointments").find(
    (a) => a.id === appointmentId && a.clinic_id === clinicId,
  );
  if (!appt) fail("APPOINTMENT_NOT_FOUND");
  if (!["requested", "pending", "confirmed"].includes(String(appt!.status))) fail("INVALID_STATUS");

  const clinic = demoTable("clinics").find((c) => c.id === clinicId);
  const type = demoTable("appointment_types").find((t) => t.id === appt!.appointment_type_id);
  const timezone = String(clinic?.timezone ?? "America/New_York");

  const startMs = new Date(newStartsAt).getTime();
  const endMs = startMs + Number(type?.duration_min ?? 30) * 60_000;
  const day = localDateParts(newStartsAt, timezone);
  const dateStr = `${day.y}-${String(day.mo).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`;

  const now = Date.now();
  if (startMs < now + Number(type?.lead_time_hours ?? 0) * 3_600_000) fail("TOO_SOON");
  if (startMs > now + Number(type?.horizon_days ?? 90) * 86_400_000) fail("TOO_FAR");

  const providerId = String(appt!.provider_id);
  const working = demoTable("provider_schedules").some(
    (s) => s.provider_id === providerId && Number(s.weekday) === day.dow && s.kind === "working"
      && String(s.start_time) <= day.hhmm
      && String(s.end_time) >= minutesToHHMM(day.hhmm, Number(type?.duration_min ?? 30)),
  );
  if (!working) fail("OUTSIDE_SCHEDULE");

  const inBreak = demoTable("provider_schedules").some((s) => {
    if (s.provider_id !== providerId || Number(s.weekday) !== day.dow || s.kind !== "break") return false;
    return overlaps(startMs, endMs, toUtc(dateStr, timezone, String(s.start_time)), toUtc(dateStr, timezone, String(s.end_time)));
  });
  if (inBreak) fail("IN_BREAK");

  const blocked = demoTable("schedule_exceptions").some((e) => {
    if (e.provider_id !== providerId || String(e.date) !== dateStr) return false;
    if (e.start_time === null || e.end_time === null) return true;
    return overlaps(startMs, endMs, toUtc(dateStr, timezone, String(e.start_time)), toUtc(dateStr, timezone, String(e.end_time)));
  });
  if (blocked) fail("BLOCKED");

  const types = new Map(demoTable("appointment_types").map((t) => [String(t.id), t]));
  const conflict = demoTable("appointments").some((a) => {
    if (a.id === appointmentId || a.provider_id !== providerId) return false;
    if (!ACTIVE_STATUSES.includes(String(a.status))) return false;
    const other = bufferedRange(a, types);
    const mine = {
      start: startMs - Number(type?.buffer_before_min ?? 0) * 60_000,
      end: endMs + Number(type?.buffer_after_min ?? 0) * 60_000,
    };
    return overlaps(mine.start, mine.end, other.start, other.end);
  });
  if (conflict) fail("SLOT_TAKEN");

  appt!.starts_at = newStartsAt;
  appt!.ends_at = new Date(endMs).toISOString();
  appt!.updated_at = demoNowIso();
  demoTable("appointment_events").push({
    id: crypto.randomUUID(), clinic_id: clinicId, appointment_id: appointmentId,
    from_status: String(appt!.status), to_status: String(appt!.status),
    actor_type: String(args.p_actor_type ?? "staff") === "ai" ? "ai" : "staff",
    actor_user_id: args.p_actor_user_id ? String(args.p_actor_user_id) : null,
    reason: String(args.p_reason ?? ""), created_at: demoNowIso(),
  });
  demoMarkDirty();

  return { starts_at: newStartsAt, ends_at: new Date(endMs).toISOString() };
}
