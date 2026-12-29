-- Who may listen to / download a set, beyond its grants: nobody else ('private'), every logged-in
-- account ('members'), or everyone, anonymous visitors included ('public'). Replaces the
-- public_listen / public_download flags. Download implies listen: download_scope is never wider.
ALTER TABLE sets
  ADD COLUMN listen_scope ENUM('private', 'members', 'public') NOT NULL DEFAULT 'private' AFTER color,
  ADD COLUMN download_scope ENUM('private', 'members', 'public') NOT NULL DEFAULT 'private' AFTER listen_scope;

UPDATE sets
   SET listen_scope = IF(public_listen OR public_download, 'public', 'private'),
       download_scope = IF(public_download, 'public', 'private');

ALTER TABLE sets
  DROP COLUMN public_listen,
  DROP COLUMN public_download,
  ADD CONSTRAINT ck_sets_scopes CHECK (download_scope + 0 <= listen_scope + 0);
