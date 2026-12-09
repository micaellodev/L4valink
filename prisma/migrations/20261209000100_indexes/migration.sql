-- CreateIndex
CREATE INDEX "orders_status_created_at_idx" ON "orders"("status", "created_at");

-- CreateIndex
CREATE INDEX "orders_table_number_status_idx" ON "orders"("table_number", "status");

-- CreateIndex
CREATE INDEX "table_logs_table_number_closed_at_idx" ON "table_logs"("table_number", "closed_at");

-- CreateIndex
CREATE INDEX "table_logs_opened_at_idx" ON "table_logs"("opened_at");
