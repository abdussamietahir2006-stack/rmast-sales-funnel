import { randomBytes } from "crypto";
import postgres from "postgres";

/**
 * Database access, backed by Supabase Postgres.
 *
 * The app was written against MongoDB. Rather than rewrite ~200 queries
 * across 60 files, this module exposes the small slice of the Mongo driver
 * API the app actually uses (find / findOne / count / insert / update /
 * delete, with $set $inc $unset $setOnInsert and the usual query operators)
 * and translates each call into SQL. All Postgres knowledge lives here.
 *
 * Mapping (see supabase/migrations):
 * - a collection is a table, a field is a camelCase column;
 * - `_id` is a 24-char hex string, so ids from the Mongo era stay valid;
 * - fields without a column of their own live in the table's `extra` jsonb
 *   and are merged back into the document when it is read;
 * - timestamps come back as ISO strings and NULL columns are left out of the
 *   returned document, exactly how the Mongo documents looked.
 *
 * Reporting queries that need GROUP BY use `db.sql` (raw SQL) directly.
 */

// The documents this API returns are open-ended records, the same as the
// Mongo driver's own `Document` type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Document = { [key: string]: any };
export type WithId<T> = T & { _id: string };
export type Filter = Document;
type Sort = Record<string, 1 | -1>;
type Projection = Record<string, number | boolean>;
type Sql = postgres.Sql;
type Frag = postgres.PendingQuery<postgres.Row[]>;

// --------------------------------------------------------------- ObjectId

/**
 * Stand-in for Mongo's ObjectId: a 24-character hex id. `new ObjectId()`
 * makes a fresh one; `new ObjectId(id)` validates and wraps an existing one.
 * Anywhere an ObjectId is passed into a query it is used as its hex string.
 */
export class ObjectId {
    private readonly hex: string;

    constructor(id?: string | ObjectId) {
        if (id === undefined) {
            this.hex = randomBytes(12).toString("hex");
            return;
        }
        const s = String(id);
        if (!ObjectId.isValid(s)) throw new Error(`Invalid id: ${s.slice(0, 40)}`);
        this.hex = s.toLowerCase();
    }

    static isValid(id: unknown): boolean {
        if (id instanceof ObjectId) return true;
        return typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
    }

    toHexString(): string {
        return this.hex;
    }
    toString(): string {
        return this.hex;
    }
    toJSON(): string {
        return this.hex;
    }
    equals(other: unknown): boolean {
        return String(other).toLowerCase() === this.hex;
    }
}

// ------------------------------------------------------------- connection

declare global {
    var _pgSql: Sql | undefined;
    var _pgColumns: Promise<Map<string, Map<string, string>>> | undefined;
}

function getSql(): Sql {
    if (!global._pgSql) {
        const url = process.env.SUPABASE_DB_URL;
        if (!url) throw new Error("Missing SUPABASE_DB_URL in .env.local");
        // One small pool per process, shared by every route. `prepare: false`
        // is required by Supabase's transaction pooler (port 6543).
        global._pgSql = postgres(url, {
            prepare: false,
            max: 5,
            idle_timeout: 20,
            connect_timeout: 10,
            onnotice: () => {},
        });
    }
    return global._pgSql;
}

/** table -> (column -> Postgres data_type), read once per process. */
function loadColumns(sql: Sql): Promise<Map<string, Map<string, string>>> {
    if (!global._pgColumns) {
        global._pgColumns = sql<{ table_name: string; column_name: string; data_type: string }[]>`
            select table_name, column_name, data_type
            from information_schema.columns
            where table_schema = 'public'`
            .then((rows) => {
                const map = new Map<string, Map<string, string>>();
                for (const r of rows) {
                    if (!map.has(r.table_name)) map.set(r.table_name, new Map());
                    map.get(r.table_name)!.set(r.column_name, r.data_type);
                }
                return map;
            })
            .catch((error) => {
                global._pgColumns = undefined; // retry on the next request
                throw error;
            });
    }
    return global._pgColumns;
}

// ---------------------------------------------------------------- helpers

const CAST: Record<string, string> = {
    text: "text",
    integer: "int4",
    bigint: "int8",
    boolean: "bool",
    jsonb: "jsonb",
    "timestamp with time zone": "timestamptz",
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date) &&
        !(v instanceof RegExp) && !(v instanceof ObjectId);
}

/** ObjectIds become hex strings, recursively; everything else is kept. */
function normalize(v: unknown): unknown {
    if (v instanceof ObjectId) return v.toHexString();
    if (v && typeof v === "object" && "toHexString" in v && typeof v.toHexString === "function") {
        return (v as { toHexString(): string }).toHexString();
    }
    if (Array.isArray(v)) return v.map(normalize);
    if (isPlainObject(v)) {
        return Object.fromEntries(
            Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, normalize(x)])
        );
    }
    return v;
}

function joinFrags(sql: Sql, frags: Frag[], sep: "and" | "or" | ","): Frag {
    if (frags.length === 0) return sep === "or" ? sql`false` : sql`true`;
    return frags.reduce((acc, f) =>
        sep === "," ? sql`${acc}, ${f}` : sep === "and" ? sql`${acc} and ${f}` : sql`${acc} or ${f}`
    );
}

// ------------------------------------------------------------- collection

interface FindOptions {
    projection?: Projection;
    sort?: Sort;
    limit?: number;
    skip?: number;
}

interface UpdateResult {
    acknowledged: true;
    matchedCount: number;
    modifiedCount: number;
    upsertedCount: number;
    upsertedId: string | null;
}

class Table {
    constructor(
        readonly sql: Sql,
        readonly name: string,
        readonly columns: Map<string, string>
    ) {}

    get hasExtra(): boolean {
        return this.columns.has("extra");
    }

    /** SQL value for `value`, cast to the column's type. */
    param(value: unknown, type: string): Frag {
        const { sql } = this;
        const v = normalize(value);
        if (v === null || v === undefined) return sql`null`;
        switch (type) {
            case "jsonb":
                return sql`${sql.json(v as postgres.JSONValue)}::jsonb`;
            case "integer":
            case "bigint": {
                const n = Math.round(Number(v));
                return Number.isFinite(n) ? sql`${n}::${sql.unsafe(CAST[type])}` : sql`null`;
            }
            case "boolean":
                return sql`${v === true || v === "true"}::bool`;
            case "timestamp with time zone": {
                const d = v instanceof Date ? v : typeof v === "number" ? new Date(v) : new Date(String(v));
                if (Number.isNaN(d.getTime())) {
                    if (v !== "") console.warn(`[db] ${this.name}: unreadable date "${String(v).slice(0, 40)}" stored as null`);
                    return sql`null`;
                }
                return sql`${d.toISOString()}::timestamptz`;
            }
            default:
                return sql`${typeof v === "object" ? JSON.stringify(v) : String(v)}::text`;
        }
    }

    /** SQL expression reading `path` (a field, "a.b" path or extra field). */
    expr(path: string): { frag: Frag; type: string } {
        const { sql } = this;
        if (path === "_id" || this.columns.has(path)) {
            return { frag: sql`${sql(path)}`, type: this.columns.get(path) || "text" };
        }
        const [root, ...rest] = path.split(".");
        if (rest.length && this.columns.get(root) === "jsonb") {
            return { frag: sql`(${sql(root)} #>> ${rest}::text[])`, type: "json-text" };
        }
        if (this.hasExtra) {
            return { frag: sql`("extra" #>> ${path.split(".")}::text[])`, type: "json-text" };
        }
        return { frag: sql`null::text`, type: "text" };
    }

    /** Value to compare against an expression of `type`. */
    compareValue(value: unknown, type: string): Frag {
        if (type === "json-text") {
            const v = normalize(value);
            return this.sql`${typeof v === "object" ? JSON.stringify(v) : String(v)}::text`;
        }
        return this.param(value, type);
    }

    where(filter: Filter = {}): Frag {
        const { sql } = this;
        const parts: Frag[] = [];
        for (const [key, value] of Object.entries(filter)) {
            if (value === undefined) continue;
            if (key === "$or" || key === "$and" || key === "$nor") {
                const subs = (value as Filter[]).map((f) => sql`(${this.where(f)})`);
                const joined = joinFrags(sql, subs, key === "$and" ? "and" : "or");
                parts.push(key === "$nor" ? sql`not (${joined})` : sql`(${joined})`);
                continue;
            }
            if (key.startsWith("$")) throw new Error(`[db] unsupported query operator ${key}`);
            parts.push(this.condition(key, value));
        }
        return joinFrags(sql, parts, "and");
    }

    condition(path: string, value: unknown): Frag {
        const { sql } = this;
        const { frag: e, type } = this.expr(path);
        const numeric = (v: unknown) => type === "json-text" && typeof v === "number";
        const lhs = (v: unknown) => (numeric(v) ? sql`(${e})::numeric` : e);
        const rhs = (v: unknown) => (numeric(v) ? sql`${v as number}::numeric` : this.compareValue(v, type));

        if (value instanceof RegExp) return this.regex(e, value.source, value.flags);
        if (value === null) return sql`${e} is null`;
        if (!isPlainObject(value) || !Object.keys(value).some((k) => k.startsWith("$"))) {
            return sql`${lhs(value)} = ${rhs(value)}`;
        }

        const ops: Frag[] = [];
        const o = value as Record<string, unknown>;
        for (const [op, v] of Object.entries(o)) {
            switch (op) {
                case "$eq":
                    ops.push(v === null ? sql`${e} is null` : sql`${lhs(v)} = ${rhs(v)}`);
                    break;
                case "$ne":
                    ops.push(v === null ? sql`${e} is not null` : sql`${lhs(v)} is distinct from ${rhs(v)}`);
                    break;
                case "$gt":
                    ops.push(sql`${lhs(v)} > ${rhs(v)}`);
                    break;
                case "$gte":
                    ops.push(sql`${lhs(v)} >= ${rhs(v)}`);
                    break;
                case "$lt":
                    ops.push(sql`${lhs(v)} < ${rhs(v)}`);
                    break;
                case "$lte":
                    ops.push(sql`${lhs(v)} <= ${rhs(v)}`);
                    break;
                case "$in":
                case "$nin": {
                    const list = (v as unknown[]).map(normalize);
                    const hasNull = list.some((x) => x === null || x === undefined);
                    const values = list.filter((x) => x !== null && x !== undefined).map((x) =>
                        typeof x === "object" ? JSON.stringify(x) : String(x)
                    );
                    const inList = values.length ? sql`(${e})::text = any(${values}::text[])` : sql`false`;
                    const matched = hasNull ? sql`(${inList} or ${e} is null)` : inList;
                    ops.push(op === "$in" ? matched : sql`not coalesce(${matched}, false)`);
                    break;
                }
                case "$exists":
                    ops.push(v ? sql`${e} is not null` : sql`${e} is null`);
                    break;
                case "$regex": {
                    const src = v instanceof RegExp ? v.source : String(v);
                    const flags = (v instanceof RegExp ? v.flags : "") + String(o.$options || "");
                    ops.push(this.regex(e, src, flags));
                    break;
                }
                case "$options":
                    break; // read together with $regex
                case "$type":
                    if (v === "number") {
                        ops.push(type === "integer" || type === "bigint"
                            ? sql`${e} is not null`
                            : sql`${e} ~ '^-?[0-9.]+$'`);
                    } else if (v === "string") {
                        ops.push(sql`${e} is not null`);
                    } else {
                        throw new Error(`[db] unsupported $type ${String(v)}`);
                    }
                    break;
                default:
                    throw new Error(`[db] unsupported query operator ${op}`);
            }
        }
        return joinFrags(sql, ops, "and");
    }

    regex(e: Frag, source: string, flags: string): Frag {
        // JS and Postgres regex syntax agree on everything this app uses.
        return flags.includes("i") ? this.sql`(${e})::text ~* ${source}` : this.sql`(${e})::text ~ ${source}`;
    }

    orderBy(sort?: Sort): Frag {
        const { sql } = this;
        if (!sort || Object.keys(sort).length === 0) return sql``;
        const parts = Object.entries(sort).map(([key, dir]) => {
            // Mongo's _id order is insertion order; here that's createdAt.
            const path = key === "_id" && this.columns.has("createdAt") ? "createdAt" : key;
            const { frag } = this.expr(path);
            // Mongo puts missing values first ascending and last descending.
            return dir === -1 ? sql`${frag} desc nulls last` : sql`${frag} asc nulls first`;
        });
        // Rows that tie (e.g. leads imported in the same millisecond) come
        // back in id order, so pages are stable and match Mongo's order.
        if (!("_id" in sort)) parts.push(sql`"_id" asc`);
        return sql`order by ${joinFrags(sql, parts, ",")}`;
    }

    /** What to select, plus a pruning step for paths Postgres can't trim. */
    selectList(projection?: Projection): { select: Frag; keep?: string[]; drop?: string[] } {
        const { sql } = this;
        const all = [...this.columns.keys()];
        const entries = Object.entries(projection || {});
        if (entries.length === 0) return { select: sql`${sql(all)}` };

        const includeId = !entries.some(([k, v]) => k === "_id" && !v);
        const included = entries.filter(([k, v]) => v && k !== "_id").map(([k]) => k);

        if (included.length > 0) {
            // root column -> the keys wanted inside it ("*" = the whole column)
            const wanted = new Map<string, Set<string>>();
            if (includeId) wanted.set("_id", new Set(["*"]));
            for (const k of included) {
                const [root, ...rest] = k.split(".");
                const col = this.columns.has(root) ? root : this.hasExtra ? "extra" : null;
                if (!col) continue;
                if (!wanted.has(col)) wanted.set(col, new Set());
                wanted.get(col)!.add(col === root && rest.length === 1 && this.columns.get(root) === "jsonb" ? rest[0] : "*");
            }
            const parts = [...wanted].map(([col, keys]) =>
                // Only some keys of a JSON column (e.g. just the email draft
                // out of every outreach draft): have Postgres send only those.
                keys.has("*")
                    ? sql`${sql(col)}`
                    : sql`nullif(jsonb_strip_nulls(jsonb_build_object(${joinFrags(sql,
                          [...keys].map((key) => sql`${key}::text, ${sql(col)} -> ${key}::text`), ",")})),
                          '{}'::jsonb) as ${sql(col)}`
            );
            return { select: joinFrags(sql, parts, ","), keep: [...(includeId ? ["_id"] : []), ...included] };
        }

        const excluded = entries.filter(([, v]) => !v).map(([k]) => k);
        const dropWhole = new Set(excluded.filter((k) => this.columns.has(k)));
        return {
            select: sql`${sql(all.filter((c) => !dropWhole.has(c)))}`,
            drop: excluded.filter((k) => !dropWhole.has(k)),
        };
    }

    /** A database row turned back into the document shape the app expects. */
    toDoc(row: postgres.Row, keep?: string[], drop?: string[]): Document {
        let doc: Document = {};
        for (const [col, raw] of Object.entries(row)) {
            if (raw === null || raw === undefined || col === "extra") continue;
            const type = this.columns.get(col);
            doc[col] =
                raw instanceof Date ? raw.toISOString() :
                type === "bigint" && typeof raw === "string" ? Number(raw) :
                raw;
        }
        if (row.extra && typeof row.extra === "object") {
            for (const [k, v] of Object.entries(row.extra as Record<string, unknown>)) {
                if (!(k in doc) && v !== null && v !== undefined) doc[k] = v;
            }
        }
        if (keep) doc = pick(doc, keep);
        if (drop) for (const path of drop) unsetPath(doc, path);
        return doc;
    }

    /** A document turned into column values (+ `extra`) for an INSERT. */
    toRow(doc: Document): Record<string, Frag> {
        const row: Record<string, Frag> = {};
        const extra: Document = {};
        for (const [k, v] of Object.entries(doc)) {
            if (v === undefined) continue;
            if (k === "_id") row._id = this.param(v, "text");
            else if (this.columns.has(k) && k !== "extra") row[k] = this.param(v, this.columns.get(k)!);
            else extra[k] = normalize(v);
        }
        if (Object.keys(extra).length > 0) {
            if (!this.hasExtra) throw new Error(`[db] ${this.name} has no column for ${Object.keys(extra).join(", ")}`);
            row.extra = this.param(extra, "jsonb");
        }
        return row;
    }
}

function pick(doc: Document, paths: string[]): Document {
    const out: Document = {};
    for (const path of paths) {
        const parts = path.split(".");
        let src: unknown = doc;
        for (const p of parts) src = src && typeof src === "object" ? (src as Document)[p] : undefined;
        if (src === undefined) continue;
        let dst = out;
        parts.slice(0, -1).forEach((p) => (dst = dst[p] ??= {}));
        dst[parts[parts.length - 1]] = src;
    }
    return out;
}

function unsetPath(doc: Document, path: string): void {
    const parts = path.split(".");
    let cur: unknown = doc;
    for (const p of parts.slice(0, -1)) cur = cur && typeof cur === "object" ? (cur as Document)[p] : undefined;
    if (cur && typeof cur === "object") delete (cur as Document)[parts[parts.length - 1]];
}

/** Sets `path` ("a.b.c") inside a plain object, creating levels as needed. */
function setPath(doc: Document, path: string, value: unknown): void {
    const parts = path.split(".");
    let cur = doc;
    for (const p of parts.slice(0, -1)) cur = cur[p] = isPlainObject(cur[p]) ? cur[p] : {};
    cur[parts[parts.length - 1]] = value;
}

export class Cursor<T extends Document = Document> implements AsyncIterable<WithId<T>> {
    private opts: FindOptions;

    constructor(
        private readonly getTable: () => Promise<Table>,
        private readonly filter: Filter,
        opts: FindOptions = {}
    ) {
        this.opts = { ...opts };
    }

    sort(sort: Sort): this {
        this.opts.sort = sort;
        return this;
    }
    skip(n: number): this {
        this.opts.skip = n;
        return this;
    }
    limit(n: number): this {
        this.opts.limit = n;
        return this;
    }
    project(projection: Projection): this {
        this.opts.projection = projection;
        return this;
    }

    private async query(): Promise<{ t: Table; q: Frag; keep?: string[]; drop?: string[] }> {
        const t = await this.getTable();
        const { sql } = t;
        const { select, keep, drop } = t.selectList(this.opts.projection);
        const limit = this.opts.limit ? sql`limit ${this.opts.limit}` : sql``;
        const offset = this.opts.skip ? sql`offset ${this.opts.skip}` : sql``;
        const q = sql`select ${select} from ${sql(t.name)} where ${t.where(this.filter)}
            ${t.orderBy(this.opts.sort)} ${limit} ${offset}`;
        return { t, q, keep, drop };
    }

    async toArray(): Promise<WithId<T>[]> {
        const { t, q, keep, drop } = await this.query();
        const rows = await q;
        return rows.map((r) => t.toDoc(r, keep, drop) as WithId<T>);
    }

    async next(): Promise<WithId<T> | null> {
        this.opts.limit = 1;
        return (await this.toArray())[0] ?? null;
    }

    async *[Symbol.asyncIterator](): AsyncIterator<WithId<T>> {
        const { t, q, keep, drop } = await this.query();
        // Streams in batches instead of loading everything at once.
        for await (const rows of q.cursor(200)) {
            for (const r of rows) yield t.toDoc(r, keep, drop) as WithId<T>;
        }
    }
}

export class Collection<T extends Document = Document> {
    constructor(private readonly db: Db, readonly name: string) {}

    private async table(): Promise<Table> {
        const columns = (await loadColumns(this.db.sql)).get(this.name);
        if (!columns) throw new Error(`[db] unknown table "${this.name}"`);
        return new Table(this.db.sql, this.name, columns);
    }

    find(filter: Filter = {}, options: FindOptions = {}): Cursor<T> {
        return new Cursor<T>(() => this.table(), filter, options);
    }

    async findOne(filter: Filter = {}, options: FindOptions = {}): Promise<WithId<T> | null> {
        return this.find(filter, { ...options, limit: 1 }).next();
    }

    async countDocuments(filter: Filter = {}): Promise<number> {
        const t = await this.table();
        const [r] = await t.sql`select count(*)::int as n from ${t.sql(t.name)} where ${t.where(filter)}`;
        return r.n as number;
    }

    async estimatedDocumentCount(): Promise<number> {
        return this.countDocuments();
    }

    // Values come back as whatever type the field holds, like Mongo's distinct.
    async distinct(field: string, filter: Filter = {}): Promise<Document[string][]> {
        const t = await this.table();
        const { frag } = t.expr(field);
        const rows = await t.sql`select distinct ${frag} as v from ${t.sql(t.name)}
            where ${t.where(filter)} and ${frag} is not null`;
        return rows.map((r) => (r.v instanceof Date ? r.v.toISOString() : r.v));
    }

    async insertOne(doc: Document): Promise<{ acknowledged: true; insertedId: string }> {
        const [id] = await this.insertDocs([doc]);
        return { acknowledged: true, insertedId: id };
    }

    async insertMany(docs: Document[]): Promise<{
        acknowledged: true;
        insertedCount: number;
        insertedIds: Record<number, string>;
    }> {
        const ids = await this.insertDocs(docs);
        return {
            acknowledged: true,
            insertedCount: ids.length,
            insertedIds: Object.fromEntries(ids.map((id, i) => [i, id])),
        };
    }

    private async insertDocs(docs: Document[]): Promise<string[]> {
        if (docs.length === 0) return [];
        const t = await this.table();
        const { sql } = t;
        // Like the Mongo driver, give each document its _id up front.
        for (const d of docs) d._id = d._id ? String(normalize(d._id)) : new ObjectId().toHexString();

        // Rows with the same fields go in one INSERT; columns a document
        // doesn't have are left to their table defaults.
        const groups = new Map<string, Record<string, Frag>[]>();
        for (const d of docs) {
            const row = t.toRow(d);
            const key = Object.keys(row).sort().join(",");
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key)!.push(row);
        }
        for (const rows of groups.values()) {
            const cols = Object.keys(rows[0]).sort();
            const values = joinFrags(sql, rows.map((r) => sql`(${joinFrags(sql, cols.map((c) => r[c]), ",")})`), ",");
            await sql`insert into ${sql(t.name)} (${sql(cols)}) values ${values}`;
        }
        return docs.map((d) => d._id as string);
    }

    /** SET clause for a Mongo update document. */
    private assignments(t: Table, update: Document): Frag[] {
        const { sql } = t;
        const exprs = new Map<string, Frag>();
        const current = (col: string) => exprs.get(col) ?? sql`${sql(col)}`;
        const jsonTarget = (path: string): { col: string; inner: string[] } => {
            const [root, ...rest] = path.split(".");
            if (t.columns.has(root) && root !== "extra") return { col: root, inner: rest };
            if (!t.hasExtra) throw new Error(`[db] ${t.name} has no column for ${path}`);
            return { col: "extra", inner: path.split(".") };
        };

        for (const [op, fields] of Object.entries(update)) {
            if (op === "$setOnInsert") continue;
            if (!isPlainObject(fields)) throw new Error(`[db] bad update operator ${op}`);
            for (const [path, value] of Object.entries(fields)) {
                if (value === undefined) continue;
                const { col, inner } = jsonTarget(path);
                const type = t.columns.get(col)!;
                // Like Mongo, create missing parent objects on the way down:
                // jsonb_set only adds the last key of a path.
                let base = sql`coalesce(${current(col)}, '{}'::jsonb)`;
                for (let depth = 1; depth < inner.length; depth++) {
                    const prefix = inner.slice(0, depth);
                    base = sql`jsonb_set(${base}, ${prefix}::text[],
                        coalesce(${base} #> ${prefix}::text[], '{}'::jsonb), true)`;
                }

                if (op === "$set") {
                    exprs.set(col, inner.length === 0
                        ? t.param(value, type)
                        // jsonb_set returns NULL for a NULL value, which would
                        // wipe the whole column; store JSON null instead.
                        : sql`jsonb_set(${base}, ${inner}::text[],
                              ${value === null ? sql`'null'::jsonb` : t.param(value, "jsonb")}, true)`);
                } else if (op === "$unset") {
                    exprs.set(col, inner.length === 0 ? sql`null` : sql`(${base} #- ${inner}::text[])`);
                } else if (op === "$inc") {
                    const n = Number(value);
                    exprs.set(col, inner.length === 0
                        ? sql`coalesce(${current(col)}, 0) + ${n}::${sql.unsafe(CAST[type] || "numeric")}`
                        : sql`jsonb_set(${base}, ${inner}::text[],
                              to_jsonb(coalesce((${base} #>> ${inner}::text[])::numeric, 0) + ${n}::numeric), true)`);
                } else {
                    throw new Error(`[db] unsupported update operator ${op}`);
                }
            }
        }
        return [...exprs.entries()].map(([col, e]) => sql`${sql(col)} = ${e}`);
    }

    private async update(filter: Filter, update: Document, many: boolean, upsert: boolean): Promise<UpdateResult> {
        const t = await this.table();
        const { sql } = t;
        const sets = this.assignments(t, update);
        let matched = 0;

        if (sets.length > 0) {
            const target = many
                ? t.where(filter)
                : sql`"_id" = (select "_id" from ${sql(t.name)} where ${t.where(filter)} limit 1)`;
            const rows = await sql`update ${sql(t.name)} set ${joinFrags(sql, sets, ",")} where ${target} returning "_id"`;
            matched = rows.length;
        } else {
            matched = Math.min(await this.countDocuments(filter), many ? Infinity : 1);
        }

        if (matched === 0 && upsert) {
            // Build the new document the way Mongo does: equality fields from
            // the filter, then $setOnInsert, $set and $inc.
            const doc: Document = {};
            for (const [k, v] of Object.entries(filter)) {
                if (!k.startsWith("$") && !(isPlainObject(v) && Object.keys(v).some((x) => x.startsWith("$")))) {
                    setPath(doc, k, v);
                }
            }
            for (const [k, v] of Object.entries(update.$setOnInsert || {})) setPath(doc, k, v);
            for (const [k, v] of Object.entries(update.$set || {})) setPath(doc, k, v);
            for (const [k, v] of Object.entries(update.$inc || {})) setPath(doc, k, Number(v));
            try {
                const [id] = await this.insertDocs([doc]);
                return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: id };
            } catch (error) {
                // Someone inserted the same row first: update theirs instead.
                if ((error as { code?: string }).code === "23505") return this.update(filter, update, many, false);
                throw error;
            }
        }
        return { acknowledged: true, matchedCount: matched, modifiedCount: matched, upsertedCount: 0, upsertedId: null };
    }

    updateOne(filter: Filter, update: Document, options: { upsert?: boolean } = {}): Promise<UpdateResult> {
        return this.update(filter, update, false, !!options.upsert);
    }

    updateMany(filter: Filter, update: Document, options: { upsert?: boolean } = {}): Promise<UpdateResult> {
        return this.update(filter, update, true, !!options.upsert);
    }

    private async remove(filter: Filter, many: boolean): Promise<{ acknowledged: true; deletedCount: number }> {
        const t = await this.table();
        const { sql } = t;
        const target = many
            ? t.where(filter)
            : sql`"_id" = (select "_id" from ${sql(t.name)} where ${t.where(filter)} limit 1)`;
        const rows = await sql`delete from ${sql(t.name)} where ${target} returning "_id"`;
        return { acknowledged: true, deletedCount: rows.length };
    }

    deleteOne(filter: Filter = {}) {
        return this.remove(filter, false);
    }

    deleteMany(filter: Filter = {}) {
        return this.remove(filter, true);
    }
}

export class Db {
    constructor(readonly sql: Sql) {}

    collection<T extends Document = Document>(name: string): Collection<T> {
        return new Collection<T>(this, name);
    }
}

/** The single entry point for database access. */
export async function getDb(): Promise<Db> {
    return new Db(getSql());
}

/** Round-trips the database; used by the health check. */
export async function pingDb(): Promise<void> {
    await getSql()`select 1`;
}
