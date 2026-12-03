-- =====================================================================
-- CAA Loui v2 — migration 001 : profils de communication multi-utilisateurs
-- =====================================================================
-- Principe :
--   * un COMPTE (`user`) = un adulte qui se connecte (papa, Txell, ortho…)
--     ou le compte « tablette » historique de Loui ;
--   * un PROFIL (`profile`) = la personne qui communique (Loui) : ses pages,
--     ses phrases, ses réglages lui appartiennent ;
--   * `profile_member` relie comptes et profils avec un rôle :
--       owner  : tout faire, y compris partager le profil
--       editor : modifier pages / pictos / phrases
--       viewer : consulter seulement
--       device : utiliser le profil (compte tablette), sans rien modifier
--
-- Migration ADDITIVE : aucune colonne existante n'est supprimée.
-- L'application Symfony actuelle continue de fonctionner sur la même base.
-- MySQL 8.0+. Faire une sauvegarde (mysqldump) avant de l'exécuter :
-- les CREATE/ALTER valident implicitement, la migration n'est donc pas
-- annulable d'un bloc. Exécution : mysql -u … -p caa < 001_profils_multi_utilisateurs.sql
-- =====================================================================

CREATE TABLE IF NOT EXISTS `profile` (
  `id`          INT NOT NULL AUTO_INCREMENT,
  `name`        VARCHAR(100) NOT NULL,
  `lang_id`     INT NULL,
  `pin_hash`    VARCHAR(255) NULL COMMENT 'Code PIN du mode aidant (argon2id)',
  `settings`    JSON NULL COMMENT 'Réglages synchronisés entre appareils',
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `IDX_PROFILE_LANG` (`lang_id`),
  CONSTRAINT `FK_PROFILE_LANG` FOREIGN KEY (`lang_id`) REFERENCES `lang` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `profile_member` (
  `profile_id`  INT NOT NULL,
  `user_id`     INT NOT NULL,
  `role`        ENUM('owner','editor','viewer','device') NOT NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`profile_id`, `user_id`),
  KEY `IDX_MEMBER_USER` (`user_id`),
  CONSTRAINT `FK_MEMBER_PROFILE` FOREIGN KEY (`profile_id`) REFERENCES `profile` (`id`) ON DELETE CASCADE,
  CONSTRAINT `FK_MEMBER_USER`    FOREIGN KEY (`user_id`)    REFERENCES `user` (`id`)    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sessions : on ne stocke que l'empreinte SHA-256 du jeton, jamais le jeton.
--   kind = 'user'   : un adulte connecté
--   kind = 'device' : une tablette reliée à un profil (longue durée, sans mot de passe pour l'enfant)
CREATE TABLE IF NOT EXISTS `app_session` (
  `id`          INT NOT NULL AUTO_INCREMENT,
  `token_hash`  CHAR(64) NOT NULL,
  `kind`        ENUM('user','device') NOT NULL,
  `user_id`     INT NULL,
  `profile_id`  INT NULL,
  `user_agent`  VARCHAR(255) NULL,
  `created_at`  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_seen`   DATETIME NULL,
  `expires_at`  DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `UNIQ_SESSION_TOKEN` (`token_hash`),
  KEY `IDX_SESSION_USER` (`user_id`),
  KEY `IDX_SESSION_PROFILE` (`profile_id`),
  CONSTRAINT `FK_SESSION_USER`    FOREIGN KEY (`user_id`)    REFERENCES `user` (`id`)    ON DELETE CASCADE,
  CONSTRAINT `FK_SESSION_PROFILE` FOREIGN KEY (`profile_id`) REFERENCES `profile` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Les pages et les phrases appartiennent désormais à un profil.
-- (`user_id` est conservé pour l'application Symfony.)
ALTER TABLE `page`
  ADD COLUMN `profile_id` INT NULL AFTER `user_id`,
  ADD KEY `IDX_PAGE_PROFILE` (`profile_id`),
  ADD CONSTRAINT `FK_PAGE_PROFILE` FOREIGN KEY (`profile_id`) REFERENCES `profile` (`id`);

ALTER TABLE `sentences`
  ADD COLUMN `profile_id` INT NULL AFTER `user_id`,
  ADD KEY `IDX_SENTENCES_PROFILE` (`profile_id`),
  ADD CONSTRAINT `FK_SENTENCES_PROFILE` FOREIGN KEY (`profile_id`) REFERENCES `profile` (`id`);

-- ---------------------------------------------------------------------
-- Reprise des données existantes
--   loui  → compte tablette (rôle device) du profil « Loui »
--   papa  → propriétaire du profil « Loui »
--   txell → peut modifier le profil « Loui »
-- Toutes les pages de loui ET la page « Quick Speak » de papa vont au profil Loui.
-- ---------------------------------------------------------------------
INSERT INTO `profile` (`name`, `lang_id`)
SELECT 'Loui', `lang_id` FROM `user` WHERE `login` = 'loui';

SET @loui_profile = LAST_INSERT_ID();

UPDATE `page`
   SET `profile_id` = @loui_profile
 WHERE `user_id` IN (SELECT `id` FROM (SELECT `id` FROM `user` WHERE `login` IN ('loui', 'papa')) AS u);

UPDATE `sentences`
   SET `profile_id` = @loui_profile
 WHERE `user_id` IN (SELECT `id` FROM (SELECT `id` FROM `user` WHERE `login` = 'loui') AS u);

INSERT INTO `profile_member` (`profile_id`, `user_id`, `role`)
SELECT @loui_profile, `id`,
       CASE `login` WHEN 'loui' THEN 'device' WHEN 'papa' THEN 'owner' ELSE 'editor' END
  FROM `user`
 WHERE `login` IN ('loui', 'papa', 'txell');

-- Vérification rapide :
--   SELECT p.name, u.login, m.role FROM profile_member m
--     JOIN profile p ON p.id = m.profile_id JOIN `user` u ON u.id = m.user_id;
--   SELECT profile_id, COUNT(*) FROM page GROUP BY profile_id;
