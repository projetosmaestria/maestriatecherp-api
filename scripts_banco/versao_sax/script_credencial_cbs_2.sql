/*** SAX WEB: script_credencial_cbs_2.sql ***/

/***COLUNA CBS_VALIDACAO.MODO (PRODUCAO RESTRITA OU PRODUCAO SOMENTE LEITURA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cbs_validacao` ADD COLUMN `MODO` enum('PRODUCAO_RESTRITA','PRODUCAO_LEITURA') NOT NULL DEFAULT 'PRODUCAO_RESTRITA' COMMENT 'Producao restrita (com DARF de teste) ou Producao somente leitura (token e buscas, sem DARF; so Acesso restrito)';

/***TOKEN NO ENUM CBS_FORMATO_NOVO.API (RECUSA DO TOKEN EM FORMATO DESCONHECIDO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`cbs_formato_novo` MODIFY COLUMN `API` enum('CREDITOS','DEBITOS','PAGAMENTOS','RECOLHIMENTOS','SITUACAO','TOKEN') NOT NULL COMMENT 'Arquivo em que a novidade apareceu (SITUACAO = situacao do tiquete; TOKEN = recusa do token em formato desconhecido)';
