-- ==============================================================================
-- Tagliari > Planilhas de emplacamento (tela feita sob medida, sem equivalente no SAX desktop)
--
-- Tabelas (${DB_PREFIX}_principal): tagliari_planilha e o catálogo de permissões
--   (permissoes_item, permissoes_funcoes).
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: tagliari).
-- Reexecutável: CREATE TABLE IF NOT EXISTS, índices conferidos em information_schema, permissões com NOT EXISTS.
--
-- O que faz:
--   1. cria a tabela onde ela não existe (na Tagliari já existe e fica como está);
--   2. índices em tagliari_planilha: mês, município e sub-região (a visão do vendedor é pela sub-região);
--   3. sub-região que não existe mais no cadastro vira NULL (o emplacamento não é excluído);
--   4. permissão 1075 - Planilhas de emplacamento (01 Consultar, 02 Importar, 03 Alterar, 04 reservada, 05 Relatórios), em
--      Venda e Faturamento > Relatório Gerencial, ao lado da 026. Até aqui a tela não tinha permissão: quem não é
--      supervisor precisa receber a 1075 depois da atualização.
--
-- Desktop: não lê esta tabela.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Tabela -------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`tagliari_planilha` (
  `codigo_municipio` int(11) DEFAULT NULL COMMENT 'Código do IBGE do município do emplacamento',
  `mes_emplacamentos` varchar(10) DEFAULT NULL COMMENT 'Primeiro dia do mês (AAAA-MM-01)',
  `regiao` varchar(10) DEFAULT NULL,
  `regiao_estado` varchar(2) DEFAULT NULL COMMENT 'UF do emplacamento',
  `municipio` varchar(40) DEFAULT NULL,
  `fabricante` varchar(60) DEFAULT NULL,
  `produto` varchar(80) DEFAULT NULL,
  `familia_produtos` varchar(80) DEFAULT NULL,
  `tipo_veiculo` varchar(50) DEFAULT NULL,
  `chassi` varchar(20) NOT NULL,
  `placa` varchar(10) DEFAULT NULL,
  `quant` int(11) DEFAULT NULL,
  `distribuidores` varchar(50) DEFAULT NULL,
  `marca_modelo` varchar(50) DEFAULT NULL,
  `documento` varchar(50) DEFAULT NULL,
  `proprietario` varchar(150) DEFAULT NULL,
  `motivo_vendas_perdidas` varchar(50) DEFAULT NULL,
  `observacoes` text,
  `atividade_economica` varchar(500) DEFAULT NULL,
  `endereco` text,
  `bairro` varchar(150) DEFAULT NULL,
  `cidade` varchar(50) DEFAULT NULL,
  `estado` varchar(2) DEFAULT NULL,
  `cep` varchar(9) DEFAULT NULL,
  `cel_1` varchar(15) DEFAULT NULL,
  `cel_2` varchar(15) DEFAULT NULL,
  `cel_3` varchar(15) DEFAULT NULL,
  `email_1` varchar(150) DEFAULT NULL,
  `email_2` varchar(150) DEFAULT NULL,
  `tel_1` varchar(15) DEFAULT NULL,
  `tel_2` varchar(15) DEFAULT NULL,
  `tel_3` varchar(15) DEFAULT NULL,
  `tel_4` varchar(15) DEFAULT NULL,
  `tel_5` varchar(15) DEFAULT NULL,
  `situacao` int(11) DEFAULT NULL COMMENT '0 ou nulo = pendente, 1 = vendido, 2 = perdido',
  `subgrupo_id` int(11) DEFAULT NULL COMMENT 'publico.subgrupos.CODIGO',
  `subregiao_id` int(11) DEFAULT NULL COMMENT 'publico.subregioes.CODIGO',
  PRIMARY KEY (`chassi`)
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Planilhas de emplacamento (SAX Web, Tagliari)';

-- 2. Índices -------------------------------------------------------------------

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tagliari_planilha' AND INDEX_NAME = 'IDX_TAGLIARI_PLANILHA_MES') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`tagliari_planilha` ADD KEY `IDX_TAGLIARI_PLANILHA_MES` (`mes_emplacamentos`)', 'SELECT ''IDX_TAGLIARI_PLANILHA_MES ja existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tagliari_planilha' AND INDEX_NAME = 'IDX_TAGLIARI_PLANILHA_MUNICIPIO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`tagliari_planilha` ADD KEY `IDX_TAGLIARI_PLANILHA_MUNICIPIO` (`codigo_municipio`)', 'SELECT ''IDX_TAGLIARI_PLANILHA_MUNICIPIO ja existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'tagliari_planilha' AND INDEX_NAME = 'IDX_TAGLIARI_PLANILHA_SUBREGIAO') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`tagliari_planilha` ADD KEY `IDX_TAGLIARI_PLANILHA_SUBREGIAO` (`subregiao_id`)', 'SELECT ''IDX_TAGLIARI_PLANILHA_SUBREGIAO ja existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. Sub-região que não existe mais --------------------------------------------

UPDATE `${DB_PREFIX}_principal`.`tagliari_planilha` t
  LEFT JOIN `${DB_PREFIX}_publico`.`subregioes` s ON s.CODIGO = t.subregiao_id
   SET t.subregiao_id = NULL
 WHERE t.subregiao_id IS NOT NULL AND s.CODIGO IS NULL;

-- 4. Permissão 1075 (Venda e Faturamento > Relatório Gerencial, ao lado da 026) ---------------------------------

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1075 - Planilhas de emplacamento'), '1075', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '026' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1075')
 LIMIT 1;

-- Funções (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web, não vêm do arquivo do desktop)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1075', 'Planilhas de emplacamento', 'Consultar', '01', '1075.01', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.01');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1075', 'Planilhas de emplacamento', 'Importar', '02', '1075.02', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.02');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1075', 'Planilhas de emplacamento', 'Alterar', '03', '1075.03', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.03');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1075', 'Planilhas de emplacamento', 'Reservado', '04', '1075.04', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.04');

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT 0, '1075', 'Planilhas de emplacamento', 'Relatórios', '05', '1075.05', NULL FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.05');
