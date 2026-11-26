-- ==============================================================================
-- Vínculo do colaborador com o usuário da Xkey (saxwebv2): login do SAX Web e do aplicativo pelo e-mail e senha da Xkey
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   publico.cad_vend.XKEY_USUARIO_ID   id do usuário no saxwebv2 (users.id); NULL = sem vínculo
--   índice único unq_cad_vend_xkey_usuario: o mesmo usuário da Xkey não fica ligado a dois colaboradores da base
--
-- O login pelo usuário Xkey (POST /auth/xkey) confere o e-mail e a senha na Xkey e entra com o colaborador vinculado
-- (não bloqueado). O vínculo é feito no Cadastro de colaboradores do SAX Web (campo "Usuário Xkey").
-- Sem chave estrangeira (o usuário fica em outro sistema): a API confere ao gravar (422/409).
-- Impacto no SAX desktop: nenhum (coluna nova que o desktop não lê nem grava; INSERT do desktop deixa NULL).
-- Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_cad_vend_xkey_usuario`;

DELIMITER $$
CREATE PROCEDURE `tmp_cad_vend_xkey_usuario`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'XKEY_USUARIO_ID') THEN
        ALTER TABLE `cad_vend`
          ADD COLUMN `XKEY_USUARIO_ID` INT NULL DEFAULT NULL
              COMMENT 'Id do usuario da Xkey (saxwebv2 users.id) para o login pelo e-mail e senha da Xkey; NULL = sem vinculo';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_vend' AND INDEX_NAME = 'unq_cad_vend_xkey_usuario') THEN
        ALTER TABLE `cad_vend` ADD UNIQUE KEY `unq_cad_vend_xkey_usuario` (`XKEY_USUARIO_ID`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_cad_vend_xkey_usuario`();
DROP PROCEDURE IF EXISTS `tmp_cad_vend_xkey_usuario`;
