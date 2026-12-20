import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { createDb } from "../db/index.ts";
import { vi } from "vitest";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("../db/index.ts", async (load) => {
  const original = await load<typeof import("../db/index.ts")>();
  return { ...original, getDb: () => state.db };
});

let server: Server;
let base: string;
const record = { applicationId: 1, contactName: "A Contact", profileUrl: "https://example.com/contact", channel: "Email", contactEmail: "contact@example.com", sentMessage: "A message actually sent", cvName: "resume.pdf", cvUrl: "https://example.com/resume.pdf", referralAsked: true, status: "Invitation sent", requestedAt: "2026-12-20", followUpAt: null, notes: "Invitation pending" };
const request = (path: string, method = "GET", body?: unknown) => fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

beforeAll(async () => {
  state.db = await createDb(":memory:");
  await state.db.client.execute("INSERT INTO jobs (id,source,source_id,title,company,url,fetched_at,dedup_key) VALUES (1,'test','1','PM','Acme','https://example.com','2026-01-01','test:1')");
  await state.db.client.execute("INSERT INTO applications (id,job_id,status,created_at,updated_at) VALUES (1,1,'Applied','2026-01-01','2026-01-01')");
  const { referralsRouter } = await import("./referrals.ts");
  const app = express(); app.use(express.json()); app.use("/api", referralsRouter);
  server = await new Promise<Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/api`;
});
afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); state.db.client.close(); });

describe("referral tracker", () => {
  it("creates, lists and updates contacts while rejecting duplicates", async () => {
    const created = await request("/referrals", "POST", record);
    expect(created.status).toBe(200);
    const row = await created.json() as { id: number; contactName: string };
    expect(row.contactName).toBe("A Contact");
    expect((await request("/referrals", "POST", { ...record, contactName: "a contact" })).status).toBe(409);
    expect((await request(`/referrals/${row.id}`, "PUT", { ...record, status: "Connected" })).status).toBe(200);
    const listed = await (await request("/referrals")).json() as Array<{ status: string; channel: string; sentMessage: string; cvName: string; referralAsked: number }>;
    expect(listed).toHaveLength(1); expect(listed[0].status).toBe("Connected");
    expect(listed[0]).toMatchObject({ channel: "Email", sentMessage: "A message actually sent", cvName: "resume.pdf", referralAsked: 1 });
  });
  it("rejects invalid links and missing applications", async () => {
    expect((await request("/referrals", "POST", { ...record, profileUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await request("/referrals", "POST", { ...record, cvUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await request("/referrals", "POST", { ...record, applicationId: 999 })).status).toBe(404);
  });
});
