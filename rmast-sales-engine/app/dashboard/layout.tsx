"use client";
import CopilotWidget from "@/components/CopilotWidget";
import DailyLeadsPrompt from "@/components/DailyLeadsPrompt";
import { MailboxAlert } from "@/components/MailboxStatus";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const navItems = [
    { href: "/dashboard/leads", label: "Leads", accent: "teal" },
    { href: "/dashboard/whatsapp", label: "WhatsApp", accent: "emerald" },
    { href: "/dashboard/instagram", label: "Instagram", accent: "maroon" },
    { href: "/dashboard/facebook", label: "Facebook", accent: "indigo" },
    { href: "/dashboard/email", label: "Email", accent: "teal" },
    { href: "/dashboard/linkedin", label: "LinkedIn", accent: "olive" },
    { href: "/dashboard/pipeline", label: "Pipeline", accent: "gold" },
    { href: "/dashboard/calendar", label: "Calendar", accent: "maroon" },
    { href: "/dashboard/best-time", label: "Best Time to Contact", accent: "teal" },
    { href: "/dashboard/sentiment", label: "Reply Sentiment", accent: "emerald" },
    { href: "/dashboard/forecast", label: "Pipeline Forecast", accent: "gold" },
    { href: "/dashboard/win-loss", label: "Win / Loss Reasons", accent: "maroon" },
    { href: "/dashboard/goals", label: "Goals", accent: "teal" },
    { href: "/dashboard/campaigns", label: "Campaigns", accent: "olive" },
    { href: "/dashboard/call-prep", label: "Call Prep", accent: "emerald" },
    { href: "/dashboard/call-notes", label: "Call Notes", accent: "maroon" },
    { href: "/dashboard/source-roi", label: "Lead Source ROI", accent: "teal" },
    { href: "/dashboard/duplicates", label: "Duplicate Leads", accent: "gold" },
    { href: "/dashboard/notes", label: "Notes & Tags", accent: "olive" },
    { href: "/dashboard/digest", label: "Daily Digest", accent: "maroon" },
    { href: "/dashboard/export", label: "Export Center", accent: "teal" },
    { href: "/dashboard/activity", label: "Activity Feed", accent: "emerald" },
    { href: "/dashboard/tasks", label: "Task Assignment", accent: "gold" },
    { href: "/dashboard/custom", label: "Custom Features", accent: "indigo" },
    { href: "/dashboard/settings", label: "Settings", accent: "slate" },
];

interface CustomFeature {
    name: string;
    slug: string;
}

export default function DashboardLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const pathname = usePathname();
    const [customFeatures, setCustomFeatures] = useState<CustomFeature[]>([]);
    // The sidebar slides in over the page on phones and tablets.
    const [navOpen, setNavOpen] = useState(false);
    const closeNav = () => setNavOpen(false);

    useEffect(() => {
        if (!navOpen) return;
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && setNavOpen(false);
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [navOpen]);

    async function fetchCustomFeatures() {
        const res = await fetch("/api/custom-features");
        if (res.ok) {
            const data = await res.json();
            setCustomFeatures(data.features || []);
        }
    }

    useEffect(() => {
        fetchCustomFeatures();
        window.addEventListener("custom-features-updated", fetchCustomFeatures);
        return () =>
            window.removeEventListener("custom-features-updated", fetchCustomFeatures);
    }, []);

    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-[#070C0E] text-slate-100 antialiased selection:bg-[#14B8A6]/30 selection:text-[#2DD4BF] lg:flex-row">
            {/* Top bar on phones and tablets */}
            <header className="flex shrink-0 items-center justify-between border-b border-[#132E32]/80 bg-[#091215] px-4 py-3 lg:hidden">
                <span className="text-sm font-extrabold tracking-wider bg-gradient-to-r from-[#2DD4BF] via-[#A3E635] to-[#F43F5E] bg-clip-text text-transparent">
                    RMAST STUDIO
                </span>
                <button
                    type="button"
                    onClick={() => setNavOpen(true)}
                    aria-label="Open menu"
                    aria-expanded={navOpen}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#132E32] text-slate-300 hover:border-[#2DD4BF]/50 hover:text-[#2DD4BF]"
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <path d="M4 6h16M4 12h16M4 18h16" />
                    </svg>
                </button>
            </header>

            {navOpen && (
                <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden" onClick={closeNav} aria-hidden="true" />
            )}

            <aside
                className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] overflow-y-auto border-r border-[#132E32]/80 bg-[#091215] p-5 shadow-2xl transition-transform duration-200 lg:static lg:z-auto lg:w-64 lg:shrink-0 lg:translate-x-0 lg:transition-none ${navOpen ? "translate-x-0" : "-translate-x-full"
                    }`}
            >
                <button
                    type="button"
                    onClick={closeNav}
                    aria-label="Close menu"
                    className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-white lg:hidden"
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                </button>
                {/* Brand Header with Rich Multi-Jewel Gradient */}
                <div className="mb-8 flex items-center gap-3 px-2">
                    <div className="relative flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#0D9488] via-[#4D7C0F] to-[#9F1239] p-0.5 shadow-[0_0_15px_rgba(20,184,166,0.3)]">
                        <div className="flex h-full w-full items-center justify-center rounded-[10px] bg-[#091215]">
                            <span className="font-extrabold text-xs tracking-widest text-[#2DD4BF]">R</span>
                        </div>
                    </div>
                    <div>
                        <h2 className="text-base font-extrabold tracking-wider bg-gradient-to-r from-[#2DD4BF] via-[#A3E635] to-[#F43F5E] bg-clip-text text-transparent">
                            RMAST STUDIO
                        </h2>
                        <p className="text-[10px] uppercase font-bold tracking-widest text-emerald-500/80">Luxury Sales Engine</p>
                    </div>
                </div>

                <DailyLeadsPrompt />

                <nav className="space-y-1">
                    {navItems.map((item) => {
                        const isActive = pathname === item.href || pathname?.startsWith(item.href + "/");
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                onClick={closeNav}
                                className={`block text-sm py-2.5 px-3.5 transition-all duration-200 ${isActive
                                    ? "border-l-2 border-[#2DD4BF] bg-gradient-to-r from-[#0D9488]/20 via-[#4D7C0F]/10 to-transparent text-white font-semibold rounded-r-lg shadow-sm"
                                    : "text-slate-400 hover:text-slate-100 hover:bg-white/[0.03] rounded-lg"
                                    }`}
                            >
                                <span className="flex items-center gap-2.5">
                                    <span className={`h-1.5 w-1.5 rounded-full ${isActive ? "bg-[#2DD4BF] shadow-[0_0_8px_#2DD4BF]" : "bg-slate-600"
                                        }`} />
                                    {item.label}
                                </span>
                            </Link>
                        );
                    })}

                    {customFeatures.length > 0 && (
                        <>
                            <div className="mt-5 mb-1 px-3.5 text-[10px] font-bold uppercase tracking-widest text-slate-600">
                                Your Custom Pages
                            </div>
                            {customFeatures.map((f) => {
                                const href = `/dashboard/custom/${f.slug}`;
                                const isActive = pathname === href;
                                return (
                                    <Link
                                        key={f.slug}
                                        href={href}
                                        onClick={closeNav}
                                        className={`block text-sm py-2.5 px-3.5 transition-all duration-200 ${isActive
                                            ? "border-l-2 border-[#2DD4BF] bg-gradient-to-r from-[#0D9488]/20 via-[#4D7C0F]/10 to-transparent text-white font-semibold rounded-r-lg shadow-sm"
                                            : "text-slate-400 hover:text-slate-100 hover:bg-white/[0.03] rounded-lg"
                                            }`}
                                    >
                                        <span className="flex items-center gap-2.5">
                                            <span
                                                className={`h-1.5 w-1.5 rounded-full ${isActive ? "bg-[#2DD4BF] shadow-[0_0_8px_#2DD4BF]" : "bg-slate-600"
                                                    }`}
                                            />
                                            {f.name}
                                        </span>
                                    </Link>
                                );
                            })}
                        </>
                    )}
                </nav>
            </aside>
            <main className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[#070C0E] p-4 sm:p-6 lg:p-8">
                <MailboxAlert />
                {children}
            </main>
            <CopilotWidget />
        </div>
    );
}