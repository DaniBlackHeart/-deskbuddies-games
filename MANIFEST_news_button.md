# What's New: real button under the Discord post, with an optional label (29 Dec)

- Migration 0152: news_posts.button_label (optional, 1-30 characters), carried by staff_news_save and staff_news_row.
- Discord: the blue "Open ..." text line is gone. A link button sits under the card. Label = the post's button label, else "Open <where it opens>". No button if the post opens nothing.
- Composer: new field "Discord button label (optional)", and the Discord preview shows the button.
- Also in this zip, from the earlier ping change: the role ping on first send (newsDiscord.ts).
- Existing Discord messages get the button when their post is next saved (an edit; the ping stays first-send only).

Checked: tsc clean, oxlint clean on the composer, build passes, migration on a scratch Postgres (create with label, edit that omits it keeps it, null clears it, 30 ok / 31 rejected, wrong type rejected, audit log shows before/after), button output in node.
Not checked: composer in a browser; a real send to Discord.
