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
        `That's websites, custom software and CRMs, social media management, bookkeeping and virtual assistants, all at half price. ` +
        `Reply "yes" and I'll send you exactly what it would cover for your business.`
    );
}

export function hasOffer(email: string): boolean {
    return email.includes(MARKER);
}

const SIGN_OFF = /\n\n(Best|Best regards|Kind regards|Regards|Thanks|Thank you|Cheers|Warm regards|Talk soon)[,!]?\s*\n/i;
const LINKS = /\n\n(Growth Report|Live Demo):/;

/**
 * The email with the offer paragraph before its sign-off (or before the
 * report and demo links when there's no sign-off). Unchanged if it already
 * has the offer.
 */
export function withOffer(email: string): string {
    if (!email.trim() || hasOffer(email)) return email;
    const paragraph = offerParagraph();
    const at = email.search(SIGN_OFF);
    const cut = at >= 0 ? at : email.search(LINKS);
    if (cut < 0) return `${email.trimEnd()}\n\n${paragraph}`;
    return `${email.slice(0, cut)}\n\n${paragraph}${email.slice(cut)}`;
}

/** The email without the offer paragraph (for once the offer has ended). */
export function withoutOffer(email: string): string {
    if (!hasOffer(email)) return email;
    return email
        .split(/\n\n/)
        .filter((paragraph) => !paragraph.includes(MARKER))
        .join("\n\n");
}

/** The offer while it runs; none after it ends. For new drafts and sends. */
export function applyOffer(email: string, now: Date = new Date()): string {
    return offerActive(now) ? withOffer(email) : withoutOffer(email);
}
