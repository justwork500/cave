-- Who or what a recorded change was put down to: a person, a token, a wall tablet or an automation. NULL means
-- the device itself (a switch pressed by hand, a schedule on the device) or something CAVE can't tell.
ALTER TABLE state_history ADD COLUMN cause TEXT;
