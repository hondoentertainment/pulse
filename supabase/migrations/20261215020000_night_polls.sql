-- Link-only polls. No list endpoint, no voter identifiers returned to clients.
create table if not exists public.night_polls (
 id uuid primary key default gen_random_uuid(),
 creator uuid not null references auth.users(id) on delete cascade,
 options uuid[] not null check (cardinality(options) between 2 and 4),
 expires_at timestamptz not null default now() + interval '12 hours'
);
create table if not exists public.night_votes (
 poll uuid references public.night_polls(id) on delete cascade,
 voter uuid references auth.users(id) on delete cascade,
 choice uuid not null,
 primary key(poll,voter)
);
create index if not exists night_polls_creator_idx on public.night_polls (creator);
create index if not exists night_votes_voter_idx on public.night_votes (voter);

alter table public.night_polls enable row level security;
alter table public.night_votes enable row level security;
revoke all on public.night_polls,public.night_votes from public,anon,authenticated;

create or replace function public.start_night_poll(choices uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
 if auth.uid() is null or cardinality(choices) not between 2 and 4 or
  (select count(distinct v.id) from public.venues v where v.id=any(choices) and v.deleted_at is null) <> cardinality(choices)
  or (select count(distinct (city,state)) from public.venues where id=any(choices)) <> 1
 then raise exception 'Choose two to four venues in one city'; end if;
 if (select count(*) from public.night_polls where creator=auth.uid() and expires_at>now()) >= 20
 then raise exception 'Too many active polls'; end if;
 insert into public.night_polls(creator,options) values(auth.uid(),choices) returning id into new_id;
 return new_id;
end $$;

create or replace function public.night_ballot(poll_id uuid, venue_choice uuid default null)
returns table(venue_id uuid, votes bigint, mine boolean, closes timestamptz)
language plpgsql security definer set search_path = '' as $$
declare target public.night_polls;
begin
 select * into target from public.night_polls where id=poll_id;
 if not found then raise exception 'Unknown poll'; end if;
 if venue_choice is not null then
  if auth.uid() is null or target.expires_at<=now() or not (venue_choice=any(target.options))
  then raise exception 'Cannot vote'; end if;
  insert into public.night_votes values(poll_id,auth.uid(),venue_choice)
  on conflict(poll,voter) do update set choice=excluded.choice;
 end if;
 return query select item,count(v.voter),coalesce(bool_or(v.voter=auth.uid()),false),target.expires_at
 from unnest(target.options) as item left join public.night_votes v on v.poll=poll_id and v.choice=item
 group by item;
end $$;
revoke all on function public.start_night_poll(uuid[]), public.night_ballot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.start_night_poll(uuid[]) to authenticated;
grant execute on function public.night_ballot(uuid,uuid) to anon,authenticated;
