-- =====================================================================================================================
-- Compras > Ocorrências de fornecedor: campo próprio para o resultado do encerramento (decisão de 14/11/2026).
-- Antes o resultado era acrescentado ao fim do plano de ação ("Resultado (dd/mm/aaaa): ..."); agora fica em RESULTADO
-- (a data continua em ENCERRADO_EM). O script passa os resultados já gravados no plano de ação
-- para a coluna nova sem o prefixo "Resultado (data): ", e deixa no plano só o texto anterior.
-- Ordem: depois de script_avaliacao_fornecedores.sql. Reexecutável (a coluna só é criada se não existir; a passagem só
-- age em quem ainda tem "Resultado (" no plano e RESULTADO vazio). Impacto no desktop: nenhum (tabela só do SAX Web).
-- Versão do desktop: 4.3.0.8 (scripts_banco/versao_sax/script_fornecedor_ocorrencia_resultado.sql).
-- =====================================================================================================================
USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
		AND TABLE_NAME = 'fornecedor_ocorrencia' AND COLUMN_NAME = 'RESULTADO') = 0,
	'ALTER TABLE `${DB_PREFIX}_principal`.`fornecedor_ocorrencia` ADD COLUMN `RESULTADO` TEXT NULL COMMENT ''Resultado do plano de ação, informado ao encerrar'' AFTER `PRAZO_PLANO`',
	'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- Resultados que estavam no fim do plano de ação passam para RESULTADO
UPDATE `${DB_PREFIX}_principal`.`fornecedor_ocorrencia`
   SET RESULTADO = TRIM(SUBSTRING(PLANO_ACAO, LOCATE('): ', PLANO_ACAO, LOCATE('Resultado (', PLANO_ACAO)) + 3)),
       PLANO_ACAO = TRIM(TRAILING CHAR(10) FROM TRIM(TRAILING CHAR(10) FROM TRIM(SUBSTRING(PLANO_ACAO, 1, LOCATE('Resultado (', PLANO_ACAO) - 1))))
 WHERE LOCATE('Resultado (', IFNULL(PLANO_ACAO, '')) > 0 AND IFNULL(RESULTADO, '') = '';
