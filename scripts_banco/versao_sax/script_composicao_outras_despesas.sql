/*** SAX WEB: script_composicao_outras_despesas.sql ***/

/***SITUACAO EM COMP_OUTRAS_DESP (A ATIVA, I INATIVA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`comp_outras_desp` ADD COLUMN `SITUACAO` ENUM('A','I') NOT NULL DEFAULT 'A' COMMENT 'A = Ativa, I = Inativa (nao oferecida em faturamentos novos)';

/***DESCRICAO UNICA EM COMP_OUTRAS_DESP***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`comp_outras_desp` ADD UNIQUE INDEX `UNQ_COMP_OUTRAS_DESP_DESCRICAO` (`DESCRICAO`);

/***FATUR DE DESP_FATUR ACEITA NULO (ORFAOS)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`desp_fatur` MODIFY `FATUR` INT(10) NULL DEFAULT '0';

/***FATURAMENTO QUE NAO EXISTE MAIS EM DESP_FATUR VIRA NULO***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`desp_fatur` d SET d.`FATUR` = NULL WHERE d.`FATUR` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`cad_nf` n WHERE n.`CODIGO` = d.`FATUR`);
