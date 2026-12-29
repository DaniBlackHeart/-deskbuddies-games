# What's New composer pop-up, squarer version (29 Dec)

Replaces the earlier composer pop-up zip.
- One card, about 860 x 680, four tabs: Write (title, message), Options (opens, icon, picture, pin, times, Discord, button label), Preview (members, Discord, copy check), History (when editing).
- Reason field and Save / Publish / Cancel sit in a bar at the bottom of the card at all times. The message box fills the Write tab and scrolls inside itself.
- Closing with unsaved changes asks first. After a save the pop-up closes and a line on the page says what happened.
- Styles are in a new file, frontend/src/styles/wn-popup.css, loaded by the page. No change to global.css is needed. If the three rules from the earlier zip were appended to global.css, they can stay or be removed; the new file overrides them.
- Phone: a sheet from the bottom, one column, scrolls inside.

Checked: tsc clean, oxlint clean, build passes; screenshots of the Write and Options tabs (light, dark) and the phone sheet in headless Chrome from the built CSS with the same markup.
Not checked: the live page itself (needs sign-in), the Preview and History tabs visually, keyboard and focus flow.
