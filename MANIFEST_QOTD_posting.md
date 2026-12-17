# QOTD posting delta (applies on top of the QOTD card delta)

Unzip over the repo root. Nothing is deleted.
New: migration 0139_qotd_posting.sql, supabase/functions/qotd-post/.
Posts the day's question with its theme banner at 8:00 am Manila, opens the thread, saves the ids.
Needs: function secret QOTD_CRON_SECRET, qotd_settings.channel_id + banner_base_url, a pg_cron schedule (see chat).
Not run by me: the SQL, the deploy, a real post to Discord.
