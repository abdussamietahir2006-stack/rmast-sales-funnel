import { describe, expect, it } from "vitest";
import { applyOffer, hasOffer, withOffer, withoutOffer } from "@/lib/offer";

const DRAFT = `Subject: Your 150+ reviews aren't on your site

Hi Amanda,

None of your reviews appear on your homepage. We put together a growth report and a demo site. Happy to share if useful.

Best,
RMAST STUDIO

Growth Report: https://example.com/a
Live Demo: https://example.com/d`;

describe("New Year offer", () => {
    it("adds the offer as its own paragraph before the sign-off, keeping everything else", () => {
        const out = withOffer(DRAFT);
        expect(out).toContain("50% off every service for their first 3 months");
        expect(out).toContain('Reply "yes" and I\'ll send you exactly what it would cover for your business.');
        expect(out.indexOf("gets 50% off")).toBeLessThan(out.indexOf("Best,"));
        expect(out.indexOf("Happy to share if useful.")).toBeLessThan(out.indexOf("gets 50% off"));
        expect(withoutOffer(out)).toBe(DRAFT);
    });

    it("leads the subject with the offer, keeping the original subject after it", () => {
        const out = withOffer(DRAFT);
        expect(out.split("\n")[0]).toBe("Subject: New Year 50% off for 3 months: Your 150+ reviews aren't on your site");
    });

    it("adds the subject to a draft that already has the offer paragraph", () => {
        const paragraphOnly = withOffer(DRAFT).replace("New Year 50% off for 3 months: ", "");
        expect(withOffer(paragraphOnly)).toBe(withOffer(DRAFT));
    });

    it("gives a draft without a subject the offer as its subject, and takes it away after", () => {
        const noSubject = DRAFT.replace(/^Subject:.*\n\n/, "");
        const out = withOffer(noSubject);
        expect(out.split("\n")[0]).toBe("Subject: New Year 50% off for 3 months");
        expect(withOffer(out)).toBe(out);
        expect(withoutOffer(out)).toBe(noSubject);
    });

    it("never adds it twice", () => {
        const once = withOffer(DRAFT);
        expect(withOffer(once)).toBe(once);
    });

    it("goes before the links when there's no sign-off", () => {
        const noSignOff = DRAFT.replace("\n\nBest,\nRMAST STUDIO", "");
        const out = withOffer(noSignOff);
        expect(out.indexOf("gets 50% off")).toBeLessThan(out.indexOf("Growth Report:"));
    });

    it("runs through December and comes out after it ends", () => {
        const dec = applyOffer(DRAFT, new Date("2026-12-31T20:00:00Z"));
        expect(hasOffer(dec)).toBe(true);
        expect(applyOffer(dec, new Date("2027-01-02T00:00:00Z"))).toBe(DRAFT);
    });
});
