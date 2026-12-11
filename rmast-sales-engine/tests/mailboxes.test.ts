import { describe, expect, it } from "vitest";
import {
    FAILURE_COOLDOWN_MS,
    MAX_GAP_MS,
    MIN_GAP_MS,
    STOP_LINE,
    configuredMailboxes,
    dailyCap,
    isFailing,
    isMailboxFailure,
    isStopReply,
    mailboxConfig,
    mailboxGapMs,
    nextGapMs,
    parseFrom,
    pickFirstContactMailbox,
    sentOn,
    threadMailbox,
    unavailableReason,
    type MailboxId,
    type MailboxState,
} from "@/lib/mailboxes";

const ENV = {
    SMTP_HOST: "mail.spacemail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "info@rmaststudio.com",
    SMTP_PASS: "test-pass",
    SMTP_FROM: '"RMAST Studio <info@rmaststudio.com>"',
    GMAIL_USER: "rmaststudio@gmail.com",
    GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
    GMAIL_FROM: "RMAST Studio <rmaststudio@gmail.com>",
};

function state(over: Partial<MailboxState> = {}): MailboxState {
    return { id: "A", day: null, sentToday: 0, lastOkAt: null, lastError: null, lastErrorAt: null, ...over };
}

describe("pickFirstContactMailbox", () => {
    const all = () => true;

    it("alternates A, B, A, B", () => {
        let last: MailboxId | null = null;
        const order: MailboxId[] = [];
        for (let i = 0; i < 4; i++) {
            const pick: MailboxId = pickFirstContactMailbox(last, all)!;
            order.push(pick);
            last = pick;
        }
        expect(order).toEqual(["A", "B", "A", "B"]);
    });

    it("uses the other mailbox when the preferred one can't send", () => {
        expect(pickFirstContactMailbox("A", (id) => id === "A")).toBe("A");
        expect(pickFirstContactMailbox("B", (id) => id === "B")).toBe("B");
    });

    it("returns null when neither can send", () => {
        expect(pickFirstContactMailbox("A", () => false)).toBeNull();
    });
});

describe("daily cap and failures", () => {
    const today = "2026-12-11";
    const now = Date.parse("2026-12-11T10:00:00Z");
    const base = { configured: true, cap: 20, today, now };

    it("counts only today's sends", () => {
        expect(sentOn(state({ day: today, sentToday: 7 }), today)).toBe(7);
        expect(sentOn(state({ day: "2026-12-10", sentToday: 20 }), today)).toBe(0);
    });

    it("is capped at the cap, and free again the next day", () => {
        expect(unavailableReason(state({ day: today, sentToday: 19 }), base)).toBeNull();
        expect(unavailableReason(state({ day: today, sentToday: 20 }), base)).toBe("capped");
        expect(unavailableReason(state({ day: "2026-12-10", sentToday: 20 }), base)).toBeNull();
    });

    it("lets replies past the cap", () => {
        expect(unavailableReason(state({ day: today, sentToday: 20 }), { ...base, ignoreCap: true })).toBeNull();
    });

    it("reports a mailbox that isn't set up", () => {
        expect(unavailableReason(state(), { ...base, configured: false })).toBe("not-configured");
    });

    it("skips a mailbox that recently failed, until the cooldown or a success", () => {
        const failedAt = new Date(now - 60_000).toISOString();
        expect(isFailing(state({ lastErrorAt: failedAt }), now)).toBe(true);
        expect(unavailableReason(state({ lastErrorAt: failedAt }), base)).toBe("failing");
        expect(isFailing(state({ lastErrorAt: failedAt }), now + FAILURE_COOLDOWN_MS)).toBe(false);
        expect(isFailing(state({ lastErrorAt: failedAt, lastOkAt: new Date(now).toISOString() }), now)).toBe(false);
        expect(isFailing(state(), now)).toBe(false);
    });

    it("reads SENDER_DAILY_CAP, defaulting to 20", () => {
        expect(dailyCap({})).toBe(20);
        expect(dailyCap({ SENDER_DAILY_CAP: "35" })).toBe(35);
        expect(dailyCap({ SENDER_DAILY_CAP: "nope" })).toBe(20);
    });
});

describe("spacing", () => {
    it("waits 1 to 2 minutes between any two emails", () => {
        expect(nextGapMs(() => 0)).toBe(MIN_GAP_MS);
        expect(nextGapMs(() => 0.999999)).toBeLessThanOrEqual(MAX_GAP_MS);
        for (let i = 0; i < 200; i++) {
            const gap = nextGapMs();
            expect(gap).toBeGreaterThanOrEqual(1 * 60_000);
            expect(gap).toBeLessThanOrEqual(2 * 60_000);
        }
    });

    it("waits at least 5 minutes between two emails from the same mailbox", () => {
        for (let i = 0; i < 200; i++) {
            const gap = mailboxGapMs();
            expect(gap).toBeGreaterThanOrEqual(5 * 60_000);
            expect(gap).toBeLessThanOrEqual(6 * 60_000);
        }
    });
});

describe("isMailboxFailure", () => {
    it("treats auth and connection errors as the mailbox failing", () => {
        expect(isMailboxFailure({ code: "EAUTH", responseCode: 535, message: "Invalid login" })).toBe(true);
        expect(isMailboxFailure({ code: "ECONNECTION", message: "connect failed" })).toBe(true);
        expect(isMailboxFailure({ responseCode: 535, message: "5.7.8 bad credentials" })).toBe(true);
        expect(isMailboxFailure({ responseCode: 421, message: "try again later" })).toBe(true);
    });

    it("treats a bad recipient as not the mailbox's fault", () => {
        expect(isMailboxFailure({ code: "EENVELOPE", responseCode: 550, message: "550 5.1.1 User unknown" })).toBe(false);
    });
});

describe("isStopReply", () => {
    it("recognises STOP and unsubscribe requests", () => {
        for (const text of ["STOP", "stop", "Stop.", "  STOP please", "Unsubscribe", "remove me from your list", "opt out", "\n\nSTOP\n> quoted email"]) {
            expect(isStopReply(text), text).toBe(true);
        }
    });

    it("ignores ordinary replies", () => {
        for (const text of ["", "Sounds good, call me", "Don't stop, tell me more", "stopping by next week?"]) {
            expect(isStopReply(text), text).toBe(false);
        }
    });

    it("the opt-out line asks for STOP", () => {
        expect(STOP_LINE).toBe("Reply STOP and I won't email again.");
    });
});

describe("threadMailbox", () => {
    it("keeps a lead on the mailbox that first emailed it", () => {
        expect(threadMailbox("A", true)).toBe("A");
        expect(threadMailbox("B", true)).toBe("B");
    });

    it("rotates a brand new lead, and keeps old threads on Gmail", () => {
        expect(threadMailbox(undefined, false)).toBeNull();
        expect(threadMailbox(undefined, true)).toBe("B");
    });
});

describe("mailbox settings", () => {
    it("parses From headers", () => {
        expect(parseFrom("RMAST Studio <info@rmaststudio.com>", "x@y.z")).toEqual({ name: "RMAST Studio", address: "info@rmaststudio.com" });
        expect(parseFrom('"RMAST Studio <info@rmaststudio.com>"', "x@y.z")).toEqual({ name: "RMAST Studio", address: "info@rmaststudio.com" });
        expect(parseFrom("me@x.com", "x@y.z")).toEqual({ name: "RMAST Studio", address: "me@x.com" });
        expect(parseFrom(undefined, "x@y.z")).toEqual({ name: "RMAST Studio", address: "x@y.z" });
    });

    it("builds Spacemail (A) and Gmail (B) from the environment", () => {
        const a = mailboxConfig("A", ENV)!;
        expect(a.smtp).toEqual({ host: "mail.spacemail.com", port: 465, secure: true, user: "info@rmaststudio.com", pass: "test-pass" });
        expect(a.from.address).toBe("info@rmaststudio.com");
        expect(a.imap).toEqual({ host: "mail.spacemail.com", port: 993 });

        const b = mailboxConfig("B", ENV)!;
        expect(b.smtp.host).toBe("smtp.gmail.com");
        expect(b.smtp.pass).toBe("abcdefghijklmnop");
        expect(b.from.address).toBe("rmaststudio@gmail.com");
    });

    it("leaves out a mailbox without a password", () => {
        expect(mailboxConfig("A", { ...ENV, SMTP_PASS: "" })).toBeNull();
        expect(mailboxConfig("B", { ...ENV, GMAIL_APP_PASSWORD: "" })).toBeNull();
        expect(configuredMailboxes({ ...ENV, SMTP_PASS: "" }).map((m) => m.id)).toEqual(["B"]);
        expect(configuredMailboxes(ENV).map((m) => m.id)).toEqual(["A", "B"]);
    });
});
