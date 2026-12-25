-- The accounts players pay to, shared by every tournament, with a history nobody can rewrite.
CREATE TABLE payment_methods (
  method TEXT PRIMARY KEY CHECK (method IN ('yape', 'bcp', 'bizum', 'iban')),
  -- Phone number (Yape, Bizum), account number (BCP) or IBAN, as it is shown.
  account TEXT NOT NULL DEFAULT '',
  -- Only BCP: the interbank code.
  cci TEXT NOT NULL DEFAULT '',
  -- The name the player sees when paying.
  holder TEXT NOT NULL DEFAULT '',
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0, 1))
);
INSERT INTO payment_methods (method) VALUES ('yape'), ('bcp'), ('bizum'), ('iban');

-- Apart from the method, so listing the accounts never loads a picture.
CREATE TABLE payment_method_qr (
  method TEXT PRIMARY KEY REFERENCES payment_methods(method),
  image BLOB NOT NULL,
  file_name TEXT NOT NULL,
  -- Names this very picture, so a page never shows a cached one.
  version TEXT NOT NULL
);

CREATE TABLE payment_method_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  method TEXT NOT NULL,
  -- 1: the first time the method was configured.
  first INTEGER NOT NULL DEFAULT 0 CHECK (first IN (0, 1)),
  -- JSON list of [what, before, after].
  changes TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TRIGGER payment_method_log_no_update BEFORE UPDATE ON payment_method_log
BEGIN SELECT RAISE(ABORT, 'The payment history cannot be changed'); END;
CREATE TRIGGER payment_method_log_no_delete BEFORE DELETE ON payment_method_log
BEGIN SELECT RAISE(ABORT, 'The payment history cannot be deleted'); END;

-- Loose values of the organizer: help_whatsapp.
CREATE TABLE organizer_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
