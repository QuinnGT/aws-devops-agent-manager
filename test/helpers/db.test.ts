import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvForTests } from "@/server/env";
import { assertDisposableDatabase, databaseName, truncateAll } from "./db";

// No database is opened: the client is replaced, so any query would show up in `execute`.
const execute = vi.hoisted(() => vi.fn(async () => ({ rows: [] })));
vi.mock("@/server/db/client", () => ({ db: () => ({ execute }) }));

const url = (name: string) => `postgres://dam:secret@127.0.0.1:55432/${name}`;
function envFor(name: string): NodeJS.ProcessEnv {
  const vars: Record<string, string> = { DATABASE_URL: url(name) };
  return vars as NodeJS.ProcessEnv;
}

afterEach(() => {
  execute.mockClear();
  resetEnvForTests();
});

describe("databaseName", () => {
  it("reads the database from the URL path, ignoring query parameters", () => {
    expect(databaseName(url("dam_test?sslmode=disable"))).toBe("dam_test");
    expect(databaseName("postgres://h/dam%5Ftest")).toBe("dam_test");
  });

  it("returns an empty name for a URL with no database or one that does not parse", () => {
    expect(databaseName("postgres://h:5432")).toBe("");
    expect(databaseName("not a url")).toBe("");
  });
});

describe("assertDisposableDatabase", () => {
  it("accepts the dam_ databases the repo uses", () => {
    for (const name of ["dam_test", "dam_ci", "dam_ci_demo", "dam_demo", "dam_wt_security"]) {
      expect(assertDisposableDatabase(url(name))).toBe(name);
    }
  });

  it("refuses dam, the main dev database, even with a query string", () => {
    expect(() => assertDisposableDatabase(url("dam"))).toThrow(/Refusing to empty database "dam"/);
    expect(() => assertDisposableDatabase(url("dam?sslmode=disable"))).toThrow(/"dam"/);
  });

  it("refuses other names, a missing name and an unparsable URL", () => {
    for (const bad of [url("postgres"), url("production"), url("damage"), url("DAM_test"), "postgres://h:5432", "not a url"]) {
      expect(() => assertDisposableDatabase(bad)).toThrow(/Refusing to empty database/);
    }
  });
});

describe("truncateAll", () => {
  it("refuses the main dev database before it sends any query", async () => {
    resetEnvForTests(envFor("dam"));
    await expect(truncateAll()).rejects.toThrow(/Refusing to empty database "dam"/);
    expect(execute).not.toHaveBeenCalled();
  });

  it("empties a dam_ database", async () => {
    resetEnvForTests(envFor("dam_test"));
    await truncateAll();
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
