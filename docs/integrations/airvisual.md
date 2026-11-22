# IQAir AirVisual Pro

CAVE reads your AirVisual Pro directly on your network. Readings never go through IQAir's cloud.

## Add a device

1. On the unit, turn on file sharing (Samba) in its network settings, and note the Samba password shown there.
2. Open **Devices** and choose **Add device**. CAVE looks for units on your local network ranges.
3. Enter the Samba password and choose **Add**. The unit appears in Devices under the name set in its settings.

To take a unit out of CAVE, open **Add device** again and choose **Remove**.

## What works today

- Air quality index, PM2.5 (µg/m³), CO₂ (ppm), temperature, humidity and battery. The index follows the unit's own setting, US or China.
- Some models have no CO₂ sensor. That reading shows as unavailable.
- Temperatures are in °C.
- Readings are fetched every 30 seconds.

## If something's wrong

- **No unit found:** check that file sharing is on and that the unit's network is among the local ranges under **Network and certificate**.
- **Readings stop after the password changes:** remove the unit and add it again with the new password.
