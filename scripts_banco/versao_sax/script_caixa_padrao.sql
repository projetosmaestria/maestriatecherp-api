/*** SAX WEB: script_caixa_padrao.sql ***/

/***CRIANDO A TABELA CAIXA_PADRAO (CAIXAS PADRONIZADAS POR EMPRESA)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`caixa_padrao` (`id` int(11) NOT NULL AUTO_INCREMENT, `empresa_id` int(11) NOT NULL COMMENT 'Empresa (empresas.FILIAL) dona da caixa', `codigo` varchar(20) DEFAULT NULL COMMENT 'Codigo ou numero da caixa (opcional, unico por empresa)', `nome` varchar(100) NOT NULL COMMENT 'Nome ou modelo da caixa', `comprimento` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Comprimento em cm', `largura` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Largura em cm', `altura` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT 'Altura em cm', `tara` decimal(10,3) DEFAULT NULL COMMENT 'Peso da caixa vazia em kg (opcional)', `ativo` char(1) NOT NULL DEFAULT 'S' COMMENT 'S ativa, N inativa', `data_cadastro` datetime DEFAULT NULL, `data_alteracao` datetime DEFAULT NULL, PRIMARY KEY (`id`), UNIQUE KEY `UNQ_CAIXA_PADRAO_NOME` (`empresa_id`, `nome`), UNIQUE KEY `UNQ_CAIXA_PADRAO_CODIGO` (`empresa_id`, `codigo`), KEY `IDX_CAIXA_PADRAO_EMPRESA_ATIVO` (`empresa_id`, `ativo`)) ENGINE=InnoDB DEFAULT CHARSET=utf8 COLLATE=utf8_general_ci COMMENT='Caixas padronizadas por empresa (SAX Web e SAX Separacao)';

/***INCLUINDO A PERMISSAO 1036 - CAIXAS PADRONIZADAS (VENDAS, SEPARACAO DE PEDIDO, NO LUGAR DA 1001)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1036 - Caixas padronizadas'), '1036', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao IN ('1001', '714') AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1036') ORDER BY FIELD(i.opcao, '1001', '714') LIMIT 1;

/***INCLUINDO AS FUNCOES DA PERMISSAO 1036***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '1036', 'Caixas padronizadas', 'Consultar', '01', '1036.01', NULL), (0, '1036', 'Caixas padronizadas', 'Novo', '02', '1036.02', NULL), (0, '1036', 'Caixas padronizadas', 'Alterar', '03', '1036.03', NULL), (0, '1036', 'Caixas padronizadas', 'Excluir', '04', '1036.04', NULL), (0, '1036', 'Caixas padronizadas', 'Relatorios', '05', '1036.05', NULL);
