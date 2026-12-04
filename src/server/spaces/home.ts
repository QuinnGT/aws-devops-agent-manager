import type { ChangeSource, FeedItem } from "@/lib/assets/types";
import { countChangesBySource, countSettledUnknownSince, countUnknownByReason, type FeedFilters, listFeedItems } from "@/server/assets/feed";
import { openExistingHistoryRepo } from "@/server/assets/repo";
import { unknownReasonText } from "@/server/attribution/words";
import { type FailedRun, type JobStatusView, latestFailedRun, latestOpenRunId, loadJobStatus } from "@/server/jobs/status";
import { listExportJobs } from "@/server/journals/queries";
import { getAppPolicy } from "@/server/policy";
import { loadLatestRelease, type ReleaseSummary } from "@/server/releases";
import { SYNC_SPACE_QUEUE } from "@/server/sync/contract";
import { getSpaceOverview, type SpaceOverview } from "./overview";
import { getHistoryRepoForSpace, type HistoryRepoRow, type SpaceRow, toHistoryRepoConfig } from "./queries";

/**
 * Data for the Space Home page. Read-only. The page has already checked
 * `assets.read` and passes in the permissions it checked with the DAL; this
 * module makes no authorization decision of its own.
 */

/** Changes read for grouping; groups can hold many rows */
const HOME_FEED_READ = 200;

export interface SpaceHomeRequest {
  /** Filters from the page's query string */
  feed: Pick<FeedFilters, "sources" | "types" | "since" | "name">;
  /** The viewer has `spaces.manage` in this space */
  canManage: boolean;
  /** The viewer has `history.read` in this space */
  canReadHistory: boolean;
}

export interface SpaceHome {
  overview: SpaceOverview;
  repoRow: HistoryRepoRow | null;
  /** Saved changes not yet copied to a remote. Null when the page does not show them (see wantsUnpushedCount), or when they cannot be counted. */
  unpushed: number | null;
  feed: { items: FeedItem[]; hasMore: boolean };
  bySource: Record<ChangeSource, number>;
  /** Unknown changes inside the CloudTrail lookup period that were settled */
  unknownRecent: number;
  /** Why changes are Unknown, one sentence per reason that applies */
  unknownNotes: string[];
  lastExportAt: Date | null;
  /** A requested sync that is queued or running */
  syncJob: JobStatusView | null;
  /** The newest failure after the last connection check, only for a space that reads as connected */
  laterFailure: FailedRun | null;
  /** The newest release and its changes since; null without `history.read` or without a release */
  latestRelease: ReleaseSummary | null;
}

/**
 * Whether Home needs the unpushed count: only the "History is only on this
 * machine" callout reads it, and only an Admin sees that, for a repository
 * with push off. Counting runs git, so nothing else should trigger it.
 */
export function wantsUnpushedCount(canManage: boolean, repo: Pick<HistoryRepoRow, "pushEnabled"> | null): boolean {
  return canManage && repo !== null && !repo.pushEnabled;
}

async function countUnpushed(repoRow: HistoryRepoRow): Promise<number | null> {
  try {
    const repo = await openExistingHistoryRepo(toHistoryRepoConfig(repoRow));
    return repo ? await repo.unpushedCommitCount() : null;
  } catch {
    return null;
  }
}

async function loadRepo(space: SpaceRow, canManage: boolean): Promise<{ repoRow: HistoryRepoRow | null; unpushed: number | null }> {
  const repoRow = await getHistoryRepoForSpace(space);
  return { repoRow, unpushed: repoRow && wantsUnpushedCount(canManage, repoRow) ? await countUnpushed(repoRow) : null };
}

export async function loadSpaceHome(space: SpaceRow, req: SpaceHomeRequest): Promise<SpaceHome> {
  const spaceId = space.id;
  const policy = getAppPolicy().policy;
  const { retentionDays } = policy.attribution.lookupEvents;
  const retentionSince = new Date(Date.now() - retentionDays * 86_400_000);

  const [overview, repo, feed, bySource, unknownRecent, unknownWhy, exports, syncJob, laterFailure, latestRelease] = await Promise.all([
    getSpaceOverview(spaceId),
    loadRepo(space, req.canManage),
    listFeedItems(spaceId, { ...req.feed, limit: HOME_FEED_READ }),
    countChangesBySource(spaceId),
    countSettledUnknownSince(spaceId, retentionSince),
    countUnknownByReason(spaceId, retentionSince),
    listExportJobs(spaceId, 20),
    latestOpenRunId(spaceId, SYNC_SPACE_QUEUE).then((id) => loadJobStatus(id)),
    space.connectionStatus === "ok" ? latestFailedRun(spaceId, space.connectionCheckedAt) : Promise.resolve(null),
    req.canReadHistory ? loadLatestRelease(space) : Promise.resolve(null),
  ]);

  return {
    overview,
    ...repo,
    feed,
    bySource,
    unknownRecent,
    unknownNotes: unknownReasonText(unknownWhy, { retentionDays, deliveryDelaySeconds: policy.attribution.eventDeliveryDelaySeconds }),
    lastExportAt: exports.find((e) => e.status === "succeeded")?.createdAt ?? null,
    syncJob,
    laterFailure,
    latestRelease,
  };
}
