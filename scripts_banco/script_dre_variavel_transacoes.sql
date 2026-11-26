-- =====================================================================================================================
-- Financeiro > Variáveis de DRE: tipo de cálculo separado do identificador e transações próprias por variável
-- (26/11/2026)
--
-- 1. dre_variavel.CALCULO (VARCHAR(20) NULL): o que o sistema calcula na variável de origem C (cmv, faturamento,
--    frete). Separa o cálculo do identificador, para existirem várias variáveis do mesmo cálculo (ex.: "CMV loja" e
--    "CMV indústria"). As calculadas que já existem recebem o próprio identificador (cmv, faturamento, frete).
-- 2. dre_variavel.TRANSACOES_MODO (CHAR(1) NULL): de onde vêm as transações da variável calculada:
--    B = as de saída marcadas com "Gerar BI" (como até agora; vale também o filtro de transações da tela do DRE);
--    L = só as escolhidas na lista da variável (dre_variavel_transacao), com ou sem "Gerar BI", ignorando o filtro da
--    tela. Nulo nas digitadas.
-- 3. Tabela dre_variavel_transacao: transações escolhidas da variável (empresa + transação; a transação do SAX é
--    única por empresa). Chave única (variável, empresa, transação); excluir a variável leva as linhas junto. Sem chave
--    estrangeira para principal.transacoes (outro banco, o desktop pode apagar): a API confere ao gravar.
--
-- Reexecutável. Depois de script_dre_revisao.sql (coluna ORIGEM). Aplique ANTES de subir a API que lê as colunas novas.
-- Impacto no desktop: nenhum (tabelas dre_* só do SAX Web).
-- =====================================================================================================================

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dre_variavel' AND COLUMN_NAME = 'CALCULO');
SET @sql := IF(@existe = 0, "ALTER TABLE dre_variavel ADD COLUMN CALCULO VARCHAR(20) NULL COMMENT 'Origem C: o que o sistema calcula (cmv, faturamento, frete)' AFTER ORIGEM", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dre_variavel' AND COLUMN_NAME = 'TRANSACOES_MODO');
SET @sql := IF(@existe = 0, "ALTER TABLE dre_variavel ADD COLUMN TRANSACOES_MODO CHAR(1) NULL COMMENT 'Origem C: B = transacoes com Gerar BI, L = lista da variavel (dre_variavel_transacao)' AFTER CALCULO", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Calculadas que já existem: o cálculo é o identificador e as transações seguem o "Gerar BI"
UPDATE dre_variavel SET CALCULO = LOWER(TRIM(IDENTIFICADOR))
 WHERE ORIGEM = 'C' AND CALCULO IS NULL AND LOWER(TRIM(IDENTIFICADOR)) IN ('cmv', 'faturamento', 'frete');
UPDATE dre_variavel SET TRANSACOES_MODO = 'B' WHERE ORIGEM = 'C' AND TRANSACOES_MODO IS NULL;

CREATE TABLE IF NOT EXISTS dre_variavel_transacao (
  CODIGO INT(11) NOT NULL AUTO_INCREMENT,
  VARIAVEL_ID INT(11) NOT NULL,
  FILIAL INT(11) NOT NULL COMMENT 'Empresa da transacao (principal.transacoes.FILIAL)',
  TRANSACAO INT(11) NOT NULL COMMENT 'principal.transacoes.CODIGO',
  PRIMARY KEY (CODIGO),
  UNIQUE KEY UNQ_DRE_VARIAVEL_TRANSACAO (VARIAVEL_ID, FILIAL, TRANSACAO),
  CONSTRAINT FK_DRE_VARIAVEL_TRANSACAO_VARIAVEL FOREIGN KEY (VARIAVEL_ID) REFERENCES dre_variavel (CODIGO) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Transacoes escolhidas de cada variavel calculada do DRE (TRANSACOES_MODO = L)';
