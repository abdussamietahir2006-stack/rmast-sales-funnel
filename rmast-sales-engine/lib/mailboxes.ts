import nodemailer, { type Transporter } from "nodemailer";

/**
 * The two mailboxes outreach is sent from, in turn:
 *   A = Spacemail, info@rmaststudio.com (SMTP_*)
 *   B = Gmail, rmaststudio@gmail.com (GMAIL_*)
 *
 * Everything here is pure (no database) so the rules can be unit-tested:
 * which mailbox goes next, the daily cap, the gap between sends, which SMTP
 * errors mean "this mailbox is broken" and what counts as a STOP reply.
 * The queue that applies them lives in lib/outbox.ts.
 */

export type MailboxId = "A" | "B";
export const MAILBOX_IDS: MailboxId[] = ["A", "B"];

type Env = Record<string, string | undefined>;

export interface MailboxConfig {
    id: MailboxId;
    label: string;
    /** The From header: display name and address. */
    from: { name: string; address: string };
    smtp: { host: string; port: number; secure: boolean; user: string; pass: string };
    imap: { host: string; port: number };
}

const DEFAULT_NAME = "RMAST Studio";

/** Reads `Name <address>` (or a bare address). */
export function parseFrom(value: string | undefined, fallbackAddress: string, fallbackName = DEFAULT_NAME) {
    const raw = (value || "").trim().replace(/^"|"$/g, "");
    const match = raw.match(/^\s*"?([^"<]*?)"?\s*<\s*([^>\s]+@[^>\s]+)\s*>\s*$/);
    if (match) return { name: match[1].trim() || fallbackName, address: match[2] };
    if (/^[^\s<>]+@[^\s<>]+$/.test(raw)) return { name: fallbackName, address: raw };
    return { name: fallbackName, address: fallbackAddress };
}

/** A mailbox's settings from the environment, or null when it isn't set up. */
export function mailboxConfig(id: MailboxId, env: Env = process.env): MailboxConfig | null {
    if (id === "A") {
        const host = env.SMTP_HOST?.trim();
        const user = env.SMTP_USER?.trim();
        const pass = env.SMTP_PASS;
        if (!host || !user || !pass) return null;
        const port = Number(env.SMTP_PORT) || 465;
        const secure = env.SMTP_SECURE ? env.SMTP_SECURE.trim().toLowerCase() === "true" : port === 465;
        return {
            id,
            label: "Spacemail",
            from: parseFrom(env.SMTP_FROM, user),
            smtp: { host, port, secure, user, pass },
            imap: { host: env.IMAP_HOST?.trim() || host, port: Number(env.IMAP_PORT) || 993 },
        };
    }
    const user = env.GMAIL_USER?.trim();
    const pass = env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
    if (!user || !pass) return null;
    return {
        id,
        label: "Gmail",
        from: parseFrom(env.GMAIL_FROM, user, env.EMAIL_FROM_NAME || DEFAULT_NAME),
        smtp: { host: "smtp.gmail.com", port: 465, secure: true, user, pass },
        imap: { host: "imap.gmail.com", port: 993 },
    };
}

export function configuredMailboxes(env: Env = process.env): MailboxConfig[] {
    return MAILBOX_IDS.map((id) => mailboxConfig(id, env)).filter((m): m is MailboxConfig => m !== null);
}

/** Default first-contact emails per mailbox per day (SENDER_DAILY_CAP, default 20); the dashboard value wins (getDailyCap in lib/outbox.ts). */
export function dailyCap(env: Env = process.env): number {
    const n = Math.floor(Number(env.SENDER_DAILY_CAP));
    return env.SENDER_DAILY_CAP?.trim() && Number.isFinite(n) && n >= 0 ? n : 20;
}

/** After a mailbox fails, it is skipped for this long before being tried again. */
export const FAILURE_COOLDOWN_MS = 30 * 60 * 1000;
/** A thread email waiting on its own (failed) mailbox is retried after this. */
export const RETRY_AFTER_FAILURE_MS = 15 * 60 * 1000;
/** Between any two outreach emails (either mailbox): 1 to 2 minutes. */
export const MIN_GAP_MS = 1 * 60 * 1000;
export const MAX_GAP_MS = 2 * 60 * 1000;
/** Between two outreach emails from the same mailbox: 5 to 6 minutes. */
export const MAILBOX_MIN_GAP_MS = 5 * 60 * 1000;
export const MAILBOX_MAX_GAP_MS = 6 * 60 * 1000;

/** A random wait of 1 to 2 minutes before the next outreach email from either mailbox. */
export function nextGapMs(random: () => number = Math.random): number {
    return Math.round(MIN_GAP_MS + random() * (MAX_GAP_MS - MIN_GAP_MS));
}

/** A random wait of 5 to 6 minutes before this mailbox's next outreach email. */
export function mailboxGapMs(random: () => number = Math.random): number {
    return Math.round(MAILBOX_MIN_GAP_MS + random() * (MAILBOX_MAX_GAP_MS - MAILBOX_MIN_GAP_MS));
}

export interface MailboxState {
    id: MailboxId;
    /** The day (YYYY-MM-DD) that sentToday counts. */
    day: string | null;
    sentToday: number;
    lastOkAt: string | null;
    lastError: string | null;
    lastErrorAt: string | null;
}

export type Unavailable = "not-configured" | "capped" | "failing";

/** Emails this mailbox has sent today (a count from an earlier day is 0). */
export function sentOn(state: MailboxState, today: string): number {
    return state.day === today ? state.sentToday : 0;
}

/** True while a recent failure hasn't been followed by a successful send. */
export function isFailing(state: MailboxState, now: number): boolean {
    if (!state.lastErrorAt) return false;
    const failedAt = Date.parse(state.lastErrorAt);
    if (now - failedAt >= FAILURE_COOLDOWN_MS) return false;
    return !state.lastOkAt || Date.parse(state.lastOkAt) < failedAt;
}

/**
 * Why a mailbox can't send right now, or null when it can. `ignoreCap` is for
 * answering a lead who wrote back: a live conversation isn't held to the cap.
 */
export function unavailableReason(
    state: MailboxState,
    opts: { configured: boolean; cap: number; today: string; now: number; ignoreCap?: boolean }
): Unavailable | null {
    if (!opts.configured) return "not-configured";
    if (isFailing(state, opts.now)) return "failing";
    if (!opts.ignoreCap && sentOn(state, opts.today) >= opts.cap) return "capped";
    return null;
}

/**
 * The mailbox for a lead's first email: the other one from last time (A, B,
 * A, B...), or whichever is free when that one is capped or failing. Null
 * when neither can send.
 */
export function pickFirstContactMailbox(
    lastSender: MailboxId | null,
    usable: (id: MailboxId) => boolean
): MailboxId | null {
    const preferred: MailboxId = lastSender === "A" ? "B" : "A";
    const other: MailboxId = preferred === "A" ? "B" : "A";
    if (usable(preferred)) return preferred;
    if (usable(other)) return other;
    return null;
}

/**
 * The mailbox a lead's thread belongs to. Leads emailed before rotation
 * existed were all emailed from Gmail, so a started thread with nothing
 * stored stays on Gmail.
 */
export function threadMailbox(stored: unknown, threadStarted: boolean): MailboxId | null {
    if (stored === "A" || stored === "B") return stored;
    return threadStarted ? "B" : null;
}

interface SmtpLikeError {
    code?: string;
    responseCode?: number;
    message?: string;
    response?: string;
}

/**
 * True when an SMTP error means the mailbox itself is broken (login, the
 * server, a sending limit) rather than one recipient being bad. A broken
 * mailbox is skipped and the other one used; a bad recipient is not retried.
 */
export function isMailboxFailure(error: unknown): boolean {
    const e = (error || {}) as SmtpLikeError;
    const text = `${e.message || ""} ${e.response || ""}`;
    if (["EAUTH", "ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ETLS", "ECONNRESET", "ECONNREFUSED", "EPROTOCOL", "ENOTFOUND"].includes(e.code || "")) {
        return true;
    }
    if (/quota|sending limit|rate limit|too many|authenticat|login|credentials|password|blocked|suspended|relay access denied/i.test(text)) {
        return true;
    }
    const status = e.responseCode || 0;
    if (status === 530 || status === 534 || status === 535 || status === 554) return true;
    if (status >= 400 && status < 500) return true; // temporary server trouble
    return false;
}

/** The opt-out line every outreach email carries. */
export const STOP_LINE = "Reply STOP and I won't email again.";

/** True when a reply asks us to stop: its first line starts with STOP or a
 *  plain unsubscribe request. */
export function isStopReply(text: string): boolean {
    const first = (text || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0);
    if (!first) return false;
    return /^(stop|unsubscribe|remove me|opt[\s-]?out|take me off)\b/i.test(first.replace(/^[^a-z]+/i, ""));
}

// --- Transports ----------------------------------------------------------------

declare global {
    var _mailTransports: Map<MailboxId, Transporter> | undefined;
}

/** One SMTP transport per mailbox, reused while the function is warm. */
export function transportFor(config: MailboxConfig): Transporter {
    if (!global._mailTransports) global._mailTransports = new Map();
    let transport = global._mailTransports.get(config.id);
    if (!transport) {
        transport = nodemailer.createTransport({
            host: config.smtp.host,
            port: config.smtp.port,
            secure: config.smtp.secure,
            auth: { user: config.smtp.user, pass: config.smtp.pass },
            connectionTimeout: 20_000,
            greetingTimeout: 20_000,
            socketTimeout: 30_000,
        });
        global._mailTransports.set(config.id, transport);
    }
    return transport;
}

/** Drops a cached transport, e.g. after a login failure, so a fixed password is picked up. */
export function resetTransport(id: MailboxId): void {
    global._mailTransports?.get(id)?.close();
    global._mailTransports?.delete(id);
}
