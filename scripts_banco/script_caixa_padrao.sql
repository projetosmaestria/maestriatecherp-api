-- ==============================================================================
-- Caixas padronizadas (Vendas > Cadastros, ao lado de Caixas / Carrinhos)
-- Tabelas: caixa_padrao (nova), permissoes_item, permissoes_funcoes (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Cadastro de caixas de embalagem de tamanho padronizado, por empresa (filial). Usado pela
-- conferência do SAX Separação (Windows) para escolher a caixa de cada volume: o operador escolhe
-- a caixa e informa só o peso. Medidas em centímetros; tara (peso da caixa vazia) em kg.
--
-- Regras (conferidas também pela API):
--   - nome único por empresa, sem diferenciar maiúsculas (collation *_ci);
--   - código/número opcional, único por empresa quando informado (vazio = NULL);
--   - sem chave estrangeira para empresas (padrão do banco; a API valida a empresa ao gravar).
--
-- Permissão 1036 - Caixas padronizadas (faixa do SAX Web): .01 Consultar, .02 Novo, .03 Alterar,
-- .04 Excluir, .05 Relatórios — ao lado do 1001 (Separação de Pedido). Também no PERMISSOES.xml e no
-- VENDAS-TREEVIEW.TRV do desktop.
--
-- Reexecutável. Rodar depois do script_motoristas_caixas_permissoes.sql (ITEM_CODIGO com 4 caracteres
-- e o item 1001, usado como vizinho).
-- ==============================================================================

SET NAMES utf8;

-- 1. Tabela -------------------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`caixa_padrao` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `empresa_id` int(11) NOT NULL COMMENT 'Empresa (empresas.FILIAL) dona da caixa',
  `codigo` varchar(20) DEFAULT NULL COMMENT 'Codigo ou numero da caixa (opcional, unico por empresa)',
  `nome` varchar(100) NOT NULL COMMENT 'Nome ou modelo da caixa (ex.: No 1 Tapa sol)',
  `comprimento` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Comprimento em cm',
  `largura` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Largura em cm',
  `altura` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Altura em cm',
  `tara` decimal(10,3) DEFAULT NULL COMMENT 'Peso da caixa vazia em kg (opcional)',
  `ativo` char(1) NOT NULL DEFAULT 'S' COMMENT 'S ativa, N inativa',
  `data_cadastro` datetime DEFAULT NULL,
  `data_alteracao` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `UNQ_CAIXA_PADRAO_NOME` (`empresa_id`, `nome`),
  UNIQUE KEY `UNQ_CAIXA_PADRAO_CODIGO` (`empresa_id`, `codigo`),
  KEY `IDX_CAIXA_PADRAO_EMPRESA_ATIVO` (`empresa_id`, `ativo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COLLATE=utf8_general_ci COMMENT='Caixas padronizadas por empresa (SAX Web / SAX Separacao)';

-- 2. Catálogo de permissões ---------------------------------------------------

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1036 - Caixas padronizadas'), '1036', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`permissoes_item` i
 WHERE i.opcao = '1001' AND i.modulo_id = 1
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1036')
 LIMIT 1;

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1036', 'Caixas padronizadas', 'Consultar', '01', '1036.01', NULL),
  (0, '1036', 'Caixas padronizadas', 'Novo', '02', '1036.02', NULL),
  (0, '1036', 'Caixas padronizadas', 'Alterar', '03', '1036.03', NULL),
  (0, '1036', 'Caixas padronizadas', 'Excluir', '04', '1036.04', NULL),
  (0, '1036', 'Caixas padronizadas', 'Relatórios', '05', '1036.05', NULL);
