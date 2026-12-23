/** Demo mode: sample data in its own hidden outlet, and a scripted run through everything the café does. */

/** Sample people use numbers starting 00000 (no Indian mobile does) and example.com, so nothing can ever reach them. */
export const isDemoContact = (to: string) => /^0{5}\d{5}$/.test(to.trim()) || /@example\.com$/i.test(to.trim());
export const demoPhone = (n: number) => `00000${String(n).padStart(5, "0")}`;

export const DEMO_STEPS = [
  { key: "web_new", label: "A customer places a delivery order on the website" },
  { key: "web_accept", label: "The counter accepts it" },
  { key: "counter_sale", label: "A walk-in pays cash at the counter" },
  { key: "web_prepare", label: "The kitchen starts the delivery order" },
  { key: "pickup_new", label: "A pickup order comes in from a table QR" },
  { key: "web_ready", label: "The delivery order is ready for the rider" },
  { key: "web_out", label: "The rider leaves with it" },
  { key: "customer_chat", label: "A customer asks for a person on WhatsApp" },
  { key: "late", label: "The rider reports a delay to the team" },
  { key: "pickup_ready", label: "The pickup order is ready" },
  { key: "pickup_done", label: "The customer collects it" },
  { key: "web_done", label: "The delivery is completed" },
  { key: "reject_new", label: "An order arrives for a dish that has run out" },
  { key: "reject", label: "The counter rejects it with a reason" },
  { key: "refund", label: "The customer is refunded and a credit note is made" },
  { key: "low_stock", label: "A low stock alert goes out" },
  { key: "ticket", label: "A help desk ticket is opened" },
  { key: "enquiry", label: "An office sends a catering enquiry" },
] as const;

export type DemoStep = (typeof DEMO_STEPS)[number]["key"];
