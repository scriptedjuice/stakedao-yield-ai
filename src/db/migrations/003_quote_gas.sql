-- Газ котировки для сверки с фактом исполненной транзакции (оценка Enso в единицах и цена газа на момент котировки).
ALTER TABLE swap_quotes ADD COLUMN gas_units TEXT;
ALTER TABLE swap_quotes ADD COLUMN gas_price_wei TEXT;
