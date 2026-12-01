-- ==============================================================================
-- PPCP no SAX Web: roteiro de produção por grupo de produtos
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1) producao.operacoes.GRUPO_ID int NOT NULL DEFAULT 0: grupo de produtos (publico.cad_pgru) do roteiro de grupo.
--      Roteiro do produto: COD_PRODUTO > 0 (GRUPO_ID = 0) — tudo o que já existe e tudo o que o desktop grava.
--      Roteiro do grupo:   COD_PRODUTO = 0 e GRUPO_ID > 0 (numerado dentro do grupo: 1, 2, 3...).
--    Com COD_PRODUTO > 0 o roteiro é sempre do produto, mesmo que GRUPO_ID tenha valor. Sem chave estrangeira
--    (o desktop grava 0); a API confere o grupo ao gravar.
-- 2) Índices comuns (COD_PRODUTO, ROTEIRO) e (GRUPO_ID, ROTEIRO), usados na escolha do roteiro da OP.
--    Sem chave única: a unicidade produto + número e grupo + número é conferida pela API (o desktop altera o
--    número sem conferir e daria erro de SQL na tela dele).
-- 3) publico.cad_pgru.ROTEIRO_PADRAO int NULL: número do roteiro do grupo usado na OP dos produtos do grupo que
--    não têm roteiro próprio (como cad_prod.ROTEIRO_PADRAO no produto). Vazio = o de menor número.
--
-- Regra da OP no SAX Web: roteiro escolhido na tela -> padrão do produto -> menor número do produto -> padrão do
-- grupo -> menor número do grupo -> nenhum. Produto com qualquer roteiro próprio nunca usa o do grupo.
--
-- Impacto no SAX desktop: nenhum na gravação (os INSERT/UPDATE de operacoes e cad_pgru do desktop nomeiam as
-- colunas; GRUPO_ID fica 0 e ROTEIRO_PADRAO do grupo fica nulo). O desktop não lê as colunas novas: os roteiros de
-- grupo aparecem na consulta de roteiros do desktop com produto 0 e não são oferecidos no cadastro de produção nem
-- no lote de produção (até o ajuste do desktop). Tabelas pequenas: o ALTER é rápido.
--
-- Pode ser executado mais de uma vez: coluna e índice só são criados se ainda não existirem.
-- Faça backup antes, ex.: CREATE TABLE bkp_operacoes_20261105 AS SELECT * FROM operacoes; (no _producao)
--                         CREATE TABLE bkp_cad_pgru_20261105 AS SELECT * FROM cad_pgru;   (no _publico)
-- ==============================================================================

USE `${DB_PREFIX}_producao`;

DROP PROCEDURE IF EXISTS `tmp_roteiro_grupo`;

DELIMITER $$
CREATE PROCEDURE `tmp_roteiro_grupo`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operacoes' AND COLUMN_NAME = 'GRUPO_ID') THEN
        ALTER TABLE `operacoes` ADD COLUMN `GRUPO_ID` INT(10) NOT NULL DEFAULT 0
            COMMENT 'Grupo de produtos (publico.cad_pgru) do roteiro de grupo; 0 = roteiro do produto (COD_PRODUTO)' AFTER `COD_PRODUTO`;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operacoes' AND INDEX_NAME = 'IDX_OPERACOES_PRODUTO_ROTEIRO') THEN
        ALTER TABLE `operacoes` ADD INDEX `IDX_OPERACOES_PRODUTO_ROTEIRO` (`COD_PRODUTO`, `ROTEIRO`);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'operacoes' AND INDEX_NAME = 'IDX_OPERACOES_GRUPO_ROTEIRO') THEN
        ALTER TABLE `operacoes` ADD INDEX `IDX_OPERACOES_GRUPO_ROTEIRO` (`GRUPO_ID`, `ROTEIRO`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_roteiro_grupo`();
DROP PROCEDURE IF EXISTS `tmp_roteiro_grupo`;

USE `${DB_PREFIX}_publico`;

DROP PROCEDURE IF EXISTS `tmp_roteiro_grupo_padrao`;

DELIMITER $$
CREATE PROCEDURE `tmp_roteiro_grupo_padrao`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cad_pgru' AND COLUMN_NAME = 'ROTEIRO_PADRAO') THEN
        ALTER TABLE `cad_pgru` ADD COLUMN `ROTEIRO_PADRAO` INT(11) NULL DEFAULT NULL
            COMMENT 'Número do roteiro de grupo (producao.operacoes, GRUPO_ID) usado na OP dos produtos sem roteiro próprio' AFTER `GERAR_LOTEPRODUCAO`;
    END IF;
END$$
DELIMITER ;

CALL `tmp_roteiro_grupo_padrao`();
DROP PROCEDURE IF EXISTS `tmp_roteiro_grupo_padrao`;
