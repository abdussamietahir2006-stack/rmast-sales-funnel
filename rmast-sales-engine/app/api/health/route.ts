import { NextResponse } from "next/server";
import { pingDb } from "@/lib/db";

export async function GET() {
    try {
        await pingDb();
        return NextResponse.json(
            { status: "ok", db: "connected" },
            { headers: { "Cache-Control": "no-store" } }
        );
    } catch (error) {
        console.error("[health]", error);
        // Public endpoint — report the failure without leaking the connection
        // string or internal hostnames that a driver error would include.
        return NextResponse.json(
            { status: "error", db: "unreachable" },
            { status: 503 }
        );
    }
}
