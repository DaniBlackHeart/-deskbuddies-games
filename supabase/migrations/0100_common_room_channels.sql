-- 0100: Common Room kinds point at Rika's channels (3 Dec 2026).
-- Labels only. Discord channel IDs are NOT set here: they come from the real server and are filled in by a
-- person (see the update statements in the hand-off). Nothing is sent to Discord until delivery_enabled is on.
update public.common_room_kinds set channel_label = '#pet-buddies'  where key = 'pets';
update public.common_room_kinds set channel_label = '#made-it'      where key = 'made';
update public.common_room_kinds set channel_label = '#foodies'      where key = 'eats';
update public.common_room_kinds set channel_label = '#life-wisdom'  where key = 'thought';
update public.common_room_kinds set channel_label = '#meme-corner'  where key = 'meme';
update public.common_room_kinds set channel_label = '#small-wins'   where key = 'win';
update public.common_room_kinds set channel_label = '#general-chat' where key in ('outside', 'other');
