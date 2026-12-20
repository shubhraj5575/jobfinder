import { Router } from "express";
import { z } from "zod";
import { getDb } from "../db/index.ts";

export const referralsRouter = Router();
const payload = z.object({
  applicationId: z.number().int().positive(),
  contactName: z.string().trim().min(1).max(200),
  profileUrl: z.union([z.literal(""), z.url().refine((url) => /^https?:\/\//i.test(url))]),
  channel: z.enum(["LinkedIn", "Email", "Other"]).default("LinkedIn"),
  contactEmail: z.union([z.literal(""), z.email()]).default(""),
  sentMessage: z.string().max(10000).default(""),
  cvName: z.string().max(500).default(""),
  cvUrl: z.union([z.literal(""), z.url().refine((url) => /^https?:\/\//i.test(url))]).default(""),
  referralAsked: z.boolean().default(false),
  status: z.enum(["To contact", "Invitation sent", "Connected", "Referral requested", "Referred", "Declined"]),
  requestedAt: z.string().max(30).nullable(),
  followUpAt: z.string().max(30).nullable(),
  notes: z.string().max(5000),
});

const query = `SELECT id, application_id AS applicationId, contact_name AS contactName,
 profile_url AS profileUrl, channel, contact_email AS contactEmail, sent_message AS sentMessage,
 cv_name AS cvName, cv_url AS cvUrl, referral_asked AS referralAsked, status, requested_at AS requestedAt, follow_up_at AS followUpAt,
 notes, created_at AS createdAt, updated_at AS updatedAt FROM referrals`;

referralsRouter.get("/referrals", async (_req, res) => {
  const rows = await getDb().client.execute(`${query} ORDER BY updated_at DESC`);
  res.json(rows.rows);
});

async function save(req: import("express").Request, res: import("express").Response, id?: number) {
  const parsed = payload.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Please check the referral details." });
  const v = parsed.data;
  const client = getDb().client;
  const application = await client.execute({ sql: "SELECT id FROM applications WHERE id = ?", args: [v.applicationId] });
  if (!application.rows.length) return res.status(404).json({ error: "Application not found." });
  const duplicate = await client.execute({
    sql: "SELECT id FROM referrals WHERE application_id = ? AND lower(trim(contact_name)) = lower(trim(?)) AND id != ?",
    args: [v.applicationId, v.contactName, id ?? 0],
  });
  if (duplicate.rows.length) return res.status(409).json({ error: "This contact is already tracked for this application." });
  const now = new Date().toISOString();
  const args = [v.applicationId, v.contactName, v.profileUrl, v.channel, v.contactEmail, v.sentMessage, v.cvName, v.cvUrl, v.referralAsked ? 1 : 0, v.status, v.requestedAt, v.followUpAt, v.notes];
  if (id) {
    const result = await client.execute({ sql: "UPDATE referrals SET application_id=?, contact_name=?, profile_url=?, channel=?, contact_email=?, sent_message=?, cv_name=?, cv_url=?, referral_asked=?, status=?, requested_at=?, follow_up_at=?, notes=?, updated_at=? WHERE id=?", args: [...args, now, id] });
    if (!result.rowsAffected) return res.status(404).json({ error: "Referral not found." });
  } else {
    const result = await client.execute({ sql: "INSERT INTO referrals (application_id,contact_name,profile_url,channel,contact_email,sent_message,cv_name,cv_url,referral_asked,status,requested_at,follow_up_at,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", args: [...args, now, now] });
    id = Number(result.lastInsertRowid);
  }
  const row = await client.execute({ sql: `${query} WHERE id = ?`, args: [id] });
  return res.json(row.rows[0]);
}

referralsRouter.post("/referrals", (req, res) => save(req, res));
referralsRouter.put("/referrals/:id", (req, res) => save(req, res, Number(req.params.id)));
