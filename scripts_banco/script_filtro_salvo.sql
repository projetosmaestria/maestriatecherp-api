-- ==============================================================================
-- Filtros avançados salvos do SAX Web (listagens com "Filtros avançados", começando por Produtos)
-- Tabela: filtro_salvo (${DB_PREFIX}_principal) — nova, usada só pelo SAX Web (o desktop não a lê)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- DEFINICAO guarda as condições em JSON: { "op": "E"|"OU", "itens": [ condição | grupo ] }, condição =
-- { "campo", "operador", "valor", "perguntar" }. Os campos aceitos são o catálogo de cada tela na API
-- (utils/filtro_avancado.js); nada aqui vira SQL sem passar por ele.
-- COMPARTILHADO = 'S': aparece para todos os usuários da tela; só o dono (USUARIO_ID) ou um supervisor altera/exclui.
-- USUARIO_ID = cad_vend.CODIGO (banco público): sem chave estrangeira entre bancos; a API valida ao gravar.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `filtro_salvo` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `TELA` varchar(40) NOT NULL COMMENT 'Tela do SAX Web (ex.: produtos)',
  `NOME` varchar(80) NOT NULL,
  `DEFINICAO` mediumtext NOT NULL COMMENT 'Condições e grupos em JSON',
  `COMPARTILHADO` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'S = para todos os usuários',
  `USUARIO_ID` int(10) NOT NULL COMMENT 'Dono (cad_vend.CODIGO)',
  `DATA_CADASTRO` datetime NOT NULL,
  `DATA_ALTERACAO` datetime NOT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_FILTRO_SALVO_NOME` (`TELA`, `USUARIO_ID`, `NOME`),
  KEY `IDX_FILTRO_SALVO_TELA` (`TELA`, `COMPARTILHADO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Filtros avançados salvos das listagens do SAX Web';
