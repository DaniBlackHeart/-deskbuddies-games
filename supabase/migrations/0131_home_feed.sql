-- 0131_home_feed: the "Around Debbie" feed on Home (Debbie Home design, board 01).
--
-- Little wins from fellow members: a finished Focus Block, a game played, a Keepsake earned.
-- Lines are DERIVED on read from tables that already exist (focus_blocks, game_results,
-- keepsake_earned). Nothing new is written when someone finishes something, so no existing
-- reward or game path is touched and a line cannot exist without the real thing behind it.
--
-- Privacy (design notes on the Home board):
--   * Only generic facts: a length of time, a game name, a Keepsake name and tier. Never a goal,
--     an activity, a journal, a book, a habit, or any reward amount. Reward and gift records stay
--     in the Desk Log, not here.
--   * A member who turned off "Show me in Who's around" (member_settings.show_in_around) has no
--     lines shown to others. Their own lines still show to them.
--   * Members only. Everything goes through the home-feed Edge Function (service role); the
--     browser has no direct access to either table or function here.
--   * Reactions: one row per member, line and reaction. Four fixed reactions. You cannot react to
--     your own line, and only to a line that is in the current feed window.
--
-- Window: the last 7 days. Older lines simply stop appearing; nothing is deleted.
--
-- Not applied by this file's author: run it with `supabase db push` after review.

create table public.home_feed_reactions (
  event_key  text not null check (char_length(event_key) between 3 and 120),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  reaction   text not null check (reaction in ('cheer', 'metoo', 'cozy', 'proud')),
  created_at timestamptz not null default now(),
  primary key (event_key, user_id, reaction)
);
create index home_feed_reactions_user_idx on public.home_feed_reactions (user_id, created_at desc);
alter table public.home_feed_reactions enable row level security;
revoke all on public.home_feed_reactions from anon, authenticated;
-- No policies: the home-feed Edge Function reads and writes it with the service role.

-- Every line the viewer may see, newest first. Internal: used by the two functions below.
create function public.home_feed_events(p_viewer uuid)
returns table (event_key text, kind text, user_id uuid, happened_at timestamptz, detail jsonb)
language sql stable security definer set search_path = public as $$
  with ev as (
    select 'focus:' || fb.id::text as event_key, 'focus'::text as kind, fb.user_id,
           fb.ended_at as happened_at, jsonb_build_object('minutes', fb.minutes) as detail
      from public.focus_blocks fb
     where fb.status = 'completed' and fb.ended_at is not null
       and fb.ended_at > now() - interval '7 days'
    union all
    select 'game:' || gr.session_id::text || ':' || gr.user_id::text, 'games', gr.user_id,
           gr.created_at, jsonb_build_object('game', gr.game)
      from public.game_results gr
     where gr.created_at > now() - interval '7 days'
    union all
    select 'keep:' || ke.user_id::text || ':' || ke.step_key, 'wins', ke.user_id,
           ke.earned_at, jsonb_build_object('card', c.name, 'tier', s.tier)
      from public.keepsake_earned ke
      join public.keepsake_steps s on s.step_key = ke.step_key
      join public.keepsake_cards c on c.key = s.card_key
     where ke.earned_at > now() - interval '7 days'
  )
  select e.event_key, e.kind, e.user_id, e.happened_at, e.detail
    from ev e
    join public.profiles p on p.id = e.user_id and p.is_member
   where e.user_id = p_viewer
      or not exists (select 1 from public.member_settings ms where ms.user_id = e.user_id and ms.show_in_around = false)
$$;

-- One page of the feed. p_kind is all | focus | games | wins.
create function public.home_feed_page(p_viewer uuid, p_kind text, p_limit integer, p_offset integer)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_limit  integer := least(greatest(coalesce(p_limit, 10), 1), 20);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total  integer;
  v_rows   jsonb;
begin
  if p_kind not in ('all', 'focus', 'games', 'wins') then
    raise exception 'unknown kind';
  end if;

  select count(*) into v_total
    from public.home_feed_events(p_viewer) e where p_kind = 'all' or e.kind = p_kind;

  select coalesce(jsonb_agg(r order by r.happened_at desc), '[]'::jsonb) into v_rows
    from (
      select e.event_key, e.kind, e.user_id, p.username, p.avatar_url, e.happened_at, e.detail,
             (e.user_id = p_viewer) as mine,
             coalesce((select jsonb_object_agg(x.reaction, x.n)
                         from (select reaction, count(*)::int as n from public.home_feed_reactions
                                where event_key = e.event_key group by reaction) x), '{}'::jsonb) as counts,
             coalesce((select jsonb_agg(reaction) from public.home_feed_reactions
                        where event_key = e.event_key and user_id = p_viewer), '[]'::jsonb) as mine_reactions
        from public.home_feed_events(p_viewer) e
        join public.profiles p on p.id = e.user_id
       where p_kind = 'all' or e.kind = p_kind
       order by e.happened_at desc, e.event_key
       limit v_limit offset v_offset
    ) r;

  return jsonb_build_object('total', v_total, 'rows', v_rows);
end;
$$;

-- Add or remove one reaction. Returns ok | not_found | own_line | too_many.
create function public.home_feed_react(p_viewer uuid, p_event_key text, p_reaction text, p_on boolean)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_author uuid;
begin
  if p_reaction not in ('cheer', 'metoo', 'cozy', 'proud') then return 'not_found'; end if;
  select e.user_id into v_author from public.home_feed_events(p_viewer) e where e.event_key = p_event_key;
  if v_author is null then return 'not_found'; end if;
  if v_author = p_viewer then return 'own_line'; end if;
  if p_on then
    if (select count(*) from public.home_feed_reactions
         where user_id = p_viewer and created_at > now() - interval '1 hour') >= 100 then
      return 'too_many';
    end if;
    insert into public.home_feed_reactions (event_key, user_id, reaction)
    values (p_event_key, p_viewer, p_reaction) on conflict do nothing;
  else
    delete from public.home_feed_reactions
     where event_key = p_event_key and user_id = p_viewer and reaction = p_reaction;
  end if;
  return 'ok';
end;
$$;

revoke all on function public.home_feed_events(uuid), public.home_feed_page(uuid, text, integer, integer),
  public.home_feed_react(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.home_feed_events(uuid), public.home_feed_page(uuid, text, integer, integer),
  public.home_feed_react(uuid, text, text, boolean) to service_role;
