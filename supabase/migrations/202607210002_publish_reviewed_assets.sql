-- Rejected AI images stay in the review audit trail but are excluded from publication.
-- Pending images still block publishing, and only approved images are promoted publicly.

create or replace function public.enforce_product_lifecycle()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  status_changed boolean := true;
begin
  if tg_op = 'UPDATE' then
    status_changed := old.status is distinct from new.status;
  end if;

  if new.status::text = 'pending_approval'
    and status_changed then
    new.submitted_for_review_at = now();
  end if;

  if new.status = 'published'
    and status_changed then
    if not exists (
      select 1 from public.product_ai_analyses
      where product_id = new.id and is_current and review_status = 'approved'
    ) then
      raise exception 'Approve the current AI analysis before publishing';
    end if;

    if not exists (
      select 1 from public.product_listing_versions
      where product_id = new.id and is_current and review_status = 'approved'
    ) then
      raise exception 'Approve the current listing content before publishing';
    end if;

    if not exists (
      select 1 from public.product_price_versions
      where product_id = new.id and is_current and review_status = 'approved'
    ) then
      raise exception 'Approve the current pricing before publishing';
    end if;

    if exists (
      select 1 from public.product_media
      where product_id = new.id
        and origin = 'ai_generated'
        and review_status = 'pending'
    ) then
      raise exception 'Review every generated image before publishing';
    end if;

    if not exists (
      select 1 from public.product_media
      where product_id = new.id
        and origin = 'ai_generated'
        and review_status = 'approved'
        and published_storage_path is not null
    ) then
      raise exception 'Approve at least one generated image before publishing';
    end if;

    new.approved_at = coalesce(new.approved_at, now());
    new.published_at = coalesce(new.published_at, now());
  end if;

  if new.status = 'archived'
    and status_changed then
    new.archived_at = now();
  end if;

  return new;
end;
$$;
