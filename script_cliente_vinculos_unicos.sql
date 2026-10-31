-- ==============================================================================
-- Tipos de recebimento e formas de pagamento do cliente sem repetição
-- Banco Alvo: MySQL 5.6+ (${DB_PREFIX}_publico) — substitua ${DB_PREFIX} pelo prefixo do cliente
-- Rode com o cliente em UTF-8 (mysql --default-character-set=utf8) para os comentários manterem os acentos.
--
-- MOTIVO
-- As tabelas cliente_tipos_recebimento e cliente_formas_pagamento não têm chave única por
-- (cliente, tipo/forma). Sem ela o banco aceita o mesmo tipo de recebimento mais de uma vez para o
-- mesmo cliente: na revisão do cadastro de clientes (31/10/2026) a base eletran2015 tinha 1.260
-- tipos de recebimento repetidos. A repetição não acrescenta nada (o tipo é o mesmo), mas aparece
-- em dobro nas telas e nas consultas e pode contar errado em relatórios.
-- O SAX Web e o SAX desktop já gravam a lista sem repetir; a chave única impede que repetições
-- voltem a entrar por qualquer outro caminho (importações, integrações, scripts antigos).
--
-- O QUE O SCRIPT FAZ
-- 1. Guarda uma cópia das duas tabelas (…_backup_vinculos), para conferir ou desfazer.
-- 2. Apaga as linhas repetidas, mantendo a primeira (menor Id) de cada cliente + tipo/forma.
-- 3. Cria as chaves únicas UNQ_CLIENTE_TIPO_RECEBIMENTO e UNQ_CLIENTE_FORMA_PAGAMENTO.
-- O passo 2 APAGA REGISTROS: confira a quantidade com as consultas abaixo antes de aplicar.
--
--   SELECT COUNT(*) FROM (SELECT 1 FROM cliente_tipos_recebimento GROUP BY CLIENTE_ID, TIPO_RECEBIMENTO_ID HAVING COUNT(*) > 1) x;
--   SELECT COUNT(*) FROM (SELECT 1 FROM cliente_formas_pagamento  GROUP BY CLIENTE_ID, FORMA_PAGAMENTO_ID  HAVING COUNT(*) > 1) x;
--
-- IMPACTO NO DESKTOP: nenhum. O cadastro de clientes do desktop apaga e regrava a lista do cliente e
-- não deixa incluir o mesmo tipo/forma duas vezes. Reexecutável.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

-- 1. Cópia de segurança (só na primeira execução)
CREATE TABLE IF NOT EXISTS `cliente_tipos_recebimento_backup_vinculos` AS SELECT * FROM `cliente_tipos_recebimento`;
CREATE TABLE IF NOT EXISTS `cliente_formas_pagamento_backup_vinculos` AS SELECT * FROM `cliente_formas_pagamento`;

-- 2. Remove as repetições, mantendo a primeira de cada cliente + tipo/forma
DELETE t FROM `cliente_tipos_recebimento` t
  JOIN `cliente_tipos_recebimento` m
    ON m.CLIENTE_ID = t.CLIENTE_ID AND m.TIPO_RECEBIMENTO_ID = t.TIPO_RECEBIMENTO_ID AND m.Id < t.Id;

DELETE f FROM `cliente_formas_pagamento` f
  JOIN `cliente_formas_pagamento` m
    ON m.CLIENTE_ID = f.CLIENTE_ID AND m.FORMA_PAGAMENTO_ID = f.FORMA_PAGAMENTO_ID AND m.Id < f.Id;

-- 3. Chaves únicas (só se ainda não existirem)
DROP PROCEDURE IF EXISTS `tmp_cliente_vinculos_unicos`;

DELIMITER $$
CREATE PROCEDURE `tmp_cliente_vinculos_unicos`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cliente_tipos_recebimento' AND INDEX_NAME = 'UNQ_CLIENTE_TIPO_RECEBIMENTO') THEN
        ALTER TABLE `cliente_tipos_recebimento` ADD UNIQUE KEY `UNQ_CLIENTE_TIPO_RECEBIMENTO` (`CLIENTE_ID`, `TIPO_RECEBIMENTO_ID`);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cliente_formas_pagamento' AND INDEX_NAME = 'UNQ_CLIENTE_FORMA_PAGAMENTO') THEN
        ALTER TABLE `cliente_formas_pagamento` ADD UNIQUE KEY `UNQ_CLIENTE_FORMA_PAGAMENTO` (`CLIENTE_ID`, `FORMA_PAGAMENTO_ID`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_cliente_vinculos_unicos`();

DROP PROCEDURE IF EXISTS `tmp_cliente_vinculos_unicos`;
