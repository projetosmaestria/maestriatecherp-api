-- =====================================================================================================================
-- Financeiro > Modelos de DRE: mais de uma variável no mesmo bloco (23/12/2026)
-- Banco: ${DB_PREFIX}_financeiro — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- 1. Tabela dre_modelo_bloco_variavel: variáveis de cada bloco do tipo "variavel", com o operador (+ soma, - subtrai).
--    Chave única (bloco, variável). Excluir o bloco leva as linhas junto; variável em uso não pode ser excluída.
-- 2. A variável que cada bloco já tem (dre_modelo_bloco.VARIAVEL_ID) é copiada para a tabela nova, somando: o resultado
--    dos modelos não muda. A coluna antiga continua, com a primeira variável do bloco.
--
-- Reexecutável. Depois de script_dre_tabelas.sql e script_dre_revisao.sql. Sem ele, a API segue com uma variável por bloco.
-- Impacto no desktop: nenhum (tabelas dre_* só do SAX Web).
-- =====================================================================================================================

USE `${DB_PREFIX}_financeiro`;

CREATE TABLE IF NOT EXISTS dre_modelo_bloco_variavel (
  CODIGO INT(11) NOT NULL AUTO_INCREMENT,
  BLOCO_ID INT(11) NOT NULL,
  VARIAVEL_ID INT(11) NOT NULL,
  OPERADOR CHAR(1) NOT NULL DEFAULT '+' COMMENT '+ soma, - subtrai',
  PRIMARY KEY (CODIGO),
  UNIQUE KEY UNQ_DRE_BLOCO_VARIAVEL (BLOCO_ID, VARIAVEL_ID),
  KEY IDX_DRE_BLOCO_VARIAVEL_VARIAVEL (VARIAVEL_ID),
  CONSTRAINT FK_DRE_BLOCO_VARIAVEL_BLOCO FOREIGN KEY (BLOCO_ID) REFERENCES dre_modelo_bloco (CODIGO) ON DELETE CASCADE,
  CONSTRAINT FK_DRE_BLOCO_VARIAVEL_VARIAVEL FOREIGN KEY (VARIAVEL_ID) REFERENCES dre_variavel (CODIGO)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SAX Web: variaveis de cada bloco dos modelos de DRE';

-- Só os blocos que ainda não têm nenhuma variável na tabela nova
INSERT INTO dre_modelo_bloco_variavel (BLOCO_ID, VARIAVEL_ID, OPERADOR)
SELECT b.CODIGO, b.VARIAVEL_ID, '+'
  FROM dre_modelo_bloco b
  JOIN dre_variavel v ON v.CODIGO = b.VARIAVEL_ID
  LEFT JOIN dre_modelo_bloco_variavel x ON x.BLOCO_ID = b.CODIGO
 WHERE b.TIPO = 'variavel' AND x.CODIGO IS NULL;
