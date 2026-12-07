import { describe, expect, it } from "vitest";
import { isTrustedHost } from "./host";

// What compose.yaml sets for DAM_PORT=3000.
const COMPOSE = ["http://127.0.0.1:3000", "http://localhost:3000"];

describe("isTrustedHost", () => {
  it("accepts the loopback names with and without a port, in any letter case", () => {
    for (const host of ["127.0.0.1", "127.0.0.1:3000", "localhost", "localhost:3921", "LOCALHOST:3000", "[::1]", "[::1]:3000"]) {
      expect(isTrustedHost(host, []), host).toBe(true);
    }
  });

  it("accepts a host from the allowed origins, written as a full origin or as a host", () => {
    expect(isTrustedHost("dam.example.com", ["https://dam.example.com"])).toBe(true);
    expect(isTrustedHost("dam.example.com:8443", ["https://dam.example.com:8443"])).toBe(true);
    expect(isTrustedHost("dam.example.com:8443", ["dam.example.com:8443"])).toBe(true);
    expect(isTrustedHost("DAM.example.com", ["https://dam.example.com"])).toBe(true);
    expect(isTrustedHost("192.168.1.20:3000", ["http://192.168.1.20:3000"])).toBe(true);
    expect(isTrustedHost("127.0.0.1:3000", COMPOSE)).toBe(true);
  });

  it("refuses an attacker's host, which is what a DNS rebinding page sends", () => {
    for (const host of ["evil.example", "evil.example:3000", "127.0.0.1.evil.example", "localhost.evil.example:3000", "127.0.0.1@evil.example", "127.0.0.1#.evil.example", "localhost.", "127.0.0.2:3000", "[::2]"]) {
      expect(isTrustedHost(host, COMPOSE), host).toBe(false);
    }
  });

  it("refuses an allowed host on another port, a bad port, and two Host values joined", () => {
    expect(isTrustedHost("dam.example.com:9999", ["https://dam.example.com"])).toBe(false);
    expect(isTrustedHost("127.0.0.1:99999999", [])).toBe(false);
    expect(isTrustedHost("127.0.0.1:3000, evil.example", COMPOSE)).toBe(false);
  });

  it("fails closed when the Host header is missing or empty", () => {
    expect(isTrustedHost(null, COMPOSE)).toBe(false);
    expect(isTrustedHost(undefined, COMPOSE)).toBe(false);
    expect(isTrustedHost("", COMPOSE)).toBe(false);
    expect(isTrustedHost("   ", [""])).toBe(false);
  });
});
