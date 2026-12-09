/*** SAX WEB: script_projetos_portal.sql ***/
/*** Gestao de projetos, etapa 7a: portal do cliente do projeto (link sem login, um por pessoa do cliente). Tabelas projeto_portal_link e projeto_portal_acesso, colunas de visibilidade ao cliente em projeto_registro e de aprovacao do cliente em projeto_tarefa, usadas so pelo SAX Web. Depende de script_projetos_tarefas.sql e script_projetos_linha_tempo.sql. Impacto no desktop: nenhum. ***/

/***CRIANDO TABELA PROJETO_PORTAL_LINK***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_portal_link` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `PROJETO_ID` int(10) NOT NULL COMMENT 'projeto.ID_PROJETO',
  `FILIAL` int(10) DEFAULT NULL COMMENT 'empresas.FILIAL da pagina e do envio',
  `NOME` varchar(120) NOT NULL COMMENT 'Pessoa do cliente que recebe o link',
  `EMAIL` varchar(120) DEFAULT NULL,
  `TELEFONE` varchar(20) DEFAULT NULL,
  `TOKEN_HASH` char(64) NOT NULL COMMENT 'SHA-256 do codigo do link',
  `CRIADO_EM` datetime NOT NULL,
  `CRIADO_POR` int(10) NOT NULL DEFAULT '0',
  `CODIGO_GERADO_EM` datetime DEFAULT NULL,
  `EXPIRA_EM` datetime NOT NULL,
  `REVOGADO_EM` datetime DEFAULT NULL,
  `REVOGADO_POR` int(10) DEFAULT NULL,
  `PROJETO_INATIVO_EM` datetime DEFAULT NULL,
  `ENVIADO_EM` datetime DEFAULT NULL,
  `ENVIADO_POR` int(10) DEFAULT NULL,
  `ENVIADO_CANAL` char(1) DEFAULT NULL COMMENT 'C copiado, W WhatsApp Web, X XKEYchat, E e-mail',
  `ENVIADO_PARA` varchar(255) DEFAULT NULL,
  `PRIMEIRO_ACESSO` datetime DEFAULT NULL,
  `ULTIMO_ACESSO` datetime DEFAULT NULL,
  `ACESSOS` int(10) NOT NULL DEFAULT '0',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_PROJETO_PORTAL_TOKEN` (`TOKEN_HASH`),
  KEY `IDX_PROJETO_PORTAL_PROJETO` (`PROJETO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: links do portal do cliente dos projetos';

/***CRIANDO TABELA PROJETO_PORTAL_ACESSO***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_publico`.`projeto_portal_acesso` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `LINK_ID` int(10) NOT NULL,
  `DATA_HORA` datetime NOT NULL,
  `IP` varchar(45) NOT NULL DEFAULT '',
  `NAVEGADOR` varchar(255) NOT NULL DEFAULT '',
  `ACAO` char(1) NOT NULL DEFAULT 'V' COMMENT 'V abriu, C comentou, A aprovou, J pediu ajuste, D baixou arquivo',
  PRIMARY KEY (`ID`),
  KEY `IDX_PROJETO_PORTAL_ACESSO_LINK` (`LINK_ID`, `DATA_HORA`),
  CONSTRAINT `FK_PROJETO_PORTAL_ACESSO_LINK` FOREIGN KEY (`LINK_ID`) REFERENCES `banco_publico`.`projeto_portal_link` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: acessos ao portal do cliente dos projetos';

/***VISIVEL_CLIENTE EM PROJETO_REGISTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_registro` ADD COLUMN `VISIVEL_CLIENTE` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = aparece no portal do cliente';

/***PORTAL_LINK_ID EM PROJETO_REGISTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_registro` ADD COLUMN `PORTAL_LINK_ID` INT(10) NULL DEFAULT NULL COMMENT 'projeto_portal_link.ID de quem escreveu (cliente)';

/***AUTOR_EXTERNO EM PROJETO_REGISTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_registro` ADD COLUMN `AUTOR_EXTERNO` VARCHAR(120) NULL DEFAULT NULL COMMENT 'Nome da pessoa do cliente (portal)';

/***INDICE DO PORTAL EM PROJETO_REGISTRO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_registro` ADD KEY `IDX_PROJETO_REGISTRO_PORTAL` (`PROJETO_ID`, `VISIVEL_CLIENTE`, `DATA_HORA`);

/***PEDE_APROVACAO EM PROJETO_TAREFA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD COLUMN `PEDE_APROVACAO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = pede a aprovacao do cliente em revisao (portal)';

/***APROVACAO_SITUACAO EM PROJETO_TAREFA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_SITUACAO` CHAR(1) NULL DEFAULT NULL COMMENT 'A aprovada, J ajuste pedido';

/***APROVACAO_EM EM PROJETO_TAREFA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_EM` DATETIME NULL DEFAULT NULL;

/***APROVACAO_LINK_ID EM PROJETO_TAREFA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_LINK_ID` INT(10) NULL DEFAULT NULL COMMENT 'projeto_portal_link.ID de quem respondeu';

/***APROVACAO_PESSOA EM PROJETO_TAREFA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_publico`.`projeto_tarefa` ADD COLUMN `APROVACAO_PESSOA` VARCHAR(120) NULL DEFAULT NULL COMMENT 'Nome de quem respondeu no portal';
