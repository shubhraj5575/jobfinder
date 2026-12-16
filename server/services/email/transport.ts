import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

export interface EmailMessage {
  uid: number;
  mailbox: string;
  messageId: string;
  fromAddress: string;
  subject: string;
  bodyText: string;
  receivedAt: string;
}

export interface EmailPollState {
  mailbox?: string;
  sinceUid?: number | null;
  uidValidity?: number | null;
}

export interface EmailPollResult {
  mailbox: string;
  uidValidity: number | null;
  lastUid: number | null;
  messages: EmailMessage[];
}

export interface EmailTransport {
  listNewMessages(state: EmailPollState): Promise<EmailPollResult>;
  fetchWindow(days: number, mailbox?: string): Promise<EmailPollResult>;
}

export function gmailConfigured(env = process.env): boolean {
  return Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD);
}

function messageIdOf(parsed: Awaited<ReturnType<typeof simpleParser>>, uid: number): string {
  return parsed.messageId || `uid:${uid}`;
}

function fromAddressOf(parsed: Awaited<ReturnType<typeof simpleParser>>): string {
  const from = parsed.from?.value?.[0];
  return from?.address || parsed.from?.text || "";
}

function bodyTextOf(parsed: Awaited<ReturnType<typeof simpleParser>>): string {
  return parsed.text || (typeof parsed.html === "string" ? parsed.html.replace(/<[^>]*>/g, " ") : "");
}

function uidValidityOf(client: ImapFlow): number | null {
  const mailbox = client.mailbox;
  if (!mailbox || typeof mailbox !== "object") return null;
  const value = (mailbox as { uidValidity?: unknown }).uidValidity;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function parseMessage(
  mailbox: string,
  uid: number,
  source: Buffer
): Promise<EmailMessage> {
  const parsed = await simpleParser(source);
  return {
    uid,
    mailbox,
    messageId: messageIdOf(parsed, uid),
    fromAddress: fromAddressOf(parsed),
    subject: parsed.subject || "",
    bodyText: bodyTextOf(parsed),
    receivedAt: (parsed.date ?? new Date()).toISOString(),
  };
}

export class ImapEmailTransport implements EmailTransport {
  constructor(
    private readonly opts: {
      user?: string;
      appPassword?: string;
      host?: string;
      port?: number;
      secure?: boolean;
    } = {}
  ) {}

  private client(): ImapFlow {
    const user = this.opts.user ?? process.env.GMAIL_USER;
    const pass = this.opts.appPassword ?? process.env.GMAIL_APP_PASSWORD;
    if (!user || !pass) throw new Error("Gmail IMAP credentials are not configured");
    return new ImapFlow({
      host: this.opts.host ?? "imap.gmail.com",
      port: this.opts.port ?? 993,
      secure: this.opts.secure ?? true,
      auth: { user, pass },
      logger: false,
    });
  }

  async listNewMessages(state: EmailPollState = {}): Promise<EmailPollResult> {
    const mailbox = state.mailbox ?? "INBOX";
    const client = this.client();
    const days = Number(process.env.EMAIL_BACKFILL_DAYS ?? 30);
    return this.poll(mailbox, Number.isFinite(days) ? days : 30, state);
  }

  async fetchWindow(days: number, mailbox = "INBOX"): Promise<EmailPollResult> {
    return this.poll(mailbox, days);
  }

  private async poll(mailbox: string, days: number, state: EmailPollState = {}): Promise<EmailPollResult> {
    const client = this.client();
    await client.connect();
    try {
      const lock = await client.getMailboxLock(mailbox);
      try {
        const uidValidity = uidValidityOf(client);
        const sameMailbox = state.uidValidity != null && state.uidValidity === uidValidity;
        const sinceUid = sameMailbox ? state.sinceUid ?? 0 : 0;
        if (state.uidValidity != null && !sameMailbox) {
          return { mailbox, uidValidity, lastUid: null, messages: [] };
        }
        const since = new Date(Date.now() - Math.max(1, days) * 86_400_000);
        const found = await client.search(sinceUid ? { uid: `${sinceUid + 1}:*` } : { since }, { uid: true });
        // IMAP's n:* may include the current highest UID when n is out of range.
        const uids = (found || []).filter((uid) => uid > sinceUid);
        const messages: EmailMessage[] = [];
        let lastUid = sinceUid || null;
        if (uids.length) {
          for await (const msg of client.fetch(uids, { uid: true, source: true }, { uid: true })) {
            if (!msg.source || msg.uid == null) continue;
            messages.push(await parseMessage(mailbox, msg.uid, msg.source as Buffer));
            lastUid = Math.max(lastUid ?? 0, msg.uid);
          }
        }
        return { mailbox, uidValidity, lastUid, messages };
      } finally {
        lock.release();
      }
    } finally {
      await client.logout();
    }
  }

}
