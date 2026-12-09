// Copies every collection from MongoDB (rmast) into the Supabase tables made
// by supabase/migrations/0001_init.sql.
//
//   node scripts/migrate-mongo-to-supabase.mjs            copy everything
//   node scripts/migrate-mongo-to-supabase.mjs --dry-run  convert + report, write nothing
//   node scripts/migrate-mongo-to-supabase.mjs --mirror   also delete Supabase rows
//                                                         that aren't in MongoDB
//
// Safe to run again: rows are upserted by _id, so a second run only adds
// what's new and refreshes what changed. Use --mirror for the final
// switch-over, so Supabase ends up an exact copy (test rows and anything
// deleted in MongoDB since the last copy are removed too).
// MongoDB is only ever read.

import { createRequire } from "module";
import fs from "fs";

const require = createRequire(import.meta.url);
const { MongoClient, ObjectId } = require("mongodb");
const postgres = require("postgres");

const DRY = process.argv.includes("--dry-run");
const MIRROR = process.argv.includes("--mirror");
const BATCH = 200;

const env = Object.fromEntries(
    fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8")
        .split(/\r?\n/)
        .filter((l) => /^[A-Z_]+=/.test(l))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"(.*)"$/, "$1")])
);

// Parents before children, so foreign keys resolve.
const ORDER = [
    "campaigns", "leads", "messages", "activities", "notes", "callNotes",
    "appointments", "retiredLeads", "suppressions", "unmatchedInbound",
    "engine_runs", "dailyLeadPlans", "goals", "customFeatures", "settings",
    "auth", "rateLimits",
];
// Child tables whose leadId must point at a copied lead.
const LEAD_CHILDREN = new Set(["messages", "activities", "notes", "callNotes", "appointments"]);

const mongo = await new MongoClient(env.MONGODB_URI).connect();
const mdb = mongo.db("rmast");
const sql = postgres(env.SUPABASE_DB_URL, { prepare: false, max: 3, onnotice: () => {} });

// Column name -> Postgres type, per table.
const colRows = await sql`
    select table_name, column_name, data_type, is_nullable, column_default
    from information_schema.columns where table_schema = 'public'`;
const COLUMNS = {};
// Value to use when a document lacks a NOT NULL column that has a default
// (e.g. older leads have no auditViewCount): mirrors the column default.
const FILL = {};
for (const r of colRows) {
    (COLUMNS[r.table_name] ??= {})[r.column_name] = r.data_type;
    if (r.is_nullable === "NO" && r.column_default && r.column_name !== "_id") {
        const d = r.column_default;
        const value =
            r.data_type === "integer" || r.data_type === "bigint" ? Number(d) :
            r.data_type === "boolean" ? d === "true" :
            r.data_type === "jsonb" ? sql.json(JSON.parse(d.replace(/^'(.*)'::jsonb$/, "$1"))) :
            r.data_type.startsWith("timestamp") ? new Date() :
            d.replace(/^'(.*)'::text$/, "$1");
        (FILL[r.table_name] ??= {})[r.column_name] = value;
    }
}

const mongoNames = new Set((await mdb.listCollections().toArray()).map((c) => c.name));

function plain(v) {
    // Turn BSON values into plain JSON-able values, recursively.
    if (v === null || v === undefined) return v;
    if (v instanceof ObjectId || v?._bsontype === "ObjectId") return v.toHexString();
    if (v instanceof Date) return v.toISOString();
    if (Array.isArray(v)) return v.map(plain);
    if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
    return v;
}

function convert(value, type, problems, where) {
    if (value === null || value === undefined || value === "") {
        return type.startsWith("timestamp") || type === "integer" || type === "bigint" ? null : value ?? null;
    }
    const v = plain(value);
    switch (type) {
        case "jsonb":
            return sql.json(v);
        case "timestamp with time zone": {
            const d = typeof v === "number" ? new Date(v) : new Date(String(v));
            if (Number.isNaN(d.getTime())) {
                problems.push(`${where}: unreadable date "${String(v).slice(0, 40)}", left empty`);
                return null;
            }
            return d;
        }
        case "integer":
        case "bigint": {
            const n = Number(v);
            if (!Number.isFinite(n)) {
                problems.push(`${where}: not a number "${String(v).slice(0, 40)}", left empty`);
                return null;
            }
            return Math.round(n);
        }
        case "boolean":
            return v === true || v === "true";
        default:
            return typeof v === "object" ? JSON.stringify(v) : String(v);
    }
}

const report = [];
const copiedLeadIds = new Set();
const copiedCampaignIds = new Set();

for (const table of ORDER) {
    const cols = COLUMNS[table];
    if (!cols) { report.push({ table, note: "no such Supabase table" }); continue; }
    if (!mongoNames.has(table)) { report.push({ table, mongo: 0, copied: 0, note: "no Mongo collection" }); continue; }

    const docs = await mdb.collection(table).find({}).toArray();
    const problems = [];
    const unknown = new Map();
    let skipped = 0;
    const rows = [];

    for (const raw of docs) {
        const doc = plain(raw);
        const id = String(doc._id);
        const row = {};
        const extra = {};

        if (table === "rateLimits") {
            // Short-lived counters; give them an expiry 1 hour out.
            doc.expiresAt ??= new Date(Date.now() + 3600_000).toISOString();
        }
        if (table === "unmatchedInbound") {
            doc.payload = { ...doc };
            delete doc.payload._id;
        }

        for (const [k, v] of Object.entries(doc)) {
            if (k in cols && k !== "extra") row[k] = convert(v, cols[k], problems, `${table} ${id} ${k}`);
            else if ("extra" in cols) extra[k] = plain(v);
            else if (table !== "unmatchedInbound") unknown.set(k, (unknown.get(k) || 0) + 1);
        }
        // Fields without a column of their own, same as lib/db.ts stores them.
        if ("extra" in cols) row.extra = sql.json(extra);
        if (table === "leads") {
            if (row.campaignId && !copiedCampaignIds.has(row.campaignId)) {
                problems.push(`lead ${id}: campaign ${row.campaignId} no longer exists, campaign link cleared`);
                row.campaignId = null;
            }
            row.companyName ||= "(no name)";
            row.status ||= "New";
        }
        if (LEAD_CHILDREN.has(table) && !copiedLeadIds.has(String(row.leadId))) {
            skipped++; // belongs to a lead that was deleted
            continue;
        }
        if (table === "messages") row.content ??= "";
        if (table === "notes") row.content ??= "";

        rows.push(row);
        if (table === "leads") copiedLeadIds.add(id);
        if (table === "campaigns") copiedCampaignIds.add(id);
    }

    let written = 0;
    if (!DRY && rows.length) {
        // Every row gets the same column list so one INSERT covers a batch.
        const allCols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
        const fill = FILL[table] || {};
        for (const r of rows) {
            for (const c of allCols) {
                if (r[c] === undefined || (r[c] === null && c in fill)) r[c] = c in fill ? fill[c] : null;
            }
        }
        const updates = allCols.filter((c) => c !== "_id");
        for (let i = 0; i < rows.length; i += BATCH) {
            const chunk = rows.slice(i, i + BATCH);
            await sql`
                insert into ${sql(table)} ${sql(chunk, allCols)}
                on conflict ("_id") do update set
                ${sql.unsafe(updates.map((c) => `"${c}" = excluded."${c}"`).join(", "))}`;
            written += chunk.length;
        }
    }

    let removed = 0;
    if (MIRROR && !DRY) {
        // Keep exactly the rows just copied; everything else goes.
        const ids = rows.map((r) => String(r._id));
        const gone = await sql`delete from ${sql(table)} where not ("_id" = any(${ids}::text[])) returning "_id"`;
        removed = gone.length;
    }

    const [{ n }] = DRY ? [{ n: "-" }] : await sql`select count(*)::int as n from ${sql(table)}`;
    report.push({
        table,
        mongo: docs.length,
        copied: DRY ? `${rows.length} (dry)` : written,
        inSupabase: n,
        skippedOrphans: skipped || "",
        ...(MIRROR ? { removedFromSupabase: removed } : {}),
        unknownFields: [...unknown.keys()].join(" ") || "",
    });
    for (const p of problems.slice(0, 5)) console.log("  !", p);
    if (problems.length > 5) console.log(`  ! ...and ${problems.length - 5} more in ${table}`);
}

console.table(report);
await mongo.close();
await sql.end();
