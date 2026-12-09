import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

/**
 * Duplicate leads, grouped by normalized company name + market.
 *
 * The grouping runs in the database rather than by loading every lead into
 * memory, and only groups with more than one member come back — the old
 * version pulled the whole collection (including generated demo pages) to
 * throw almost all of it away.
 */
export async function GET() {
    try {
        const db = await getDb();

        // Group key: the company name with everything but letters and digits
        // stripped (so "Joe's Diner" and "Joe Diner" collide) plus the market.
        // Computed here rather than read from `dedupeKey` so leads created
        // before that field existed are still compared.
        const groups = await db.sql<{ ids: string[] }[]>`
            select array_agg("_id" order by "createdAt") as ids
            from leads
            group by regexp_replace(lower(coalesce("companyName", '')), '[^a-z0-9]', '', 'g')
                     || '|' || lower(coalesce("market", ''))
            having count(*) > 1
            order by count(*) desc
            limit 200`;

        const leads = await db
            .collection("leads")
            .find(
                { _id: { $in: groups.flatMap((g) => g.ids) } },
                {
                    projection: {
                        companyName: 1, niche: 1, market: 1, location: 1, website: 1,
                        email: 1, phone: 1, status: 1, createdAt: 1,
                    },
                }
            )
            .toArray();
        const byId = new Map(leads.map((lead) => [lead._id, lead]));

        return NextResponse.json({
            duplicateGroups: groups.map((g) => g.ids.map((id) => byId.get(id)).filter(Boolean)),
        });
    } catch (error) {
        console.error("[leads/duplicates]", error);
        return NextResponse.json(
            { error: "Could not load duplicates" },
            { status: 500 }
        );
    }
}
