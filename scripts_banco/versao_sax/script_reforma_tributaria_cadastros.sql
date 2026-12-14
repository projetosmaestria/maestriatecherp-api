/*** SAX WEB: script_reforma_tributaria_cadastros.sql ***/

/***CRIANDO COLUNA OPCAO_SIMPLES_IBSCBS EM CAD_CLIE***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_clie` ADD COLUMN `OPCAO_SIMPLES_IBSCBS` enum('T','H','M') NOT NULL DEFAULT 'T' COMMENT 'Simples para IBS/CBS: T dentro do DAS, H fora do DAS, M MEI (vale com REGIME_TRIBUT S/SE)' AFTER `REGIME_TRIBUT`;

/***CRIANDO COLUNA OPCAO_SIMPLES_IBSCBS EM CAD_FORN***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_forn` ADD COLUMN `OPCAO_SIMPLES_IBSCBS` enum('T','H','M') NOT NULL DEFAULT 'T' COMMENT 'Simples para IBS/CBS: T dentro do DAS, H fora do DAS, M MEI (vale com REGIME_TRIBUT S/SE)' AFTER `REGIME_TRIBUT`;

/***CRIANDO COLUNA USO_CONSUMO_PESSOAL EM CAD_PROD***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_prod` ADD COLUMN `USO_CONSUMO_PESSOAL` enum('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = bem de uso e consumo pessoal: aquisicao sem credito de IBS/CBS';
