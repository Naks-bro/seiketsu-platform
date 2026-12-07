import { describe, expect, it } from "vitest";
import { DEFAULT_WA_BOT, GREETING_RE, interactiveText, optionsMessage, ordersListMessage, WANTS_PERSON_RE, welcomeMessage, withBotDefaults } from "./wa-bot";

describe("whatsapp assistant content", () => {
  it("recognises a plain greeting, not a question that starts with one", () => {
    for (const t of ["Hi", "hi", "Hii", "hello 👋", "Hey!", "Good morning", "hi seiketsu", "Namaste 🙏"]) expect(GREETING_RE.test(t), t).toBe(true);
    for (const t of ["hi my order is late", "hello, is the salad vegan?", "history", "highway"]) expect(GREETING_RE.test(t), t).toBe(false);
  });

  it("fills defaults and enforces limits", () => {
    expect(withBotDefaults(null)).toEqual(DEFAULT_WA_BOT);
    const c = withBotDefaults({
      greeting: "  ",
      faqs: Array.from({ length: 12 }, (_, i) => ({ title: `Question ${i} that is far too long for a row`, body: "Answer" })).concat([{ title: "", body: "no title" }]),
      quickReplies: [{ title: "Hours", body: "We're open 9–10" }, { title: "x", body: "" }],
    });
    expect(c.greeting).toBe(DEFAULT_WA_BOT.greeting);
    expect(c.faqs).toHaveLength(7);
    expect(c.faqs[0].title.length).toBeLessThanOrEqual(24);
    expect(c.quickReplies).toEqual([{ title: "Hours", body: "We're open 9–10" }]);
  });

  it("builds menus within Meta's limits", () => {
    const c = withBotDefaults({ faqs: Array.from({ length: 7 }, (_, i) => ({ title: `FAQ ${i}`, body: "a" })) });
    const w = welcomeMessage(c);
    expect(w.type === "button" && w.action.buttons.every((b) => b.reply.title.length <= 20)).toBe(true);
    const o = optionsMessage(c, { hasMap: true });
    const rows = o.type === "list" ? o.action.sections[0].rows : [];
    expect(rows.length).toBe(10);
    expect(rows.at(-1)?.id).toBe("human");
    expect(rows.every((r) => r.title.length <= 24)).toBe(true);
    expect(interactiveText(w)).toContain("[🥗 Menu & order · 📦 Track order · More options]");
    const l = ordersListMessage([{ orderNumber: "SK-1006", statusLabel: "Preparing", when: "today 1:05 pm" }]);
    expect(l.type === "list" && l.action.sections[0].rows[0].id).toBe("order:SK-1006");
  });

  it("spots a customer who wants a person", () => {
    for (const s of ["can I talk to someone", "Hi Seiketsu, I need help with order SK-1006", "wrong order delivered", "customer care", "speak to a human"])
      expect(WANTS_PERSON_RE.test(s), s).toBe(true);
    for (const s of ["hi", "menu", "Track SK-1006", "thanks"]) expect(WANTS_PERSON_RE.test(s), s).toBe(false);
  });
});
