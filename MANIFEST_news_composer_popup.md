# What's New composer as a pop-up (29 Dec)

- AdminWhatsNewPage.tsx: "New post…" and a post's title open the composer in the app's pop-up (the same Modal as the other pop-ups, new `wide` option). The list is full width. After a save the pop-up closes and a line at the top of the page says what happened (saved, published, sent to Discord, ended).
- The message box has a fixed height and scrolls inside itself (drag its corner to make it taller).
- Save / Publish / Cancel stay in view at the bottom while the form scrolls. Copy check and Change history are inside the pop-up.
- Closing (x, Esc, outside click, Cancel) with unsaved changes asks "Close without saving?" first.
- Modal.tsx: optional `wide` prop (760px at most). Other pop-ups unchanged.
- global.css: 3 rules, appended (see command in chat). Nothing else in the file is touched.

Checked: tsc clean, oxlint clean on both files, build passes.
Not checked: the pop-up in a browser (layout, light/dark, phone sheet, keyboard/focus).
