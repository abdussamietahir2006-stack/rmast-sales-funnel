import { after, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { drainNeeded, kickOutbox, outreachStatus } from "@/lib/outbox";

/** Sender mailbox health, today's counts and the send queue, for the
 *  dashboard (behind the operator's login, like every non-public route).
 *  The dashboard polls this every minute, so it also restarts the send
 *  queue if emails are due and no drain is running. */
export async function GET() {
    try {
        const db = await getDb();
        after(async () => {
            if (await drainNeeded(db)) await kickOutbox();
        });
        return NextResponse.json(await outreachStatus(db));
    } catch (error) {
        console.error("[mailboxes]", error);
        return NextResponse.json({ error: "Could not load mailbox status" }, { status: 500 });
    }
}
