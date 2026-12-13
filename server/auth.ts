import { createHmac, timingSafeEqual } from "node:crypto";
import type { Express, RequestHandler } from "express";
import express from "express";

const COOKIE = "jobfinder_session";
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const attempts = new Map<string, { count: number; until: number }>();

function equal(a: string, b: string): boolean {
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

function sign(value: string, password: string): string {
  return createHmac("sha256", password).update(value).digest("hex");
}

export function makeSession(password: string, now = Date.now()): string {
  const expires = String(Math.floor(now / 1000) + MAX_AGE_SECONDS);
  return `${expires}.${sign(expires, password)}`;
}

export function validSession(token: string, password: string, now = Date.now()): boolean {
  const [expires, signature, extra] = token.split(".");
  return !extra && /^\d+$/.test(expires ?? "") && Number(expires) > Math.floor(now / 1000)
    && Number(expires) <= Math.floor(now / 1000) + MAX_AGE_SECONDS
    && Boolean(signature) && equal(signature, sign(expires, password));
}

const loginPage = (error = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Job Finder sign in</title><style>body{font:16px system-ui;background:#f4f6fb;color:#172033;display:grid;place-items:center;min-height:100vh;margin:0}main{background:white;padding:2rem;border-radius:1rem;box-shadow:0 10px 35px #0001;width:min(320px,80vw)}input,button{box-sizing:border-box;width:100%;padding:.8rem;font:inherit;margin:.5rem 0;border:1px solid #aab4c7;border-radius:.5rem}button{background:#2854d7;color:white;border:0;cursor:pointer}.error{color:#b42318}</style></head><body><main><h1>Job Finder</h1><p>Sign in to access your job search.</p>${error ? `<p class="error">${error}</p>` : ""}<form method="post" action="/api/login"><label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="current-password" autofocus><button type="submit">Sign in</button></form></main></body></html>`;

/** Protect every API route on both Render and the Vercel proxy. */
export function installAuth(app: Express): void {
  const password = process.env.JOBFINDER_PASSWORD;
  const enabled = process.env.NODE_ENV === "production" || Boolean(password);
  if (!enabled) return;
  app.get("/api/login", (_req, res) => res.set("Cache-Control", "no-store").type("html").send(loginPage()));
  app.post("/api/login", express.urlencoded({ extended: false, limit: "4kb" }), (req, res) => {
    const ip = req.ip || "unknown";
    const now = Date.now();
    const entry = attempts.get(ip);
    if (entry && entry.until > now && entry.count >= 10) return res.status(429).type("html").send(loginPage("Too many attempts. Try again later."));
    if (!password || typeof req.body?.password !== "string" || !equal(req.body.password, password)) {
      const next = !entry || entry.until <= now ? { count: 1, until: now + 15 * 60_000 } : { ...entry, count: entry.count + 1 };
      attempts.set(ip, next);
      return res.status(401).set("Cache-Control", "no-store").type("html").send(loginPage("Incorrect password."));
    }
    attempts.delete(ip);
    res.cookie(COOKIE, makeSession(password), { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: MAX_AGE_SECONDS * 1000 });
    return res.redirect(303, "/");
  });
  const guard: RequestHandler = (req, res, next) => {
    if (req.path === "/health") return next();
    const origin = req.get("origin");
    if (origin && origin !== "https://jobfinder-shubhraj.vercel.app" && origin !== "https://jobfinder-6j0q.onrender.com") return res.status(403).json({ error: "Origin not allowed" });
    const token = (req.headers.cookie || "").split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || "";
    if (!password || !validSession(token, password)) return res.status(401).set("Cache-Control", "no-store").json({ error: "Sign in at /api/login" });
    return next();
  };
  app.use("/api", guard);
}
