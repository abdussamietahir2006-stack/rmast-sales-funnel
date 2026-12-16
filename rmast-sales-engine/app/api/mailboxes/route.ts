import { after, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { drainNeeded, kickOutbox, MAX_DAILY_CAP, outreachStatus, setDailyCap } from "@/lib/outbox";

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

/** Sets how many first-contact emails each mailbox may send per day. */
export async function POST(request: Request) {
    try {
        const body = await request.json().catch(() => ({}));
        const db = await getDb();
        const cap = await setDailyCap(db, body?.dailyCap);
        if (cap === null) {
            return NextResponse.json({ error: `Enter a whole number from 1 to ${MAX_DAILY_CAP}.` }, { status: 400 });
        }
        // A higher cap may free emails held for tomorrow: release them now.
        await db.sql`
            update outbox set "notBefore" = now(), "lastError" = null
            where "status" = 'queued' and "kind" = 'first' and "notBefore" > now() and "lastError" like '%cap of%'`;
        after(async () => {
            if (await drainNeeded(db)) await kickOutbox();
        });
        return NextResponse.json({ dailyCap: cap });
    } catch (error) {
        console.error("[mailboxes POST]", error);
        return NextResponse.json({ error: "Could not save the daily cap" }, { status: 500 });
    }
}
