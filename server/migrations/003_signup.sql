-- Accounts created by visitors (sign-up): disabled and pending until a moderator or an admin
-- approves them (manual validation). approved_* record who did it and when.
ALTER TABLE users
  ADD COLUMN pending     TINYINT(1)   NOT NULL DEFAULT 0 AFTER disabled,
  ADD COLUMN approved_at DATETIME(3)  NULL AFTER pending,
  ADD COLUMN approved_by INT UNSIGNED NULL AFTER approved_at,
  ADD KEY ix_users_pending (pending),
  ADD CONSTRAINT fk_users_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE SET NULL;
