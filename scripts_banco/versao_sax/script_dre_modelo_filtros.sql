/*** SAX WEB: script_dre_modelo_filtros.sql ***/

/***ADICIONANDO CAMPO FILTRO_EMPRESAS EM DRE_MODELO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`dre_modelo` ADD COLUMN `FILTRO_EMPRESAS` VARCHAR(500) NULL COMMENT 'SAX Web: empresas (FILIAL) padrao no DRE Gerencial, separadas por virgula';

/***ADICIONANDO CAMPO FILTRO_PROJETOS EM DRE_MODELO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`dre_modelo` ADD COLUMN `FILTRO_PROJETOS` VARCHAR(1000) NULL COMMENT 'SAX Web: projetos (ID_PROJETO) padrao no DRE Gerencial, separados por virgula';

/***ADICIONANDO CAMPO FILTRO_CENTROS_CUSTO EM DRE_MODELO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_financeiro`.`dre_modelo` ADD COLUMN `FILTRO_CENTROS_CUSTO` VARCHAR(1000) NULL COMMENT 'SAX Web: centros de custo (CODIGO) padrao no DRE Gerencial, separados por virgula';
