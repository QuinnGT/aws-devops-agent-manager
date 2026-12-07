import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useTempDataDir } from "@/server/assets/test-support/history-fixture";
import { db } from "@/server/db/client";
import { agentSpaces, historyRepos } from "@/server/db/schema";
import { HistoryRepo } from "@/server/git/history-repo";
import { truncateAll } from "../../../test/helpers/db";
import { loadSpaceHome } from "./home";
import { getSpaceById, toHistoryRepoConfig } from "./queries";

/**
 * What Space Home loads, against the database and a local history repository
 * (no remote): the unpushed count is read only for a viewer who can manage
 * the space, on a repository with push off. Synthetic data only.
 */

const actor = { name: "alex@example.com", email: "alex@example.com" };
const noFilters = { feed: {}, canReadHistory: false };

let tmp: Awaited<ReturnType<typeof useTempDataDir>>;
let repoId: string;
let spaceId: string;

async function load(canManage: boolean) {
  const space = (await getSpaceById(spaceId))!;
  return loadSpaceHome(space, { ...noFilters, canManage });
}

beforeAll(async () => {
  await truncateAll();
  tmp = await useTempDataDir();
  const [repoRow] = await db().insert(historyRepos).values({ name: "home-space-history" }).returning();
  repoId = repoRow!.id;
  const repo = await HistoryRepo.open(toHistoryRepoConfig(repoRow!));
  await repo.writeAndCommit([{ path: "README.md", content: "history\n" }], { message: "Start", author: actor, committer: actor, date: new Date("2026-11-01T00:00:00.000Z") });
  const [space] = await db()
    .insert(agentSpaces)
    .values({ alias: "home-space", region: "us-west-2", accountId: "111122223333", agentSpaceId: "space-home", historyRepoId: repoId })
    .returning();
  spaceId = space!.id;
});

afterAll(async () => {
  await tmp.cleanup();
});

describe("loadSpaceHome unpushed count", () => {
  it("counts the saved changes for a viewer who can manage a repository with push off", async () => {
    const home = await load(true);
    expect(home.repoRow?.name).toBe("home-space-history");
    expect(home.unpushed).toBe(1);
  });

  it("does not count them for a viewer who cannot manage the space", async () => {
    expect((await load(false)).unpushed).toBeNull();
  });

  it("does not count them when push is on", async () => {
    await db().update(historyRepos).set({ pushEnabled: true }).where(eq(historyRepos.id, repoId));
    expect((await load(true)).unpushed).toBeNull();
  });
});
