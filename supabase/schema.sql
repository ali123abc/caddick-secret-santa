create extension if not exists pgcrypto with schema extensions;

create table if not exists public.caddick_events (
  code text primary key check (code ~ '^[A-Z0-9]{8}$'),
  title text not null,
  budget text not null default '',
  organizer_secret_hash text not null,
  created_at timestamptz not null default now(),
  drawn_at timestamptz
);

create table if not exists public.caddick_participants (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  event_code text not null references public.caddick_events(code) on delete cascade,
  name text not null,
  wishes text not null default '',
  secret_hash text not null,
  assigned_to uuid references public.caddick_participants(id),
  created_at timestamptz not null default now(),
  constraint caddick_participant_secret_unique unique (secret_hash)
);

create unique index if not exists caddick_participant_name_unique
  on public.caddick_participants (event_code, lower(name));

create index if not exists caddick_participant_event_idx
  on public.caddick_participants (event_code);

alter table public.caddick_events enable row level security;
alter table public.caddick_participants enable row level security;

revoke all on public.caddick_events, public.caddick_participants from anon, authenticated;
grant all on public.caddick_events, public.caddick_participants to service_role;

create or replace function public.caddick_register_participant(
  p_code text,
  p_name text,
  p_wishes text,
  p_secret_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.caddick_events%rowtype;
  v_participant public.caddick_participants%rowtype;
begin
  select * into v_event
  from public.caddick_events
  where code = p_code
  for update;

  if not found then
    raise exception 'EVENT_NOT_FOUND';
  end if;
  if v_event.drawn_at is not null then
    raise exception 'DRAW_ALREADY_COMPLETE';
  end if;

  insert into public.caddick_participants (event_code, name, wishes, secret_hash)
  values (p_code, p_name, p_wishes, p_secret_hash)
  returning * into v_participant;

  return jsonb_build_object(
    'id', v_participant.id,
    'name', v_participant.name,
    'event_title', v_event.title
  );
end;
$$;

create or replace function public.caddick_draw_names(p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.caddick_events%rowtype;
  v_ids uuid[];
  v_count integer;
  v_index integer;
begin
  select * into v_event
  from public.caddick_events
  where code = p_code
  for update;

  if not found then
    raise exception 'EVENT_NOT_FOUND';
  end if;
  if v_event.drawn_at is not null then
    raise exception 'DRAW_ALREADY_COMPLETE';
  end if;

  select array_agg(id order by pg_catalog.gen_random_uuid())
  into v_ids
  from public.caddick_participants
  where event_code = p_code;

  v_count := coalesce(array_length(v_ids, 1), 0);
  if v_count < 2 then
    raise exception 'NEED_AT_LEAST_TWO';
  end if;

  for v_index in 1..v_count loop
    update public.caddick_participants
    set assigned_to = v_ids[(v_index % v_count) + 1]
    where id = v_ids[v_index];
  end loop;

  update public.caddick_events
  set drawn_at = now()
  where code = p_code;
end;
$$;

revoke all on function public.caddick_register_participant(text, text, text, text) from public, anon, authenticated;
revoke all on function public.caddick_draw_names(text) from public, anon, authenticated;
grant execute on function public.caddick_register_participant(text, text, text, text) to service_role;
grant execute on function public.caddick_draw_names(text) to service_role;
