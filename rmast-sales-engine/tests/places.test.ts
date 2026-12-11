import { describe, expect, it } from "vitest";
import { searchQueries } from "@/lib/places";

describe("searchQueries", () => {
    it("searches solo agents, teams and agencies for real estate", () => {
        const queries = searchQueries("Real Estate", "Texas", "USA", new Date("2026-12-11T00:00:00Z"));
        expect(queries).toHaveLength(5);
        for (const kind of ["independent real estate agent", "realtor", "real estate team", "independent real estate broker", "real estate agency"]) {
            expect(queries).toContain(`${kind} in Texas, USA`);
        }
    });

    it("rotates which kind comes first each day", () => {
        const today = searchQueries("Real Estate", "Texas", "USA", new Date("2026-12-11T00:00:00Z"));
        const tomorrow = searchQueries("Real Estate", "Texas", "USA", new Date("2026-12-12T00:00:00Z"));
        expect(tomorrow[0]).not.toBe(today[0]);
        expect([...tomorrow].sort()).toEqual([...today].sort());
    });

    it("keeps a single search for other niches", () => {
        expect(searchQueries("Dentist", "Texas", "USA")).toEqual(["Dentist in Texas, USA"]);
    });
});
