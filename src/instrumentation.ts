/**
 * No in-process polling worker in production. Job execution is driven by the
 * authenticated platform cron endpoint at /api/v1/jobs/run (see vercel.json).
 *
 * DEMO MODE ONLY: a small interval worker runs so confirmations, reminders and
 * missed-call recovery actually execute during interactive previews (there is no
 * external scheduler in a sandbox). This path is never active when Supabase
 * credentials are configured.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { isDemoMode } = await import("@/lib/demo");
    if (!isDemoMode()) return;
    const { startJobWorker } = await import("@/core/comm/worker");
    startJobWorker();
    console.log("[demo] job worker enabled for this demo runtime (production uses /api/v1/jobs/run)");
  } catch (err) {
    console.error("[demo] failed to start job worker", err);
  }
}
