import { after, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { authorizeEngine } from "@/lib/engine";
import { drainOutbox, kickOutbox } from "@/lib/outbox";

/**
 * Sends the outreach emails that are due, one at a time: the two mailboxes
 * take turns and each waits 5 minutes between its own emails.
 *
 * Answers at once and drains in the background for up to ~4 minutes. If
 * emails are still waiting, it then starts a fresh run of itself, so the
 * queue keeps moving with nothing external polling it. Only one drain runs
 * at a time (a lease in the database). Started by queueing an email, by the
 * dashboard, by the daily cron and by .github/workflows/send-queue.yml,
 * always with `Authorization: Bearer CRON_SECRET`.
 */
export const maxDuration = 300;

const BUDGET_MS = 240_000;

async function run(request: Request) {
    if (!authorizeEngine(request)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    after(async () => {
        try {
            const result = await drainOutbox(await getDb(), BUDGET_MS);
            if (!result.busy) {
                console.log(`[cron/outbox] sent ${result.sent}, failed ${result.failed}, mailbox failures ${result.mailboxFailures}${result.more ? "; handing over" : ""}`);
            }
            if (result.more) await kickOutbox();
        } catch (error) {
            console.error("[cron/outbox]", error);
        }
    });
    return NextResponse.json({ ok: true, started: true }, { status: 202 });
}

export const GET = run;
export const POST = run;
