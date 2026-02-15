# Tab Decision Assistant

Chrome extension scaffold based on `/Users/pawelkomorkiewicz/Desktop/TAB.md`.

## Included
- MV3 extension app with `popup.html`, `sw.js`, `review.html`, `saved.html`
- Settings persistence (`threshold`, `nudgeStyle`, `snooze`, saved reminder cadence)
- Breach detection with `quiet`, `standard`, and `focused` behavior
- Snooze + alarm recheck flow
- One-tab-at-a-time decision mode (keep/save/close)
- Saved tabs inbox with search + open/remove actions
- Reminder notification for saved tabs

## Local run
1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click **Load unpacked** and pick `/Users/pawelkomorkiewicz/tab-manager`.

## Notes
- Data is stored with `chrome.storage.local`.
- No tabs are auto-closed; all close/save actions are user-triggered.
