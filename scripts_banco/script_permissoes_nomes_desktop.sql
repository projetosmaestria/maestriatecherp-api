-- ==============================================================================
-- Permissões: nomes do banco iguais aos do PERMISSOES.xml do desktop (complemento do
-- script_permissoes_catalogo_desktop.sql)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
--   053.12  o banco dizia "Obrigatório informar ordem de produção…", o contrário do uso: no desktop
--           (CadTransferenciaEntreSetores.pas) e no SAX Web quem TEM a permissão dispensa a ordem de produção.
--           Passa a ter o texto do XML: "Não Obrigatório informar ordem de produção…".
--   180, 181, 305, 380 e 433  funções com o nome do item vazio (o XML não tinha <ItemName>; agora tem):
--           recebem o nome do item, como o desktop grava ao regerar o catálogo.
-- Só altera textos; reexecutável. Impacto no desktop: nenhum na lógica (as liberações dos usuários não mudam).
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes`
   SET ITEM = 'Não Obrigatório informar ordem de produção para efetuar transferência entre setores'
 WHERE ITEM_IDX = '053.12';

UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM_NOME = 'Excluir Chamadas' WHERE ITEM_CODIGO = '180' AND TRIM(ITEM_NOME) IN ('', '0');
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM_NOME = 'Alterar Chamadas' WHERE ITEM_CODIGO = '181' AND TRIM(ITEM_NOME) IN ('', '0');
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM_NOME = 'C.E.P.' WHERE ITEM_CODIGO = '305' AND TRIM(ITEM_NOME) IN ('', '0');
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM_NOME = 'Cadastro' WHERE ITEM_CODIGO = '380' AND TRIM(ITEM_NOME) IN ('', '0');
UPDATE `${DB_PREFIX}_principal`.`permissoes_funcoes` SET ITEM_NOME = 'Integrações SAX' WHERE ITEM_CODIGO = '433' AND TRIM(ITEM_NOME) IN ('', '0');
