import { mkdtempSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { simpleGit } from "simple-git";
import { afterAll, describe, expect, it } from "vitest";
import { resetEnvForTests } from "@/server/env";
import { GitWriteError, HistoryRepo, type HistoryRepoConfig } from "./history-repo";

describe("HistoryRepo.open", () => {
  // These run real git processes (init, clone, commit, push); under a loaded machine
  // they took over vitest's 5 s default, so they get a timeout that fits real git.
  const GIT_TIMEOUT_MS = 30_000;
  const root = mkdtempSync(path.join(tmpdir(), "dam-history-"));
  resetEnvForTests({ ...process.env, DAM_PROCESS: "worker", DAM_DATA_DIR: path.join(root, "data") });
  afterAll(() => resetEnvForTests());

  const who = { name: "t", email: "t@example.com" };
  const commitOpts = (message: string) => ({ message, author: who, committer: who, date: new Date("2026-11-11T00:00:00Z") });
  const localConfig = (id: string, name: string, extra: Partial<HistoryRepoConfig> = {}): HistoryRepoConfig => ({
    id,
    name,
    remoteUrl: null,
    deployKeyFile: null,
    defaultBranch: "main",
    pushEnabled: false,
    ...extra,
  });

  async function bareRemote(name: string): Promise<string> {
    const remote = path.join(root, `${name}.git`);
    await simpleGit().raw(["init", "--bare", "-q", remote]);
    return remote;
  }

  /** A bare remote whose default branch is `head`, with one commit on it and one more on each of `others`. */
  async function remoteWithBranches(name: string, head: string, others: string[] = []): Promise<string> {
    const remote = path.join(root, `${name}.git`);
    await simpleGit().raw(["-c", `init.defaultBranch=${head}`, "init", "--bare", "-q", remote]);
    const seed = path.join(root, `${name}-seed`);
    await simpleGit().raw(["init", "-q", "-b", head, seed]);
    const git = simpleGit(seed);
    const commit = async (branch: string) => {
      await writeFile(path.join(seed, `${branch}.txt`), `${branch}\n`);
      await git.raw(["add", "."]);
      await git.raw(["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", `seed ${branch}`]);
      await git.raw(["push", "-q", remote, branch]);
    };
    await commit(head);
    for (const branch of others) {
      await git.raw(["checkout", "-q", "-b", branch]);
      await commit(branch);
    }
    return remote;
  }

  const remoteHead = async (remote: string, ref: string) => (await simpleGit(remote).raw(["rev-parse", "--verify", "--quiet", ref]).catch(() => "")).trim();

  it("uses the configured branch when cloning an empty remote whose default is another name", async () => {
    const remote = path.join(root, "remote.git");
    await simpleGit().raw(["-c", "init.defaultBranch=master", "init", "--bare", remote]);

    const repo = await HistoryRepo.open({
      id: "r1",
      name: "empty-remote",
      remoteUrl: remote,
      deployKeyFile: null,
      defaultBranch: "main",
      pushEnabled: true,
    });
    const commit = await repo.writeAndCommit([{ path: "a.txt", content: "a\n" }], {
      message: "first",
      author: { name: "t", email: "t@example.com" },
      committer: { name: "t", email: "t@example.com" },
      date: new Date("2026-11-11T00:00:00Z"),
    });
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect((await simpleGit(repo.dir).raw(["symbolic-ref", "--short", "HEAD"])).trim()).toBe("main");

    expect(await repo.unpushedCommitCount()).toBe(1);

    expect(await repo.push()).toBe(true);
    expect((await simpleGit(remote).raw(["rev-parse", "refs/heads/main"])).trim()).toBe(commit);
    expect(await repo.unpushedCommitCount()).toBe(0);
  }, GIT_TIMEOUT_MS);

  it("commits and pushes on the configured branch when the remote's default branch has another name", async () => {
    const remote = await remoteWithBranches("master-remote", "master");
    const repo = await HistoryRepo.open(localConfig("r3", "master-remote", { remoteUrl: remote, pushEnabled: true }));
    expect((await simpleGit(repo.dir).raw(["symbolic-ref", "--short", "HEAD"])).trim()).toBe("main");
    expect(await repo.readFile("master.txt")).toBe("master\n");

    const commit = await repo.writeAndCommit([{ path: "a.txt", content: "a\n" }], commitOpts("first"));
    expect(await repo.push()).toBe(true);
    expect(await remoteHead(remote, "refs/heads/main")).toBe(commit);
    expect(await repo.unpushedCommitCount()).toBe(0);
  }, GIT_TIMEOUT_MS);

  it("starts from the remote's copy of the configured branch when it exists next to another default", async () => {
    const remote = await remoteWithBranches("two-branches", "master", ["main"]);
    // Re-point the bare remote's HEAD at master, the way a hosting service's default branch is set.
    await simpleGit(remote).raw(["symbolic-ref", "HEAD", "refs/heads/master"]);
    const repo = await HistoryRepo.open(localConfig("r6", "two-branches", { remoteUrl: remote, pushEnabled: true }));
    expect((await simpleGit(repo.dir).raw(["symbolic-ref", "--short", "HEAD"])).trim()).toBe("main");
    expect(await repo.head()).toBe(await remoteHead(remote, "refs/heads/main"));
    expect(await repo.readFile("main.txt")).toBe("main\n");
    expect(await repo.unpushedCommitCount()).toBe(0);
  }, GIT_TIMEOUT_MS);

  it("counts every commit as unpushed when the repository has no remote", async () => {
    const repo = await HistoryRepo.open({ id: "r2", name: "local-only", remoteUrl: null, deployKeyFile: null, defaultBranch: "main", pushEnabled: false });
    expect(await repo.unpushedCommitCount()).toBe(0);
    for (const n of [1, 2]) {
      await repo.writeAndCommit([{ path: `f${n}.txt`, content: `${n}\n` }], {
        message: `commit ${n}`,
        author: { name: "t", email: "t@example.com" },
        committer: { name: "t", email: "t@example.com" },
        date: new Date("2026-11-11T00:00:00Z"),
      });
    }
    expect(await repo.unpushedCommitCount()).toBe(2);
  }, GIT_TIMEOUT_MS);

  it("pushes to a remote added or changed after the working copy was created", async () => {
    const cfg = localConfig("r4", "late-remote");
    const first = await bareRemote("late-first");
    const second = await bareRemote("late-second");
    const third = await bareRemote("late-third");
    const local = await HistoryRepo.open(cfg);
    const c1 = await local.writeAndCommit([{ path: "a.txt", content: "a\n" }], commitOpts("first"));

    // The repository started with no remote; the URL and the push flag were set later.
    const added = await HistoryRepo.open({ ...cfg, remoteUrl: first, pushEnabled: true });
    expect(await added.push()).toBe(true);
    expect(await remoteHead(first, "refs/heads/main")).toBe(c1);

    // The URL was edited afterwards.
    const c2 = await added.writeAndCommit([{ path: "b.txt", content: "b\n" }], commitOpts("second"));
    const moved = await HistoryRepo.open({ ...cfg, remoteUrl: second, pushEnabled: true });
    expect(await moved.push()).toBe(true);
    expect(await remoteHead(second, "refs/heads/main")).toBe(c2);
    expect(await remoteHead(first, "refs/heads/main")).toBe(c1);

    // pushBranch follows the same URL.
    await simpleGit(moved.dir).raw(["branch", "side"]);
    const again = await HistoryRepo.open({ ...cfg, remoteUrl: third, pushEnabled: true });
    expect(await again.pushBranch("side")).toBe(true);
    expect(await remoteHead(third, "refs/heads/side")).toBe(c2);
  }, GIT_TIMEOUT_MS);

  it("does not fold the staged files of a failed commit into the next commit", async () => {
    const repo = await HistoryRepo.open(localConfig("r5", "failed-commit"));
    await repo.writeAndCommit([{ path: "base.txt", content: "base\n" }], commitOpts("base"));
    // A pre-commit hook that refuses (the app runs the user's own hooks). hooksPath keeps a global setting out of the test.
    const hooks = path.join(repo.dir, ".git", "hooks");
    await mkdir(hooks, { recursive: true });
    await simpleGit({ baseDir: repo.dir, unsafe: { allowUnsafeHooksPath: true } }).raw(["config", "core.hooksPath", hooks]);
    await writeFile(path.join(hooks, "pre-commit"), "#!/bin/sh\necho 'hook refused' >&2\nexit 1\n");
    await chmod(path.join(hooks, "pre-commit"), 0o755);

    await expect(repo.writeAndCommit([{ path: "one/a.txt", content: "a\n" }], commitOpts("first"))).rejects.toThrow();
    await rm(path.join(hooks, "pre-commit"));

    const second = await repo.writeAndCommit([{ path: "two/b.txt", content: "b\n" }], commitOpts("second"));
    expect((await simpleGit(repo.dir).raw(["show", "--name-only", "--format=", second!])).trim()).toBe("two/b.txt");
  }, GIT_TIMEOUT_MS);

  it("fails when a hook refuses the commit without printing an error", async () => {
    const repo = await HistoryRepo.open(localConfig("r8", "silent-hook"));
    const base = await repo.writeAndCommit([{ path: "base.txt", content: "base\n" }], commitOpts("base"));
    const hooks = path.join(repo.dir, ".git", "hooks");
    await mkdir(hooks, { recursive: true });
    await simpleGit({ baseDir: repo.dir, unsafe: { allowUnsafeHooksPath: true } }).raw(["config", "core.hooksPath", hooks]);
    await writeFile(path.join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n");
    await chmod(path.join(hooks, "pre-commit"), 0o755);

    await expect(repo.writeAndCommit([{ path: "one/a.txt", content: "a\n" }], commitOpts("refused"))).rejects.toThrow(GitWriteError);
    expect(await repo.head()).toBe(base);
  }, GIT_TIMEOUT_MS);

  it("reads file names with glob characters literally", async () => {
    const repo = await HistoryRepo.open(localConfig("r7", "glob-names"));
    await repo.writeAndCommit(
      [
        { path: "refs/a1.md", content: "1\n" },
        { path: "refs/a[1].md", content: "2\n" },
      ],
      commitOpts("both"),
    );
    await repo.writeAndCommit([{ path: "refs/a[1].md", content: null }], commitOpts("delete one"));
    expect((await simpleGit(repo.dir).raw(["ls-tree", "-r", "--name-only", "HEAD"])).trim()).toBe("refs/a1.md");
  }, GIT_TIMEOUT_MS);
});
