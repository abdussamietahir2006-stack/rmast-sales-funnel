import type { Db } from "@/lib/db";
import { logActivity } from "@/lib/pipeline";

/**
 * Emails carry no open-tracking pixel (a hidden remote image is a spam
 * signal for cold email). Instead, a visit to the lead's demo or audit page
 * counts as an open of the latest email we sent them: it adds to that
 * email's openCount and sets firstOpenedAt / lastOpenedAt, the same fields
 * the pixel used to fill, so the follow-up rules in lib/engine.ts and the
 * dashboard's open counts keep working unchanged.
 */
export async function recordPageViewAsOpen(db: Db, leadId: string, page: "demo" | "audit"): Promise<void> {
    const latest = await db
        .collection("messages")
        .findOne(
            { leadId, channel: "email", direction: "outbound" },
            { sort: { sentAt: -1 }, projection: { _id: 1, firstOpenedAt: 1 } }
        );
    // Not emailed yet (e.g. the operator previewing the page): nothing to count.
    if (!latest) return;

    const now = new Date().toISOString();
    await db.collection("messages").updateOne({ _id: latest._id }, { $inc: { openCount: 1 }, $set: { lastOpenedAt: now } });
    if (!latest.firstOpenedAt) {
        const first = await db
            .collection("messages")
            .updateOne({ _id: latest._id, firstOpenedAt: { $exists: false } }, { $set: { firstOpenedAt: now } });
        if (first.modifiedCount === 1) {
            await logActivity(db, leadId, "email_opened", `Email counted as opened (${page} page viewed)`);
        }
    }
}
