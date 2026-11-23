-- ==============================================================================
-- Tipos de serviços (LC 116/03), Seguradoras e Regras de desconto — revisão do banco de 19/11/2026
-- Tabelas: cad_serv (${DB_PREFIX}_publico) — as demais foram revisadas e não mudam (ver abaixo)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O que faz:
--   1. cad_serv.TIPO_SERV (tipo de serviço de cada serviço) não tinha índice: a listagem de Tipos de serviços conta
--      os serviços de cada tipo e a exclusão confere o uso por esse campo. Cria IX_CAD_SERV_TIPO_SERV, só se faltar.
--   2. Tipo que não existe mais em tipos_serv (o desktop zerava o tipo nos serviços ao excluir, mas um tipo apagado
--      por fora deixa o código para trás): o campo passa a NULL, nada é excluído. cad_serv.TIPO_SERV passa antes a
--      aceitar nulo (continua com o padrão 0, o "sem tipo" do desktop).
--   Não cria chave estrangeira (o desktop grava 0 para "sem tipo") nem unicidade no código da LC 116 de tipos_serv
--   (o desktop confere repetidos na tela e a API também; uma base com repetidos faria o script falhar).
--
-- Sem mudança (revisadas em 19/11/2026):
--   - principal.seguradora: chave primária ID; mdfe_seguros.ID_SEGURADORA já tem índice e chave estrangeira
--     (NO ACTION), que impede órfão; o nome repetido é recusado pela API.
--   - publico.regras_desconto, itens_regra_desconto e empresas_regra_desconto: chaves estrangeiras e índices já
--     existem (empresas com ON DELETE CASCADE).
--
-- Reexecutável: a segunda execução não muda nada. Sem gatilhos em cad_serv e tipos_serv (conferido em 19/11/2026 na
-- engepad e no demo). Faça backup de cad_serv antes de aplicar.
-- Impacto no desktop: nenhum na tela; o desktop lê TIPO_SERV nulo como 0 (sem tipo) e liga tipos_serv por LEFT JOIN.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_publico`;

-- 1. Índice do tipo de serviço em cad_serv ---------------------------------------------------------------------

SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_serv' AND COLUMN_NAME = 'TIPO_SERV' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0, 'ALTER TABLE `${DB_PREFIX}_publico`.`cad_serv` ADD INDEX `IX_CAD_SERV_TIPO_SERV` (`TIPO_SERV`)', 'SELECT ''cad_serv: índice do tipo de serviço já existe'' aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. Tipos que não existem mais: vínculo passa a NULL ----------------------------------------------------------

ALTER TABLE `${DB_PREFIX}_publico`.`cad_serv`
  MODIFY `TIPO_SERV` int(10) NULL DEFAULT '0';

UPDATE `${DB_PREFIX}_publico`.`cad_serv` s
   SET s.`TIPO_SERV` = NULL
 WHERE s.`TIPO_SERV` > 0
   AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_publico`.`tipos_serv` t WHERE t.`CODIGO` = s.`TIPO_SERV`);
