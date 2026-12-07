import { describe, expect, it } from "vitest";
import { fillTemplate, placeholderCount, templateComponents, templateProblems, type TemplateDraft } from "./wa-template";

const draft = (o: Partial<TemplateDraft> = {}): TemplateDraft => ({
  name: "weekend_offer",
  category: "MARKETING",
  language: "en",
  header: "This weekend",
  body: "Hi {{1}}, your order {{2}} is ready for pickup.",
  footer: "Seiketsu Versova",
  examples: ["Asha", "SK-1006"],
  quickReplies: ["On my way"],
  url: { text: "View order", url: "https://www.seiketsu.co.in" },
  phone: null,
  ...o,
});

describe("whatsapp templates", () => {
  it("counts and fills blanks", () => {
    expect(placeholderCount("Hi {{1}}, order {{2}}")).toBe(2);
    expect(placeholderCount("no blanks")).toBe(0);
    expect(fillTemplate("Hi {{1}}, order {{2}}", ["Asha"])).toBe("Hi Asha, order {{2}}");
  });

  it("accepts a valid draft and builds Meta's components", () => {
    expect(templateProblems(draft())).toEqual({});
    const c = templateComponents(draft());
    expect(c.map((x) => x.type)).toEqual(["HEADER", "BODY", "FOOTER", "BUTTONS"]);
    expect(c[1]).toMatchObject({ example: { body_text: [["Asha", "SK-1006"]] } });
  });

  it("explains what Meta would reject", () => {
    expect(templateProblems(draft({ name: "Weekend Offer" })).name).toBeTruthy();
    expect(templateProblems(draft({ body: "Hi {{2}} there" })).body).toContain("in order");
    expect(templateProblems(draft({ body: "{{1}} is ready", examples: ["x"] })).body).toContain("starts or ends");
    expect(templateProblems(draft({ examples: ["Asha", " "] })).examples).toBeTruthy();
    expect(templateProblems(draft({ quickReplies: ["a", "b", "c", "d"] })).quickReplies).toBeTruthy();
    expect(templateProblems(draft({ url: { text: "Go", url: "http://x" } })).url).toBeTruthy();
    expect(templateProblems(draft({ phone: { text: "Call", phone: "+91 98765 43210" } }))).toEqual({});
  });
});
