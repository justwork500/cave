# NUT (UPS)

CAVE reads a UPS from any existing NUT (Network UPS Tools) server. It connects to the server's `upsd` on port 3493 and only reads: it never changes the UPS.

## Before you add it

`upsd` must listen on an address CAVE can reach, not only `127.0.0.1`. In `upsd.conf` add a line like `LISTEN 192.168.1.50 3493` (the server's own address), then restart `upsd`. If the server has a firewall, allow port 3493 from CAVE.

No sign-in is needed.

## Add it

1. Open **Devices** and choose **Add device**, then **Set up** next to **NUT (UPS)**.
2. Type the server's address, like `192.168.1.50`, and choose **Check**.
3. Choose **Add**.

One server is one device, and it covers every UPS it has. A UPS added to the server later appears in CAVE within a few seconds. Two NUT servers can't both have a UPS with the same name; if you add one, CAVE tells you to rename one in `ups.conf`.

## What each UPS gives you

Each UPS appears with its description from `ups.conf`, or its name if it has none:

- **Battery**: charge, in %.
- **Runtime**: time left on the battery, in minutes.
- **Load**: in %.
- **Input voltage**: in volts, to one decimal.
- **On battery**: on while the UPS runs from its battery.
- **Low battery**: on when the UPS says the battery is low.

A reading the UPS doesn't report, or reports as something other than a number, shows as unavailable while the others keep working. Readings update every 5 seconds.

## Use it in an automation

To be told when the power goes out, make an automation that runs when **UPS on battery** turns on and sends a notification.

## If something's wrong

- **The UPS reads as not responding:** CAVE can't reach `upsd`. Check the server is on, that `upsd.conf` has a `LISTEN` line for an address CAVE can reach, and that port 3493 isn't blocked.
- **"This doesn't look like a NUT server":** nothing answered as `upsd` on that address, or it has no UPS configured. Check `upsc -l <address>` from another computer.
