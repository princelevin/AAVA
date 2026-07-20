-- Merchants may describe a product by voice, typed context, or both.
comment on column public.product_ingestion_jobs.voice_note_id is
  'Optional voice note used during intake. Typed-only captures leave this null.';
