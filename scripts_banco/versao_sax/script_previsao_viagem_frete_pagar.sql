/*** SAX WEB: script_previsao_viagem_frete_pagar.sql ***/

/***PLANO FINANCEIRO DA CONTA A PAGAR DO FRETE DA PREVISAO DE VIAGEM (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `frete_pagar_plano` INT(10) NULL COMMENT 'Previsao de viagem: plano financeiro da conta a pagar do frete ao faturar (NULL = desligado)';

/***DIAS PARA O VENCIMENTO DA CONTA A PAGAR DO FRETE (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `frete_pagar_dias_vencimento` INT(11) NOT NULL DEFAULT '30' COMMENT 'Previsao de viagem: dias da emissao da nota ate o vencimento da conta a pagar do frete';

/***PERMISSOES COM CODIGO DE 4 CARACTERES (FAIXA 1000 DO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`permissoes_funcoes` MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

/***INCLUINDO A PERMISSAO 1054 - CONTA A PAGAR DO FRETE (VENDA E FATURAMENTO, FATURAMENTO, AO LADO DA 031)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1054 - Conta a pagar do frete'), '1054', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '031' AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1054') LIMIT 1;

/***INCLUINDO A FUNCAO 1054.01 ALTERAR A CONTA A PAGAR DO FRETE NO FATURAMENTO***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) SELECT 0, '1054', 'Conta a pagar do frete', 'Alterar a conta a pagar do frete no faturamento', '01', '1054.01', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_funcoes` x WHERE x.ITEM_IDX = '1054.01');
