CREATE TABLE IF NOT EXISTS "whatsapp_billing_totals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_ref" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"category" text NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"statement_ref" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wa_billing_period" CHECK ("whatsapp_billing_totals"."period_end" > "whatsapp_billing_totals"."period_start"),
	CONSTRAINT "wa_billing_currency" CHECK ("whatsapp_billing_totals"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "wa_billing_category" CHECK ("whatsapp_billing_totals"."category" in ('service','utility','authentication','marketing','other'))
);
--> statement-breakpoint
ALTER TABLE "whatsapp_billing_totals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wa_billing_statement_category" ON "whatsapp_billing_totals" USING btree ("account_ref","statement_ref","category","currency","period_start","period_end");