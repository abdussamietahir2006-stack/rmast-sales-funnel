import { describe, expect, it } from "vitest";
import { STOP_LINE } from "@/lib/mailboxes";
import { composeEmail } from "@/lib/send";

describe("composeEmail", () => {
    const optOutUrl = "https://example.com/api/public/unsubscribe?token=abc";
    const email = composeEmail("Subject: Quick question\n\nHi Sam,\n\nYour listings miss weekend leads.", "Acme Realty", {
        optOutUrl,
        trackingPixelHtml: '<img src="https://example.com/p">',
    });

    it("ends every outreach email with the STOP line", () => {
        expect(email.text).toContain(STOP_LINE);
        expect(email.html).toContain(STOP_LINE);
    });

    it("carries the unsubscribe link and headers", () => {
        expect(email.text).toContain(optOutUrl);
        expect(email.html).toContain(optOutUrl);
        expect(email.headers["List-Unsubscribe"]).toBe(`<${optOutUrl}>`);
        expect(email.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    });

    it("keeps the subject, the body and the tracking pixel", () => {
        expect(email.subject).toBe("Quick question");
        expect(email.text).toContain("Your listings miss weekend leads.");
        expect(email.text).not.toContain("Subject:");
        expect(email.html).toContain('<img src="https://example.com/p">');
    });
});
