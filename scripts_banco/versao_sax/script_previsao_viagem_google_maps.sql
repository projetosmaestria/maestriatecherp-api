/*** SAX WEB: script_previsao_viagem_google_maps.sql ***/

/***CHAVE DA API DO GOOGLE MAPS DA EMPRESA (DISTANCIA PELA ROTA NA PREVISAO DE VIAGEM, SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `google_maps_chave` VARCHAR(255) NULL COMMENT 'Previsao de viagem: chave da API do Google Maps da empresa (distancia pela rota)';
