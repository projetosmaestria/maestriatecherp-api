/***Remove a rotina de correcao, se ficou de uma execucao anterior***/
/***IGNORAR_FALHA***/
DROP PROCEDURE IF EXISTS banco_principal.sax_corrige_fk_cad_vend
/***TRIGGER***/
/***Cria a rotina que aponta de volta para cad_vend as chaves que ficaram presas numa copia renomeada do cadastro de colaboradores (xxcad_vend, xxxcad_vend...)***/
/***IGNORAR_FALHA***/
CREATE PROCEDURE banco_principal.sax_corrige_fk_cad_vend(IN p_principal VARCHAR(80), IN p_publico VARCHAR(80), IN p_financeiro VARCHAR(80), IN p_producao VARCHAR(80))
BEGIN
    DECLARE fim INT DEFAULT 0;
    DECLARE v_principal, v_publico, v_financeiro, v_producao VARCHAR(80);
    DECLARE v_esquema, v_tabela, v_chave, v_coluna, v_ref_tabela, v_ref_coluna VARCHAR(64);
    DECLARE v_delete, v_update VARCHAR(20);
    DECLARE v_colunas, v_orfaos INT DEFAULT 0;
    DECLARE v_tipo VARCHAR(200);
    DECLARE v_nulo VARCHAR(3);
    DECLARE c CURSOR FOR
        SELECT k.TABLE_SCHEMA, k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME
          FROM information_schema.KEY_COLUMN_USAGE k
         WHERE k.TABLE_SCHEMA IN (v_principal, v_publico, v_financeiro, v_producao)
           AND k.REFERENCED_TABLE_SCHEMA = v_publico
           AND k.REFERENCED_TABLE_NAME LIKE '%cad\_vend' AND k.REFERENCED_TABLE_NAME <> 'cad_vend';
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET fim = 1;

    SET v_principal = TRIM(TRAILING '.' FROM p_principal);
    SET v_publico = TRIM(TRAILING '.' FROM p_publico);
    SET v_financeiro = TRIM(TRAILING '.' FROM p_financeiro);
    SET v_producao = TRIM(TRAILING '.' FROM p_producao);

    IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = v_publico AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'CODIGO') THEN
        OPEN c;
        laco: LOOP
            FETCH c INTO v_esquema, v_tabela, v_chave, v_coluna, v_ref_tabela, v_ref_coluna;
            IF fim = 1 THEN LEAVE laco; END IF;

            SELECT COUNT(*) INTO v_colunas FROM information_schema.KEY_COLUMN_USAGE
             WHERE TABLE_SCHEMA = v_esquema AND TABLE_NAME = v_tabela AND CONSTRAINT_NAME = v_chave;
            IF v_colunas = 1 AND v_ref_coluna = 'CODIGO' THEN
                SELECT DELETE_RULE, UPDATE_RULE INTO v_delete, v_update FROM information_schema.REFERENTIAL_CONSTRAINTS
                 WHERE CONSTRAINT_SCHEMA = v_esquema AND CONSTRAINT_NAME = v_chave AND TABLE_NAME = v_tabela;

                SET @s = CONCAT('ALTER TABLE `', v_esquema, '`.`', v_tabela, '` DROP FOREIGN KEY `', v_chave, '`');
                PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

                SET @n = 0;
                SET @s = CONCAT('SELECT COUNT(*) INTO @n FROM `', v_esquema, '`.`', v_tabela, '` t LEFT JOIN `', v_publico, '`.`cad_vend` v ON v.`CODIGO` = t.`', v_coluna,
                                '` WHERE t.`', v_coluna, '` IS NOT NULL AND v.`CODIGO` IS NULL');
                PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
                SET v_orfaos = @n;

                IF v_orfaos > 0 THEN
                    -- Copia so das linhas que vao mudar (codigo sem colaborador no cadastro atual)
                    SET @s = CONCAT('CREATE TABLE IF NOT EXISTS `', v_esquema, '`.`', LEFT(CONCAT(v_tabela, '_bkp_fk_cad_vend'), 64), '` LIKE `', v_esquema, '`.`', v_tabela, '`');
                    PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
                    SET @s = CONCAT('INSERT IGNORE INTO `', v_esquema, '`.`', LEFT(CONCAT(v_tabela, '_bkp_fk_cad_vend'), 64), '` SELECT t.* FROM `', v_esquema, '`.`', v_tabela,
                                    '` t LEFT JOIN `', v_publico, '`.`cad_vend` v ON v.`CODIGO` = t.`', v_coluna, '` WHERE t.`', v_coluna, '` IS NOT NULL AND v.`CODIGO` IS NULL');
                    PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

                    SELECT COLUMN_TYPE, IS_NULLABLE INTO v_tipo, v_nulo FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = v_esquema AND TABLE_NAME = v_tabela AND COLUMN_NAME = v_coluna;
                    IF v_nulo = 'NO' THEN
                        SET @s = CONCAT('ALTER TABLE `', v_esquema, '`.`', v_tabela, '` MODIFY `', v_coluna, '` ', v_tipo, ' NULL');
                        PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
                    END IF;

                    SET @s = CONCAT('UPDATE `', v_esquema, '`.`', v_tabela, '` t LEFT JOIN `', v_publico, '`.`cad_vend` v ON v.`CODIGO` = t.`', v_coluna,
                                    '` SET t.`', v_coluna, '` = NULL WHERE t.`', v_coluna, '` IS NOT NULL AND v.`CODIGO` IS NULL');
                    PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
                END IF;

                SET @s = CONCAT('ALTER TABLE `', v_esquema, '`.`', v_tabela, '` ADD CONSTRAINT `', v_chave, '` FOREIGN KEY (`', v_coluna,
                                '`) REFERENCES `', v_publico, '`.`cad_vend` (`CODIGO`) ON DELETE ', v_delete, ' ON UPDATE ', v_update);
                PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
            END IF;
        END LOOP;
        CLOSE c;
    END IF;
END
/***TRIGGER***/
/***Corrige as chaves do cadastro de colaboradores presas numa copia renomeada (erro fk_usuario_integracao nas Pendencias de integracao)***/
/***IGNORAR_FALHA***/
CALL banco_principal.sax_corrige_fk_cad_vend('banco_principal.', 'banco_publico.', 'banco_financeiro.', 'banco_producao.')
/***TRIGGER***/
/***Remove a rotina de correcao***/
/***IGNORAR_FALHA***/
DROP PROCEDURE IF EXISTS banco_principal.sax_corrige_fk_cad_vend
/***TRIGGER***/
