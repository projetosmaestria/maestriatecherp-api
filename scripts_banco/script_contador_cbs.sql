-- ==============================================================================
-- Apuração assistida da CBS, fase 3 (docs/fiscal/fase3_cbs.md, decisão 7): perfil pronto "Contador (CBS)", um grupo de
-- usuários com as permissões de consulta e de relatórios das telas da CBS, para o contador atendido dentro do SAX do
-- cliente. Ele não grava nada, não busca na Receita, não configura a credencial e não gera DARF.
--
-- Banco alvo: MySQL 5.6+ — troque ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad).
-- Reexecutável: o grupo só é criado quando não há nenhum com a descrição "Contador (CBS)" (sem diferenciar maiúsculas
-- de minúsculas) e cada permissão só entra uma vez (NOT EXISTS).
--
-- Ordem: depois do script_painel_cbs.sql (permissão 1064). As permissões que ainda não existem em permissoes_funcoes
-- (script da CBS não aplicado) ficam de fora sem erro; rodar de novo depois completa o grupo.
--
-- O que faz (${DB_PREFIX}_principal):
--   1. grupo_usuario "Contador (CBS)", ativo;
--   2. permissoes_grupo_usuario do grupo: 1052.01 e 1052.05 (Créditos de CBS/IBS: consultar e relatórios), 1060.01 e
--      1060.04 (Débitos de CBS: consultar e relatórios), 1063.01 e 1063.04 (Pagamentos de CBS: consultar e relatórios)
--      e 1064.01 (Painel da CBS: consultar). Ficam de fora as que gravam, buscam na Receita, configuram a credencial ou
--      geram DARF (1052.02/.03/.04/.06/.07, 1060.02/.03/.05, 1063.02/.03).
--
-- Uso: no cadastro do colaborador, escolher o grupo "Contador (CBS)" e importar as permissões do grupo (Permissões de
-- Acesso > Importar do grupo). Ninguém recebe as permissões só por este script.
--
-- Impacto no SAX desktop: nenhum. Só cria um grupo de usuários e as permissões dele, nas mesmas tabelas que o desktop
-- usa no cadastro de grupos (o grupo aparece lá também). Nenhuma estrutura muda.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_principal`;

-- 1. Grupo de usuários
INSERT INTO `${DB_PREFIX}_principal`.`grupo_usuario` (DESCRICAO, DATA_CADASTRO, ATIVO)
SELECT 'Contador (CBS)', CURDATE(), -1 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`grupo_usuario` g WHERE LOWER(TRIM(g.DESCRICAO)) = 'contador (cbs)');

-- 2. Permissões do grupo (só as que existem no catálogo), no primeiro grupo com a descrição
USE `${DB_PREFIX}_principal`;
INSERT INTO `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` (GRUPO_USUARIO_ID, OPCOES)
SELECT g.ID, f.ITEM_IDX
  FROM `${DB_PREFIX}_principal`.`grupo_usuario` g
  JOIN `${DB_PREFIX}_principal`.`permissoes_funcoes` f ON f.ITEM_IDX IN ('1052.01', '1052.05', '1060.01', '1060.04', '1063.01', '1063.04', '1064.01')
 WHERE g.ID = (SELECT MIN(x.ID) FROM `${DB_PREFIX}_principal`.`grupo_usuario` x WHERE LOWER(TRIM(x.DESCRICAO)) = 'contador (cbs)')
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p WHERE p.GRUPO_USUARIO_ID = g.ID AND p.OPCOES = f.ITEM_IDX);

-- Conferência
SELECT g.ID, g.DESCRICAO, GROUP_CONCAT(p.OPCOES ORDER BY p.OPCOES) permissoes
  FROM `${DB_PREFIX}_principal`.`grupo_usuario` g
  LEFT JOIN `${DB_PREFIX}_principal`.`permissoes_grupo_usuario` p ON p.GRUPO_USUARIO_ID = g.ID
 WHERE LOWER(TRIM(g.DESCRICAO)) = 'contador (cbs)'
 GROUP BY g.ID, g.DESCRICAO;
