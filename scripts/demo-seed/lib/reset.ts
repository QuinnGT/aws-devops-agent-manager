import { rm } from "node:fs/promises";
import { HistoryRepo } from "@/server/git/history-repo";
import { boss } from "@/server/jobs/boss";
import { assertDisposableDatabase, truncateAll } from "../../../test/helpers/db";

/**
 * Resetting for the demo seeds. A seed empties only the database DATABASE_URL
 * names, and only after checking it is a disposable one (assertDisposableDatabase
 * in test/helpers/db.ts, which the integration tests use too).
 */

/** Empty every app table and every pg-boss job of the database DATABASE_URL names (after the name check). */
export async function resetDatabase(): Promise<string> {
  const name = assertDisposableDatabase();
  await truncateAll();
  // Jobs a previous run left in pg-boss would otherwise run in the next worker.
  await (await boss()).deleteAllJobs();
  return name;
}

/** Remove the working copy of one history repository under DAM_DATA_DIR/history, and nothing else. */
export async function resetHistoryDir(repoName: string): Promise<string> {
  const dir = HistoryRepo.workingDirFor({ name: repoName });
  await rm(dir, { recursive: true, force: true });
  return dir;
}
