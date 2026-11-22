# ESPHome

CAVE talks to ESPHome devices directly on your network, over ESPHome's native API. Nothing goes through a cloud.

## Add a device

1. Open **Devices**, choose **Add device**, and choose **Set up** next to ESPHome.
2. Type the device's address, like `192.168.1.60`, and choose **Check**.
3. If the device's YAML has an encryption key (`api:` then `encryption:` then `key:`), paste that key in the box. If it has none, leave the box empty.
4. Choose **Add**. The device's entities appear in Devices, named after the device and each entity.

The old API password (`api: password:`) isn't supported. Use an encryption key instead: ESPHome recommends it, and it also encrypts the connection.

To take a device out of CAVE, open **Add device** again and choose **Remove**.

## What works today

- Switches, lights (with brightness when the light has it), sensors, text sensors, binary sensors, numbers, selects, buttons, covers and locks.
- What you can do: switches turn on, off or toggle. Lights turn on (with a brightness, if the light has it), off or toggle. Numbers take a value in their range, selects take one of their options, buttons press, covers open, close or stop, and locks lock or unlock.
- Locks read locked or unlocked. A lock that reports a jam reads **jammed**, so you can see it needs attention.
- Other entity types, such as climate, fans and cameras, are skipped for now.
- Devices push every change, so CAVE updates the moment something happens.
- When you add or remove entities in the device's YAML, CAVE picks them up the next time the device connects. Removed ones read as unavailable, also after CAVE restarts.
- CAVE remembers each device's entities, so a device that's off when CAVE starts still shows its tiles, as unavailable, until it connects.

## If something's wrong

- **A device reads as not responding:** check it's powered and on your network, for example in the ESPHome dashboard. CAVE reconnects by itself, trying again after 5 seconds and then less often, up to once a minute.
- **It worked, then stopped after you changed the key:** remove the device and add it again with the new key.
- **Its address changed:** add it again at the new address, which updates it. A DHCP reservation on your router stops this happening.
