-- ==============================================================================
-- Pedagogia > Atividade extra classe no SAX Web (22/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
-- Depende de: nada (as tabelas extra_classe* são do script 7 do desktop; a permissão 463 já existe no catálogo)
--
--   1. extra_classe (pedagogico)          VALOR de decimal(5,2) para decimal(12,2) (o desktop limitava a R$ 999,99;
--                                          o campo do desktop é TFloatField, aceita o valor maior); coluna CONCLUIDO
--                                          ('S'/'N', padrão 'N') garantida (o desktop a usa e ela não está nos scripts
--                                          dele).
--   2. extra_classe_horario (pedagogico)  coluna EXTRA_CLASSE_PAUTA_ID garantida (a aula já tem chamada; usada pelo
--                                          desktop e fora dos scripts dele).
--   3. extra_classe_pauta (pedagogico)    uma presença por matrícula em cada data de aula: as linhas repetidas saem
--                                          (fica a de menor código) e entra o índice único UNQ_EXTRA_PAUTA_MATRICULA_DATA.
--
-- Revisão do banco (engepad e demo sem nenhuma linha nas quatro tabelas): chaves primárias em todas; chaves
-- estrangeiras do desktop mantidas (tipo -> cad_status e responsável -> cad_vend, RESTRICT, campos que o desktop exige
-- e nunca grava 0; aulas, matrículas e chamada em cascata a partir da atividade e da matrícula: a API não deixa
-- excluir atividade com matrícula ou chamada, nem matrícula com chamada, então a cascata só leva as aulas sem chamada);
-- índices nos vínculos; sem unicidade de pessoa por atividade (a API impede a matrícula ativa repetida, porque a
-- matrícula inativa pode voltar); SITUACAO nula na matrícula vale como ativa (padrão da coluna). Sem órfãos.
-- Impacto no SAX desktop: nenhum na tela; a chamada repetida na mesma data (que o desktop já recusava pela tela)
-- passa a ser recusada também pelo banco.
-- Reexecutável (tudo conferido antes).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_pedagogico`;

-- 1. Valor da atividade e "Concluído"
ALTER TABLE `${DB_PREFIX}_pedagogico`.`extra_classe` MODIFY `VALOR` decimal(12,2) NOT NULL DEFAULT '0.00';

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`extra_classe` ADD COLUMN `CONCLUIDO` enum(''S'',''N'') NOT NULL DEFAULT ''N'' COMMENT ''Atividade concluida (S/N)''', 'SELECT 1')
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'extra_classe' AND COLUMN_NAME = 'CONCLUIDO');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 2. Aula com chamada
SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`extra_classe_horario` ADD COLUMN `EXTRA_CLASSE_PAUTA_ID` int(10) DEFAULT NULL COMMENT ''Chamada da aula (extra_classe_pauta)''', 'SELECT 1')
  FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'extra_classe_horario' AND COLUMN_NAME = 'EXTRA_CLASSE_PAUTA_ID');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 3. Uma presença por matrícula em cada data
DELETE p FROM `${DB_PREFIX}_pedagogico`.`extra_classe_pauta` p
  JOIN (SELECT LIG_ID_MATRICULA, DATA_AULA, MIN(ID_CHAMADA) fica
          FROM `${DB_PREFIX}_pedagogico`.`extra_classe_pauta` GROUP BY LIG_ID_MATRICULA, DATA_AULA HAVING COUNT(*) > 1) d
    ON d.LIG_ID_MATRICULA = p.LIG_ID_MATRICULA AND d.DATA_AULA = p.DATA_AULA
 WHERE p.ID_CHAMADA <> d.fica;

SET @sql := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE `${DB_PREFIX}_pedagogico`.`extra_classe_pauta` ADD UNIQUE KEY `UNQ_EXTRA_PAUTA_MATRICULA_DATA` (`LIG_ID_MATRICULA`, `DATA_AULA`)', 'SELECT 1')
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_pedagogico' AND TABLE_NAME = 'extra_classe_pauta' AND INDEX_NAME = 'UNQ_EXTRA_PAUTA_MATRICULA_DATA');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
