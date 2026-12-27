-- A recovery asked for an address without an account is counted for that address, but no email leaves: it must not
-- spend the daily limit that protects the mailbox.
ALTER TABLE email_code_sends ADD COLUMN mailed INTEGER NOT NULL DEFAULT 1 CHECK (mailed IN (0, 1));
