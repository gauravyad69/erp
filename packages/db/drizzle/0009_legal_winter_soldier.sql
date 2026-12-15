CREATE SCHEMA "assets";
--> statement-breakpoint
CREATE TABLE "assets"."assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"asset_account_id" uuid NOT NULL,
	"accumulated_account_id" uuid NOT NULL,
	"depreciation_account_id" uuid NOT NULL,
	"cost_minor" bigint NOT NULL,
	"salvage_minor" bigint DEFAULT 0 NOT NULL,
	"depreciated_minor" bigint DEFAULT 0 NOT NULL,
	"useful_life_months" integer NOT NULL,
	"acquisition_date" date NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"capitalization_journal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_tenant_code_unique" UNIQUE("tenant_id","code"),
	CONSTRAINT "assets_status_check" CHECK ("assets"."assets"."status" in ('active', 'disposed')),
	CONSTRAINT "assets_cost_check" CHECK ("assets"."assets"."cost_minor" > 0 and "assets"."assets"."salvage_minor" >= 0 and "assets"."assets"."salvage_minor" <= "assets"."assets"."cost_minor" and "assets"."assets"."useful_life_months" > 0)
);
--> statement-breakpoint
CREATE TABLE "accounting"."tax_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"rate_percent" numeric(9, 4) NOT NULL,
	"sales_account_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_codes_tenant_code_unique" UNIQUE("tenant_id","code")
);
--> statement-breakpoint
ALTER TABLE "hr"."payroll_runs" DROP CONSTRAINT "payroll_runs_status_check";--> statement-breakpoint
ALTER TABLE "sales"."invoice_lines" ADD COLUMN "tax_code_id" uuid;--> statement-breakpoint
ALTER TABLE "hr"."payroll_runs" ADD COLUMN "journal_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "assets"."assets" ADD CONSTRAINT "assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "kernel"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets"."assets" ADD CONSTRAINT "assets_asset_account_id_accounts_id_fk" FOREIGN KEY ("asset_account_id") REFERENCES "accounting"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets"."assets" ADD CONSTRAINT "assets_accumulated_account_id_accounts_id_fk" FOREIGN KEY ("accumulated_account_id") REFERENCES "accounting"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets"."assets" ADD CONSTRAINT "assets_depreciation_account_id_accounts_id_fk" FOREIGN KEY ("depreciation_account_id") REFERENCES "accounting"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets"."assets" ADD CONSTRAINT "assets_capitalization_journal_id_journal_entries_id_fk" FOREIGN KEY ("capitalization_journal_id") REFERENCES "accounting"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounting"."tax_codes" ADD CONSTRAINT "tax_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "kernel"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounting"."tax_codes" ADD CONSTRAINT "tax_codes_sales_account_id_accounts_id_fk" FOREIGN KEY ("sales_account_id") REFERENCES "accounting"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."invoice_lines" ADD CONSTRAINT "invoice_lines_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "accounting"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr"."payroll_runs" ADD CONSTRAINT "payroll_runs_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "accounting"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr"."payroll_runs" ADD CONSTRAINT "payroll_runs_status_check" CHECK ("hr"."payroll_runs"."status" in ('draft', 'posted', 'void'));