-- Why a sign-in failed, so the sign-in log can tell a wrong password from a turned-off or expired account.
ALTER TABLE login_attempts ADD COLUMN reason TEXT;
