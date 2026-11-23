/*** SAX WEB: script_transacoes_relacoes_cfop.sql (CFOP relacional das transacoes sem repetidos) ***/

/***REMOVENDO RELACOES DE CFOP REPETIDAS IDENTICAS EM RELACAO_CFOP_TRANSACAO (FICA A DE MENOR ID, INCLUSIVE NAS SEM REGRA DE CFOP_ORIGEM 0)***/
/***IGNORAR_FALHA***/
DELETE FROM `banco_principal`.`relacao_cfop_transacao` WHERE ID IN (SELECT x.ID FROM (SELECT a.ID FROM `banco_principal`.`relacao_cfop_transacao` a JOIN `banco_principal`.`relacao_cfop_transacao` b ON b.FILIAL = a.FILIAL AND b.CODIGO_TRANSACAO <=> a.CODIGO_TRANSACAO AND b.CFOP_ORIGEM = a.CFOP_ORIGEM AND b.CFOP_DESTINO = a.CFOP_DESTINO AND b.ID < a.ID) x);
