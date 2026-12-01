-- ==============================================================================
-- PPCP no SAX Web: índices para criar e alterar a ordem de produção (formulário nos moldes do desktop)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Só acrescenta índices comuns (nenhuma coluna, chave primária, chave única ou dado é alterado):
--   producao.producoes.COD_PRODUCAO           código da produção: conferência de repetição (parâmetro
--                                              REPETIR_COD_PRODUCAO) e trava da gravação (SELECT ... FOR UPDATE)
--   producao.apontamento.COD_BARRAS           ligação da operação com os apontamentos (bloqueio da alteração)
--   producao.apontamento.OPERACAO_PRODUCAO_ID ligação do apontamento com a operação da OP
--   producao.apontamento_detalhe.LIG_ID_OPERACAO apontamentos reais de cada operação (= apontamento.COD_BARRAS)
--   producao.carac_prod.PRODUCAO              características da OP (tabela sem índice nenhum)
--   publico.fotos_producao.PRODUCAO           imagens da OP
-- Sem unicidade em COD_PRODUCAO: o parâmetro "Permitir repetir o código da produção" pode permitir repetir; a API
-- confere conforme o parâmetro. Sem chave estrangeira (o desktop grava 0 para "sem vínculo").
--
-- Impacto no SAX desktop: nenhum (consultas mais rápidas; nenhuma gravação muda). Tabelas pequenas (engepad: até
-- ~23 mil linhas): o ALTER é rápido. Índice não altera dado: não exige backup das tabelas (registrado no README).
--
-- Pode ser executado mais de uma vez: cada índice só é criado se ainda não existir.
-- ==============================================================================

USE `${DB_PREFIX}_producao`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_op_indices`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_op_indices`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'producoes' AND INDEX_NAME = 'IDX_PRODUCOES_COD_PRODUCAO') THEN
        ALTER TABLE `producoes` ADD INDEX `IDX_PRODUCOES_COD_PRODUCAO` (`COD_PRODUCAO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento' AND INDEX_NAME = 'IDX_APONTAMENTO_COD_BARRAS') THEN
        ALTER TABLE `apontamento` ADD INDEX `IDX_APONTAMENTO_COD_BARRAS` (`COD_BARRAS`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento' AND INDEX_NAME = 'IDX_APONTAMENTO_OPERACAO_PRODUCAO') THEN
        ALTER TABLE `apontamento` ADD INDEX `IDX_APONTAMENTO_OPERACAO_PRODUCAO` (`OPERACAO_PRODUCAO_ID`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'apontamento_detalhe' AND INDEX_NAME = 'IDX_APONT_DETALHE_OPERACAO') THEN
        ALTER TABLE `apontamento_detalhe` ADD INDEX `IDX_APONT_DETALHE_OPERACAO` (`LIG_ID_OPERACAO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'carac_prod' AND INDEX_NAME = 'IDX_CARAC_PROD_PRODUCAO') THEN
        ALTER TABLE `carac_prod` ADD INDEX `IDX_CARAC_PROD_PRODUCAO` (`PRODUCAO`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_ppcp_op_indices`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_op_indices`;

USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_op_indices_fotos`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_op_indices_fotos`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'fotos_producao' AND INDEX_NAME = 'IDX_FOTOS_PRODUCAO_PRODUCAO') THEN
        ALTER TABLE `fotos_producao` ADD INDEX `IDX_FOTOS_PRODUCAO_PRODUCAO` (`PRODUCAO`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_ppcp_op_indices_fotos`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_op_indices_fotos`;
