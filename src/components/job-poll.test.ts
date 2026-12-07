import { describe, expect, it } from "vitest";
import { readJobResponse, UNREADABLE_JOB } from "./job-poll";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("readJobResponse", () => {
  it("returns the status of a readable job", async () => {
    const body = { status: "running", progress: 0.4, message: null, error: null, result: null };
    expect(await readJobResponse(json(body))).toEqual(body);
  });

  it("stops with a failed status when the route refuses", async () => {
    for (const status of [401, 403, 404]) {
      expect(await readJobResponse(json({ error: "Not found" }, status))).toBe(UNREADABLE_JOB);
    }
    expect(UNREADABLE_JOB.status).toBe("failed");
    expect(UNREADABLE_JOB.error).toBe("The job can't be read. Reload the page or sign in again.");
  });

  it("asks again after no answer, a server error or a body that isn't a status", async () => {
    expect(await readJobResponse(null)).toBeNull();
    expect(await readJobResponse(json({ error: "boom" }, 500))).toBeNull();
    expect(await readJobResponse(new Response("<html>Bad gateway</html>", { status: 200 }))).toBeNull();
    expect(await readJobResponse(json({ unrelated: true }))).toBeNull();
    expect(await readJobResponse(json(null))).toBeNull();
  });
});
