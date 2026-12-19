/**
 * What RMAST STUDIO sells: three packages, each with what it includes.
 * Every prompt that pitches or recommends RMAST, the booking form on the
 * audit page and the New Year offer paragraph read from here, so changing
 * the lineup is one edit.
 */

export interface ServicePackage {
    name: string;
    /** A few words for inline mentions, e.g. in the offer paragraph. */
    short: string;
    includes: string[];
}

export const SERVICE_PACKAGES: ServicePackage[] = [
    {
        name: "Creative Assistance",
        short: "social media, content, design and video",
        includes: [
            "social media management and a posting calendar",
            "posts, reels and stories made for you",
            "graphic design: listing and promo graphics, flyers, branded templates",
            "short-form video editing",
            "branding and copywriting",
        ],
    },
    {
        name: "Technical Assistance",
        short: "websites, custom software, CRMs and automations",
        includes: [
            "website design and development, landing pages",
            "custom software and CRM setup",
            "automations and integrations between your tools",
            "website maintenance, speed and search (SEO) fixes",
        ],
    },
    {
        name: "Virtual Assistance",
        short: "inbox, scheduling, lead follow-up, admin and bookkeeping",
        includes: [
            "inbox and calendar management, appointment scheduling",
            "lead follow-up and keeping your CRM up to date",
            "customer support and answering enquiries",
            "data entry, research and admin",
            "bookkeeping",
        ],
    },
];

export const SERVICE_NAMES = SERVICE_PACKAGES.map((s) => s.name);

function joinAnd(items: string[]): string {
    return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** "Creative Assistance, Technical Assistance and Virtual Assistance". */
export function serviceNameList(): string {
    return joinAnd(SERVICE_NAMES);
}

/** "Creative Assistance (social media, ...), Technical Assistance (...) and ...", for emails. */
export function servicesInline(): string {
    return joinAnd(SERVICE_PACKAGES.map((s) => `${s.name} (${s.short})`));
}

/** The packages and what each includes, for AI prompts. */
export function servicesForPrompt(): string {
    return SERVICE_PACKAGES.map((s) => `- ${s.name}: ${s.includes.join("; ")}.`).join("\n");
}
