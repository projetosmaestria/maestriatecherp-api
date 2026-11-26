-- ==============================================================================
-- PPCP no SAX Web: cadastro "Horários de trabalho" (PPCP > Cadastros), tabelas do desktop PCP/Cad_HorarioTrabalho.pas
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) Coluna ATIVO enum('S','N') NOT NULL DEFAULT 'S' em horario: o SAX Web inativa o horário (não é oferecido em
--    células e recursos novos; quem já o usa continua com ele). Cadastro em uso não é excluído: o caminho é inativar.
-- 2) Índices em celulas_trab(CALENDARIO) e recursos(CALENDARIO): consultas de uso (exclusão bloqueada, contagem
--    na listagem e "Células/Recursos que usam").
-- 3) Chave única por dia em horariodomingo(CODIGODOM) ... horariosabado(CODIGOSAB): um horário tem uma linha por dia.
--    Linhas repetidas do mesmo horário são removidas antes (fica a de menor CODIGO, a que o SAX Web e o desktop leem).
-- 4) Permissão 1037 - Horários de trabalho (Aba PPCP > Cadastro, ao lado de 431 - Células): 01 Consultar, 02 Novo,
--    03 Alterar, 04 Excluir, 05 Relatórios. Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO
--    com 4 caracteres). A permissão também está no PERMISSOES.xml e no PPCP-TREEVIEW.TRV do desktop.
-- 5) Relatório (só leitura) dos vínculos órfãos: dias sem horário e células/recursos com horário inexistente.
--    Nada é alterado nesses registros (decisão de 19/11/2026: só listar; sem chave estrangeira, o desktop grava 0).
--
-- Impacto no SAX desktop: nenhum na gravação (os INSERT do desktop em horario nomeiam as colunas e ATIVO tem padrão
-- 'S'; o desktop grava uma linha por dia, e a chave única só recusa uma segunda linha do mesmo horário no mesmo dia).
-- O desktop não lê ATIVO: horários inativados no SAX Web continuam aparecendo nas telas do desktop.
--
-- Pode ser executado mais de uma vez: coluna, índices e permissões só são criados se ainda não existirem.
-- Faça backup antes, ex.: CREATE TABLE bkp_horario_20261119 AS SELECT * FROM horario; (e das 7 tabelas dos dias)
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_producao`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_horario`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_horario`()
BEGIN
    DECLARE i INT DEFAULT 1;
    DECLARE tabela VARCHAR(64);
    DECLARE coluna VARCHAR(64);

    -- 1) ATIVO em horario
    IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'horario')
       AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'horario' AND COLUMN_NAME = 'ATIVO') THEN
        ALTER TABLE `horario` ADD COLUMN `ATIVO` ENUM('S','N') NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo (SAX Web)';
    END IF;

    -- 2) Índices do horário nas células e nos recursos
    WHILE i <= 2 DO
        SET tabela = ELT(i, 'celulas_trab', 'recursos');
        SET @indice = ELT(i, 'IDX_CELULAS_TRAB_CALENDARIO', 'IDX_RECURSOS_CALENDARIO');
        IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND COLUMN_NAME = 'CALENDARIO')
           AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND INDEX_NAME = @indice) THEN
            SET @sql = CONCAT('ALTER TABLE `', tabela, '` ADD INDEX `', @indice, '` (`CALENDARIO`)');
            PREPARE comando FROM @sql;
            EXECUTE comando;
            DEALLOCATE PREPARE comando;
        END IF;
        SET i = i + 1;
    END WHILE;

    -- 3) Uma linha por dia: remove as repetidas (fica a de menor CODIGO) e cria a chave única
    SET i = 1;
    WHILE i <= 7 DO
        SET tabela = ELT(i, 'horariodomingo', 'horariosegunda', 'horarioterca', 'horarioquarta', 'horarioquinta', 'horariosexta', 'horariosabado');
        SET coluna = ELT(i, 'CODIGODOM', 'CODIGOSEG', 'CODIGOTER', 'CODIGOQUAR', 'CODIGOQUI', 'CODIGOSEX', 'CODIGOSAB');
        SET @indice = CONCAT('UNQ_', UPPER(tabela));
        IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND COLUMN_NAME = coluna)
           AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabela AND INDEX_NAME = @indice) THEN
            SET @sql = CONCAT('DELETE FROM `', tabela, '` WHERE CODIGO IN (SELECT CODIGO FROM (SELECT d.CODIGO FROM `', tabela, '` d JOIN `', tabela,
                              '` m ON m.`', coluna, '` = d.`', coluna, '` AND m.CODIGO < d.CODIGO) x)');
            PREPARE comando FROM @sql;
            EXECUTE comando;
            DEALLOCATE PREPARE comando;
            SET @sql = CONCAT('ALTER TABLE `', tabela, '` ADD UNIQUE INDEX `', @indice, '` (`', coluna, '`)');
            PREPARE comando FROM @sql;
            EXECUTE comando;
            DEALLOCATE PREPARE comando;
        END IF;
        SET i = i + 1;
    END WHILE;
END$$
DELIMITER ;

CALL `tmp_ppcp_horario`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_horario`;

-- 4) Permissão 1037 - Horários de trabalho, ao lado de 431 - Células (menu Cadastro do PPCP), com o mesmo recuo
USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1037 - Horários de trabalho'), '1037', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '431' AND i.modulo_id = 7
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1037')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1037', 'Horários de trabalho', 'Consultar', '01', '1037.01', NULL),
  (0, '1037', 'Horários de trabalho', 'Novo', '02', '1037.02', NULL),
  (0, '1037', 'Horários de trabalho', 'Alterar', '03', '1037.03', NULL),
  (0, '1037', 'Horários de trabalho', 'Excluir', '04', '1037.04', NULL),
  (0, '1037', 'Horários de trabalho', 'Relatórios', '05', '1037.05', NULL);

-- 5) Relatório dos vínculos órfãos (só consulta; nada é alterado)
USE `${DB_PREFIX}_producao`;

SELECT 'horariodomingo' tabela, d.CODIGO, d.CODIGODOM horario FROM `${DB_PREFIX}_producao`.`horariodomingo` d WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = d.CODIGODOM)
UNION ALL SELECT 'horariosegunda', d.CODIGO, d.CODIGOSEG FROM `${DB_PREFIX}_producao`.`horariosegunda` d WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = d.CODIGOSEG)
UNION ALL SELECT 'horarioterca', d.CODIGO, d.CODIGOTER FROM `${DB_PREFIX}_producao`.`horarioterca` d WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = d.CODIGOTER)
UNION ALL SELECT 'horarioquarta', d.CODIGO, d.CODIGOQUAR FROM `${DB_PREFIX}_producao`.`horarioquarta` d WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = d.CODIGOQUAR)
UNION ALL SELECT 'horarioquinta', d.CODIGO, d.CODIGOQUI FROM `${DB_PREFIX}_producao`.`horarioquinta` d WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = d.CODIGOQUI)
UNION ALL SELECT 'horariosexta', d.CODIGO, d.CODIGOSEX FROM `${DB_PREFIX}_producao`.`horariosexta` d WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = d.CODIGOSEX)
UNION ALL SELECT 'horariosabado', d.CODIGO, d.CODIGOSAB FROM `${DB_PREFIX}_producao`.`horariosabado` d WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = d.CODIGOSAB)
UNION ALL SELECT 'celulas_trab', c.CODIGO, c.CALENDARIO FROM `${DB_PREFIX}_producao`.`celulas_trab` c WHERE COALESCE(c.CALENDARIO, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = c.CALENDARIO)
UNION ALL SELECT 'recursos', r.CODIGO, r.CALENDARIO FROM `${DB_PREFIX}_producao`.`recursos` r WHERE COALESCE(r.CALENDARIO, 0) <> 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`horario` h WHERE h.CODIGO = r.CALENDARIO);
