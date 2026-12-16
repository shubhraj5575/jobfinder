import type { DbBundle } from "../../db/index.ts";
import { ingestEmail, type EmailIngestResult } from "./ingest.ts";
import { ImapEmailTransport } from "./transport.ts";

let running: Promise<EmailIngestResult> | undefined;

export function syncGmail(bundle: DbBundle): Promise<EmailIngestResult> {
  running ??= ingestEmail(bundle, new ImapEmailTransport(), {
    provider: null,
    jobMailOnly: true,
    autoMove: process.env.EMAIL_AUTO_MOVE !== "0",
  }).finally(() => { running = undefined; });
  return running;
}
