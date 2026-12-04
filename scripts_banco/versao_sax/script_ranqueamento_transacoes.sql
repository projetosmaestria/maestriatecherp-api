/*** SAX WEB: script_ranqueamento_transacoes.sql ***/

/***TRANSACOES DO RANQUE DE VENDAS: REMOVE AS REPETIDAS (FICA A DE MENOR ID)***/
DELETE FROM `banco_principal`.`parametros_ranquevendas_transacao` WHERE ID IN (SELECT x.ID FROM (SELECT rt.ID FROM `banco_principal`.`parametros_ranquevendas_transacao` rt JOIN `banco_principal`.`parametros_ranquevendas_transacao` outra ON outra.LIG_ID_RANQUE = rt.LIG_ID_RANQUE AND outra.FILIAL_TRANSACAO = rt.FILIAL_TRANSACAO AND outra.LIG_ID_TRANSACAO = rt.LIG_ID_TRANSACAO AND outra.ID < rt.ID) x);

/***CHAVE UNICA DAS TRANSACOES DO RANQUE DE VENDAS***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`parametros_ranquevendas_transacao` ADD UNIQUE KEY `UNQ_RANQUE_TRANSACAO` (`LIG_ID_RANQUE`, `FILIAL_TRANSACAO`, `LIG_ID_TRANSACAO`);
