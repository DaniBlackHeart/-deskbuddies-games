# What's New: ping the @tester role (29 Dec)

One file: supabase/functions/_shared/newsDiscord.ts. No migration.

- First send of a post: the roles named as @name in the message are pinged from a line above the card.
- Edits never ping (Discord does not notify on edits).
- @everyone and @here are never pinged. Up to 5 roles per post.
- Needs the role to be mentionable, or the bot to have "Mention Everyone".

Checked: mentionedRoleIds in node (tester, mods, repeats, unknown names, emails, @everyone).
Not checked: a real send to Discord.
