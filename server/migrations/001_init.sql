-- Initial schema. Applied once by server/db.ts (recorded in schema_migrations). MariaDB commits
-- DDL implicitly: a migration failing halfway must be finished by hand.
-- Times are UTC DATETIME(3): absolute, so they survive a change of START_DATE.

-- Accounts. Roles are nested ("russian dolls"): admin ⊃ moderator ⊃ user; the ENUM order is the
-- rank (server/auth.ts: hasRole). Anonymous visitors have no row.
CREATE TABLE users (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  username      VARCHAR(64)  NOT NULL,
  display_name  VARCHAR(120) NULL,
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('user', 'moderator', 'admin') NOT NULL DEFAULT 'user',
  disabled      TINYINT(1)   NOT NULL DEFAULT 0,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Login sessions: the cookie holds a random token, only its SHA-256 is stored.
CREATE TABLE sessions (
  token_hash BINARY(32)   NOT NULL,
  user_id    INT UNSIGNED NOT NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3)  NOT NULL,
  PRIMARY KEY (token_hash),
  KEY ix_sessions_user (user_id),
  KEY ix_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The setlist. public_listen / public_download open the set to everyone, anonymous visitors
-- included; download implies listen.
CREATE TABLE sets (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name            VARCHAR(200) NOT NULL,
  starts_at       DATETIME(3)  NOT NULL,
  ends_at         DATETIME(3)  NOT NULL,
  color           CHAR(7)      NULL,
  public_listen   TINYINT(1)   NOT NULL DEFAULT 0,
  public_download TINYINT(1)   NOT NULL DEFAULT 0,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_sets_starts (starts_at),
  CONSTRAINT ck_sets_range CHECK (ends_at > starts_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Access to a set given to one user (in addition to the public flags). Download implies listen.
CREATE TABLE set_access (
  set_id       INT UNSIGNED NOT NULL,
  user_id      INT UNSIGNED NOT NULL,
  can_listen   TINYINT(1)   NOT NULL DEFAULT 1,
  can_download TINYINT(1)   NOT NULL DEFAULT 0,
  PRIMARY KEY (set_id, user_id),
  KEY ix_set_access_user (user_id),
  CONSTRAINT fk_set_access_set FOREIGN KEY (set_id) REFERENCES sets (id) ON DELETE CASCADE,
  CONSTRAINT fk_set_access_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Parts of the ambiance track hidden ("caviardées") from users: silence there. Moderators and
-- admins hear everything; anonymous visitors get no ambiance at all.
CREATE TABLE redactions (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  starts_at  DATETIME(3)  NOT NULL,
  ends_at    DATETIME(3)  NOT NULL,
  note       VARCHAR(200) NULL,
  created_by INT UNSIGNED NULL,
  updated_by INT UNSIGNED NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_redactions_starts (starts_at),
  CONSTRAINT ck_redactions_range CHECK (ends_at > starts_at),
  CONSTRAINT fk_redactions_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_redactions_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
