-- 0074_staff_notes_inbox: the team's inbox for A Note for Debbie (member feature: 0037). Mods and Admins (decided 1 Dec: "All Mods"
-- read queues and handle reports, notes and Desk Stickies). The Edge Function (staff-queue) checks the role on every call.
-- The canvas has no inbox board, so this follows the Desk Sticky reports queue: plain list, a reason for every change, a record with the name.
--
-- Privacy choices (change if Rika disagrees):
--  * The sender's name is shown ONLY when the member ticked "It's okay to reply to me on Discord". Otherwise the note shows no name,
--    because the page told them "We will not reply to this one".
--  * The Admin log entries for notes carry no member (target stays empty), so the log cannot be used to link a note to a person.
--    They hold only the note id and its kind.
--  * Reading is not logged with a reason (no reason is needed just to look); opening a new note marks it read and logs "note_read".
--    Marking a note done, or putting it back to new, needs a reason (3 to 200 characters), kept with the name of whoever did it.
--  * Notes are never edited or deleted here. Nothing is posted anywhere, and nothing is sent to the member.

alter table public.debbie_notes
  add column if not exists handled_by uuid references public.profiles (id) on delete set null,
  add column if not exists handled_at timestamptz,
  add column if not exists handled_reason text check (handled_reason is null or char_length(handled_reason) <= 200);

-- A page of notes (newest first) for one status, plus the three counts.
create or replace function public.staff_notes_list(p_status text, p_before timestamptz, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_status text := case when p_status in ('new', 'read', 'done') then p_status else 'new' end;
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 50);
  v_rows jsonb;
  v_count integer;
  v_next timestamptz;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'kind', n.kind, 'page', n.page, 'body', n.body, 'reply_ok', n.reply_ok,
      'sender', case when n.reply_ok then sp.username end,
      'status', n.status, 'created_at', n.created_at,
      'handled_by', hp.username, 'handled_at', n.handled_at, 'handled_reason', n.handled_reason
    ) order by n.created_at desc), '[]'::jsonb), count(*)
    into v_rows, v_count
    from (select * from public.debbie_notes
           where status = v_status and (p_before is null or created_at < p_before)
           order by created_at desc limit v_limit + 1) n
    left join public.profiles sp on sp.id = n.user_id
    left join public.profiles hp on hp.id = n.handled_by;

  if v_count > v_limit then
    v_rows := (select coalesce(jsonb_agg(x order by (x->>'created_at')::timestamptz desc), '[]'::jsonb)
                 from (select x from jsonb_array_elements(v_rows) with ordinality t(x, n) order by n limit v_limit) k);
    v_next := (v_rows->(v_limit - 1)->>'created_at')::timestamptz;
  end if;

  return jsonb_build_object(
    'rows', v_rows, 'next_before', v_next,
    'counts', jsonb_build_object(
      'new',  (select count(*) from public.debbie_notes where status = 'new'),
      'read', (select count(*) from public.debbie_notes where status = 'read'),
      'done', (select count(*) from public.debbie_notes where status = 'done')));
end;
$$;

-- Opening a new note marks it read (once) and logs it. A note that is already read or done is left as it is.
create or replace function public.staff_note_read(p_actor uuid, p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare n public.debbie_notes;
begin
  select * into n from public.debbie_notes where id = p_id for update;
  if not found then return 'gone'; end if;
  if n.status <> 'new' then return 'same'; end if;
  update public.debbie_notes set status = 'read' where id = p_id;
  insert into public.staff_actions (actor, action, details) values (p_actor, 'note_read', jsonb_build_object('note_id', p_id, 'kind', n.kind));
  return 'ok';
end;
$$;

-- Mark done, or put back to new. A reason is needed. Returns ok / same / gone / bad_reason / bad_input.
create or replace function public.staff_note_set(p_actor uuid, p_id uuid, p_status text, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  n public.debbie_notes;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_status not in ('done', 'new') then return 'bad_input'; end if;

  select * into n from public.debbie_notes where id = p_id for update;
  if not found then return 'gone'; end if;
  if n.status = p_status then return 'same'; end if;

  if p_status = 'done' then
    update public.debbie_notes set status = 'done', handled_by = p_actor, handled_at = now(), handled_reason = v_reason where id = p_id;
  else
    update public.debbie_notes set status = 'new', handled_by = null, handled_at = null, handled_reason = null where id = p_id;
  end if;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, case when p_status = 'done' then 'note_done' else 'note_reopen' end, v_reason,
          jsonb_build_object('note_id', p_id, 'kind', n.kind));
  return 'ok';
end;
$$;

revoke all on function public.staff_notes_list(text, timestamptz, integer), public.staff_note_read(uuid, uuid), public.staff_note_set(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_notes_list(text, timestamptz, integer), public.staff_note_read(uuid, uuid), public.staff_note_set(uuid, uuid, text, text)
  to service_role;
