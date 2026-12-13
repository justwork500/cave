-- The newest authenticator time step a sign-in has used, so one code can't be used twice.
ALTER TABLE users ADD COLUMN totp_last_step INTEGER;
