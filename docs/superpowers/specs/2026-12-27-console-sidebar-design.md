# Console sidebar, inbox and in-place help

Status: built. Follows the admin center spec of 2026-12-13 and changes its navigation after user feedback.

## Why
Feedback on the admin center: the menu centered across the top was hard to scan, controls for one kind of task sat in different places, notifications were hard to read, nothing confirmed a saved automation, and there were no tips for setting things up.

## Decisions
- **Navigation.** The admin center has a left sidebar that lists every page, grouped by area (Overview, Devices, Dashboards, Automations, Access, System). It comes from `app/nav.ts`, so access rules are unchanged. The Home app keeps its top bar of dashboards.
- **Sizes.** Above 1100 px: full sidebar. 601 to 1100 px: icon rail with tooltips. 600 px and below: top bar plus a bottom tab bar (Overview, Devices, Automate, Inbox, More). More opens the full menu.
- **Inbox.** `/inbox` lists notifications with unread dots, an Unread filter and Mark all read. The bell links to it and the sidebar and tab bar show the unread count. There is no announcement type in the core yet, so there is no separate Announcements tab.
- **Saving.** Creating an automation or recipe returns to the list with a success message (Run in Test Center, Open it, Dismiss). Saving an edit shows a success bar.
- **Tips.** A small `?` (`app/shell/Hint.tsx`) next to a setting opens a short note in place. Added to the Overview cards and the automation editor (name, start, steps). Add more where a setting needs explaining.
- **Help Center.** The `?` in the top bar opens a Help Center drawer with common questions and a link to the FAQ. `FAQ_URL` in `app/shell/HelpCenter.tsx` points at the project on GitHub until the FAQ page exists.

## Not done
Shared toolbar (search, filters, bulk actions) across every list page, per-page tips on Devices, People and Access, and an Announcements feed.
