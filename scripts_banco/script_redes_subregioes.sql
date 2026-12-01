-- ==============================================================================
-- Regiões, Redes/Grupos e Sub-regiões (telas refeitas no SAX Web)
-- Tabela: subregiao_cidades (${DB_PREFIX}_publico) — usada só pelo SAX Web
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Executar uma única vez por cliente. Sem impacto no SAX desktop.
-- regioes, redes_grupos e subregioes não mudam: os vínculos (REGIAO, REDE_GRUPO, VENDEDOR_ID)
-- seguem sem chave estrangeira porque o desktop grava 0 para "sem vínculo"; a API valida ao gravar.
-- ==============================================================================

USE `${DB_PREFIX}_publico`;

-- 1) Cidades repetidas na mesma sub-região: mantém a primeira gravada
DELETE c FROM `${DB_PREFIX}_publico`.`subregiao_cidades` c
  JOIN `${DB_PREFIX}_publico`.`subregiao_cidades` o
    ON o.SUBREGIAO_ID = c.SUBREGIAO_ID AND o.IBGE = c.IBGE AND o.ID < c.ID;

-- 2) Cidades de sub-regiões que não existem mais (a exclusão antiga não as removia)
DELETE c FROM `${DB_PREFIX}_publico`.`subregiao_cidades` c
  LEFT JOIN `${DB_PREFIX}_publico`.`subregioes` s ON s.CODIGO = c.SUBREGIAO_ID
 WHERE s.CODIGO IS NULL;

-- 3) Uma cidade por sub-região; o índice também atende a busca das cidades da sub-região
ALTER TABLE `${DB_PREFIX}_publico`.`subregiao_cidades`
  ADD UNIQUE INDEX `UNQ_SUBREGIAO_CIDADE` (`SUBREGIAO_ID`, `IBGE`);
