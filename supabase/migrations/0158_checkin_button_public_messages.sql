-- 0158: Public check-in messages (Rika's request, 31 Dec 2026).
-- public_replies = true: a first check-in of the day through the button also posts one public line in the channel the button
-- is in ("Name checked in. +XP, +deskbits. Streak: N days.", no @ping). A repeat press stays a private note.
-- Default false, so nothing changes until it is switched on. Switch it off again any time.
alter table public.checkin_button_settings
  add column public_replies boolean not null default false;
