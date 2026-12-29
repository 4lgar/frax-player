-- Run once by the mariadb image, on its first start (empty volume), after creating
-- MARIADB_DATABASE and MARIADB_USER. Adds the database of the server tests (npm test).
CREATE DATABASE IF NOT EXISTS frax_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON frax_test.* TO 'frax'@'%';
