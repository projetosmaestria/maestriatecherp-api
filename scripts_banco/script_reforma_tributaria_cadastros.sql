-- ==============================================================================
-- Reforma tributária (IBS/CBS), etapa 2 do plano Nortefer — cadastros (chamado 52439, 14/12/2026)
-- Tabelas: ${DB_PREFIX}_publico.cad_clie, cad_forn e cad_prod
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: nortefer)
--
--   1. cad_clie.OPCAO_SIMPLES_IBSCBS e cad_forn.OPCAO_SIMPLES_IBSCBS: opção do optante do Simples Nacional para o
--      IBS/CBS — T = tradicional (IBS/CBS dentro do DAS, padrão), H = híbrido (IBS/CBS fora do DAS, pelo regime
--      regular), M = MEI. Só tem efeito quando REGIME_TRIBUT é S ou SE; REGIME_TRIBUT não muda (continua com o
--      sentido do ICMS: S, SE, N).
--   2. cad_prod.USO_CONSUMO_PESSOAL: S = bem de uso e consumo pessoal (a aquisição não dá direito a crédito de
--      IBS/CBS). Não é o mesmo que o tipo "Material de consumo" do produto.
--   3. conferência depois (só SELECT)
--
-- Impacto no SAX desktop: o ramo tarefa/reforma-tributaria-cadastros do newsax lê e grava as três colunas (cliente,
-- fornecedor e produto); esse desktop precisa do script aplicado antes, senão o cadastro de produto, de cliente e de
-- fornecedor dá erro de coluna. O desktop antigo não conhece as colunas, que têm padrão: incluir pelo desktop antigo
-- grava T e N.
-- Atenção: ALTER TABLE em cad_prod e cad_clie bloqueia a tabela enquanto roda; em base grande, aplicar fora do
-- horário de uso.
-- Reexecutável: só cria a coluna que faltar.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_publico`;

-- 1. Opção do Simples para IBS/CBS -----------------------------------------------------------------------------------

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico'
        AND TABLE_NAME = 'cad_clie' AND COLUMN_NAME = 'OPCAO_SIMPLES_IBSCBS'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_clie` ADD COLUMN `OPCAO_SIMPLES_IBSCBS` enum(''SIMPLES_DENTRO_DAS'',''SIMPLES_FORA_DAS'',''SIMPLES_MEI'') NOT NULL DEFAULT ''SIMPLES_DENTRO_DAS'' COMMENT ''Simples para IBS/CBS: SIMPLES_DENTRO_DAS, SIMPLES_FORA_DAS (regime regular) ou SIMPLES_MEI (vale com REGIME_TRIBUT S/SE)'' AFTER `REGIME_TRIBUT`');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico'
        AND TABLE_NAME = 'cad_forn' AND COLUMN_NAME = 'OPCAO_SIMPLES_IBSCBS'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_forn` ADD COLUMN `OPCAO_SIMPLES_IBSCBS` enum(''SIMPLES_DENTRO_DAS'',''SIMPLES_FORA_DAS'',''SIMPLES_MEI'') NOT NULL DEFAULT ''SIMPLES_DENTRO_DAS'' COMMENT ''Simples para IBS/CBS: SIMPLES_DENTRO_DAS, SIMPLES_FORA_DAS (regime regular) ou SIMPLES_MEI (vale com REGIME_TRIBUT S/SE)'' AFTER `REGIME_TRIBUT`');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Uso e consumo pessoal no produto --------------------------------------------------------------------------------

SET @sql = IF(EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico'
        AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'USO_CONSUMO_PESSOAL'), 'DO 0',
    'ALTER TABLE `${DB_PREFIX}_publico`.`cad_prod` ADD COLUMN `USO_CONSUMO_PESSOAL` enum(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''S = bem de uso e consumo pessoal: aquisicao sem credito de IBS/CBS''');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Conferência depois (só SELECT) ----------------------------------------------------------------------------------

SELECT TABLE_NAME AS tabela, COLUMN_NAME AS coluna, COLUMN_TYPE AS tipo, COLUMN_DEFAULT AS padrao
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico'
   AND ((TABLE_NAME IN ('cad_clie', 'cad_forn') AND COLUMN_NAME = 'OPCAO_SIMPLES_IBSCBS')
     OR (TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'USO_CONSUMO_PESSOAL'))
 ORDER BY TABLE_NAME;
