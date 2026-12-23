/** Team room end to end against in-memory Postgres, with email going over real SMTP to a local fake server. */
import { createServer, type Server } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mails: string[] = [];
let smtp: Server;
let refuse = false;
const waSent: { to: string; text: { body: string } }[] = [];

process.env.DATABASE_URL = "pglite:memory";
process.env.PAYMENTS_MODE = "simulator";
process.env.MESSAGING_MODE = "live";
process.env.SMTP_USER = "support@example.test";
process.env.SMTP_PASS = "fixture";
process.env.SMTP_HOST = "127.0.0.1";
process.env.WHATSAPP_ACCESS_TOKEN = "fixture";
process.env.WHATSAPP_PHONE_NUMBER_ID = "1";
process.env.WHATSAPP_TEAM_MONTHLY = "3";

// The fake server has no certificate; everything else about the connection is real.
vi.mock("nodemailer", async (orig) => {
  const real = (await orig<typeof import("nodemailer")>()) as unknown as { default: typeof import("nodemailer") };
  return { default: { createTransport: (o: object) => real.default.createTransport({ ...o, secure: false, requireTLS: false, ignoreTLS: true } as never) } };
});

let db: import("@seiketsu/db").Db;
let outletId: string;
let team: typeof import("./team");
let dbm: typeof import("@seiketsu/db");
const until = (fn: () => unknown) => vi.waitFor(() => { if (!fn()) throw new Error("not yet"); }, { timeout: 5000 });

const inbound = (from: string, body: string, id: string) => ({ entry: [{ changes: [{ value: { messages: [{ id, from: `91${from}`, type: "text", text: { body } }] } }] }] });

beforeAll(async () => {
  smtp = createServer((s) => {
    let data = false;
    let buf = "";
    s.write("220 fake\r\n");
    s.on("error", () => {});
    s.on("data", (d) => {
      buf += d;
      if (data) {
        if (!buf.endsWith("\r\n.\r\n")) return;
        mails.push(buf);
        data = false;
        s.write("250 ok\r\n");
      } else if (/^EHLO/i.test(buf)) s.write("250-fake\r\n250 AUTH PLAIN\r\n");
      else if (/^AUTH/i.test(buf)) s.write(refuse ? "535 bad login\r\n" : "235 ok\r\n");
      else if (/^DATA/i.test(buf)) { data = true; s.write("354 go\r\n"); }
      else if (/^QUIT/i.test(buf)) s.end("221 bye\r\n");
      else s.write("250 ok\r\n");
      buf = "";
    });
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  process.env.SMTP_PORT = String((smtp.address() as { port: number }).port);
  vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
    waSent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${waSent.length}` }] }));
  });

  dbm = await import("@seiketsu/db");
  const { runMigrations } = await import("../../../../../packages/db/src/migrate.ts");
  const { seed } = await import("../../../../../packages/db/src/seed.ts");
  const conn = await dbm.getConn();
  await runMigrations(conn);
  await seed(conn.db);
  db = conn.db;
  team = await import("./team");
  outletId = (await db.select().from(dbm.outlets))[0].id;
  const { roleEvents } = await import("@seiketsu/core/team");
  await db.insert(dbm.teamMembers).values([
    { outletId, name: "One", email: "one@example.test", events: roleEvents("manager") },
    { outletId, name: "Two", email: "two@example.test", phone: "9000000002", events: roleEvents("manager") },
    { outletId, name: "Three", phone: "9000000003", events: roleEvents("manager") },
    { outletId, name: "Quiet", email: "quiet@example.test", events: [] },
  ]);
});
afterAll(() => {
  vi.unstubAllGlobals();
  smtp.close();
});

describe("team room", () => {
  it("emails everyone subscribed once, and sends no WhatsApp outside the free window", async () => {
    const p = { outletId, event: "new_order" as const, body: "New delivery order SK-1 for Rs. 450\n<b>Asha</b>", source: "system" as const, dedupeKey: "order:x:placed" };
    expect(await team.postToTeam(p)).not.toBeNull();
    expect(await team.postToTeam(p)).toBeNull();
    await until(() => mails.length === 1);
    expect(mails[0]).toMatch(/^From: Seiketsu <support@example\.test>/m);
    expect(mails[0]).toMatch(/^To: one@example\.test, two@example\.test/m);
    expect(mails[0]).toMatch(/^Subject: New delivery order SK-1 for Rs\. 450/m);
    expect(mails[0]).toContain("&lt;b&gt;Asha");
    expect(mails[0]).not.toContain("quiet@");
    expect(waSent).toHaveLength(0);
  });

  it("relays a member's WhatsApp message to the others and hides it from the customer inbox", async () => {
    for (const [phone, id] of [["9000000002", "h2"], ["9000000003", "h3"]]) {
      const rest = await team.takeTeamMessages(inbound(phone, "Hi", id));
      expect(rest.entry[0].changes[0].value.messages).toHaveLength(0);
    }
    expect(waSent.map((w) => w.to)).toEqual(["919000000002", "919000000003"]);
    await team.takeTeamMessages(inbound("9000000002", "Rider is late", "m1"));
    await until(() => waSent.length === 3 && mails.length === 2);
    expect(waSent[2]).toMatchObject({ to: "919000000003", text: { body: "Two: Rider is late" } });
  });

  it("stops at the team's WhatsApp allowance but keeps emailing", async () => {
    await team.postToTeam({ outletId, event: "alert", body: "Running low: kale", source: "system" });
    await until(() => mails.length === 3);
    await new Promise((r) => setTimeout(r, 100));
    expect(waSent).toHaveLength(3);
  });

  it("leaves customers' messages alone", async () => {
    const payload = inbound("9811111111", "Where is my order?", "c1");
    expect(await team.takeTeamMessages(payload)).toBe(payload);
  });

  it("records a refused login as failed", async () => {
    refuse = true;
    await team.postToTeam({ outletId, event: "chat", body: "test", source: "admin", authorName: "Owner" });
    await vi.waitFor(async () => {
      const rows = await db.select().from(dbm.messageLog);
      expect(rows.some((r) => r.kind === "team_update" && r.status === "failed" && /535|login/i.test(r.error ?? ""))).toBe(true);
    }, { timeout: 5000 });
  });
});
