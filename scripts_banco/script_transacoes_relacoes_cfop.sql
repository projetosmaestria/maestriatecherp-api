-- Cadastro de transações > CFOP relacional (relacao_cfop_transacao), revisão do banco de 23/11/2026 (decisão 15).
-- O SAX desktop grava a lista apagando e inserindo por FILIAL + CODIGO_TRANSACAO, sem conferir repetidos: a base de
-- testes tinha a mesma relação gravada várias vezes (ex.: 7 linhas iguais). Este script só remove os repetidos EXATOS
-- (mesma FILIAL, CODIGO_TRANSACAO, CFOP_ORIGEM e CFOP_DESTINO; CODIGO_TRANSACAO nulo conta como igual a nulo) e deixa
-- a linha de menor ID, inclusive nas relações sem regra (CFOP_ORIGEM = 0): fica uma de cada, que o SAX Web mostra à
-- parte para o usuário passar para uma regra ou remover (decisão de 23/11/2026). Também não mexe nos conflitos (o mesmo final
-- em duas regras), corrigidos pela tela.
-- Sem chave única (o desktop continua podendo gravar repetidos; a leitura do SAX Web usa DISTINCT) e sem chave
-- estrangeira. Parametrizado com ${DB_PREFIX}; reexecutável (na segunda vez não há repetidos). MySQL 5.6+.
-- Impacto no desktop: nenhum (a importação de XML lê a relação por regra e final de CFOP; as linhas iguais eram redundantes).

-- 1. Repetidos exatos em relacao_cfop_transacao (fica o menor ID) ----------------------------------------
USE `${DB_PREFIX}_principal`;
SELECT COUNT(*) AS repetidos_antes FROM `${DB_PREFIX}_principal`.`relacao_cfop_transacao` a
  JOIN `${DB_PREFIX}_principal`.`relacao_cfop_transacao` b
    ON b.FILIAL = a.FILIAL AND b.CODIGO_TRANSACAO <=> a.CODIGO_TRANSACAO AND b.CFOP_ORIGEM = a.CFOP_ORIGEM
   AND b.CFOP_DESTINO = a.CFOP_DESTINO AND b.ID < a.ID;
DELETE FROM `${DB_PREFIX}_principal`.`relacao_cfop_transacao`
 WHERE ID IN (SELECT x.ID FROM (
   SELECT a.ID FROM `${DB_PREFIX}_principal`.`relacao_cfop_transacao` a
     JOIN `${DB_PREFIX}_principal`.`relacao_cfop_transacao` b
       ON b.FILIAL = a.FILIAL AND b.CODIGO_TRANSACAO <=> a.CODIGO_TRANSACAO AND b.CFOP_ORIGEM = a.CFOP_ORIGEM
      AND b.CFOP_DESTINO = a.CFOP_DESTINO AND b.ID < a.ID
   ) x);
SELECT COUNT(*) AS relacoes, SUM(CFOP_ORIGEM = 0) AS sem_regra FROM `${DB_PREFIX}_principal`.`relacao_cfop_transacao`;
