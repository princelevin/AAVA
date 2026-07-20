-- Durable product intake and background analysis tracking.

create type public.ingestion_job_status as enum ('queued', 'running', 'completed', 'failed');

alter table public.products
  alter column price drop not null,
  add column intake_request_id text,
  add constraint products_seller_intake_request_unique unique (seller_id, intake_request_id);

create table public.product_voice_notes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  storage_bucket text not null default 'product-audio',
  storage_path text not null,
  mime_type text not null,
  byte_size bigint not null check (byte_size > 0),
  duration_seconds numeric(10,3) check (duration_seconds is null or duration_seconds > 0),
  transcript text,
  transcription_model text,
  transcription_status public.ai_run_status not null default 'processing',
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (storage_bucket, storage_path),
  constraint product_voice_note_transcription_check check (
    (transcription_status = 'completed' and transcript is not null and error_message is null)
    or (transcription_status = 'failed' and error_message is not null)
    or transcription_status = 'processing'
  )
);

create index product_voice_notes_product_created_idx
  on public.product_voice_notes(product_id, created_at desc);

create table public.product_ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  seller_id uuid not null references public.seller_profiles(id) on delete cascade,
  analysis_id uuid references public.product_ai_analyses(id) on delete set null,
  voice_note_id uuid references public.product_voice_notes(id) on delete set null,
  idempotency_key text not null,
  status public.ingestion_job_status not null default 'queued',
  attempts integer not null default 0 check (attempts >= 0),
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (seller_id, idempotency_key),
  constraint product_ingestion_job_completion_check check (
    (status = 'completed' and completed_at is not null and error_message is null)
    or (status = 'failed' and completed_at is not null and error_message is not null)
    or status in ('queued', 'running')
  )
);

create index product_ingestion_jobs_product_created_idx
  on public.product_ingestion_jobs(product_id, created_at desc);
create index product_ingestion_jobs_status_created_idx
  on public.product_ingestion_jobs(status, created_at);

create trigger product_voice_notes_set_updated_at
before update on public.product_voice_notes
for each row execute function public.set_updated_at();

create trigger product_ingestion_jobs_set_updated_at
before update on public.product_ingestion_jobs
for each row execute function public.set_updated_at();

alter table public.product_voice_notes enable row level security;
alter table public.product_ingestion_jobs enable row level security;

create policy "sellers read their product voice notes"
on public.product_voice_notes for select to authenticated
using (public.owns_product(product_id));

create policy "sellers create their product voice notes"
on public.product_voice_notes for insert to authenticated
with check (
  public.owns_product(product_id)
  and transcription_status = 'processing'
  and transcript is null
  and error_message is null
);

create policy "sellers read their ingestion jobs"
on public.product_ingestion_jobs for select to authenticated
using (seller_id = (select auth.uid()) and public.owns_product(product_id));

create policy "sellers create their ingestion jobs"
on public.product_ingestion_jobs for insert to authenticated
with check (
  seller_id = (select auth.uid())
  and public.owns_product(product_id)
  and status = 'queued'
  and attempts = 0
);

revoke all on public.product_voice_notes from anon, authenticated;
revoke all on public.product_ingestion_jobs from anon, authenticated;
grant select, insert on public.product_voice_notes to authenticated;
grant select, insert on public.product_ingestion_jobs to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-audio',
  'product-audio',
  false,
  26214400,
  array[
    'audio/m4a',
    'audio/mp4',
    'audio/mpeg',
    'audio/wav',
    'audio/x-m4a',
    'audio/x-wav',
    'audio/webm',
    'video/webm'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "sellers view their product audio"
on storage.objects for select to authenticated
using (
  bucket_id = 'product-audio'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "sellers upload their product audio"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'product-audio'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "sellers update their product audio"
on storage.objects for update to authenticated
using (
  bucket_id = 'product-audio'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "sellers delete their product audio"
on storage.objects for delete to authenticated
using (
  bucket_id = 'product-audio'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

comment on table public.product_voice_notes is 'Private merchant voice-note uploads and their transcription state.';
comment on table public.product_ingestion_jobs is 'Durable state for asynchronous photo and voice-note analysis jobs.';
