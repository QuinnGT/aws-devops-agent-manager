import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvForTests } from "@/server/env";
import { AuthError, getCurrentUser, requireUser } from "./dal";

// The Next.js request APIs and the database are replaced; only the bypass decision runs.
const request = vi.hoisted(() => ({ headers: {} as Record<string, string> }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(request.headers) }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/db/client", () => ({ db: vi.fn() }));
vi.mock("./better-auth", () => ({ auth: () => null }));

function bypassOn() {
  const vars: Record<string, string> = { AUTH_DEV_BYPASS: "true", DAM_ALLOWED_ORIGINS: "http://127.0.0.1:3000,https://dam.example.com" };
  resetEnvForTests(vars as NodeJS.ProcessEnv);
}

afterEach(() => {
  request.headers = {};
  resetEnvForTests();
});

describe("getCurrentUser with the dev sign-in bypass", () => {
  it("signs in the dev user when the Host is loopback or an allowed origin", async () => {
    bypassOn();
    for (const host of ["127.0.0.1:3000", "localhost:3921", "[::1]:3000", "dam.example.com"]) {
      request.headers = { host };
      expect(await getCurrentUser(), host).toMatchObject({ email: "local@localhost", devBypass: true });
    }
  });

  it("signs in nobody when the Host is another name, as in DNS rebinding", async () => {
    bypassOn();
    request.headers = { host: "evil.example:3000" };
    expect(await getCurrentUser()).toBeNull();
    await expect(requireUser()).rejects.toBeInstanceOf(AuthError);
  });

  it("does not trust x-forwarded-host over Host", async () => {
    bypassOn();
    request.headers = { host: "evil.example:3000", "x-forwarded-host": "127.0.0.1:3000" };
    expect(await getCurrentUser()).toBeNull();
  });

  it("signs in nobody when the Host header is missing", async () => {
    bypassOn();
    expect(await getCurrentUser()).toBeNull();
  });
});
