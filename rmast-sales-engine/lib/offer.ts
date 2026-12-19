import { servicesInline } from "@/lib/services";

/**
 * The New Year offer in first-contact emails: 50% off every RMAST service
 * for the first 3 months, for anyone who signs in December.
 *
 * The app adds it to email drafts itself (like the report and demo links),
 * as its own paragraph just before the sign-off, so every draft carries it
 * the same way and no prompt can get the terms wrong. Once the offer has
 * ended, it is taken out of any email still waiting to go out.
 */

/** End of December 31 in US Pacific time (the leads are in the US). */
export const OFFER_ENDS_AT = new Date("2027-01-01T08:00:00Z");

/** Text that marks a paragraph as the offer, so it's never added twice. */
const MARKER = "gets 50% off every service";

export function offerActive(now: Date = new Date()): boolean {
    return now.getTime() < OFFER_ENDS_AT.getTime();
}

/** The offer paragraph. Worded for the reader ("your business"), since a
 *  solo agent's lead name is often their own name. */
export function offerParagraph(): string {
    return (
        `And since it's the end of the year: anyone who signs with us in December ${MARKER} for their first 3 months. ` +
        `That covers all three of our packages: ${servicesInline()}, all at half price. ` +
        `Reply "yes" and I'll send you exactly what it would cover for your business.`
    );
}

/** Put in front of the email's own (pain-point) subject while the offer runs. */
export const SUBJECT_PREFIX = "New Year 50% off for 3 months: ";

export function hasOffer(email: string): boolean {
    return email.includes(MARKER);
}

const SUBJECT_LINE = /^(\s*Subject:[ \t]*)(.*)$/im;

/** The whole subject for a draft that had none of its own. */
const BARE_SUBJECT = SUBJECT_PREFIX.replace(/:\s*$/, "");

function withOfferSubject(email: string): string {
    if (!SUBJECT_LINE.test(email)) return `Subject: ${BARE_SUBJECT}\n\n${email.trimStart()}`;
    return email.replace(SUBJECT_LINE, (line, label: string, subject: string) =>
        subject.startsWith(SUBJECT_PREFIX) || subject.trim() === BARE_SUBJECT ? line : `${label}${SUBJECT_PREFIX}${subject}`
    );
}

function withoutOfferSubject(email: string): string {
    const bare = email.match(/^\s*Subject:[ \t]*(.*)\r?\n(\r?\n)?/i);
    if (bare && bare[1].trim() === BARE_SUBJECT) return email.slice(bare[0].length);
    return email.replace(SUBJECT_LINE, (line, label: string, subject: string) =>
        subject.startsWith(SUBJECT_PREFIX) ? `${label}${subject.slice(SUBJECT_PREFIX.length)}` : line
    );
}

const SIGN_OFF = /\n\n(Best|Best regards|Kind regards|Regards|Thanks|Thank you|Cheers|Warm regards|Talk soon)[,!]?\s*\n/i;
const LINKS = /\n\n(Growth Report|Live Demo):/;

/**
 * The email with the offer paragraph before its sign-off (or before the
 * report and demo links when there's no sign-off). Unchanged if it already
 * has the offer.
 */
export function withOffer(email: string): string {
    if (!email.trim()) return email;
    const subjected = withOfferSubject(email);
    if (hasOffer(subjected)) return subjected;
    const paragraph = offerParagraph();
    const at = subjected.search(SIGN_OFF);
    const cut = at >= 0 ? at : subjected.search(LINKS);
    if (cut < 0) return `${subjected.trimEnd()}\n\n${paragraph}`;
    return `${subjected.slice(0, cut)}\n\n${paragraph}${subjected.slice(cut)}`;
}

/** The email without the offer (for once it has ended): its paragraph and
 *  the subject prefix come out, leaving the original email. */
export function withoutOffer(email: string): string {
    const subjected = withoutOfferSubject(email);
    if (!hasOffer(subjected)) return subjected;
    return subjected
        .split(/\n\n/)
        .filter((paragraph) => !paragraph.includes(MARKER))
        .join("\n\n");
}

/** The offer while it runs; none after it ends. For new drafts and sends. */
export function applyOffer(email: string, now: Date = new Date()): string {
    return offerActive(now) ? withOffer(email) : withoutOffer(email);
}
