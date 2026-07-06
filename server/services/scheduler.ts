import cron, { type ScheduledTask } from "node-cron";
import type { DbBundle } from "../db/index.ts";
import { runPipeline, getPipelineStatus } from "./pipeline.ts";
import { ingestEmail } from "./email/ingest.ts";
import { gmailConfigured, ImapEmailTransport } from "./email/transport.ts";
import { listGhostedApplications } from "./applicationEvents.ts";
import { drainApplyAttempts } from "./apply/worker.ts";
import { PlaywrightFormDriver } from "./apply/driver.ts";

export interface SchedulerHandle {
  stop(): void;
  tasks: ScheduledTask[];
}

export function cronEnabled(env = process.env): boolean {
  return !/^(0|false|no|off)$/i.test(env.CRON_ENABLED ?? "1");
}

function emailMinutes(): number {
  const n = Number(process.env.EMAIL_POLL_MINUTES);
  return Number.isFinite(n) && n > 0 ? n : 15;
}

function guarded(name: string, fn: () => Promise<void>) {
  return async () => {
    if (getPipelineStatus().running) return;
    try {
      await fn();
    } catch (e) {
      console.error(`[scheduler] ${name} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}

export function startScheduler(bundle: DbBundle): SchedulerHandle | null {
  if (!cronEnabled()) return null;
  const tasks: ScheduledTask[] = [];

  tasks.push(
    cron.schedule(
      process.env.PIPELINE_CRON || "0 8,18 * * *",
      guarded("pipeline", async () => {
        await runPipeline(bundle);
      })
    )
  );

  tasks.push(
    cron.schedule(
      `*/${emailMinutes()} * * * *`,
      guarded("email", async () => {
        if (!gmailConfigured()) return;
        await ingestEmail(bundle, new ImapEmailTransport());
      })
    )
  );

  tasks.push(
    cron.schedule(
      "0 7 * * *",
      guarded("ghosted", async () => {
        await listGhostedApplications(bundle.db);
      })
    )
  );

  tasks.push(
    cron.schedule(
      "*/10 * * * *",
      guarded("apply", async () => {
        await drainApplyAttempts(bundle, {
          driverFactory: () => new PlaywrightFormDriver(),
          autoSubmit: process.env.APPLY_AUTO_SUBMIT === "1",
        });
      })
    )
  );

  return {
    tasks,
    stop: () => tasks.forEach((task) => task.stop()),
  };
}
