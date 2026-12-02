-- 0072_admin_log_and_shell: the Admin log, and keeping Mods away from money and settings records.
-- Design: "Debbie | Admin and back-end views" (Shell, Record boards). Decided by Dani, 2 Dec: Mods get NO access to the ledger or settings.
--
--  * staff_log_list(): used by the Mod queue page. It now returns ONLY Desk Sticky actions. Before, it returned every staff action,
--    so a Mod could read an Admin's give-deskbits or undo reasons. Fixed here.
--  * staff_log_page(before, limit): the Admin log. Admins only (the Edge Function checks). Every action, newest first, 50 a page
--    (1 to 100), with who, when, what, the reason, and the before/after details. Never message text. "next_before" is null on the last page.
--  * staff_member_record: also returns the member's Discord ID, so an Admin can be sure it is the right person (design: Record notes).
--    Same fixed list of fields as before; nothing else is selected.

create or replace function public.staff_log_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'at', a.created_at, 'actor', ap.username, 'action', a.action, 'member', tp.username, 'reason', a.reason
  ) order by a.created_at desc), '[]'::jsonb)
  from (select * from public.staff_actions where action like 'sticky\_%' order by created_at desc limit 30) a
  left join public.profiles ap on ap.id = a.actor
  left join public.profiles tp on tp.id = a.target;
$$;

create or replace function public.staff_log_page(p_before timestamptz, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_rows jsonb;
  v_count integer;
  v_next timestamptz;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'at', a.created_at, 'actor', ap.username, 'member', tp.username, 'action', a.action, 'reason', a.reason, 'details', a.details
    ) order by a.created_at desc), '[]'::jsonb),
    count(*), min(a.created_at)
    into v_rows, v_count, v_next
    from (select * from public.staff_actions
           where p_before is null or created_at < p_before
           order by created_at desc limit v_limit + 1) a
    left join public.profiles ap on ap.id = a.actor
    left join public.profiles tp on tp.id = a.target;

  if v_count > v_limit then
    -- one extra row was read to know there is another page: drop it and point the next page at the last row kept
    v_rows := (select coalesce(jsonb_agg(x order by (x->>'at')::timestamptz desc), '[]'::jsonb)
                 from (select x from jsonb_array_elements(v_rows) with ordinality t(x, n) order by n limit v_limit) k);
    v_next := (v_rows->(v_limit - 1)->>'at')::timestamptz;
  else
    v_next := null;
  end if;
  return jsonb_build_object('rows', v_rows, 'next_before', v_next);
end;
$$;

create or replace function public.staff_member_record(p_actor uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.profiles;
  v_ledger jsonb;
begin
  select * into p from public.profiles where id = p_user and is_member;
  if not found then return jsonb_build_object('status', 'missing'); end if;

  insert into public.staff_actions (actor, action, target) values (p_actor, 'member_record_open', p_user);

  v_ledger := public.staff_member_ledger(p_actor, p_user);

  return v_ledger || jsonb_build_object(
    'discord_id', p.discord_id,
    'avatar_url', p.avatar_url,
    'member_since', p.created_at,
    'is_mod', p.is_mod,
    'is_admin', p.is_admin,
    'items', coalesce((select jsonb_agg(jsonb_build_object('key', i.item_key, 'source', i.source, 'at', i.granted_at)
                                        order by i.granted_at desc)
                         from (select * from public.member_items where user_id = p_user order by granted_at desc limit 300) i), '[]'::jsonb),
    'sticky_restriction', (select jsonb_build_object('until_at', r.until_at, 'since', r.created_at, 'reason', r.reason)
                             from public.sticky_restrictions r
                            where r.member = p_user and r.lifted_at is null and (r.until_at is null or r.until_at > now())
                            order by r.created_at desc limit 1),
    'stickies_removed', (select count(*) from public.desk_stickies where sender = p_user and removed_by_mod),
    'staff_history', coalesce((select jsonb_agg(jsonb_build_object(
          'at', a.created_at, 'actor', ap.username, 'action', a.action, 'reason', a.reason) order by a.created_at desc)
        from (select * from public.staff_actions
               where target = p_user and action <> 'member_record_open' order by created_at desc limit 30) a
        left join public.profiles ap on ap.id = a.actor), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.staff_log_list(), public.staff_log_page(timestamptz, integer), public.staff_member_record(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.staff_log_list(), public.staff_log_page(timestamptz, integer), public.staff_member_record(uuid, uuid) to service_role;
