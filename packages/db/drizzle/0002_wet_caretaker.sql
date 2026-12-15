CREATE SCHEMA "payments";
--> statement-breakpoint
CREATE TYPE "payments"."payment_direction" AS ENUM('receipt', 'payment');--> statement-breakpoint
CREATE TYPE "payments"."payment_status" AS ENUM('posted', 'void');--> statement-breakpoint
ALTER TYPE "purchasing"."bill_status" ADD VALUE 'partially_paid' BEFORE 'paid';--> statement-breakpoint
ALTER TYPE "sales"."invoice_status" ADD VALUE 'partially_paid' BEFORE 'paid';--> statement-breakpoint
CREATE TABLE "payments"."payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid,
	"bill_id" uuid,
	"amount_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocations_amount_positive_check" CHECK ("payments"."payment_allocations"."amount_minor" > 0),
	CONSTRAINT "payment_allocations_exactly_one_doc_check" CHECK (("payments"."payment_allocations"."invoice_id" is not null) <> ("payments"."payment_allocations"."bill_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "payments"."payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"direction" "payments"."payment_direction" NOT NULL,
	"counterparty_type" text NOT NULL,
	"counterparty_id" uuid,
	"counterparty_name" text NOT NULL,
	"account_id" uuid NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"amount_minor" bigint NOT NULL,
	"payment_date" date NOT NULL,
	"method" text DEFAULT 'bank_transfer' NOT NULL,
	"reference" text,
	"memo" text DEFAULT '' NOT NULL,
	"status" "payments"."payment_status" DEFAULT 'posted' NOT NULL,
	"journal_entry_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	CONSTRAINT "payments_amount_positive_check" CHECK ("payments"."payments"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "payments"."payment_allocations" ADD CONSTRAINT "payment_allocations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "kernel"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments"."payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "payments"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments"."payments" ADD CONSTRAINT "payments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "kernel"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments"."payments" ADD CONSTRAINT "payments_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "accounting"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments"."payments" ADD CONSTRAINT "payments_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "accounting"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments"."payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "kernel"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_allocations_payment_idx" ON "payments"."payment_allocations" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_invoice_idx" ON "payments"."payment_allocations" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_bill_idx" ON "payments"."payment_allocations" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "payments_tenant_direction_idx" ON "payments"."payments" USING btree ("tenant_id","direction","payment_date");