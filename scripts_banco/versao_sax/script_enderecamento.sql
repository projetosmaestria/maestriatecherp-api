/*** SAX WEB: script_enderecamento.sql ***/

/***CRIANDO A TABELA ENDERECAMENTO_AREA (AREAS DE ENDERECAMENTO DO SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`enderecamento_area` (`codigo` int(11) NOT NULL AUTO_INCREMENT, `descricao` varchar(100) NOT NULL, `exige_qtd_min_max` enum('S','N') NOT NULL DEFAULT 'N' COMMENT 'Exige quantidade minima e maxima nos produtos dos enderecos', `filial_id` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a do setor de estoque', `setor_id` int(11) DEFAULT NULL COMMENT 'Setor de estoque (setores.CODIGO)', `ativo` enum('S','N') NOT NULL DEFAULT 'S', PRIMARY KEY (`codigo`), KEY `IDX_ENDERECAMENTO_AREA_FILIAL_SETOR` (`filial_id`, `setor_id`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Areas de enderecamento (SAX Web)';

/***CRIANDO A TABELA ENDERECAMENTO_SETOR (SETORES DE ENDERECAMENTO DO SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`enderecamento_setor` (`codigo` int(11) NOT NULL AUTO_INCREMENT, `descricao` varchar(100) NOT NULL, `area_id` int(11) DEFAULT NULL COMMENT 'Area de enderecamento', `filial_id` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a da area', `ativo` enum('S','N') NOT NULL DEFAULT 'S', PRIMARY KEY (`codigo`), KEY `IDX_ENDERECAMENTO_SETOR_AREA_FILIAL` (`area_id`, `filial_id`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Setores de enderecamento (SAX Web)';

/***CRIANDO A TABELA ENDERECAMENTO (ENDERECOS DE ESTOQUE DO SAX WEB)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`enderecamento` (`codigo` int(11) NOT NULL AUTO_INCREMENT, `id_filial` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a da area', `nome` varchar(100) NOT NULL, `id_area` int(11) DEFAULT NULL COMMENT 'Area de enderecamento', `id_setor` int(11) DEFAULT NULL COMMENT 'Setor de enderecamento', `seta` enum('C','B','D','E','CD','CE','BD','BE') DEFAULT NULL COMMENT 'Direcao da seta na etiqueta', `ativo` tinyint(1) NOT NULL DEFAULT '1', `data_cadastro` datetime DEFAULT NULL, PRIMARY KEY (`codigo`), KEY `idx_enderecamento_filial` (`id_filial`), KEY `idx_enderecamento_area` (`id_area`), KEY `idx_enderecamento_setor` (`id_setor`), KEY `idx_enderecamento_ativo` (`ativo`), KEY `idx_enderecamento_data` (`data_cadastro`), KEY `IDX_ENDERECAMENTO_FILIAL_AREA_SETOR_NOME` (`id_filial`, `id_area`, `id_setor`, `nome`), UNIQUE KEY `UNQ_ENDERECAMENTO_FILIAL_NOME` (`id_filial`, `nome`)) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Enderecos de estoque (SAX Web)';

/***CRIANDO A TABELA VINCULO_PROD_ENDERECAMENTO (PRODUTOS DE CADA ENDERECO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`vinculo_prod_enderecamento` (`codigo` int(11) NOT NULL AUTO_INCREMENT, `enderecamento_id` int(11) DEFAULT NULL, `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)', `qtd_minima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto', `qtd_maxima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto', `principal` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = endereco principal do produto no setor de estoque', PRIMARY KEY (`codigo`), KEY `fk_vinculo_enderecamento_idx` (`enderecamento_id`), KEY `fk_vinculo_produto_idx` (`produto_id`), UNIQUE KEY `UNQ_VINCULO_ENDERECO_PRODUTO` (`enderecamento_id`, `produto_id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Produtos de cada endereco (SAX Web)';

/***CRIANDO A TABELA VINCULO_PROD_ENDER_REQUISICAO (PEDIDOS DE REPOSICAO DO PRODUTO NO ENDERECO)***/
/***IGNORAR_FALHA***/
CREATE TABLE IF NOT EXISTS `banco_principal`.`vinculo_prod_ender_requisicao` (`id` int(11) NOT NULL AUTO_INCREMENT, `enderecamento_id` int(11) NOT NULL, `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)', `data_requisicao` datetime DEFAULT NULL, `situacao` enum('P','F') NOT NULL DEFAULT 'P' COMMENT 'P pendente, F finalizada', `usuario_pedido_id` int(11) DEFAULT NULL COMMENT 'Quem pediu (cad_vend.CODIGO)', `usuario_finalizacao_id` int(11) DEFAULT NULL COMMENT 'Quem finalizou (cad_vend.CODIGO)', `data_finalizacao` datetime DEFAULT NULL, PRIMARY KEY (`id`), KEY `enderecamento_id` (`enderecamento_id`), KEY `IDX_REPOSICAO_PRODUTO_ENDERECO` (`produto_id`, `enderecamento_id`, `situacao`), CONSTRAINT `vinculo_prod_ender_requisicao_ibfk_1` FOREIGN KEY (`enderecamento_id`) REFERENCES `banco_principal`.`enderecamento` (`codigo`) ON DELETE NO ACTION ON UPDATE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Pedidos de reposicao do produto no endereco (SAX Web)';

/***ENDERECAMENTO.ID_FILIAL ACEITA NULO (ORFAO VIRA NULL)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento` MODIFY `id_filial` int(11) DEFAULT NULL COMMENT 'Empresa (empresas.FILIAL): a da area';

/***ENDERECAMENTO.ID_AREA ACEITA NULO (ORFAO VIRA NULL)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento` MODIFY `id_area` int(11) DEFAULT NULL COMMENT 'Area de enderecamento';

/***ENDERECAMENTO.ID_SETOR ACEITA NULO (ORFAO VIRA NULL)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento` MODIFY `id_setor` int(11) DEFAULT NULL COMMENT 'Setor de enderecamento';

/***SETOR DE ENDERECAMENTO NASCE ATIVO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento_setor` MODIFY `ativo` enum('S','N') NOT NULL DEFAULT 'S';

/***VINCULO_PROD_ENDERECAMENTO.ENDERECAMENTO_ID ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_enderecamento` MODIFY `enderecamento_id` int(11) DEFAULT NULL;

/***VINCULO_PROD_ENDERECAMENTO.PRODUTO_ID ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_enderecamento` MODIFY `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)';

/***QTD_MINIMA DO PRODUTO NO ENDERECO EM DECIMAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_enderecamento` MODIFY `qtd_minima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto';

/***QTD_MAXIMA DO PRODUTO NO ENDERECO EM DECIMAL***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_enderecamento` MODIFY `qtd_maxima` decimal(15,4) NOT NULL DEFAULT '0.0000' COMMENT 'Na unidade base do produto';

/***ADICIONANDO PRINCIPAL EM VINCULO_PROD_ENDERECAMENTO (ENDERECO PRINCIPAL DO PRODUTO NO SETOR DE ESTOQUE)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_enderecamento` ADD COLUMN `principal` char(1) NOT NULL DEFAULT 'N' COMMENT 'S = endereco principal do produto no setor de estoque';

/***VINCULO_PROD_ENDER_REQUISICAO.PRODUTO_ID ACEITA NULO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_ender_requisicao` MODIFY `produto_id` int(11) DEFAULT NULL COMMENT 'Produto (publico.cad_prod.CODIGO)';

/***ADICIONANDO USUARIO_PEDIDO_ID NA REPOSICAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_ender_requisicao` ADD COLUMN `usuario_pedido_id` int(11) DEFAULT NULL COMMENT 'Quem pediu (cad_vend.CODIGO)';

/***ADICIONANDO USUARIO_FINALIZACAO_ID NA REPOSICAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_ender_requisicao` ADD COLUMN `usuario_finalizacao_id` int(11) DEFAULT NULL COMMENT 'Quem finalizou (cad_vend.CODIGO)';

/***ADICIONANDO DATA_FINALIZACAO NA REPOSICAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_ender_requisicao` ADD COLUMN `data_finalizacao` datetime DEFAULT NULL;

/***AREA: SETOR DE ESTOQUE INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento_area` SET `setor_id` = NULL WHERE `setor_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`setores` s WHERE s.CODIGO = `banco_principal`.`enderecamento_area`.`setor_id`);

/***AREA: EMPRESA DA AREA = EMPRESA DO SETOR DE ESTOQUE***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento_area` a JOIN `banco_principal`.`setores` s ON s.CODIGO = a.setor_id SET a.filial_id = s.FILIAL WHERE s.FILIAL > 0 AND NOT (a.filial_id <=> s.FILIAL);

/***AREA: EMPRESA INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento_area` SET `filial_id` = NULL WHERE `filial_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`empresas` f WHERE f.FILIAL = `banco_principal`.`enderecamento_area`.`filial_id`);

/***SETOR DE ENDERECAMENTO: AREA INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento_setor` SET `area_id` = NULL WHERE `area_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`enderecamento_area` a WHERE a.codigo = `banco_principal`.`enderecamento_setor`.`area_id`);

/***SETOR DE ENDERECAMENTO: EMPRESA = EMPRESA DA AREA***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento_setor` s JOIN `banco_principal`.`enderecamento_area` a ON a.codigo = s.area_id SET s.filial_id = a.filial_id WHERE a.filial_id IS NOT NULL AND NOT (s.filial_id <=> a.filial_id);

/***SETOR DE ENDERECAMENTO: EMPRESA INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento_setor` SET `filial_id` = NULL WHERE `filial_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`empresas` f WHERE f.FILIAL = `banco_principal`.`enderecamento_setor`.`filial_id`);

/***ENDERECO: AREA INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento` SET `id_area` = NULL WHERE `id_area` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`enderecamento_area` a WHERE a.codigo = `banco_principal`.`enderecamento`.`id_area`);

/***ENDERECO: SETOR DE ENDERECAMENTO INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento` SET `id_setor` = NULL WHERE `id_setor` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`enderecamento_setor` s WHERE s.codigo = `banco_principal`.`enderecamento`.`id_setor`);

/***ENDERECO: SETOR DE ENDERECAMENTO DE OUTRA AREA VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento` e JOIN `banco_principal`.`enderecamento_setor` s ON s.codigo = e.id_setor SET e.id_setor = NULL WHERE s.area_id IS NOT NULL AND e.id_area IS NOT NULL AND s.area_id <> e.id_area;

/***ENDERECO: EMPRESA = EMPRESA DA AREA***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento` e JOIN `banco_principal`.`enderecamento_area` a ON a.codigo = e.id_area SET e.id_filial = a.filial_id WHERE a.filial_id IS NOT NULL AND NOT (e.id_filial <=> a.filial_id);

/***ENDERECO: EMPRESA INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`enderecamento` SET `id_filial` = NULL WHERE `id_filial` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`empresas` f WHERE f.FILIAL = `banco_principal`.`enderecamento`.`id_filial`);

/***PRODUTOS DO ENDERECO: ENDERECO INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`vinculo_prod_enderecamento` SET `enderecamento_id` = NULL WHERE `enderecamento_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`enderecamento` e WHERE e.codigo = `banco_principal`.`vinculo_prod_enderecamento`.`enderecamento_id`);

/***PRODUTOS DO ENDERECO: PRODUTO INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`vinculo_prod_enderecamento` SET `produto_id` = NULL WHERE `produto_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`cad_prod` p WHERE p.CODIGO = `banco_principal`.`vinculo_prod_enderecamento`.`produto_id`);

/***REPOSICAO: PRODUTO INEXISTENTE VIRA NULL***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`vinculo_prod_ender_requisicao` SET `produto_id` = NULL WHERE `produto_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `banco_publico`.`cad_prod` p WHERE p.CODIGO = `banco_principal`.`vinculo_prod_ender_requisicao`.`produto_id`);

/***INDICE EMPRESA E SETOR DE ESTOQUE DA AREA***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento_area` ADD INDEX `IDX_ENDERECAMENTO_AREA_FILIAL_SETOR` (`filial_id`, `setor_id`);

/***INDICE AREA E EMPRESA DO SETOR DE ENDERECAMENTO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento_setor` ADD INDEX `IDX_ENDERECAMENTO_SETOR_AREA_FILIAL` (`area_id`, `filial_id`);

/***INDICE EMPRESA, AREA, SETOR E NOME DO ENDERECO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento` ADD INDEX `IDX_ENDERECAMENTO_FILIAL_AREA_SETOR_NOME` (`id_filial`, `id_area`, `id_setor`, `nome`);

/***INDICE PRODUTO, ENDERECO E SITUACAO DA REPOSICAO***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_ender_requisicao` ADD INDEX `IDX_REPOSICAO_PRODUTO_ENDERECO` (`produto_id`, `enderecamento_id`, `situacao`);

/***CHAVE UNICA DO NOME DO ENDERECO POR EMPRESA (COM NOMES REPETIDOS A FALHA E IGNORADA E A CHAVE NAO E CRIADA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`enderecamento` ADD UNIQUE KEY `UNQ_ENDERECAMENTO_FILIAL_NOME` (`id_filial`, `nome`);

/***CHAVE UNICA DO PRODUTO POR ENDERECO (COM REPETIDOS A FALHA E IGNORADA E A CHAVE NAO E CRIADA)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`vinculo_prod_enderecamento` ADD UNIQUE KEY `UNQ_VINCULO_ENDERECO_PRODUTO` (`enderecamento_id`, `produto_id`);

/***INCLUINDO A PERMISSAO 1039 - ENDERECOS (VENDAS, ESTOQUE, AO LADO DA 051)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1039 - Enderecos'), '1039', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '051' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1039') LIMIT 1;

/***INCLUINDO A PERMISSAO 1040 - AREAS DE ENDERECAMENTO (VENDAS, ESTOQUE, AO LADO DA 051)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1040 - Areas de enderecamento'), '1040', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '051' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1040') LIMIT 1;

/***INCLUINDO A PERMISSAO 1041 - SETORES DE ENDERECAMENTO (VENDAS, ESTOQUE, AO LADO DA 051)***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX) SELECT i.modulo_id, CONCAT(SUBSTRING(i.nome, 1, LOCATE(i.opcao, i.nome) - 1), '1041 - Setores de enderecamento'), '1041', 'funcao', 'GET', i.ITEM_PAI_ID, i.ITEM_IDX FROM `banco_principal`.`permissoes_item` i WHERE i.opcao = '051' AND i.modulo_id = 1 AND NOT EXISTS (SELECT 1 FROM `banco_principal`.`permissoes_item` x WHERE x.opcao = '1041') LIMIT 1;

/***INCLUINDO AS FUNCOES DAS PERMISSOES 1039, 1040 E 1041***/
/***IGNORAR_FALHA***/
INSERT IGNORE INTO `banco_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES (0, '1039', 'Enderecos', 'Consultar', '01', '1039.01', NULL), (0, '1039', 'Enderecos', 'Novo', '02', '1039.02', NULL), (0, '1039', 'Enderecos', 'Alterar', '03', '1039.03', NULL), (0, '1039', 'Enderecos', 'Excluir', '04', '1039.04', NULL), (0, '1039', 'Enderecos', 'Relatorios e etiquetas', '05', '1039.05', NULL), (0, '1039', 'Enderecos', 'Vincular produtos', '06', '1039.06', NULL), (0, '1039', 'Enderecos', 'Reposicao', '07', '1039.07', NULL), (0, '1040', 'Areas de enderecamento', 'Consultar', '01', '1040.01', NULL), (0, '1040', 'Areas de enderecamento', 'Novo', '02', '1040.02', NULL), (0, '1040', 'Areas de enderecamento', 'Alterar', '03', '1040.03', NULL), (0, '1040', 'Areas de enderecamento', 'Excluir', '04', '1040.04', NULL), (0, '1040', 'Areas de enderecamento', 'Relatorios', '05', '1040.05', NULL), (0, '1041', 'Setores de enderecamento', 'Consultar', '01', '1041.01', NULL), (0, '1041', 'Setores de enderecamento', 'Novo', '02', '1041.02', NULL), (0, '1041', 'Setores de enderecamento', 'Alterar', '03', '1041.03', NULL), (0, '1041', 'Setores de enderecamento', 'Excluir', '04', '1041.04', NULL), (0, '1041', 'Setores de enderecamento', 'Relatorios', '05', '1041.05', NULL);
