import { describe, expect, it } from "vitest";
import express from "express";
import { makeSession, validSession, installAuth } from "./auth.ts";

describe("session validation", () => {
  it("accepts only unexpired, untampered sessions for the configured password", () => {
    const now = 1_800_000_000_000;
    const token = makeSession("a strong password", now);
    expect(validSession(token, "a strong password", now)).toBe(true);
    expect(validSession(token, "wrong password", now)).toBe(false);
    expect(validSession(token + "x", "a strong password", now)).toBe(false);
    expect(validSession(token, "a strong password", now + 8 * 24 * 60 * 60_000)).toBe(false);
    expect(validSession("", "a strong password", now)).toBe(false);
  });
});

it("protects private routes and allows an authenticated session", async () => {
  const previous = process.env.JOBFINDER_PASSWORD;
  process.env.JOBFINDER_PASSWORD = "test-password";
  const app = express();
  installAuth(app);
  app.get("/api/profile", (_req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No port");
    const base = `http://127.0.0.1:${address.port}`;
    expect((await fetch(`${base}/api/profile`)).status).toBe(401);
    expect((await fetch(`${base}/api/login`)).status).toBe(200);
    const login = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=test-password", redirect: "manual" });
    expect(login.status).toBe(303);
    const cookie = login.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect((await fetch(`${base}/api/profile`, { headers: { cookie } })).status).toBe(200);
    expect((await fetch(`${base}/api/profile`, { headers: { cookie, origin: "https://evil.example" } })).status).toBe(403);
  } finally {
    server.close();
    if (previous === undefined) delete process.env.JOBFINDER_PASSWORD;
    else process.env.JOBFINDER_PASSWORD = previous;
  }
});
