/*** SAX WEB: script_projetos_modelos.sql ***/
/*** Gestao de projetos, etapa 5: modelos de projeto. Colunas MODELO e MODELO_ORIGEM_ID em projeto, usadas so pelo SAX Web. Depende de script_projetos_tarefas.sql. Impacto no desktop: nenhum (colunas com valor padrao, o cadastro do desktop grava so os campos dele). ***/

/***MODELO EM PROJETO (MODELO DE PROJETO NO SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto` ADD COLUMN `MODELO` ENUM('S','N') NOT NULL DEFAULT 'N' COMMENT 'SAX Web: S = modelo de projeto (fora das listagens normais)';

/***MODELO_ORIGEM_ID EM PROJETO (MODELO DO QUAL O PROJETO FOI CRIADO)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto` ADD COLUMN `MODELO_ORIGEM_ID` INT(10) NULL DEFAULT NULL COMMENT 'SAX Web: modelo do qual o projeto foi criado (projeto.ID_PROJETO)' AFTER `MODELO`;
