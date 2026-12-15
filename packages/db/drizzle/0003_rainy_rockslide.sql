ALTER TABLE "sales"."invoice_lines" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "sales"."invoice_lines" ADD COLUMN "warehouse_id" uuid;--> statement-breakpoint
ALTER TABLE "sales"."invoices" ADD COLUMN "cogs_journal_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory"."items" ADD COLUMN "avg_cost_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales"."invoice_lines" ADD CONSTRAINT "invoice_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "inventory"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."invoice_lines" ADD CONSTRAINT "invoice_lines_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "inventory"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales"."invoices" ADD CONSTRAINT "invoices_cogs_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("cogs_journal_entry_id") REFERENCES "accounting"."journal_entries"("id") ON DELETE no action ON UPDATE no action;