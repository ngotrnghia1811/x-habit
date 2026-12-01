# x-habit

x-habit is a habit tracker for one person with a MacBook and an Android phone.

It is its own design, not a copy of a known app. You build a tree of tasks, and each task has a value, for example +20 for Push-ups. A habit that you want to drop gets a value below 0, such as -30. One tap adds the value to one total, and the total grows toward a goal of 10,000 points by default.

The total belongs to a round of about 10 to 20 days. You start the next round yourself when you are ready. On the MacBook, x-habit is an Electron app. On the phone, it is a web app that you install from Chrome. Both keep a full copy of your data and sync through a hub on the MacBook. Taps that you make offline sync later.

## What it does

- Additional Features
  - A tree of tasks and groups, each with an icon, a color and tags, and an optional value
  - One total bar for the round, which zooms in while the total is small
  - A daily streak, and a streak for each task
  - "Days clean" for a bad habit, counted from your last tap on it
  - Chains: a bonus for each next link, and a break value for the first miss
  - An optional goal for one task in a round, with its own bar
  - Undo and Redo for taps, edits, moves and a new round
  - A log of every tap and change, with the time to the second and the device
  - A Pending list of repeated tasks and one-off tasks, such as "Call bank +10"
  - A Daily timeline of hours: drag a task onto it to log a tap at that time
  - Taps as blocks with a start and an end, side by side when they overlap
  - Month and week calendars, with an optional weather forecast from Open-Meteo
  - Point charts for days, weeks and months, and a heat map of 21 weeks
  - Points by tag and by task, and the totals of past rounds
  - A Pomodoro focus timer on each task, synced between your devices
  - Alerts for your streak, the end of a focus block, the round goal and a new record
  - Reminders for each task, on the times and weekdays that you pick
  - A table editor for the task tree on the Mac
  - Hide, Archive and Delete that keep the points, and Erase forever that removes them
  - Light, Dark and System themes, three text sizes and a zoom from 80 to 150 percent
  - A sidebar on the Mac and tabs at the bottom on the phone
  - A reload button on the phone when a new version waits

The streak reminder comes at 20:00 by default, and only when today has no good tap yet. A good tap is a tap on a task with a value above 0. Phone alerts with the app closed come from the hub, so they need the MacBook awake and online.

A new round hides the older rounds on every screen, but it deletes nothing. Stats keeps the list of all rounds.

## Try it

You need a MacBook with Node.js 20.19 or newer and pnpm. For the phone, you also need mkcert with its local CA in the default folder, `~/Library/Application Support/mkcert`.

To try the app in a browser, clone this repository and run these commands in its folder:

```sh
pnpm install
pnpm dev
```

Open the address that Vite prints. The dev server does not sync, so the data stays in that browser.

To run the hub on the MacBook, make the certificate and start the hub as a background service:

```sh
pnpm cert
scripts/install-hub-service.sh
```

The service starts at login and again after a crash. It serves the app on port 17037 (HTTP) and port 17038 (HTTPS). To see the steps first and change nothing, run `scripts/install-hub-service.sh --dry-run`. You can also run `pnpm hub` to start the hub in the foreground.

To install the Mac app on an Apple silicon Mac, run `pnpm install-mac`. It builds the last commit and installs `/Applications/x-habit.app`. The app is not signed, so for the first start, right-click it in Finder and select Open. The app syncs with the hub on the same Mac.

To install the app on an Android phone:

1. Connect the phone to the same Wi-Fi network as the MacBook.
2. Open the setup page in Chrome, at `http://<mac-ip>:17037/`.
3. Tap "Download the certificate".
4. Install `x-habit-ca.crt` as a CA certificate in the Settings of the phone. The setup page names the screens for Pixel and Samsung phones.
5. Open `https://<mac-ip>:17038/` in Chrome.
6. Tap the menu (three dots), then tap "Install app".
7. Open x-habit from the home screen. Open Settings, then Sync. It shows Synced.

## Learn more

- [docs/manual.md](docs/manual.md): the full manual, with every rule of the app, the sync and the checks.
- [docs/mockup.html](docs/mockup.html): the design mockup that the app follows. Open it in a browser.
- [CHANGES.md](CHANGES.md): the list of changes.

## License

MIT. See LICENSE.

Part of the x-app family: https://github.com/ngotrnghia1811/x-app
