"use client";

import { useEffect, useState } from "react";

interface Mailbox {
    id: "A" | "B";
    label: string;
    address: string | null;
    configured: boolean;
    sentToday: number;
    cap: number;
    failing: boolean;
    lastError: string | null;
    lastErrorAt: string | null;
    lastOkAt: string | null;
}

interface Status {
    mailboxes: Mailbox[];
    queue: { queued: number; dueLater: number; failedThisWeek: number; nextSendAt: string | null };
    lastSender: string | null;
    recentFailures: { leadId: string; companyName: string | null; kind: string; lastError: string | null; createdAt: string }[];
}

function when(iso: string | null): string {
    if (!iso) return "";
    return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function useMailboxStatus(): [Status | null, () => void] {
    const [status, setStatus] = useState<Status | null>(null);
    const [tick, setTick] = useState(0);
    useEffect(() => {
        let cancelled = false;
        const load = () =>
            fetch("/api/mailboxes")
                .then((r) => (r.ok ? r.json() : null))
                .then((data) => {
                    if (!cancelled && data) setStatus(data);
                })
                .catch(() => undefined);
        load();
        const timer = setInterval(load, 60_000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [tick]);
    return [status, () => setTick((t) => t + 1)];
}

/** Edits the daily cap of first-contact emails per mailbox. */
function DailyCapEditor({ cap, onSaved }: { cap: number; onSaved: () => void }) {
    const [value, setValue] = useState(String(cap));
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const save = async () => {
        setSaving(true);
        setMessage(null);
        try {
            const res = await fetch("/api/mailboxes", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ dailyCap: Number(value) }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Could not save");
            setMessage(`Saved: ${data.dailyCap} per mailbox per day.`);
            onSaved();
        } catch (error) {
            setMessage(error instanceof Error ? error.message : "Could not save");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <label htmlFor="daily-cap">New-lead emails per mailbox per day:</label>
            <input
                id="daily-cap"
                type="number"
                min={1}
                max={500}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="w-20 rounded border border-[#164E53] bg-[#050B0D] px-2 py-1 text-sm tabular-nums text-white"
            />
            <button
                type="button"
                onClick={save}
                disabled={saving || value === String(cap)}
                className="rounded bg-[#2DD4BF] px-3 py-1 font-semibold text-[#050B0D] disabled:opacity-40"
            >
                {saving ? "Saving..." : "Save"}
            </button>
            <span className="text-slate-500">Follow-ups and replies don&apos;t count.</span>
            {message && <span className="text-slate-300">{message}</span>}
        </div>
    );
}

/** A red strip on every dashboard page while a sender mailbox is failing. */
export function MailboxAlert() {
    const [status] = useMailboxStatus();
    const failing = status?.mailboxes.filter((m) => m.configured && m.failing) || [];
    if (failing.length === 0) return null;
    return (
        <div role="alert" className="mb-5 rounded-lg border border-[#9F1239]/60 bg-[#9F1239]/15 px-4 py-3 text-sm text-[#FDA4AF]">
            <strong className="text-[#FB7185]">Sending problem: </strong>
            {failing.map((m) => `${m.label} (${m.address}) failed${m.lastError ? `: ${m.lastError}` : ""}`).join(" · ")}
            {failing.length === 1
                ? " New leads are going out from the other mailbox meanwhile."
                : " No outreach email can go out until one is fixed."}{" "}
            <a href="/dashboard/email" className="font-semibold underline">Details</a>
        </div>
    );
}

/** Both sender mailboxes, today's counts, the send queue and recent failures. */
export default function MailboxStatus() {
    const [status, reload] = useMailboxStatus();
    if (!status) return null;
    const { queue } = status;

    return (
        <div className="rounded-xl border border-[#132E32] bg-[#091215] p-5 shadow-xl">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-bold uppercase tracking-wider text-[#2DD4BF]">Sending mailboxes</h2>
                <p className="text-xs text-slate-500">
                    New leads alternate between them; each lead stays on the mailbox that first emailed it.
                </p>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {status.mailboxes.map((m) => {
                    const tone = !m.configured
                        ? "border-slate-700 text-slate-400"
                        : m.failing
                            ? "border-[#9F1239]/60 bg-[#9F1239]/10"
                            : "border-[#164E53]";
                    const pct = m.cap > 0 ? Math.min(100, Math.round((m.sentToday / m.cap) * 100)) : 100;
                    return (
                        <div key={m.id} className={`rounded-lg border p-4 ${tone}`}>
                            <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="font-semibold text-white">
                                        {m.label}
                                        {status.lastSender === m.id && (
                                            <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">sent last</span>
                                        )}
                                    </p>
                                    <p className="truncate text-xs text-slate-400">{m.address || "not set up"}</p>
                                </div>
                                <span
                                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${!m.configured
                                        ? "bg-slate-800 text-slate-400"
                                        : m.failing
                                            ? "bg-[#9F1239]/25 text-[#FB7185]"
                                            : m.sentToday >= m.cap
                                                ? "bg-[#B45309]/25 text-[#FBBF24]"
                                                : "bg-[#059669]/20 text-[#34D399]"
                                        }`}
                                >
                                    {!m.configured ? "Not set up" : m.failing ? "Failing" : m.sentToday >= m.cap ? "Cap reached" : "Working"}
                                </span>
                            </div>
                            {m.configured && (
                                <>
                                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
                                        <div className="h-full rounded-full bg-[#2DD4BF]" style={{ width: `${pct}%` }} />
                                    </div>
                                    <p className="mt-1.5 text-xs tabular-nums text-slate-400">
                                        {m.sentToday} / {m.cap} new-lead emails today
                                    </p>
                                </>
                            )}
                            {m.lastError && (
                                <p className={`mt-2 text-xs ${m.failing ? "text-[#FDA4AF]" : "text-slate-500"}`}>
                                    {m.failing ? "Failed" : "Last failure"} {when(m.lastErrorAt)}: {m.lastError}
                                </p>
                            )}
                        </div>
                    );
                })}
            </div>

            <DailyCapEditor key={status.mailboxes[0]?.cap ?? 20} cap={status.mailboxes[0]?.cap ?? 20} onSaved={reload} />

            <p className="mt-4 text-xs text-slate-400">
                Queue: <span className="font-semibold text-white">{queue.queued}</span> waiting
                {queue.dueLater > 0 && ` (${queue.dueLater} held for tomorrow by the daily cap)`}
                {" · "}one email goes out every 5 minutes, the mailboxes taking turns.
            </p>

            {status.recentFailures.length > 0 && (
                <div className="mt-3 border-t border-[#132E32] pt-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#FB7185]">Not delivered this week</p>
                    <ul className="mt-2 space-y-1 text-xs text-slate-400">
                        {status.recentFailures.map((f, i) => (
                            <li key={i}>
                                <a href={`/dashboard/leads/${f.leadId}`} className="font-semibold text-slate-200 hover:text-[#2DD4BF]">
                                    {f.companyName || "Unknown lead"}
                                </a>{" "}
                                ({when(f.createdAt)}): {f.lastError || "failed"}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}
