import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { outreachStatus } from "@/lib/outbox";

/** Sender mailbox health, today's counts and the send queue, for the
 *  dashboard (behind the operator's login, like every non-public route). */
export async function GET() {
    try {
        return NextResponse.json(await outreachStatus(await getDb()));
    } catch (error) {
        console.error("[mailboxes]", error);
        return NextResponse.json({ error: "Could not load mailbox status" }, { status: 500 });
    }
}
