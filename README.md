# My PhD OS

Plan your day around deadlines, milestones and habits. Your calendar, tasks, focus time and
money log live in a local database. On macOS you can send individual alerts to Apple Reminders.

![The Deadlines page](docs/images/deadlines.png)

## Install (macOS)

Open the universal disk image from [Releases](https://github.com/Alessange/my-phd-os/releases)
or build it locally. Drag **My PhD OS** into Applications. It runs on Apple Silicon and Intel.

The macOS build uses an ad hoc signature and has no Apple notarization. macOS may block
the first launch of a downloaded copy.

Before upgrading, export a backup. Quit the app and replace it. Your data lives outside the app.

Windows and Linux builds are configured but have never been built or tested.

## What's in it

- **Calendar** — month, week, day and list views, per-event timezones, repeating events, `.ics`
  import and export.
- **Deadlines** — the conferences you follow, each a row with a countdown and a thin progress line, plus your own
  deadlines with separate time and work progress.
- **Timeline** — milestones as bars across a semester, a year or the whole programme.
- **Habits** — daily and weekly tracking with streaks.
- **To-dos** — a daily plan, weekly review and optional focus timer.
- **Money** — manually record income and expenses. Review the net for a day, week or month in
  one currency at a time. There is no bank connection or currency conversion.
- **Settings** — formats, conference sources, and JSON backup and restore.

## Your next focus block

Open the app to see one task and the earliest opening left today. Select the time to see
the day in Calendar, or **Start focus** when you’re free. A running timer stays in front
until you stop it or complete the task. The suggested end is a cue to pause. The app never
reserves time, replies to invitations or starts a timer on its own.

- Overdue tasks come first, followed by today’s tasks and undated ones. Within each group,
  tasks with fewer full focus blocks today get priority. A partial block shortens the next one.
  If there’s no task, you can review a draft based on a deadline or active milestone.
- Open the sliders to choose 25, 45 (default) or 60 minutes. Shorter gaps are rounded down
  to five-minute increments. The plan skips gaps under 15 minutes and withholds a time
  if a connected calendar could not be checked. The chevron hides the strip until you
  choose **Plan** or reopen the app.
- Set an optional monthly goal here or in **Money**. Check **Supports income goal** on
  relevant tasks. They win ties while you’re below the goal. Only recorded income in the
  selected currency from the first of this month through today counts. Amounts stay out
  of the strip. All recommendations are calculated on your device.

## Mini mode

Choose **Mini mode** beside the theme button to keep a small **Today** tab above other
windows. Drag the grip to move it. Hover over Today or select it with the keyboard to
see the same tasks as **To-dos → Day** for today. Check or uncheck a task in place.
Move the pointer away to tuck the list back into the corner. Selecting a task or
adding one opens the full editor. Press **Esc** or click the expand icon to return
to the previous page.

The tab remembers its position separately from the full window. To open directly in
the tab every time, enable **Settings → General → Start in mini mode**. This stays on
even if you quit from the full window. The full window keeps its own page preference.

## My homepage

Choose **My homepage** near the bottom of the sidebar and save a public HTTPS address
once. The address stays on this device and is excluded from JSON exports. Open it again
to load the live page in an isolated view. Click the domain to edit or remove the link.
Use **Open in browser** for the full site, or press Escape to return to your work.

The viewer loads the site on demand. It can load resources from that origin and Google
Fonts. The page has no access to the desktop app’s data bridge. Links to other pages
ask before opening in your browser. Downloads, sign-in prompts and embedded frames are
disabled in this view. Sites that require redirects or third-party scripts may need a browser.

## Everyday shortcuts

Press `⌘T` on any page, type a task and press Enter. In **To-dos › Day** the task goes
on the day you're viewing. Otherwise, leave it undated or choose a due date.

Use `⌘6` for To-dos and `⌘7` for Money. The original `⌘1`–`⌘5` shortcuts still work.
Press `⌘K` to find a command, to-do or deadline and `⌘N` to create an item on the current page.
Finish or close an open editor first. Navigation shortcuts pause while you edit a draft.

Start the timer on a task and stop it from any page. It keeps counting across restarts until
you stop it, complete the task or delete it. Link a task to a Timeline milestone to see progress
and choose a next step in **To-dos › Week**.

## One calendar on the Mac

Use **Settings › General › Connect Apple Calendar**. macOS requires Full Access for reading
calendar events. My PhD OS uses read-only EventKit calls. Select specific calendars or choose
**All calendars** to include future accounts. Use **Manage › Edit labels** to give work or school
calendars short names. Add an account in [Apple Calendar](https://support.apple.com/guide/calendar/icl4308d6701/mac)
first if it is missing from this Mac.

The app checks for changes once a minute while Calendar or the focus plan is open and on returning to the window.
The grid uses the selected dates. The invitation list also includes the next two weeks.
Pending invites appear when the source exposes them through EventKit. Reply in Apple Calendar.
A standalone email attachment can be dropped on the Calendar page as an `.ics` file.

Select a source above the grid to focus on it. **Conflicts** compares busy intervals across
calendars even when a filter hides one. All-day entries, free events and cancelled meetings are
excluded. Copies with a matching provider identifier and identical times share a single entry.
Different providers can assign different identifiers to the same meeting.

Hover over a crowded meeting or focus it with Tab to preview its details. Select a date in
the week header or month grid to open that day. **Add event** uses the date you are viewing in Day.
The editor checks busy time when you set the start and end. **Use next opening** fills in a later
slot of the same duration that day. Review and save to commit. Repeating drafts check only the
first date. The editor skips suggestions when a calendar could not be checked.

Connected events are read live. They stay out of the local database, portable backups and exports.
Events created in My PhD OS remain local. Disconnecting stops the live view and leaves the original
calendars untouched.

## Speak instead of typing

On macOS, press `⌘J` or click **Speak**, grant microphone access, then speak when listening
starts. Pause or press `⌘J` again. Review and save the proposed actions. Select Mandarin or English
in **Settings › General › Voice settings**. The first use can download an Apple speech model.

Try “What should I do today?”, “Remind me in ten minutes to take a break”, “Add a task to
revise the abstract tomorrow”, or “Schedule a lab meeting tomorrow from 9 am to 10 am”.
The brief combines a suggested task, meetings, conflicts and deadlines on this Mac.

Common requests work locally. To interpret other instructions, add a Beijing Bailian API key
in Voice settings. **Ask Qwen** sends only the displayed transcript, local time and default
currency with the extraction instructions to Qwen Plus. Audio stays local. An encrypted key
file is protected by macOS Keychain through Electron safeStorage. Remove it in Voice settings.
The app estimates its own usage against a monthly ¥30 limit in Beijing time, at ¥0.80 input
and ¥2 output per million tokens. Check the [provider's prices](https://help.aliyun.com/zh/model-studio/qwen-plus)
and bill for actual costs.

## iPhone reminders

To verify setup, open **Settings › General › iPhone notifications › Check connection**.
Select an iCloud list and click **Send test** once. The app reads the scheduled alert back from
Reminders on this Mac. Check the phone separately for delivery two minutes later.

On a Mac, use the reminder control on a to-do, followed conference deadline or personal deadline.
Allow My PhD OS to control Reminders when prompted. Choose an iCloud list and a time. Use the
same Apple Account on both devices, [enable iCloud Reminders](https://support.apple.com/en-us/102484)
and allow Reminders notifications on your iPhone.

Each alert is optional and one-time. Apple Reminders gets the title, alert time and an identifier
in the notes. Use the reminder control again to change or turn off the alert. Turning it off marks
the Apple reminder complete. Editing, completing or deleting the local item leaves the Apple
reminder as it was. Turn off the alert before deleting the item or manage it in Reminders.

Typeface: Linux Biolinum, bundled so it works offline (SIL OFL 1.1; listed under Settings > About).

## Conferences

The Deadlines page shows only the conferences you pick. **Add conference** searches the public CCF
Deadlines list, which loads on first use; nothing appears until you add it. The list refreshes in
the background and is cached, so the app works offline. Deadlines come from the feed and cannot be
edited: a round the feed drops shows as **TBD** rather than a guessed date.

## Your data

The app stores data in `~/Library/Application Support/my-phd-os/` (`%APPDATA%\my-phd-os\` on Windows,
`~/.config/my-phd-os/` on Linux). The app fetches the conference feeds you add. Apple handles
iCloud delivery for reminders you explicitly schedule.

> Use **Settings › Data › Export backup**. Protect the exported JSON file. It contains private
> data including task titles, focus history and money entries in plain text. Device-specific
> Apple reminder links are excluded. Restoring a backup leaves existing Apple alerts in place.

Calendar exports are also plain text and can include meeting notes and links. **Everything**
includes hidden sources. **Date range** uses the display timezone and visible local sources.
Repeating appointments are exported as individual occurrences overlapping the selected days,
with each appointment’s original start and end.

## Development

Needs Node 24+ and npm 10+. Building the native macOS helpers requires Swift and macOS SDK 26 or newer.

```sh
npm install
npm run dev          # run with hot reload
npm test             # unit and integration tests
npm run lint         # lint and formatting
npm run typecheck    # types
npm run build        # build into out/
npm run test:e2e     # end-to-end tests, after a build
npm run build:mac    # disk image into release/
```

Built with Electron, React, TypeScript, Tailwind, FullCalendar, Luxon and `node:sqlite`.

`src/main` is the Electron process (database, files, conference fetching), `src/preload` the bridge,
`src/renderer` the interface, `src/shared` the logic both sides use.

If you run Electron by hand, prefix it with `env -u ELECTRON_RUN_AS_NODE`, or it exits immediately.

## Known limitations

Tested on macOS. Repeating events are edited as a whole series. App updates are manual.
Apple Reminders handles individual alerts. The app database stays on this computer.

## More

[Architecture and decisions](docs/ARCHITECTURE.md) · [API notes](docs/FOUNDATION_API.md) ·
[CCF feed format](docs/upstream-ccf-feed.md) · [Delivery report](docs/DELIVERY_REPORT.md)
([中文](docs/DELIVERY_REPORT.zh-CN.md)) · [Original spec](prompt.md)
