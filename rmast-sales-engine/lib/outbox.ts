import { Db, ObjectId } from "@/lib/db";
import { planDate, planDayStart } from "@/lib/daily-plan";
import {
    dailyCap,
    isFailing,
    isMailboxFailure,
    mailboxConfig,
    mailboxGapMs,
    MAILBOX_IDS,
    nextGapMs,
    pickFirstContactMailbox,
    resetTransport,
    RETRY_AFTER_FAILURE_MS,
    sentOn,
    threadMailbox,
    transportFor,
    unavailableReason,
    type MailboxId,
    type MailboxState,
    type Unavailable,
} from "@/lib/mailboxes";
import { publicAppUrl } from "@/lib/app-url";
import { applyOffer } from "@/lib/offer";
import { getLead, logActivity, type Lead } from "@/lib/pipeline";
import { composeLeadEmail, isSuppressed, recordOutbound, type EmailOptions, type SendResult } from "@/lib/send";

/**
 * The outreach email queue.
 *
 * Every outreach email (first contact, follow-up, or an answer to a lead who
 * wrote back) is queued here and sent one at a time:
 *   - first emails rotate between the two mailboxes, A, B, A, B...;
 *   - a lead's follow-ups and replies always come from the mailbox that sent
 *     its first email;
 *   - each mailbox sends at most the daily cap of FIRST emails a day (set
 *     on the dashboard, see getDailyCap), the rest waits for tomorrow;
 *     follow-ups don't count toward the cap and aren't held by it;
 *   - never a burst: each mailbox waits 5-6 minutes between its own emails
 *     and any two emails are 1-2 minutes apart, so the mailboxes take turns
 *     (A, B a minute later, A again 5 minutes after its last, ...);
 *   - a mailbox that fails is logged, skipped for a while, and new leads go
 *     to the other one (a started thread waits for its own mailbox).
 * Answers to leads who replied aren't held to the cap or the spacing, and
 * don't count either: that's a live conversation, not outreach volume.
 *
 * The state is in Postgres (tables mailboxes, outreachState, outbox) and
 * every decision is taken under row locks, so it holds across serverless
 * runs and concurrent requests. /api/cron/outbox drains the queue and, while
 * emails are still waiting, hands over to a fresh run of itself (one drain
 * at a time, under a lease). Queueing an email, the dashboard and the daily
 * cron each start a drain if none is running.
 */

export type OutboxKind = "first" | "follow-up" | "reply";

interface OutboxRow {
    _id: string;
    leadId: string;
    kind: OutboxKind;
    content: string;
    inReplyTo: string | null;
    mailbox: MailboxId | null;
    status: string;
    notBefore: Date;
    lastError: string | null;
}

const STATE_ID = "outreach";
const STUCK_AFTER = "10 minutes";

/** The highest daily cap the dashboard accepts. */
export const MAX_DAILY_CAP = 500;

/**
 * First-contact emails each mailbox may send per day: the value set on the
 * dashboard (outreachState.extra.dailyCap), else SENDER_DAILY_CAP, else 20.
 */
export async function getDailyCap(db: Db): Promise<number> {
    const [row] = await db.sql<{ cap: unknown }[]>`
        select "extra"->'dailyCap' as "cap" from "outreachState" where "_id" = ${STATE_ID}`;
    const n = Math.floor(Number(row?.cap));
    return row?.cap != null && Number.isFinite(n) && n >= 0 ? n : dailyCap();
}

/** Saves the daily cap. Returns the saved value, or null when it isn't a whole number from 1 to MAX_DAILY_CAP. */
export async function setDailyCap(db: Db, value: unknown): Promise<number | null> {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > MAX_DAILY_CAP) return null;
    await db.sql`insert into "outreachState" ("_id") values (${STATE_ID}) on conflict do nothing`;
    await db.sql`
        update "outreachState" set "extra" = coalesce("extra", '{}'::jsonb) || jsonb_build_object('dailyCap', ${n}::int)
        where "_id" = ${STATE_ID}`;
    return n;
}

function describeError(error: unknown): string {
    const e = (error || {}) as { responseCode?: number; message?: string; code?: string };
    const text = `${e.code ? `${e.code} ` : ""}${e.responseCode ? `${e.responseCode} ` : ""}${e.message || String(error)}`;
    return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

function toState(row: Record<string, unknown>): MailboxState {
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    return {
        id: row._id as MailboxId,
        day: (row.day as string | null) || null,
        sentToday: Number(row.sentToday) || 0,
        lastOkAt: iso(row.lastOkAt),
        lastError: (row.lastError as string | null) || null,
        lastErrorAt: iso(row.lastErrorAt),
    };
}

function tomorrowStart(now = new Date()): Date {
    return new Date(planDayStart(now).getTime() + 24 * 60 * 60 * 1000);
}

function waitingReason(reason: Unavailable, id: MailboxId, cap: number): string {
    const label = mailboxConfig(id)?.label || (id === "A" ? "Spacemail" : "Gmail");
    if (reason === "capped") return `${label} reached today's cap of ${cap}; goes out tomorrow.`;
    if (reason === "failing") return `${label} is failing; waiting for it to recover.`;
    return `${label} is not set up (check its environment variables).`;
}

// --- Queueing -----------------------------------------------------------------

/**
 * Queues one outreach email and sends it right away if the queue is free.
 * Returns what happened in words the dashboard and the engine can show.
 */
export async function enqueueEmail(
    db: Db,
    lead: Lead,
    content: string,
    options: EmailOptions = {}
): Promise<SendResult> {
    if (!lead.email) return { ok: false, message: "This lead has no email address." };
    if (!MAILBOX_IDS.some((id) => mailboxConfig(id))) {
        return {
            ok: false,
            notConfigured: true,
            message:
                "Email sending is not set up yet. In Vercel, add the SMTP_* (Spacemail) and GMAIL_* (Gmail) variables under Settings > Environment Variables, then redeploy.",
        };
    }

    const leadId = lead._id.toString();
    const pending = await db.sql<{ _id: string }[]>`
        select "_id" from outbox where "leadId" = ${leadId} and "status" in ('queued', 'sending') limit 1`;
    if (pending.length > 0) {
        return { ok: false, message: "An email to this lead is already queued; it goes out within minutes." };
    }

    const [counts] = await db.sql<{ out: number; inb: number }[]>`
        select count(*) filter (where "direction" = 'outbound')::int as "out",
               count(*) filter (where "direction" = 'inbound')::int as "inb"
        from messages where "leadId" = ${leadId} and "channel" = 'email'`;
    const kind: OutboxKind = counts.inb > 0 ? "reply" : counts.out > 0 ? "follow-up" : "first";
    // A thread stays on the mailbox that started it.
    const mailbox = threadMailbox(lead.senderMailbox, counts.out > 0);

    const id = new ObjectId().toString();
    await db.sql`
        insert into outbox ("_id", "leadId", "kind", "content", "inReplyTo", "mailbox")
        values (${id}, ${leadId}, ${kind}, ${content}, ${options.inReplyTo || null}, ${mailbox})`;
    await db.collection("leads").updateOne({ _id: lead._id }, { $set: { emailQueuedAt: new Date().toISOString() } });

    try {
        await processOutbox(db, { budgetMs: 0 });
    } catch (error) {
        console.error("[outbox] immediate send failed; the queue will retry:", error);
    }

    const [row] = await db.sql<OutboxRow[]>`select * from outbox where "_id" = ${id}`;
    // Still waiting its turn: make sure a drain is running to send it.
    if (row?.status === "queued" && (await drainNeeded(db))) await kickOutbox();
    if (row?.status === "sent") {
        const sender = row.mailbox ? mailboxConfig(row.mailbox) : null;
        return { ok: true, message: `Email sent to ${lead.email}${sender ? ` from ${sender.from.address}` : ""}.` };
    }
    if (row?.status === "failed" || row?.status === "cancelled") {
        return { ok: false, message: `Email to ${lead.email} not sent: ${row.lastError || row.status}` };
    }

    const ahead = await db.sql<{ n: number }[]>`
        select count(*)::int as n from outbox
        where "status" = 'queued' and "kind" <> 'reply' and "createdAt" < (select "createdAt" from outbox where "_id" = ${id})`;
    const later = row && row.notBefore.getTime() > Date.now() + 60 * 60 * 1000;
    return {
        ok: true,
        queued: true,
        message: later
            ? `Queued for ${lead.email}: ${row.lastError || "it goes out tomorrow."}`
            : `Queued for ${lead.email}${ahead[0].n > 0 ? ` behind ${ahead[0].n} other email${ahead[0].n === 1 ? "" : "s"}` : ""}; the two mailboxes take turns, each sending one every 5 minutes.`,
    };
}

// --- Sending ------------------------------------------------------------------

type Claim =
    | { type: "claimed"; item: OutboxRow; mailbox: MailboxId }
    | { type: "wait"; ms: number }
    | { type: "idle" };

/** Picks the next email to send and reserves its mailbox, under row locks. */
async function claimNext(db: Db): Promise<Claim> {
    const cap = await getDailyCap(db);
    const today = planDate();
    const now = Date.now();

    return db.sql.begin(async (tx) => {
        // A send that died mid-way (function timeout) isn't retried blindly:
        // it may have gone out. It's marked failed for the operator to check.
        await tx`
            update outbox set "status" = 'failed',
                "lastError" = 'Interrupted while sending. Check the mailbox''s Sent folder before sending again.'
            where "status" = 'sending' and "claimedAt" < now() - ${STUCK_AFTER}::interval`;

        await tx`insert into "outreachState" ("_id") values (${STATE_ID}) on conflict do nothing`;
        const [state] = await tx<{ lastSender: MailboxId | null; nextSendAt: Date | null }[]>`
            select "lastSender", "nextSendAt" from "outreachState" where "_id" = ${STATE_ID} for update`;
        await tx`insert into mailboxes ("_id") values ('A'), ('B') on conflict do nothing`;
        const boxRows = await tx`
            select "_id", "day"::text as "day", "sentToday", "lastOkAt", "lastError", "lastErrorAt", "nextSendAt"
            from mailboxes order by "_id" for update`;
        const states = new Map(boxRows.map((r) => [r._id as MailboxId, toState(r)]));
        // How long each mailbox must still wait before its next outreach email.
        const boxWait = new Map(
            boxRows.map((r) => [r._id as MailboxId, r.nextSendAt ? new Date(r.nextSendAt as string).getTime() - now : 0])
        );
        const spacedOut = (id: MailboxId) => (boxWait.get(id) || 0) > 0;

        const items = await tx<OutboxRow[]>`
            select * from outbox
            where "status" = 'queued' and "notBefore" <= now()
            order by ("kind" = 'reply') desc, "createdAt"
            limit 25
            for update skip locked`;

        const spacingWait = state?.nextSendAt ? state.nextSendAt.getTime() - now : 0;
        let wait = Infinity;

        for (const item of items) {
            // Only first emails count toward and are held by the daily cap;
            // answers to replies also skip the spacing.
            const ignoreCap = item.kind !== "first";
            const unspaced = item.kind === "reply";
            if (!unspaced && spacingWait > 0) {
                wait = Math.min(wait, spacingWait);
                continue;
            }
            const reason = (id: MailboxId) =>
                unavailableReason(states.get(id)!, { configured: Boolean(mailboxConfig(id)), cap, today, now, ignoreCap });

            let chosen: MailboxId | null;
            if (item.mailbox) {
                const r = reason(item.mailbox);
                chosen = r ? null : item.mailbox;
                if (r) {
                    const notBefore = r === "capped" ? tomorrowStart() : new Date(now + RETRY_AFTER_FAILURE_MS);
                    await tx`
                        update outbox set "notBefore" = ${notBefore}, "lastError" = ${waitingReason(r, item.mailbox, cap)}
                        where "_id" = ${item._id}`;
                    continue;
                }
                // Its mailbox sent recently: wait, and let the other mailbox
                // take the next email meanwhile.
                if (!unspaced && spacedOut(item.mailbox)) {
                    wait = Math.min(wait, boxWait.get(item.mailbox)!);
                    continue;
                }
            } else {
                chosen = pickFirstContactMailbox(
                    state?.lastSender || null,
                    (id) => !reason(id) && !spacedOut(id)
                );
                const spacedOnly = MAILBOX_IDS.filter((id) => !reason(id) && spacedOut(id));
                if (!chosen && spacedOnly.length > 0) {
                    // A mailbox can send, just not yet: wait for the first free one.
                    wait = Math.min(wait, ...spacedOnly.map((id) => boxWait.get(id)!));
                    continue;
                }
                if (!chosen) {
                    const reasons = MAILBOX_IDS.map((id) => [id, reason(id)] as const);
                    const capped = reasons.some(([, r]) => r === "capped") && reasons.every(([, r]) => r === "capped" || r === "not-configured");
                    const notBefore = capped ? tomorrowStart() : new Date(now + RETRY_AFTER_FAILURE_MS);
                    const why = capped
                        ? `Both mailboxes reached today's cap of ${cap}; goes out tomorrow.`
                        : reasons.map(([id, r]) => waitingReason(r!, id, cap)).join(" ");
                    await tx`update outbox set "notBefore" = ${notBefore}, "lastError" = ${why} where "_id" = ${item._id}`;
                    continue;
                }
            }
            const mailbox = chosen as MailboxId;

            await tx`
                update outbox set "status" = 'sending', "mailbox" = ${mailbox}, "attempts" = "attempts" + 1, "claimedAt" = now()
                where "_id" = ${item._id}`;
            if (item.kind === "first") {
                await tx`
                    update mailboxes set
                        "sentToday" = case when "day" = ${today}::date then "sentToday" + 1 else 1 end,
                        "day" = ${today}::date,
                        "lastUsedAt" = now()
                    where "_id" = ${mailbox}`;
                await tx`update "outreachState" set "lastSender" = ${mailbox} where "_id" = ${STATE_ID}`;
            } else {
                await tx`update mailboxes set "lastUsedAt" = now() where "_id" = ${mailbox}`;
            }
            if (item.kind !== "reply") {
                await tx`update "outreachState" set "nextSendAt" = ${new Date(now + nextGapMs())} where "_id" = ${STATE_ID}`;
                await tx`update mailboxes set "nextSendAt" = ${new Date(now + mailboxGapMs())} where "_id" = ${mailbox}`;
            }
            return { type: "claimed", item: { ...item, mailbox }, mailbox } as Claim;
        }

        return (wait < Infinity ? { type: "wait", ms: wait } : { type: "idle" }) as Claim;
    }) as Promise<Claim>;
}

/** Gives back a reserved slot when nothing was actually delivered. */
async function releaseSlot(db: Db, mailbox: MailboxId, kind: OutboxKind) {
    if (kind === "first") {
        await db.sql`
            update mailboxes set "sentToday" = greatest("sentToday" - 1, 0)
            where "_id" = ${mailbox} and "day" = ${planDate()}::date`;
    }
    const wasOutreach = kind !== "reply";
    // Nothing went out, so the next email needn't wait out the gap.
    if (wasOutreach) {
        await db.sql`update "outreachState" set "nextSendAt" = now() where "_id" = ${STATE_ID}`;
        await db.sql`update mailboxes set "nextSendAt" = now() where "_id" = ${mailbox}`;
    }
}

type Delivery = "sent" | "failed" | "cancelled" | "mailbox-failed";

async function deliver(db: Db, item: OutboxRow, mailbox: MailboxId): Promise<Delivery> {
    const config = mailboxConfig(mailbox)!;
    const lead = await getLead(db, item.leadId);

    const finishLead = async (set: Record<string, unknown> = {}) => {
        if (!lead) return;
        await db.collection("leads").updateOne(
            { _id: lead._id },
            { ...(Object.keys(set).length ? { $set: set } : {}), $unset: { emailQueuedAt: "" } }
        );
    };

    if (!lead || (await isSuppressed(db, lead))) {
        await db.sql`update outbox set "status" = 'cancelled', "lastError" = 'Lead opted out or was removed.' where "_id" = ${item._id}`;
        await releaseSlot(db, mailbox, item.kind);
        await finishLead();
        return "cancelled";
    }
    if (!lead.email) {
        await db.sql`update outbox set "status" = 'failed', "lastError" = 'The lead has no email address.' where "_id" = ${item._id}`;
        await releaseSlot(db, mailbox, item.kind);
        await finishLead();
        return "failed";
    }

    // A first email carries the New Year offer while it runs, and never
    // after it has ended, whenever it was written.
    const content = item.kind === "first" ? applyOffer(item.content) : item.content;
    const messageObjectId = new ObjectId();
    const mail = composeLeadEmail(lead, content, messageObjectId.toString());

    let providerMessageId: string;
    try {
        const info = await transportFor(config).sendMail({
            from: config.from,
            to: String(lead.email),
            subject: mail.subject,
            html: mail.html,
            text: mail.text,
            headers: mail.headers,
            ...(item.inReplyTo ? { inReplyTo: item.inReplyTo, references: [item.inReplyTo] } : {}),
        });
        providerMessageId = info.messageId;
    } catch (error) {
        const detail = describeError(error);
        await releaseSlot(db, mailbox, item.kind);

        if (isMailboxFailure(error)) {
            console.error(
                `[outbox] MAILBOX FAILURE: ${config.label} (${config.from.address}) could not send: ${detail}. ` +
                    `Skipping ${config.label} for 30 minutes.`
            );
            resetTransport(mailbox);
            await db.sql`update mailboxes set "lastError" = ${detail}, "lastErrorAt" = now() where "_id" = ${mailbox}`;
            await logActivity(db, item.leadId, "email_failed", `${config.label} (${config.from.address}) failed: ${detail}`);
            if (item.kind === "first") {
                // Nothing has gone to this lead yet: the other mailbox takes it.
                await db.sql`
                    update outbox set "status" = 'queued', "mailbox" = null, "notBefore" = now(),
                        "lastError" = ${`${config.label} failed (${detail}); trying the other mailbox.`}
                    where "_id" = ${item._id}`;
            } else {
                // A started thread never switches mailbox: wait for this one.
                await db.sql`
                    update outbox set "status" = 'queued', "notBefore" = ${new Date(Date.now() + RETRY_AFTER_FAILURE_MS)},
                        "lastError" = ${`${config.label} failed (${detail}); this lead's emails come from ${config.from.address}, retrying later.`}
                    where "_id" = ${item._id}`;
            }
            return "mailbox-failed";
        }

        // The mailbox is fine; this recipient was refused. Not retried.
        console.error(`[outbox] ${config.label} could not deliver to ${lead.email}: ${detail}`);
        await db.sql`update outbox set "status" = 'failed', "lastError" = ${detail} where "_id" = ${item._id}`;
        await logActivity(db, item.leadId, "email_failed", `Email from ${config.label} not delivered: ${detail}`);
        await finishLead();
        return "failed";
    }

    await recordOutbound(db, lead, "email", content, { messageObjectId, providerMessageId, mailbox });
    await db.sql`
        update outbox set "status" = 'sent', "sentAt" = now(), "messageId" = ${messageObjectId.toString()}, "lastError" = null
        where "_id" = ${item._id}`;
    await db.sql`update mailboxes set "lastOkAt" = now() where "_id" = ${mailbox}`;
    await finishLead({ senderMailbox: mailbox });
    return "sent";
}

export interface DrainResult {
    sent: number;
    failed: number;
    mailboxFailures: number;
    /** Set when an email is due but has to wait longer than the time left. */
    waitMs?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends what's due, one email at a time, waiting out the gaps between
 * outreach emails while there's time left in `budgetMs`.
 */
export async function processOutbox(db: Db, opts: { budgetMs: number }): Promise<DrainResult> {
    const deadline = Date.now() + opts.budgetMs;
    const result: DrainResult = { sent: 0, failed: 0, mailboxFailures: 0 };

    for (let i = 0; i < 100; i++) {
        const claim = await claimNext(db);
        if (claim.type === "idle") break;
        if (claim.type === "wait") {
            if (Date.now() + claim.ms > deadline) {
                result.waitMs = claim.ms;
                break;
            }
            await sleep(claim.ms + 250);
            continue;
        }
        const outcome = await deliver(db, claim.item, claim.mailbox);
        if (outcome === "sent") result.sent++;
        else if (outcome === "mailbox-failed") result.mailboxFailures++;
        else if (outcome === "failed") result.failed++;
    }
    return result;
}

/** A drain hands over to a fresh run while an email is due within this long;
 *  anything later (tomorrow's capped emails) waits for the next kick. */
const HANDOVER_WINDOW_MS = 20 * 60 * 1000;

export interface DrainRun extends DrainResult {
    /** Another drain was already running. */
    busy?: boolean;
    /** Emails are still due soon: the caller should start the next run. */
    more: boolean;
}

/**
 * One drain run: holds the lease (one drain at a time), sends what's due
 * for up to `budgetMs`, sleeping through the gaps, and says whether emails
 * are still waiting so the caller can hand over to a fresh run.
 */
export async function drainOutbox(db: Db, budgetMs: number): Promise<DrainRun> {
    const total: DrainRun = { sent: 0, failed: 0, mailboxFailures: 0, more: false };
    await db.sql`insert into "outreachState" ("_id") values (${STATE_ID}) on conflict do nothing`;
    const leaseUntil = new Date(Date.now() + budgetMs + 60_000);
    const lease = await db.sql`
        update "outreachState" set "drainUntil" = ${leaseUntil}
        where "_id" = ${STATE_ID} and ("drainUntil" is null or "drainUntil" < now())
        returning "_id"`;
    if (lease.length === 0) return { ...total, busy: true };

    const deadline = Date.now() + budgetMs;
    try {
        for (let i = 0; i < 100; i++) {
            const r = await processOutbox(db, { budgetMs: Math.max(0, deadline - Date.now()) });
            total.sent += r.sent;
            total.failed += r.failed;
            total.mailboxFailures += r.mailboxFailures;

            let waitMs = r.waitMs;
            if (waitMs === undefined) {
                // Nothing due right now: is anything due soon?
                const [next] = await db.sql<{ at: Date | null }[]>`
                    select min("notBefore") as "at" from outbox where "status" = 'queued'`;
                if (!next?.at) return total;
                waitMs = Math.max(1000, new Date(next.at).getTime() - Date.now());
                if (waitMs > HANDOVER_WINDOW_MS) return total;
            }
            const remaining = deadline - Date.now();
            if (waitMs >= remaining) {
                if (remaining > 0) await sleep(remaining);
                total.more = true;
                return total;
            }
            await sleep(waitMs + 250);
        }
        total.more = true;
        return total;
    } finally {
        await db.sql`update "outreachState" set "drainUntil" = null where "_id" = ${STATE_ID}`;
    }
}

/** True when emails are due and no drain is running, so one should start. */
export async function drainNeeded(db: Db): Promise<boolean> {
    const [row] = await db.sql<{ due: boolean }[]>`
        select exists (select 1 from outbox where "status" = 'queued' and "notBefore" <= now() + interval '20 minutes')
           and not exists (select 1 from "outreachState" where "_id" = ${STATE_ID} and "drainUntil" > now()) as "due"`;
    return Boolean(row?.due);
}

/**
 * Starts a drain run on the deployed app (POST /api/cron/outbox, which
 * answers at once and drains in the background). Never throws.
 */
export async function kickOutbox(): Promise<void> {
    const base = publicAppUrl();
    const secret = process.env.CRON_SECRET;
    if (!base || !secret) {
        console.error("[outbox] can't start the send queue: CRON_SECRET or the app URL is not set.");
        return;
    }
    try {
        const res = await fetch(`${base}/api/cron/outbox`, {
            method: "POST",
            headers: { Authorization: `Bearer ${secret}` },
            signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) console.error(`[outbox] starting the send queue failed: HTTP ${res.status}`);
    } catch (error) {
        console.error("[outbox] starting the send queue failed:", error);
    }
}

// --- Status ---------------------------------------------------------------------

/** Leads with an email waiting in the queue, so nothing else is sent to them meanwhile. */
export async function leadsWithQueuedEmail(db: Db): Promise<Set<string>> {
    const rows = await db.sql<{ leadId: string }[]>`
        select distinct "leadId" from outbox where "status" in ('queued', 'sending')`;
    return new Set(rows.map((r) => r.leadId));
}

/** For the dashboard: each mailbox's health and today's count, and the queue. */
export async function outreachStatus(db: Db) {
    const cap = await getDailyCap(db);
    const today = planDate();
    const now = Date.now();
    const boxRows = await db.sql`
        select "_id", "day"::text as "day", "sentToday", "lastOkAt", "lastError", "lastErrorAt" from mailboxes`;
    const states = new Map(boxRows.map((r) => [r._id as MailboxId, toState(r)]));

    const mailboxes = MAILBOX_IDS.map((id) => {
        const config = mailboxConfig(id);
        const state = states.get(id) || { id, day: null, sentToday: 0, lastOkAt: null, lastError: null, lastErrorAt: null };
        return {
            id,
            label: config?.label || (id === "A" ? "Spacemail" : "Gmail"),
            address: config?.from.address || null,
            configured: Boolean(config),
            sentToday: sentOn(state, today),
            cap,
            failing: isFailing(state, now),
            lastError: state.lastError,
            lastErrorAt: state.lastErrorAt,
            lastOkAt: state.lastOkAt,
        };
    });

    const [queue] = await db.sql<{ queued: number; dueLater: number; failedThisWeek: number }[]>`
        select count(*) filter (where "status" = 'queued')::int as "queued",
               count(*) filter (where "status" = 'queued' and "notBefore" > now() + interval '1 hour')::int as "dueLater",
               count(*) filter (where "status" = 'failed' and "createdAt" > now() - interval '7 days')::int as "failedThisWeek"
        from outbox`;
    const [state] = await db.sql<{ lastSender: string | null; nextSendAt: Date | null }[]>`
        select "lastSender", "nextSendAt" from "outreachState" where "_id" = ${STATE_ID}`;
    const recentFailures = await db.sql<{ leadId: string; companyName: string | null; kind: string; lastError: string | null; createdAt: Date }[]>`
        select o."leadId", l."companyName", o."kind", o."lastError", o."createdAt"
        from outbox o left join leads l on l."_id" = o."leadId"
        where o."status" = 'failed' and o."createdAt" > now() - interval '7 days'
        order by o."createdAt" desc limit 5`;

    return {
        mailboxes,
        queue: { ...queue, nextSendAt: state?.nextSendAt ? state.nextSendAt.toISOString() : null },
        lastSender: state?.lastSender || null,
        recentFailures: recentFailures.map((f) => ({ ...f, createdAt: new Date(f.createdAt).toISOString() })),
    };
}
