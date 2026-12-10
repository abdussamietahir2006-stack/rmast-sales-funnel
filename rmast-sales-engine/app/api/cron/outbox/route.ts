import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { authorizeEngine } from "@/lib/engine";
import { processOutbox } from "@/lib/outbox";

/**
 * Sends the outreach emails that are due, one at a time and 2-5 minutes
 * apart. Called every 5 minutes by the GitHub Actions workflow
 * .github/workflows/send-queue.yml, with `Authorization: Bearer CRON_SECRET`.
 * Each call works for up to ~4 minutes, waiting out the gap between sends.
 */
export const maxDuration = 300;

const BUDGET_MS = 240_000;

async function run(request: Request) {
    if (!authorizeEngine(request)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        const result = await processOutbox(await getDb(), { budgetMs: BUDGET_MS });
        return NextResponse.json({ ok: true, ...result });
    } catch (error) {
        console.error("[cron/outbox]", error);
        return NextResponse.json({ error: String(error) }, { status: 500 });
    }
}

export const GET = run;
export const POST = run;
