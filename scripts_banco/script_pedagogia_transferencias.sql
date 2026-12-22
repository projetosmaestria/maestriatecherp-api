-- ==============================================================================
-- Pedagogia > Turmas > Transferências no SAX Web (22/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de: script_pedagogia_avaliacoes.sql (grupo "Turmas" do módulo Pedagógico; repetido aqui por segurança)
--
--   1. Permissões (principal)      item novo da faixa do SAX Web 1062 - Transferências (01 Consultar, 02 Transferir
--                                  aluno, 03 Alterar observação, 04 Desfazer transferência, 05 Relatórios) no grupo
--                                  Turmas, ao lado da 434 - Turmas e da 1061 - Avaliações. No desktop a tela "Lista de
--                                  transferências" abria sem permissão (a 125 - Transferências é a do Financeiro, de
--                                  transferências entre contas). Também entra no PERMISSOES.xml e no
--                                  PEDAGOGICO-TREEVIEW.TRV do desktop.
--
-- Revisão do banco (contrato_turma, banco pedagógico): chave primária ID_CONTROLE; chaves estrangeiras para o contrato
-- (cad_orca, ON DELETE CASCADE) e para as turmas de origem e de destino (sem ON DELETE: a turma com alunos não sai);
-- índices no contrato e nas duas turmas; sem órfãos (engepad sem linhas, demo com 12). A transferência fecha a linha
-- da origem (SITUACAO 'False', LIG_ID_TURMA_DESTINO, DATA_TRANSFERENCIA, OBS) e insere a linha do aluno no destino;
-- sem mudança de estrutura (DATA_TRANSFERENCIA continua com o padrão '0000-00-00' do desktop: a API grava NULL nas
-- linhas novas e trata as duas formas).
-- Impacto no SAX desktop: nenhum na tela (que continua sem conferir permissão); a 1062 aparece na árvore de
-- permissões quando o desktop tiver o PERMISSOES.xml novo.
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`permissoes_funcoes`
  MODIFY `ITEM_CODIGO` varchar(4) NOT NULL DEFAULT '0';

-- Grupo "Turmas" no módulo Pedagógico (criado pelo script das Avaliações; aqui só se faltar)
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, 'Turmas', NULL, 'menu', 'GET', 0, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.modulo_id = 4 AND x.tipo = 'menu' AND x.nome = 'Turmas');

-- O grupo do item 434 (ou o grupo Turmas)
SET @grupo := COALESCE(
  (SELECT MIN(ITEM_PAI_ID) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE opcao = '434' AND ITEM_PAI_ID > 0),
  (SELECT MIN(id) FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4 AND tipo = 'menu' AND nome = 'Turmas'));

INSERT INTO `${DB_PREFIX}_principal`.`permissoes_item` (modulo_id, nome, opcao, tipo, metodo_requisicao, ITEM_PAI_ID, ITEM_IDX)
SELECT 4, '\t1062 - Transferências', '1062', 'funcao', 'GET', @grupo, (SELECT COALESCE(MAX(ITEM_IDX), 0) + 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` WHERE modulo_id = 4)
  FROM DUAL
 WHERE @grupo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_item` x WHERE x.opcao = '1062');

-- Funções concedíveis (NUMERO_LINHA_ARQUIVO nulo: criadas pelo SAX Web)
INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO) VALUES
  (0, '1062', 'Transferências', 'Consultar', '01', '1062.01', NULL),
  (0, '1062', 'Transferências', 'Transferir aluno', '02', '1062.02', NULL),
  (0, '1062', 'Transferências', 'Alterar observação', '03', '1062.03', NULL),
  (0, '1062', 'Transferências', 'Desfazer transferência', '04', '1062.04', NULL),
  (0, '1062', 'Transferências', 'Relatórios', '05', '1062.05', NULL);
