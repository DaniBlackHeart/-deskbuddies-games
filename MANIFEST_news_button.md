# What's New: real "Open Debbie" button on the Discord post (29 Dec)

One file: supabase/functions/_shared/newsDiscord.ts. No migration.
- The blue "Open Home" text line is gone from the card.
- A link button sits under the card: "Open Debbie" for Home, "Open <place>" for other destinations. No button if the post opens nothing.
- Existing Discord messages get the button when their post is next saved (edit). The ping stays first-send only.
Checked: description and button output in node, long-post trim still under 4096.
Not checked: a real send to Discord.
