# Changelog

Changes in each release, newest first. The installed app shows the entry for its new version after it updates, and each entry is the text of its GitHub release.

## 0.6.1

- **Later** on the "Update ready" message now installs the update the next time you open the app, instead of asking again on every start.
- After **Restart now**, the app finishes closing before the update installs, and its window comes to the front when it reopens.
- Updates are logged in the app's data folder, in `electron\logs\updater.log`.

## 0.6.0

- **Export** above the results saves the current page, or every matching document (up to 50,000), as JSON or CSV. JSON comes in MongoDB Shell / Studio 3T style or mongoexport style. For CSV you pick the columns, the delimiter and the header row.
- **Saved queries:** **Save query** next to **Run** saves the tab's query to a file. The new **Queries** menu in the title bar lists your last 5 queries, opens query files from anywhere, and opens the queries folder.
- **Right-click a document** to edit, copy, copy its `_id` or delete it.

## 0.5.0

- Your open tabs and their queries are kept when you close the app, and come back the next time you open it. Restored tabs wait for **Run**, so nothing touches a database until you click.
- **Ctrl+Shift+T** (**File ▸ Reopen closed tab**) brings back the last tab you closed, with its query.
- Closing the app, or restarting it for an update, makes the window disappear at once. While an update installs, a small progress window shows.

## 0.4.0

- After an update, the app shows what's new in that version.
- The "Update ready" message lists what's new, and waits until the app is on screen instead of appearing on another monitor while it's minimized.
- Update downloads show their progress on the taskbar icon.

## 0.3.0

- A loading screen with the Aye-aye logo shows while the app starts, and the window opens sooner.

## 0.2.0

- Automatic updates: new versions download in the background and install when you restart the app.
- **Help ▸ Check for updates…** checks right away.

## 0.1.0

- First release.
