# Control a whole room from one automation step

Dec 15, 2026 · Status: decided by the project thread after admin and automation testing; builds on the [Phase 1 design](2026-10-25-cave-phase1-design.md), which still holds.

## Problem

Turning off "all the lamps" takes one step per lamp. Testers found this slow and error-prone, and a lamp added later needs a manual edit.

## Decision

The Simple view gets a **Control a room** button. The person picks a room and what to do (turn on, turn off, toggle). The console adds one explicit step for every device in that room that has an on/off switch, in the file as ordinary `call` actions.

The file format, the engine, `cave.access.evaluate` and the save-time check (`assert_can_save`: you can only save steps for devices you can control) do not change.

## Why not a room target in the file

A `target: area:living_room` resolved when the automation runs would be the natural shape, but it changes the access model:

- Rooms change after an automation is saved. A device moved into a room by one person would start being controlled by an automation written by another, who may not be allowed to control it. The save-time check would no longer cover what runs.
- The Used by tab, traces and Test Center all list concrete devices today.

Doing it properly needs an ADR (dynamic membership, who the run acts as, how Used by shows it). Until then the room button expands at the time of clicking.

## Behaviour

- Only devices the person can control are listed (the console already hides the rest).
- A room with no switchable devices says so and adds nothing.
- Devices already used by a step with the same command are not added twice.
- The steps are normal steps: each can be changed or removed. A device added to the room later is not picked up; the button can be used again.

## Not in scope

Groups of devices that aren't rooms, filtering by device type, targets that follow the room.
