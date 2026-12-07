import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { env } from "@/server/env";

/** The database name in a Postgres URL, or "" when the URL has none or cannot be parsed. */
export function databaseName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""));
  } catch {
    return "";
  }
}

/**
 * Throws unless the database the app is pointed at is a disposable one: the
 * name starts with "dam_" and is not "dam", the main dev database. Returns the name.
 */
export function assertDisposableDatabase(url: string = env().databaseUrl()): string {
  const name = databaseName(url);
  if (!name.startsWith("dam_") || name === "dam") {
    throw new Error(
      `Refusing to empty database "${name || "(none)"}": only a database whose name starts with "dam_" (not "dam", the main dev database) may be emptied. ` +
        "Point TEST_DATABASE_URL (tests) or DATABASE_URL (demo seed) at a disposable one, for example dam_test.",
    );
  }
  return name;
}

/** Truncate every app table (not pg-boss). For integration tests on a disposable database; refuses any other. */
export async function truncateAll(): Promise<void> {
  assertDisposableDatabase();
  const rows = await db().execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public' and tablename not like '__drizzle%'`,
  );
  const names = rows.rows.map((r) => `"public"."${r.tablename}"`);
  if (names.length) await db().execute(sql.raw(`truncate ${names.join(", ")} restart identity cascade`));
}
