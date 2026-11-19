-- ==============================================================================
-- PPCP > Ajuste de empenho (tela nova; desktop PCP/AjustesEmpenho.pas) - decisao 20 de 19/11/2026
-- (docs/ppcp_ajuste_empenho/decisoes.md). Banco-alvo: MySQL 5.6+. Parametrizado com ${DB_PREFIX}.
--
-- 1) Indice IDX_LSE_PRODUCAO (LIG_ID_PRODUCAO, ITEM, TIPO) em principal.lotes_series_empenho: a tabela so tinha a chave
--    primaria e e lida por OP no ajuste de empenho e no encerramento.
-- 2) Permissao 1038 - Ajuste de empenho (Aba PPCP > Cadastro, ao lado da 424 - Ordem de Producao, achada pelo opcao):
--    01 Consultar, 02 Gravar o ajuste, 03 Incluir, trocar e excluir componente, 04 Registrar perdas, 05 Relatorios.
--    Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres). A permissao tambem esta no
--    PERMISSOES.xml e no PPCP-TREEVIEW.TRV do desktop.
-- 3) apon_perda com o significado do desktop (decisao 13): PRODUTO_ORIGINAL = componente perdido, PRODUTO_PERDA =
--    produto destino da perda. O apontamento do SAX Web gravava ao contrario (PRODUTO_ORIGINAL = produto da OP,
--    PRODUTO_PERDA = componente). As linhas da web sao reconhecidas por uma assinatura que o desktop nunca grava:
--    PRODUTO_ORIGINAL igual ao produto da propria OP (no desktop o PRODUTO_ORIGINAL e escolhido entre os componentes da
--    OP, e o produto nao e componente dele mesmo) com PRODUTO_PERDA sendo um componente da OP (ajuste_empenho). Nelas o
--    componente vai para PRODUTO_ORIGINAL e o destino fica o proprio componente (o apontamento nao tem destino). Depois
--    do acerto a assinatura deixa de valer: rodar de novo nao muda nada.
-- 4) ajuste_empenho: remove as linhas repetidas identicas (todas as colunas iguais), mantendo uma, so de OPs que existem
--    (na engepad: 11 pares na OP 26). Usa uma coluna temporaria TMP_DUPLICADO_ID (criada e apagada pelo script) para
--    escolher qual copia fica. Linhas de OP que nao existe (orfas) nao sao mexidas.
--
-- Sem chave primaria nem estrangeira nova (o desktop grava ITEM 0 e "sem vinculo" com 0). Orfaos nao sao alterados.
-- Impacto no SAX desktop: nenhum na gravacao. O indice so acelera consultas; a tela de ajuste do desktop le apon_perda
-- com o mesmo significado que passa a valer na web; as linhas repetidas apagadas eram copias identicas.
--
-- Pode ser executado mais de uma vez. Faca backup antes, ex.:
--   CREATE TABLE ${DB_PREFIX}_producao.bkp_ajuste_empenho_AAAAMMDD AS SELECT * FROM ${DB_PREFIX}_producao.ajuste_empenho;
--   CREATE TABLE ${DB_PREFIX}_producao.bkp_apon_perda_AAAAMMDD AS SELECT * FROM ${DB_PREFIX}_producao.apon_perda;
--   CREATE TABLE ${DB_PREFIX}_principal.bkp_lotes_series_empenho_AAAAMMDD AS SELECT * FROM ${DB_PREFIX}_principal.lotes_series_empenho;
-- ==============================================================================

SET NAMES utf8;

-- 1) Indice em lotes_series_empenho
USE `${DB_PREFIX}_principal`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_ajuste_empenho_indice`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_ajuste_empenho_indice`()
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
                    AND TABLE_NAME = 'lotes_series_empenho' AND INDEX_NAME = 'IDX_LSE_PRODUCAO') THEN
        ALTER TABLE `lotes_series_empenho` ADD INDEX `IDX_LSE_PRODUCAO` (`LIG_ID_PRODUCAO`, `ITEM`, `TIPO`);
    END IF;
END$$
DELIMITER ;

CALL `tmp_ppcp_ajuste_empenho_indice`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_ajuste_empenho_indice`;

-- 2) Permissao 1038 - Ajuste de empenho (mesmo modulo, pai e posicao da 424 - Ordem de Producao)
USE `${DB_PREFIX}_principal`;

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1038 - Ajuste de empenho'), '1038', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '424'
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1038')
 LIMIT 1;

-- Funcoes concediveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1038', 'Ajuste de empenho', 'Consultar', '01', '1038.01', NULL),
  (0, '1038', 'Ajuste de empenho', 'Gravar o ajuste', '02', '1038.02', NULL),
  (0, '1038', 'Ajuste de empenho', 'Incluir, trocar e excluir componente', '03', '1038.03', NULL),
  (0, '1038', 'Ajuste de empenho', 'Registrar perdas', '04', '1038.04', NULL),
  (0, '1038', 'Ajuste de empenho', 'Relatórios', '05', '1038.05', NULL);

-- 3) apon_perda gravada pelo apontamento do SAX Web: componente em PRODUTO_ORIGINAL (significado do desktop)
USE `${DB_PREFIX}_producao`;

UPDATE `${DB_PREFIX}_producao`.`apon_perda` ap
  JOIN `${DB_PREFIX}_producao`.`producoes` p ON p.CODIGO = ap.PRODUCAO
   SET ap.PRODUTO_ORIGINAL = ap.PRODUTO_PERDA
 WHERE ap.PRODUTO_ORIGINAL = p.PRODUTO
   AND ap.PRODUTO_PERDA > 0
   AND ap.PRODUTO_PERDA <> p.PRODUTO
   AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_producao`.`ajuste_empenho` ae WHERE ae.PRODUCAO = ap.PRODUCAO AND ae.PRODUTO = ap.PRODUTO_PERDA);

-- 4) ajuste_empenho: linhas repetidas identicas de OPs existentes (fica uma de cada)
USE `${DB_PREFIX}_producao`;

DROP PROCEDURE IF EXISTS `tmp_ppcp_ajuste_empenho_repetidos`;

DELIMITER $$
CREATE PROCEDURE `tmp_ppcp_ajuste_empenho_repetidos`()
BEGIN
    IF EXISTS (SELECT 1 FROM `ajuste_empenho` a JOIN `producoes` p ON p.CODIGO = a.PRODUCAO
                GROUP BY a.PRODUCAO, a.PRODUTO, a.ITEM, a.CUSTO, a.QUANTIDADE, a.UTILIZADO, a.PERDIDO, a.DEVOLVIDO, a.SUBST, a.PROD_SUBST,
                         a.QTDE_PROD, a.LOTE_PRODUTO, a.SETOR, a.ULTIMO_VALOR
               HAVING COUNT(*) > 1) THEN
        IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
                        AND TABLE_NAME = 'ajuste_empenho' AND COLUMN_NAME = 'TMP_DUPLICADO_ID') THEN
            ALTER TABLE `ajuste_empenho` ADD COLUMN `TMP_DUPLICADO_ID` INT NOT NULL AUTO_INCREMENT UNIQUE;
        END IF;
        -- Tabela derivada: o MySQL nao deixa o DELETE ler a propria tabela num subselect direto
        DELETE FROM `ajuste_empenho` WHERE `TMP_DUPLICADO_ID` IN (SELECT x.ID FROM (
            SELECT a.TMP_DUPLICADO_ID ID FROM `ajuste_empenho` a
              JOIN `producoes` p ON p.CODIGO = a.PRODUCAO
              JOIN `ajuste_empenho` b ON b.PRODUCAO = a.PRODUCAO AND b.PRODUTO = a.PRODUTO AND b.ITEM = a.ITEM AND b.CUSTO = a.CUSTO
                   AND b.QUANTIDADE = a.QUANTIDADE AND b.UTILIZADO = a.UTILIZADO AND b.PERDIDO = a.PERDIDO AND b.DEVOLVIDO = a.DEVOLVIDO
                   AND b.SUBST = a.SUBST AND b.PROD_SUBST = a.PROD_SUBST AND b.QTDE_PROD = a.QTDE_PROD AND b.LOTE_PRODUTO = a.LOTE_PRODUTO
                   AND b.SETOR = a.SETOR AND b.ULTIMO_VALOR <=> a.ULTIMO_VALOR AND b.TMP_DUPLICADO_ID < a.TMP_DUPLICADO_ID) x);
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
                AND TABLE_NAME = 'ajuste_empenho' AND COLUMN_NAME = 'TMP_DUPLICADO_ID') THEN
        ALTER TABLE `ajuste_empenho` DROP COLUMN `TMP_DUPLICADO_ID`;
    END IF;
END$$
DELIMITER ;

CALL `tmp_ppcp_ajuste_empenho_repetidos`();
DROP PROCEDURE IF EXISTS `tmp_ppcp_ajuste_empenho_repetidos`;
