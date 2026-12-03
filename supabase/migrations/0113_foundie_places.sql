-- Founding Member places (design: Debbie | Admin and back-end views, Founding Member places). ADMIN-ONLY counter.
-- The cap is never shown to members: these tables have row-level security on and NO policy, and nothing is granted to anon or authenticated,
-- so only the service role (the admin-foundie Edge Function, which checks the caller is an Admin) can read or write them.
--   * foundie_settings: the cap (100, provisional, editable here only by a migration).
--   * foundie_windows: four dated windows (Manila dates, inclusive). Dates are config; an Admin can change them with a reason (recorded).
--     Provisional dates from the design (Dani, 3 Dec): 3-6, 7-10, 11-14, 15-18 December 2026. Unclaimed places carry into the next window.
--   * foundie_claims: one row per person (unique), so a person can never hold two places. second_tries counts refused repeat attempts.
-- A place is taken inside ONE function that locks, checks the person, then the cap, then inserts, so two at once cannot pass the cap.
-- NOT in this migration (not built yet): the member check-in that makes a claim, the window 1/2/3 eligibility sources (Beta Tester trophy,
-- booster role, the locked join-date list), and the Foundie trophy and buddy grant. A place recorded here is only the place.

create table public.foundie_settings (
  id  boolean primary key default true check (id),
  cap integer not null default 100 check (cap between 1 and 10000)
);
insert into public.foundie_settings (id) values (true);

create table public.foundie_windows (
  n         integer primary key check (n between 1 and 4),
  name      text not null,
  who       text not null,
  opens_on  date not null,
  closes_on date not null,
  check (closes_on >= opens_on)
);
insert into public.foundie_windows (n, name, who, opens_on, closes_on) values
  (1, 'Beta Testers',        'Members given the Beta Tester trophy',        date '2026-12-03', date '2026-12-06'),
  (2, 'Server Boosters',     'Current boosters',                            date '2026-12-07', date '2026-12-10'),
  (3, 'Founding Members',    'First 100 DB members by join date',           date '2026-12-11', date '2026-12-14'),
  (4, 'Server-wide launch',  'Anyone, by first check-in, while places last', date '2026-12-15', date '2026-12-18');

create table public.foundie_claims (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  window_n     integer references public.foundie_windows (n),   -- null when given by hand outside any window
  via          text not null check (via in ('claim', 'hand')),
  granted_by   uuid references public.profiles (id) on delete set null,
  second_tries integer not null default 0,
  claimed_at   timestamptz not null default now()
);
create index foundie_claims_recent on public.foundie_claims (claimed_at desc);

alter table public.foundie_settings enable row level security;
alter table public.foundie_windows  enable row level security;
alter table public.foundie_claims   enable row level security;
revoke all on public.foundie_settings, public.foundie_windows, public.foundie_claims from anon, authenticated;

create or replace function public.staff_foundie_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_cap integer; v_claimed integer; v_now integer;
begin
  select cap into v_cap from public.foundie_settings where id;
  select count(*) into v_claimed from public.foundie_claims;
  select n into v_now from public.foundie_windows where v_today between opens_on and closes_on order by n limit 1;
  return jsonb_build_object(
    'cap', v_cap, 'claimed', v_claimed, 'left', greatest(v_cap - v_claimed, 0), 'today', v_today, 'window_now', v_now,
    'windows', (select jsonb_agg(jsonb_build_object('n', w.n, 'name', w.name, 'who', w.who, 'opens_on', w.opens_on, 'closes_on', w.closes_on,
        'claimed', (select count(*) from public.foundie_claims c where c.window_n = w.n),
        'state', case when v_today < w.opens_on then 'not_opened' when v_today > w.closes_on then 'closed' else 'open' end) order by w.n)
      from public.foundie_windows w),
    'by_hand', (select count(*) from public.foundie_claims where via = 'hand'),
    'latest', coalesce((select jsonb_agg(jsonb_build_object('user_id', c.user_id, 'name', p.username, 'window_n', c.window_n, 'via', c.via,
        'claimed_at', c.claimed_at, 'second_tries', c.second_tries) order by c.claimed_at desc)
      from (select * from public.foundie_claims order by claimed_at desc limit 10) c
      left join public.profiles p on p.id = c.user_id), '[]'::jsonb));
end;
$$;

create or replace function public.staff_foundie_set_window(p_actor uuid, p_n integer, p_opens date, p_closes date, p_exp_opens date, p_exp_closes date, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  w public.foundie_windows;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_n not between 1 and 4 or p_opens is null or p_closes is null or p_closes < p_opens then return jsonb_build_object('status', 'bad_input'); end if;
  select * into w from public.foundie_windows where n = p_n for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if w.opens_on is distinct from p_exp_opens or w.closes_on is distinct from p_exp_closes then
    return jsonb_build_object('status', 'conflict', 'current', jsonb_build_object('opens_on', w.opens_on, 'closes_on', w.closes_on));
  end if;
  if w.opens_on = p_opens and w.closes_on = p_closes then return jsonb_build_object('status', 'same'); end if;
  update public.foundie_windows set opens_on = p_opens, closes_on = p_closes where n = p_n;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'foundie_window', v_reason, jsonb_build_object('window', p_n, 'name', w.name,
    'before', jsonb_build_object('opens_on', w.opens_on, 'closes_on', w.closes_on), 'after', jsonb_build_object('opens_on', p_opens, 'closes_on', p_closes)));
  return jsonb_build_object('status', 'ok');
end;
$$;

-- Give a place by hand (an Admin; counts against the cap like any claim). One lock for every place-taking step, so two at once can't pass the cap.
create or replace function public.staff_foundie_give(p_actor uuid, p_user uuid, p_discord text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_user uuid := p_user;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_cap integer; v_claimed integer; v_win integer;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if v_user is null and nullif(btrim(coalesce(p_discord, '')), '') is not null then
    select id into v_user from public.profiles where discord_id = btrim(p_discord);
  end if;
  if v_user is null or not exists (select 1 from public.profiles where id = v_user) then return jsonb_build_object('status', 'no_member'); end if;

  perform pg_advisory_xact_lock(hashtext('foundie:places'));
  if exists (select 1 from public.foundie_claims where user_id = v_user) then
    update public.foundie_claims set second_tries = second_tries + 1 where user_id = v_user;
    return jsonb_build_object('status', 'already');
  end if;
  select cap into v_cap from public.foundie_settings where id;
  select count(*) into v_claimed from public.foundie_claims;
  if v_claimed >= v_cap then return jsonb_build_object('status', 'none_left'); end if;

  select n into v_win from public.foundie_windows where v_today between opens_on and closes_on order by n limit 1;
  insert into public.foundie_claims (user_id, window_n, via, granted_by) values (v_user, v_win, 'hand', p_actor);
  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, 'foundie_give', v_user, v_reason, jsonb_build_object('window', v_win));
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.staff_foundie_overview(), public.staff_foundie_set_window(uuid, integer, date, date, date, date, text),
  public.staff_foundie_give(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.staff_foundie_overview(), public.staff_foundie_set_window(uuid, integer, date, date, date, date, text),
  public.staff_foundie_give(uuid, uuid, text, text) to service_role;
