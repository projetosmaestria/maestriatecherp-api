/*** SAX WEB: script_planilha_emplacamento.sql ***/

/***CRIANDO A TABELA TAGLIARI_PLANILHA SE NAO EXISTIR***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`tagliari_planilha` ( `codigo_municipio` int(11) DEFAULT NULL COMMENT 'Codigo do IBGE do municipio do emplacamento', `mes_emplacamentos` varchar(10) DEFAULT NULL COMMENT 'Primeiro dia do mes (AAAA-MM-01)', `regiao` varchar(10) DEFAULT NULL, `regiao_estado` varchar(2) DEFAULT NULL COMMENT 'UF do emplacamento', `municipio` varchar(40) DEFAULT NULL, `fabricante` varchar(60) DEFAULT NULL, `produto` varchar(80) DEFAULT NULL, `familia_produtos` varchar(80) DEFAULT NULL, `tipo_veiculo` varchar(50) DEFAULT NULL, `chassi` varchar(20) NOT NULL, `placa` varchar(10) DEFAULT NULL, `quant` int(11) DEFAULT NULL, `distribuidores` varchar(50) DEFAULT NULL, `marca_modelo` varchar(50) DEFAULT NULL, `documento` varchar(50) DEFAULT NULL, `proprietario` varchar(150) DEFAULT NULL, `motivo_vendas_perdidas` varchar(50) DEFAULT NULL, `observacoes` text, `atividade_economica` varchar(500) DEFAULT NULL, `endereco` text, `bairro` varchar(150) DEFAULT NULL, `cidade` varchar(50) DEFAULT NULL, `estado` varchar(2) DEFAULT NULL, `cep` varchar(9) DEFAULT NULL, `cel_1` varchar(15) DEFAULT NULL, `cel_2` varchar(15) DEFAULT NULL, `cel_3` varchar(15) DEFAULT NULL, `email_1` varchar(150) DEFAULT NULL, `email_2` varchar(150) DEFAULT NULL, `tel_1` varchar(15) DEFAULT NULL, `tel_2` varchar(15) DEFAULT NULL, `tel_3` varchar(15) DEFAULT NULL, `tel_4` varchar(15) DEFAULT NULL, `tel_5` varchar(15) DEFAULT NULL, `situacao` int(11) DEFAULT NULL COMMENT '0 ou nulo = pendente, 1 = vendido, 2 = perdido', `subgrupo_id` int(11) DEFAULT NULL COMMENT 'publico.subgrupos.CODIGO', `subregiao_id` int(11) DEFAULT NULL COMMENT 'publico.subregioes.CODIGO', PRIMARY KEY (`chassi`) ) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Planilhas de emplacamento (SAX Web, Tagliari)';

/***INDICE MES EM TAGLIARI_PLANILHA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`tagliari_planilha` ADD INDEX `IDX_TAGLIARI_PLANILHA_MES` (`mes_emplacamentos`);

/***INDICE MUNICIPIO EM TAGLIARI_PLANILHA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`tagliari_planilha` ADD INDEX `IDX_TAGLIARI_PLANILHA_MUNICIPIO` (`codigo_municipio`);

/***INDICE SUBREGIAO EM TAGLIARI_PLANILHA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`tagliari_planilha` ADD INDEX `IDX_TAGLIARI_PLANILHA_SUBREGIAO` (`subregiao_id`);

/***SUB-REGIAO QUE NAO EXISTE MAIS FICA NULA***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`tagliari_planilha` t LEFT JOIN `banco_publico`.`subregioes` s ON s.CODIGO = t.subregiao_id SET t.subregiao_id = NULL WHERE t.subregiao_id IS NOT NULL AND s.CODIGO IS NULL;

/***PERMISSOES COM CODIGO DE 4 CARACTERES (FAIXA 1000 DO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1075 - PLANILHAS DE EMPLACAMENTO (VENDAS, RELATORIO GERENCIAL, AO LADO DA 026)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1075 - Planilhas de emplacamento'), '1075', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '026' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1075') LIMIT 1;

/***INCLUINDO A FUNCAO 1075.01 CONSULTAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1075', 'Planilhas de emplacamento', 'Consultar', '01', '1075.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.01');

/***INCLUINDO A FUNCAO 1075.02 IMPORTAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1075', 'Planilhas de emplacamento', 'Importar', '02', '1075.02', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.02');

/***INCLUINDO A FUNCAO 1075.03 ALTERAR***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1075', 'Planilhas de emplacamento', 'Alterar', '03', '1075.03', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.03');

/***INCLUINDO A FUNCAO 1075.04 RESERVADO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1075', 'Planilhas de emplacamento', 'Reservado', '04', '1075.04', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.04');

/***INCLUINDO A FUNCAO 1075.05 RELATORIOS***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1075', 'Planilhas de emplacamento', 'Relatorios', '05', '1075.05', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1075.05');
