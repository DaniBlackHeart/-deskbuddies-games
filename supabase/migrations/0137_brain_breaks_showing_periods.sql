-- 0137: Brain Breaks periods move into the page's "Showing" dropdown (design: Buddy Boards, Brain Breaks tab).
-- The dropdown offers Today, Last week, last month and All time. Today and All time already exist.
-- This adds two read-only views of days solved, same rules as 0117 (members only, hidden members left out,
-- a day counts once and only when SOLVED, ties share the place, pays nothing for placing):
--   'week'      = days solved in last week (the Monday to Sunday week before this one, Manila time)
--   'days_last' = days solved in last month
-- 'days' (this month, 0117) stays in the database and is simply no longer offered by the page.
-- Brain Breaks boards only. Nothing else about buddy_board_one changes.

create or replace function public.buddy_board_one(p_user_id uuid, p_board text, p_period text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.community_today();
  v_this date := date_trunc('month', public.community_today()::timestamp)::date;
  v_start date;
  v_end date;
  v_all boolean := p_period = 'all';
  v_days boolean := p_period in ('days', 'week', 'days_last');
  v_hidden boolean;
  v_rows jsonb;
  v_you jsonb;
  v_tag text;
begin
  if p_period not in ('this', 'last', 'all', 'days', 'week', 'days_last') then raise exception 'bad period'; end if;
  if v_days and p_board not in ('five_tiles', 'minute_quiz', 'letter_shuffle', 'number_nook', 'word_hunt') then raise exception 'days views are for Brain Breaks only'; end if;
  if p_period in ('this', 'days') then v_start := v_this; v_end := (v_this + interval '1 month')::date;
  elsif p_period in ('last', 'days_last') then v_start := (v_this - interval '1 month')::date; v_end := v_this;
  elsif p_period = 'week' then v_end := date_trunc('week', v_today::timestamp)::date; v_start := v_end - 7; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  with vals as (
    select b.* from (select * from public.buddy_board_values_for(p_board, v_start, v_end, v_all) where not v_days
                     union all select * from public.buddy_board_values_days(p_board, v_start, v_end) where v_days) b
    join profiles p on p.id = b.user_id and p.is_member
    left join member_settings s on s.user_id = b.user_id
    where coalesce(s.show_on_boards, true)
  ),
  ranked as (
    select x.*, rank() over (order by x.k1, x.k2) as rnk from vals x
  ),
  shown as (select r.* from ranked r order by r.rnk, r.user_id limit 10)
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
              'rank', sh.rnk, 'name', p.username, 'avatar_url', p.avatar_url,
              'value', sh.v, 'value2', sh.v2, 'is_you', sh.user_id = p_user_id) order by sh.rnk, sh.user_id), '[]'::jsonb)
       from shown sh join profiles p on p.id = sh.user_id),
    (select jsonb_build_object('rank', r.rnk, 'value', r.v, 'value2', r.v2)
       from ranked r where r.user_id = p_user_id and r.user_id not in (select user_id from shown))
  into v_rows, v_you;

  if p_board = 'number_nook' and not v_all and not v_days then
    select initcap(sp.difficulty) into v_tag from daily.sudoku_days d
      join daily.sudoku_puzzles sp on sp.id = d.puzzle_id where d.sudoku_date = public.community_today();
  end if;

  return jsonb_build_object('board', p_board, 'month_start', v_start, 'hidden', v_hidden,
                            'rows', v_rows, 'you', v_you, 'tag', v_tag);
end;
$$;
revoke all on function public.buddy_board_one(uuid, text, text) from public, anon, authenticated;
