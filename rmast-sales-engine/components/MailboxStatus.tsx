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

function useMailboxStatus(): Status | null {
    const [status, setStatus] = useState<Status | null>(null);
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
    }, []);
    return status;
}

/** A red strip on every dashboard page while a sender mailbox is failing. */
export function MailboxAlert() {
    const status = useMailboxStatus();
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
    const status = useMailboxStatus();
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
                                        {m.sentToday} / {m.cap} sent today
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

            <p className="mt-4 text-xs text-slate-400">
                Queue: <span className="font-semibold text-white">{queue.queued}</span> waiting
                {queue.dueLater > 0 && ` (${queue.dueLater} held for tomorrow by the daily cap)`}
                {" · "}the mailboxes take turns, each sending one every 5 minutes.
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
