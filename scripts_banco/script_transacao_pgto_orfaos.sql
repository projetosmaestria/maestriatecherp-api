-- ==============================================================================
-- Transação de pagamentos com recebimentos: vínculos de transações excluídas (18/12/2026)
-- Chamado: https://app.xkeysti.com.br/v2/chamados/details/52504
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: chavencomga)
--
-- Problema: a exclusão da transação no SAX desktop (Financeiro > Transação de pagamentos com recebimentos) apagava só
-- o cabeçalho (transacao_pgto) e deixava os títulos ligados a ela em pagamento_transacao_pgto e
-- recebimento_transacao_pgto. O desktop esconde da tela de transação todo título que já está ligado a outra
-- transação, então esses títulos nunca mais apareciam para uma transação nova (na Chavenco, a transação 1432,
-- estornada e excluída em 16/12/2026, escondia 9 pagamentos e 10 recebimentos do fornecedor/cliente 322442/341185).
--
--   1. pagamento_transacao_pgto (financeiro)    remove os vínculos de transação que não existe mais
--   2. recebimento_transacao_pgto (financeiro)  idem
--
-- Exceção à regra "órfão recebe NULL": as duas tabelas só ligam o título à transação (TRANSACAO_PGTO_ID NOT NULL);
-- a linha sem a transação não tem o que guardar. As linhas removidas ficam nas tabelas bkp_*_orfaos_20261218 do
-- mesmo banco (para voltar: INSERT ... SELECT delas).
--
-- Impacto no SAX desktop: nenhum de estrutura. A versão nova do desktop (newsax, ramo tarefa/transacao-pgto-exclusao)
-- já exclui os vínculos com a transação e ignora vínculos de transação inexistente; este script libera os títulos
-- de quem ainda está na versão antiga. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

-- 1. pagamento_transacao_pgto ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bkp_pagamento_transacao_pgto_orfaos_20261218 LIKE pagamento_transacao_pgto;

INSERT IGNORE INTO bkp_pagamento_transacao_pgto_orfaos_20261218
SELECT v.* FROM pagamento_transacao_pgto v
  LEFT JOIN transacao_pgto t ON t.ID = v.TRANSACAO_PGTO_ID
 WHERE t.ID IS NULL;

DELETE v FROM pagamento_transacao_pgto v
  LEFT JOIN transacao_pgto t ON t.ID = v.TRANSACAO_PGTO_ID
 WHERE t.ID IS NULL;

-- 2. recebimento_transacao_pgto ----------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bkp_recebimento_transacao_pgto_orfaos_20261218 LIKE recebimento_transacao_pgto;

INSERT IGNORE INTO bkp_recebimento_transacao_pgto_orfaos_20261218
SELECT v.* FROM recebimento_transacao_pgto v
  LEFT JOIN transacao_pgto t ON t.ID = v.TRANSACAO_PGTO_ID
 WHERE t.ID IS NULL;

DELETE v FROM recebimento_transacao_pgto v
  LEFT JOIN transacao_pgto t ON t.ID = v.TRANSACAO_PGTO_ID
 WHERE t.ID IS NULL;
