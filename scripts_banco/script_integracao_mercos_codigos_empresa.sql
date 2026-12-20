-- ==============================================================================
-- Integração Mercos no SAX Web (20/12/2026): código da Mercos por empresa (problemas herdados do desktop)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Levantamento e decisões: api/docs/integracao_mercos/decisoes.md (seção "Código da Mercos por empresa")
-- Aplicar depois de script_integracao_mercos_pedidos.sql (etapa 2).
--
-- No desktop, o código da Mercos de grupo, subgrupo, tabela de preço, característica e item de característica da grade
-- e o usuário da Mercos do colaborador são um só para todas as empresas (coluna MERCOS_ID do cadastro), e o setor de
-- estoque do colaborador por tipo de pedido também. Com duas empresas em contas Mercos diferentes, a segunda usava o
-- código da primeira. As tabelas abaixo são só da web e guardam esses vínculos por empresa:
--
--   1. mercos_codigo_empresa (publico)   NOVA: código da Mercos de cada registro em cada empresa (OBJETO = tipo do
--                                        registro, REGISTRO_ID = código dele no SAX). A web adota o código antigo do
--                                        cadastro na primeira vez quando todas as empresas ativas usam a mesma conta
--                                        Mercos (com contas diferentes, só depois de conferir na Mercos), e continua
--                                        gravando a coluna antiga nesse caso, para o desktop.
--   2. mercos_colaborador_setor (publico) NOVA: setor de estoque do colaborador por tipo de pedido em cada empresa.
--                                        Sem linha da empresa, vale o setor do desktop (setor_estoque_tipo_pedid_mercos)
--                                        quando a base usa uma conta só.
--
-- Por que tabelas novas, e não uma coluna de empresa nas tabelas do desktop: ao gravar o colaborador, o desktop apaga
-- todas as linhas dele em setor_estoque_tipo_pedid_mercos e grava de novo as da tela dele; ao gravar a característica,
-- apaga e recria os itens e os códigos em item_caracteristica_grade_mercos e lê esses códigos com uma junção (uma linha
-- por empresa repetiria os itens na grade do desktop).
--
-- Órfãos: nenhum registro é apagado. mercos_colaborador_setor tem chave estrangeira para cad_vend, tipos_pedidos e
-- setores (ON DELETE CASCADE, como setor_estoque_tipo_pedid_mercos). mercos_codigo_empresa não tem chave estrangeira
-- (aponta para cadastros diferentes conforme o OBJETO): a web ignora a linha cujo registro não existe mais.
-- Impacto no SAX desktop: nenhum. O desktop não lê as tabelas novas; as colunas e tabelas dele continuam como estão.
-- Reexecutável (CREATE TABLE IF NOT EXISTS).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

-- 1. mercos_codigo_empresa ---------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`mercos_codigo_empresa` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL COMMENT 'Empresa (FILIAL) da integracao',
  `OBJETO` enum('GRUPO_PRODUTO','SUBGRUPO_PRODUTO','TABELA_PRECO','CARACTERISTICA_GRADE','ITEM_CARACTERISTICA_GRADE','COLABORADOR') NOT NULL
    COMMENT 'cad_pgru, subgrupos (ID), tab_precos, carac_grade, itens_carac ou cad_vend',
  `REGISTRO_ID` int(10) NOT NULL COMMENT 'Codigo do registro no SAX',
  `MERCOS_ID` varchar(50) NOT NULL COMMENT 'Codigo do registro na Mercos desta empresa',
  `DATA_ALTERACAO` datetime DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MERCOS_CODIGO_EMPRESA` (`EMPRESA_ID`,`OBJETO`,`REGISTRO_ID`),
  KEY `IDX_MERCOS_CODIGO_EMPRESA_CODIGO` (`EMPRESA_ID`,`OBJETO`,`MERCOS_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Mercos: codigo de cada registro na Mercos por empresa (SAX Web)';

-- 2. mercos_colaborador_setor ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_publico`.`mercos_colaborador_setor` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `EMPRESA_ID` int(10) NOT NULL COMMENT 'Empresa (FILIAL) da integracao',
  `VENDEDOR_ID` int(10) NOT NULL COMMENT 'cad_vend.CODIGO',
  `TIPO_PEDIDO_ID` int(10) NOT NULL COMMENT 'tipos_pedidos.CODIGO',
  `SETOR_ESTOQUE_ID` int(10) NOT NULL COMMENT 'setores.CODIGO',
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UNQ_MERCOS_COLABORADOR_SETOR` (`EMPRESA_ID`,`VENDEDOR_ID`,`TIPO_PEDIDO_ID`),
  KEY `FK_MERCOS_COLAB_SETOR_VENDEDOR` (`VENDEDOR_ID`),
  KEY `FK_MERCOS_COLAB_SETOR_TIPO` (`TIPO_PEDIDO_ID`),
  KEY `FK_MERCOS_COLAB_SETOR_SETOR` (`SETOR_ESTOQUE_ID`),
  CONSTRAINT `FK_MERCOS_COLAB_SETOR_VENDEDOR` FOREIGN KEY (`VENDEDOR_ID`) REFERENCES `${DB_PREFIX}_publico`.`cad_vend` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_MERCOS_COLAB_SETOR_TIPO` FOREIGN KEY (`TIPO_PEDIDO_ID`) REFERENCES `${DB_PREFIX}_publico`.`tipos_pedidos` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `FK_MERCOS_COLAB_SETOR_SETOR` FOREIGN KEY (`SETOR_ESTOQUE_ID`) REFERENCES `${DB_PREFIX}_principal`.`setores` (`CODIGO`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Mercos: setor de estoque do colaborador por tipo de pedido, por empresa (SAX Web)';
