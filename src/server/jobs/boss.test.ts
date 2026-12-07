import { afterEach, describe, expect, it, vi } from "vitest";

const start = vi.fn<() => Promise<void>>();
vi.mock("pg-boss", () => ({ PgBoss: class { on() {} start = start; async stop() {} } }));
vi.mock("@/server/env", () => ({ env: () => ({ databaseUrl: () => "postgres://test" }) }));

import { boss, stopBoss } from "./boss";

afterEach(async () => {
  await stopBoss();
  start.mockReset();
});

describe("boss", () => {
  it("starts again after a failed start instead of caching the failure", async () => {
    start.mockRejectedValueOnce(new Error("database not ready")).mockResolvedValue();
    await expect(boss()).rejects.toThrow("database not ready");
    const second = await boss();
    expect(start).toHaveBeenCalledTimes(2);
    expect(await boss()).toBe(second);
    expect(start).toHaveBeenCalledTimes(2);
  });
});
