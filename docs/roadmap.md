# CAVE roadmap

Phase 1 is done: its exit gate is merged (see [exit-gate.md](exit-gate.md)). Phase 2 is under way: MQTT, Kasa, WLED, Shelly, Philips Hue and Fully Kiosk Browser work today (see [integrations](integrations/README.md)). This page lists what is still open. It follows the [Phase 1 design](superpowers/specs/2026-10-25-cave-phase1-design.md), which replaces the phase table in the [design framework](CAVE-Design-Framework.md) where the two differ, and the [Phase 2 design](superpowers/specs/2026-11-08-cave-phase2-design.md).

Items marked *(code)* come from `shortcut:` comments in the source; each comment names its limit and when to upgrade it.

## Before an early release

- **Exit gate on real hardware:** a physical Zigbee lamp through a real coordinator, and the "Garage Door Control" check with two tablets (see [exit-gate.md](exit-gate.md)). Tablet browsers other than Chromium are untested (see [tablets](install/tablets.md)).
- **Name and trademark check** for "CAVE" (GitHub, PyPI, Docker Hub, GHCR), and the account to publish under, as the Phase 1 design lists under "Open before going public".
- **Backup and restore:** there is no backup screen; the install guide describes a manual backup. Add a tested restore walkthrough.
- **Console speed:** the main bundle is about 990 kB (279 kB gzipped), and every viewer downloads it, wall tablets included. Load the admin pages on demand; the editor (Monaco) already loads separately.
- **Scripts page:** it requests run history once per script to show the last outcome. Return the last outcome from `GET /scripts` instead.
- **Editors:** warn before leaving the automation, dashboard or script editor with unsaved changes. The dashboard builder already warns when the tab is closed.
- **Repository hygiene:** never push local branches made before commits switched to the GitHub no-reply address (for example `backup/before-noreply`); they carry a personal email address.
- The Phase 1 plans' checkboxes were never ticked. Treat the merged code and the exit gate as the record, not the checklists.

## Phase 2: remaining integrations

The rest of the first batch in the Phase 2 design.

- **Notifications:** ntfy and SMTP targets beyond the built-in `notify.cave`.
- **UPS monitoring (NUT)** and the other batch 1 integrations not yet built; see the Phase 2 design for the list.
- **Setup wizard network scan:** build on the Kasa LAN scan rather than starting over.
- **Integration hosts:** the framework runs integrations outside the core. All integrations run in the core today; decide whether they move out.
- **Kasa** *(code)*: only KLAP devices are offered (older and Tapo-only encryption need their own client); networks wider than /22 aren't scanned; a plug that changes address reads as unavailable until the next scan.
- **Device registry:** MQTT device details live on entity attributes until a registry exists *(code)*. The console shows room slugs in words instead of area names *(code)*.

## Phase 3 and later

From the Phase 1 design: SSO, passkeys, SSH and CAVE-host script targets, history, backups, native packages, the remaining integrations, and an optional local CA. Also assigned here:

- **Secrets storage:** encrypt authenticator (TOTP) secrets with a host key; today they're stored unencrypted *(code)*.
- **Sign-in:** half-finished MFA sign-ins are kept in memory and lost on restart *(code)*; move them to the database with SSO and passkeys.
- **People:** an account's expiry can't be cleared once set *(code)*.
- **Settings:** a General page for time zone and similar settings; the time zone comes from the host *(code)*.
- **Dashboards:** the dashboard editor's preview shows the saved version, not the draft *(code)*.
- **Script targets:** SSH and CAVE-host targets. The Windows process cleanup is a development convenience only *(code)*; Debian is the target.
- **Networks:** local ranges are found from the one outbound interface; Admins add others by hand *(code)*.
- **Translation framework:** dates and times use one built-in English format ("23 Oct, 14:02"). Move to `Intl.DateTimeFormat` when the console is translated.
