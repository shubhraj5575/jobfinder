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
    await client.connect();
    const messages: EmailMessage[] = [];
    let uidValidity: number | null = null;
    let lastUid: number | null = state.sinceUid ?? null;
    const lock = await client.getMailboxLock(mailbox);
    try {
      uidValidity = uidValidityOf(client);
      const fullResync = state.uidValidity != null && uidValidity !== state.uidValidity;
      const sinceUid = fullResync ? 0 : state.sinceUid ?? 0;
      const range = sinceUid > 0 ? `${sinceUid + 1}:*` : "1:*";
      for await (const msg of client.fetch(range, { uid: true, source: true }, { uid: true })) {
        if (!msg.source || msg.uid == null) continue;
        messages.push(await parseMessage(mailbox, Number(msg.uid), msg.source as Buffer));
        lastUid = Math.max(lastUid ?? 0, Number(msg.uid));
      }
    } finally {
      lock.release();
      await client.logout();
    }
    return { mailbox, uidValidity, lastUid, messages };
  }

  async fetchWindow(days: number, mailbox = "INBOX"): Promise<EmailPollResult> {
    const client = this.client();
    await client.connect();
    const messages: EmailMessage[] = [];
    let uidValidity: number | null = null;
    let lastUid: number | null = null;
    const lock = await client.getMailboxLock(mailbox);
    try {
      uidValidity = uidValidityOf(client);
      const since = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60_000);
      const uids = await client.search({ since }, { uid: true });
      if (!uids) return { mailbox, uidValidity, lastUid, messages };
      for await (const msg of client.fetch(uids, { uid: true, source: true }, { uid: true })) {
        if (!msg.source || msg.uid == null) continue;
        messages.push(await parseMessage(mailbox, Number(msg.uid), msg.source as Buffer));
        lastUid = Math.max(lastUid ?? 0, Number(msg.uid));
      }
    } finally {
      lock.release();
      await client.logout();
    }
    return { mailbox, uidValidity, lastUid, messages };
  }
}
