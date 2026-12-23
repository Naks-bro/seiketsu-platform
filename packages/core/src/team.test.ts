import { describe, expect, it } from "vitest";
import { parseContacts, roleEvents, shareLink, teamEventFor, teamInboundKind, teamOrderText } from "./team";

const order = { orderNumber: "SK-1006", customerName: "Asha Rao", fulfilment: "delivery" as const, source: "web", total: "Rs. 450", items: [{ name: "Green Machine", quantity: 2 }] };

describe("team room", () => {
  it("maps order changes to events and ignores unpaid orders", () => {
    expect(teamEventFor("placed")).toBe("new_order");
    expect(teamEventFor("refunded")).toBe("cancelled");
    expect(teamEventFor("pending_payment")).toBeNull();
    expect(teamEventFor("payment_failed")).toBeNull();
  });

  it("gives each role its own messages", () => {
    expect(roleEvents("rider")).toContain("ready");
    expect(roleEvents("rider")).not.toContain("new_order");
    expect(roleEvents("kitchen")).not.toContain("delivered");
  });

  it("makes a share link that keeps line breaks and symbols", () => {
    expect(decodeURIComponent(shareLink("SK-1 & 2\nRs. 450").split("text=")[1])).toBe("SK-1 & 2\nRs. 450");
  });

  it("shares the first name only", () => {
    const t = teamOrderText("placed", order);
    expect(t.split("\n")).toEqual(["New delivery order SK-1006 for Rs. 450", "Asha", "2 x Green Machine"]);
    expect(t).not.toContain("Rao");
    expect(teamOrderText("cancelled", { ...order, reason: "Out of stock" })).toBe("SK-1006 cancelled: Out of stock (Asha, Rs. 450)");
  });

  it("reads WhatsApp replies", () => {
    const m = (text: string, choice: string | null = null) => teamInboundKind({ text, type: "text", choice });
    expect(m("Hi")).toBe("connect");
    expect(m("ok 👍")).toBe("connect");
    expect(m("Rider is stuck, SK-1006 will be late")).toBe("post");
    expect(m("Menu", "menu")).toBe("customer");
  });

  it("parses pasted emails and numbers", () => {
    const r = parseContacts("a@example.com,B@example.com; +91 98765 43210\n9876543210, nonsense");
    expect(r.contacts.map((c) => c.email ?? c.phone)).toEqual(["a@example.com", "b@example.com", "9876543210"]);
    expect(r.invalid).toEqual(["nonsense"]);
  });
});
