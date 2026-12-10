import { Db, ObjectId } from "@/lib/db";
import { Lead, logActivity } from "@/lib/pipeline";
import { signValue } from "@/lib/signing";
import { publicAppUrl, withPublicLinks } from "@/lib/app-url";
import { mailboxConfig, STOP_LINE, transportFor, type MailboxId } from "@/lib/mailboxes";
import { enqueueEmail } from "@/lib/outbox";

/**
 * Outbound message delivery.
 *
 * The messages route used to log a message, mark the lead Contacted, and send
 * nothing — the funnel had no exit. Email goes out through two sender
 * mailboxes in turn (Spacemail and Gmail, via the queue in lib/outbox.ts) and
 * WhatsApp through the Meta Cloud API, both gated behind their credentials so
 * an unconfigured deployment fails loudly rather than pretending to have sent.
 *
 * Cold outreach is regulated (GDPR/PECR in the EU and UK, CASL in Canada,
 * CAN-SPAM in the US). Two guards sit in front of every send:
 *   - a human approval step, so nothing is auto-sent unreviewed, and
 *   - a suppression list, so an unsubscribe is honoured permanently.
 */

export const AUTO_SEND_CHANNELS = ["email", "whatsapp"] as const;
export const MANUAL_CHANNELS = ["instagram", "facebook", "linkedin"] as const;
export const ALL_CHANNELS = [...AUTO_SEND_CHANNELS, ...MANUAL_CHANNELS];

export type Channel = (typeof ALL_CHANNELS)[number];

export interface SendResult {
    ok: boolean;
    message: string;
    /** Provider-side id, stored so webhook events can be matched back. */
    providerMessageId?: string;
    /** True when the failure is configuration, not a transient error. */
    notConfigured?: boolean;
    /** True when an email was queued to go out later, not sent yet. */
    queued?: boolean;
}

function appUrl(): string {
    return publicAppUrl();
}

export function unsubscribeUrl(leadId: string): string {
    return `${appUrl()}/api/public/unsubscribe?token=${signValue("unsubscribe", leadId)}`;
}

// --- Suppression ----------------------------------------------------------

/** True when this lead has opted out and must not be contacted again. */
export async function isSuppressed(db: Db, lead: Lead): Promise<boolean> {
    if (lead.optedOut) return true;
    if (!lead.email) return false;

    const hit = await db
        .collection("suppressions")
        .findOne({ email: String(lead.email).toLowerCase() });

    return hit !== null;
}

export async function suppressLead(
    db: Db,
    leadId: string,
    email: string | undefined,
    reason: string
): Promise<void> {
    await db.collection("leads").updateOne(
        { _id: new ObjectId(leadId) },
        {
            $set: {
                optedOut: true,
                optedOutAt: new Date().toISOString(),
                optedOutReason: reason,
            },
        }
    );

    if (email) {
        await db.collection("suppressions").updateOne(
            { email: email.toLowerCase() },
            {
                $set: { email: email.toLowerCase(), reason },
                $setOnInsert: { createdAt: new Date().toISOString() },
            },
            { upsert: true }
        );
    }

    // Nothing still waiting in the queue goes out either, from either mailbox.
    await db.sql`
        update outbox set "status" = 'cancelled', "lastError" = ${`Opted out (${reason})`}
        where "leadId" = ${leadId} and "status" = 'queued'`;

    await logActivity(db, leadId, "opted_out", `Opted out of outreach (${reason})`);
}

// --- Email ------------------------------------------------------------------

/** Splits a generated message into a subject line and body. */
function splitSubject(content: string, companyName: string): {
    subject: string;
    body: string;
} {
    const match = content.match(/^\s*subject:\s*(.+?)\r?\n([\s\S]*)$/i);
    if (match) {
        return { subject: match[1].trim(), body: match[2].trim() };
    }
    return { subject: `A quick note about ${companyName}`, body: content.trim() };
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

export interface EmailOptions {
    /** Message-ID of an earlier email in the thread, so a follow-up shows up
     *  as a reply to it in the recipient's inbox. */
    inReplyTo?: string;
}

/** A 1x1 image whose URL records that this email was opened. Signed, so
 *  nobody can fake opens for a message by guessing ids. */
function trackingPixel(trackingId: string): string {
    const src = `${appUrl()}/api/public/track/open?t=${encodeURIComponent(signValue("open", trackingId))}`;
    return `<img src="${src}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0">`;
}

export interface ComposedEmail {
    subject: string;
    html: string;
    text: string;
    headers: Record<string, string>;
}

/**
 * The email as it goes out: subject, HTML and plain text, each ending with
 * the one-line STOP opt-out and the unsubscribe link. Pure, so it's testable.
 */
export function composeEmail(
    content: string,
    companyName: string,
    opts: { optOutUrl: string; trackingPixelHtml?: string }
): ComposedEmail {
    // Drafts written before deployment may still carry localhost links.
    const { subject, body } = splitSubject(withPublicLinks(content), companyName);
    const html = `${body
        .split(/\n{2,}/)
        .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
        .join("\n")}
<p style="font-size:12px;color:#6b7280;margin-top:24px">
  ${escapeHtml(STOP_LINE)} Or <a href="${opts.optOutUrl}">unsubscribe here</a>.
</p>${opts.trackingPixelHtml ? `\n${opts.trackingPixelHtml}` : ""}`;
    const text = `${body}\n\n${STOP_LINE}\nUnsubscribe: ${opts.optOutUrl}`;
    return {
        subject,
        html,
        text,
        headers: {
            // Required for bulk mail by Gmail and Yahoo, and the clearest
            // opt-out signal under CAN-SPAM and PECR.
            "List-Unsubscribe": `<${opts.optOutUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
    };
}

/** The outreach email for one lead, with its open-tracking pixel. */
export function composeLeadEmail(lead: Lead, content: string, trackingId: string): ComposedEmail {
    return composeEmail(content, lead.companyName, {
        optOutUrl: unsubscribeUrl(lead._id.toString()),
        trackingPixelHtml: trackingPixel(trackingId),
    });
}

/**
 * A website notification (a booked call, ...) to the operator. Always to
 * info@rmaststudio.com (NOTIFY_TO) and always from mailbox A (Spacemail):
 * only outreach rotates. Never throws; a failed notice is logged.
 */
export async function sendNotification(subject: string, text: string): Promise<boolean> {
    const sender = mailboxConfig("A");
    if (!sender) {
        console.warn("[notify] Spacemail (SMTP_*) is not configured; notification not sent:", subject);
        return false;
    }
    const to = process.env.NOTIFY_TO?.trim() || "info@rmaststudio.com";
    try {
        await transportFor(sender).sendMail({ from: sender.from, to, subject, text });
        return true;
    } catch (error) {
        console.error(`[notify] Spacemail (${sender.from.address}) could not send "${subject}":`, error);
        return false;
    }
}

// --- WhatsApp (Meta Cloud API) --------------------------------------------

async function sendWhatsApp(lead: Lead, content: string): Promise<SendResult> {
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

    if (!token || !phoneNumberId) {
        return {
            ok: false,
            notConfigured: true,
            message:
                "WhatsApp sending is not configured. Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID to enable it.",
        };
    }

    if (!lead.phone) {
        return { ok: false, message: "This lead has no phone number." };
    }

    const to = String(lead.phone).replace(/[^\d]/g, "");
    if (!to) {
        return { ok: false, message: "This lead's phone number is not dialable." };
    }

    const version = process.env.WHATSAPP_API_VERSION || "v21.0";
    const res = await fetch(
        `https://graph.facebook.com/${version}/${phoneNumberId}/messages`,
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to,
                type: "text",
                text: { preview_url: true, body: content },
            }),
            signal: AbortSignal.timeout(20_000),
        }
    );

    if (!res.ok) {
        const detail = await res.text().catch(() => "");
        return {
            ok: false,
            message: `WhatsApp API rejected the send: ${res.status} ${detail}`,
        };
    }

    const data = await res.json().catch(() => ({}));
    return {
        ok: true,
        message: `WhatsApp message sent to ${to}`,
        providerMessageId: data?.messages?.[0]?.id,
    };
}

// --- Entry point ----------------------------------------------------------

/**
 * Records a message that went out: the message itself, the lead moving to
 * Contacted, and the activity entry. Used for every channel; email calls it
 * from the queue once the send has actually happened.
 */
export async function recordOutbound(
    db: Db,
    lead: Lead,
    channel: Channel,
    content: string,
    sent: { messageObjectId?: ObjectId; providerMessageId?: string; mailbox?: MailboxId }
): Promise<void> {
    const leadId = lead._id.toString();

    await db.collection("messages").insertOne({
        // Chosen before sending, so the email's tracking pixel points at it.
        _id: sent.messageObjectId || new ObjectId(),
        leadId,
        channel,
        direction: "outbound",
        content,
        providerMessageId: sent.providerMessageId,
        deliveredVia: AUTO_SEND_CHANNELS.includes(channel as never) ? "api" : "manual",
        ...(sent.mailbox ? { mailbox: sent.mailbox } : {}),
        sentAt: new Date().toISOString(),
    });

    // Only move status forward, never backward — e.g. don't demote a
    // "Qualified" lead back to "Contacted" if they get a follow-up message.
    const forwardableStatuses = ["New", "Analyzing", "Analyzed"];
    if (forwardableStatuses.includes(lead.status)) {
        await db
            .collection("leads")
            .updateOne(
                { _id: new ObjectId(leadId) },
                { $set: { status: "Contacted", firstContactedAt: new Date().toISOString() } }
            );
    }

    await logActivity(db, leadId, "contacted", `Contacted via ${channel}`);
}

/**
 * Delivers one message and records it.
 *
 * Email joins the outreach queue (sent right away when it's free, otherwise
 * within minutes, from the lead's mailbox). `instagram`, `facebook` and
 * `linkedin` have no unattended-send API for cold outreach, so those are
 * recorded as sent-by-hand rather than dispatched.
 */
export async function sendMessage(
    db: Db,
    lead: Lead,
    channel: Channel,
    content: string,
    emailOptions: EmailOptions = {}
): Promise<SendResult> {
    if (await isSuppressed(db, lead)) {
        return {
            ok: false,
            message: "This lead has opted out of contact and cannot be messaged.",
        };
    }

    if (channel === "email") {
        return enqueueEmail(db, lead, content, emailOptions);
    }

    const result: SendResult =
        channel === "whatsapp"
            ? await sendWhatsApp(lead, content)
            : { ok: true, message: `Logged as manually sent on ${channel}.` };

    if (!result.ok) return result;

    await recordOutbound(db, lead, channel, content, { providerMessageId: result.providerMessageId });
    return result;
}
