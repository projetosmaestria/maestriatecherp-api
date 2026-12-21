/*** SAX WEB: script_previsao_viagem.sql ***/

/***CRIANDO COLUNA ATIVO EM CAD_TIPOVEICULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`cad_tipoveiculo` ADD COLUMN `ATIVO` ENUM('N','S') NOT NULL DEFAULT 'S' COMMENT 'SAX Web: N = fora da sugestao de veiculos da previsao de viagem';

/***CRIANDO COLUNA COM_CTE EM DADOS_PREVISAO_VIAGEM_ORCAMENTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`dados_previsao_viagem_orcamento` ADD COLUMN `COM_CTE` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'SAX Web: S = frete do orcamento com CT-e';
