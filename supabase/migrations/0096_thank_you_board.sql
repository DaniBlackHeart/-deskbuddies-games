-- 0096_thank_you_board: the Thank-You Board (Debbie "Keep the Desk Lit and the Thank-You Board" design, 24 Nov 2026).
--
-- A pinboard of members who supported Debbie AND chose to be named. Rules it follows (decisions 22/24 Nov, pending Rika):
--   * Opt-in only. Nobody is shown without a clear yes. The member can take their name off any time.
--   * Names only. No amount, no date, no count, no order of giving. The page shows A to Z or shuffled.
--   * The name is the member's Debbie name (profiles.username, the same name Buddy Boards shows). Never a payment name.
--   * Nothing about a payment lives here: no amount, receipt reference or screenshot. Payments are checked by a person
--     outside the app; this table only records "this member's support was confirmed" so the board and the member's
--     own choice have something to read. Payment submission, screenshots, the Supporter role and its 30-day removal
--     are NOT built (storage, retention, booster-perk and role-sync decisions are still open).
--
-- How the team adds a confirmed supporter (SQL editor, after checking the payment by hand):
--   insert into public.support_thanks (user_id) values ('<member uuid>') on conflict (user_id) do nothing;
-- To remove someone entirely: delete from public.support_thanks where user_id = '<member uuid>';

create table if not exists public.support_thanks (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  on_board     boolean not null default false,   -- the member's own choice; false until they say yes
  confirmed_at timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.support_thanks enable row level security;
revoke all on public.support_thanks from anon, authenticated; -- no policies: read and written only through the functions below

-- The board, for one signed-in member. Returns { is_supporter, on_board, names: [{ name, is_you }] }.
-- names = only members who chose to be named, A to Z (case-insensitive). No ids, amounts or dates leave the database.
create or replace function public.thank_you_board(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'is_supporter', exists (select 1 from support_thanks t where t.user_id = p_user_id),
    'on_board', coalesce((select t.on_board from support_thanks t where t.user_id = p_user_id), false),
    'names', coalesce((
      select jsonb_agg(jsonb_build_object('name', p.username, 'is_you', t.user_id = p_user_id)
                       order by lower(p.username), t.user_id)
        from support_thanks t
        join profiles p on p.id = t.user_id and p.is_member
       where t.on_board
    ), '[]'::jsonb)
  );
$$;
revoke all on function public.thank_you_board(uuid) from public, anon, authenticated;

-- A supporter chooses to be on the board or not. Returns false if the member has no confirmed support.
create or replace function public.thank_you_set(p_user_id uuid, p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  update support_thanks set on_board = p_on, updated_at = now() where user_id = p_user_id;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke all on function public.thank_you_set(uuid, boolean) from public, anon, authenticated;
