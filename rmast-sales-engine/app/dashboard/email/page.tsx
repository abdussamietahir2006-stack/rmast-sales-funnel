"use client";

import { useEffect, useMemo, useState } from "react";
import MailboxStatus from "@/components/MailboxStatus";

/** Mirror MAX_FOLLOW_UPS and MAX_UNOPENED_FOLLOW_UPS in lib/engine.ts
 *  (server-only, so not imported): 4 once they've opened, 1 if never. */
const MAX_FOLLOW_UPS = 4;
const MAX_UNOPENED_FOLLOW_UPS = 1;

interface Message {
    _id: string;
    leadId: string;
    channel: string;
    direction: string;
    content: string;
    sentAt: string;
    openCount?: number;
    lastOpenedAt?: string;
    lead: {
        companyName: string;
        location: string;
        market: string;
        status: string;
    } | null;
}

/** One emailed lead: everything we sent them and whether they engaged. */
interface Thread {
    leadId: string;
    lead: Message["lead"];
    /** Our emails, oldest first. */
    sent: Message[];
    followUps: number;
    replied: boolean;
    opens: number;
    lastOpenedAt: string | null;
    lastSentAt: string;
}

function subjectOf(content: string) {
    const line = content.split("\n").find((l) => /^subject:/i.test(l.trim()));
    return line ? line.trim().replace(/^subject:\s*/i, "") : content.slice(0, 80);
}

function toThreads(messages: Message[]): Thread[] {
    const byLead = new Map<string, Message[]>();
    for (const m of messages) {
        const list = byLead.get(m.leadId) || [];
        list.push(m);
        byLead.set(m.leadId, list);
    }
    const threads: Thread[] = [];
    for (const [leadId, list] of byLead) {
        list.sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
        const sent = list.filter((m) => m.direction === "outbound");
        if (sent.length === 0) continue;
        const firstReply = list.find((m) => m.direction === "inbound");
        // Follow-ups are what we sent after the first email and before any reply.
        const beforeReply = firstReply
            ? sent.filter((m) => Date.parse(m.sentAt) < Date.parse(firstReply.sentAt))
            : sent;
        const opened = sent.map((m) => m.lastOpenedAt).filter(Boolean) as string[];
        threads.push({
            leadId,
            lead: list[0].lead,
            sent,
            followUps: Math.max(0, beforeReply.length - 1),
            replied: Boolean(firstReply),
            opens: sent.reduce((n, m) => n + (m.openCount || 0), 0),
            lastOpenedAt: opened.sort().pop() || null,
            lastSentAt: sent[sent.length - 1].sentAt,
        });
    }
    return threads.sort((a, b) => Date.parse(b.lastSentAt) - Date.parse(a.lastSentAt));
}

function shortDate(iso: string) {
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default function EmailPage() {
    const [messages, setMessages] = useState<Message[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        async function fetchMessages() {
            const res = await fetch("/api/messages?channel=email");
            const data = await res.json();
            setMessages(data.messages || []);
            setLoading(false);
        }
        fetchMessages();
    }, []);

    const threads = useMemo(() => toThreads(messages), [messages]);
    const openedCount = threads.filter((t) => t.opens > 0).length;
    const repliedCount = threads.filter((t) => t.replied).length;
    const followUpsSent = threads.reduce((n, t) => n + t.followUps, 0);
    const pct = (n: number) => (threads.length ? `${Math.round((n / threads.length) * 100)}%` : "—");

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-2xl font-bold tracking-tight text-white">Cold Email Outreach</h1>
                <p className="mt-1 text-sm text-slate-400">
                    Every emailed lead: who opened, how many follow-ups went out, and who replied.
                </p>
            </div>

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-xl border border-[#164E53] bg-gradient-to-br from-[#0E1D1F] to-[#070C0E] p-5 shadow-lg">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#2DD4BF]">Leads Emailed</p>
                    <p className="mt-2 tabular-nums text-3xl font-black text-white">{threads.length}</p>
                </div>
                <div className="rounded-xl border border-[#164E53] bg-gradient-to-br from-[#0E1D1F] to-[#070C0E] p-5 shadow-lg">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#34D399]">Opened</p>
                    <p className="mt-2 tabular-nums text-3xl font-black text-white">
                        {openedCount} <span className="text-base font-semibold text-slate-500">{pct(openedCount)}</span>
                    </p>
                </div>
                <div className="rounded-xl border border-[#1E3A2B] bg-gradient-to-br from-[#121C16] to-[#070C0E] p-5 shadow-lg">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#86EFAC]">Replied</p>
                    <p className="mt-2 tabular-nums text-3xl font-black text-white">
                        {repliedCount} <span className="text-base font-semibold text-slate-500">{pct(repliedCount)}</span>
                    </p>
                </div>
                <div className="rounded-xl border border-[#423219] bg-gradient-to-br from-[#1B1710] to-[#070C0E] p-5 shadow-lg">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#FDE68A]">Follow-ups Sent</p>
                    <p className="mt-2 tabular-nums text-3xl font-black text-[#FBBF24]">{followUpsSent}</p>
                </div>
            </div>

            <MailboxStatus />

            <div className="overflow-x-auto rounded-xl border border-[#132E32] bg-[#091215] shadow-xl">
                <table className="w-full text-left text-sm">
                    <thead>
                        <tr className="border-b border-[#132E32] bg-[#070C0E] text-xs font-bold uppercase tracking-wider text-[#2DD4BF]">
                            <th className="px-3 py-3.5 sm:px-5">Company</th>
                            <th className="hidden px-5 py-3.5 lg:table-cell">Latest Email</th>
                            <th className="px-3 py-3.5 sm:px-5">Opened</th>
                            <th className="px-3 py-3.5 sm:px-5">Follow-ups</th>
                            <th className="hidden px-5 py-3.5 md:table-cell">Last Sent</th>
                            <th className="hidden px-5 py-3.5 sm:table-cell">Status</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-[#132E32]/60">
                        {loading && (
                            <tr>
                                <td colSpan={6} className="px-5 py-8 text-center text-slate-400 animate-pulse">
                                    Loading email outreach...
                                </td>
                            </tr>
                        )}
                        {!loading && threads.length === 0 && (
                            <tr>
                                <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                                    No cold email outreach sent yet.
                                </td>
                            </tr>
                        )}
                        {threads.map((t) => {
                            const latest = t.sent[t.sent.length - 1];
                            return (
                                <tr
                                    key={t.leadId}
                                    className="cursor-pointer transition-colors hover:bg-white/[0.03]"
                                    onClick={() => (window.location.href = `/dashboard/leads/${t.leadId}`)}
                                >
                                    <td className="px-3 py-3.5 sm:px-5">
                                        <span className="font-bold text-white hover:text-[#2DD4BF]">
                                            {t.lead?.companyName || "Unknown"}
                                        </span>
                                        {t.lead?.location && (
                                            <span className="mt-0.5 block text-xs text-slate-500">{t.lead.location}</span>
                                        )}
                                    </td>
                                    <td className="hidden max-w-xs truncate px-5 py-3.5 text-xs text-slate-400 lg:table-cell">
                                        {subjectOf(latest.content)}
                                    </td>
                                    <td className="px-3 py-3.5 sm:px-5">
                                        <div className="flex items-center gap-1" aria-hidden="true">
                                            {t.sent.map((m, i) => (
                                                <span
                                                    key={m._id}
                                                    title={`${i === 0 ? "First email" : `Follow-up ${i}`} (${shortDate(m.sentAt)}): ${m.openCount ? `opened ${m.openCount}×` : "not opened"}`}
                                                    className={`h-2.5 w-2.5 rounded-full ${m.openCount ? "bg-[#34D399] shadow-[0_0_6px_#34D399]" : "bg-slate-700"}`}
                                                />
                                            ))}
                                        </div>
                                        <span className={`mt-1 block whitespace-nowrap text-xs ${t.opens ? "font-semibold text-[#34D399]" : "text-slate-500"}`}>
                                            {t.opens
                                                ? `${t.opens} open${t.opens === 1 ? "" : "s"} · ${shortDate(t.lastOpenedAt!)}`
                                                : "Not opened"}
                                        </span>
                                    </td>
                                    <td className="px-3 py-3.5 sm:px-5">
                                        <span className="whitespace-nowrap tabular-nums font-semibold text-white">
                                            {t.followUps} / {t.opens ? MAX_FOLLOW_UPS : MAX_UNOPENED_FOLLOW_UPS}
                                        </span>
                                        {t.replied && (
                                            <span className="mt-1 block whitespace-nowrap text-xs font-semibold text-[#86EFAC]">✓ Replied</span>
                                        )}
                                    </td>
                                    <td className="hidden whitespace-nowrap px-5 py-3.5 text-xs text-slate-400 md:table-cell">
                                        {shortDate(t.lastSentAt)}
                                    </td>
                                    <td className="hidden px-5 py-3.5 sm:table-cell">
                                        <span className="whitespace-nowrap rounded-full border border-[#0D9488]/40 bg-[#0D9488]/20 px-2.5 py-0.5 text-xs font-semibold text-[#2DD4BF]">
                                            {t.lead?.status || "Unknown"}
                                        </span>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {!loading && threads.length > 0 && (
                <p className="text-xs text-slate-500">
                    Each dot is one email we sent, oldest first: green if it was opened. Hover a dot for its date and open count.
                </p>
            )}
        </div>
    );
}
