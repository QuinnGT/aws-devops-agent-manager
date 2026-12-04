import type { JobStatus } from "./job-progress";

/** The route refuses with these when the session has ended or the caller can't see the job; asking again can't change that. */
const REFUSED = [401, 403, 404];

/** What the progress UI shows when polling stops because the job can't be read. */
export const UNREADABLE_JOB: JobStatus = {
  status: "failed",
  progress: 0,
  message: null,
  error: "The job can't be read. Reload the page or sign in again.",
  result: null,
};

/**
 * Reads one /api/jobs response: the job's status, UNREADABLE_JOB when the
 * route refuses (the caller stops polling, as for any finished job), or null
 * to ask again (no answer, a server error, a body that isn't a job status).
 */
export async function readJobResponse(res: Response | null): Promise<JobStatus | null> {
  if (!res) return null;
  if (REFUSED.includes(res.status)) return UNREADABLE_JOB;
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as JobStatus | null;
  return typeof body?.status === "string" ? body : null;
}
