-- Compras > Cadastros > Setores de estoque e Cadastros > Classificações fiscais (refeitas em 18/11/2026).
-- Parametrizado com ${DB_PREFIX}; reexecutável.
--
-- 1. Índice IDX_MVTO_PRODUTOS_SETOR em principal.mvto_produtos(SETOR): a contagem de movimentos por setor (coluna,
--    filtro avançado "Movimentos de estoque", "Sem uso" e o bloqueio da exclusão) varria a tabela inteira.
--    Criado só se não existir.
-- 2. Órfãos (código que não existe mais na tabela de origem, diferente de 0):
--      principal.cad_orca.SETOR  e  publico.cad_vend.SETOR   -> principal.setores
--      publico.cad_prod.CLASS_FISCAL                         -> publico.class_fiscal
--    Regra da equipe: o campo do vínculo órfão recebe NULL. As três colunas são NOT NULL DEFAULT 0 e o SAX desktop
--    trata "sem vínculo" como 0 (consultas WHERE SETOR = 0 / CLASS_FISCAL = 0, "produto sem NCM" etc.); aceitar
--    NULL nelas mudaria esses resultados e um ALTER em cad_orca/cad_prod trava tabelas grandes. Por isso o script
--    só anula quando a coluna JÁ aceita NULL; senão apenas lista os órfãos (relatório) para correção manual.

-- 1. Índice de mvto_produtos.SETOR --------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'mvto_produtos' AND INDEX_NAME = 'IDX_MVTO_PRODUTOS_SETOR');
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_produtos` ADD INDEX `IDX_MVTO_PRODUTOS_SETOR` (`SETOR`)',
  'SELECT ''IDX_MVTO_PRODUTOS_SETOR já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2a. cad_orca.SETOR órfão -----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;
SET @nulo := (SELECT IS_NULLABLE = 'YES' FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND COLUMN_NAME = 'SETOR');
SET @sql := IF(@nulo = 1,
  'UPDATE `${DB_PREFIX}_principal`.`cad_orca` o LEFT JOIN `${DB_PREFIX}_principal`.`setores` s ON s.CODIGO = o.SETOR SET o.SETOR = NULL WHERE o.SETOR <> 0 AND s.CODIGO IS NULL',
  'SELECT ''cad_orca.SETOR órfão (não alterado: coluna NOT NULL)'' AS relatorio, o.CODIGO AS pedido, o.SETOR AS setor_inexistente FROM `${DB_PREFIX}_principal`.`cad_orca` o LEFT JOIN `${DB_PREFIX}_principal`.`setores` s ON s.CODIGO = o.SETOR WHERE o.SETOR <> 0 AND s.CODIGO IS NULL');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2b. cad_vend.SETOR órfão -----------------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
SET @nulo := (SELECT IS_NULLABLE = 'YES' FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_vend' AND COLUMN_NAME = 'SETOR');
SET @sql := IF(@nulo = 1,
  'UPDATE `${DB_PREFIX}_publico`.`cad_vend` v LEFT JOIN `${DB_PREFIX}_principal`.`setores` s ON s.CODIGO = v.SETOR SET v.SETOR = NULL WHERE v.SETOR <> 0 AND s.CODIGO IS NULL',
  'SELECT ''cad_vend.SETOR órfão (não alterado: coluna NOT NULL)'' AS relatorio, v.CODIGO AS colaborador, v.SETOR AS setor_inexistente FROM `${DB_PREFIX}_publico`.`cad_vend` v LEFT JOIN `${DB_PREFIX}_principal`.`setores` s ON s.CODIGO = v.SETOR WHERE v.SETOR <> 0 AND s.CODIGO IS NULL');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2c. cad_prod.CLASS_FISCAL órfão ----------------------------------------------------------------------------------
USE `${DB_PREFIX}_publico`;
SET @nulo := (SELECT IS_NULLABLE = 'YES' FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = '${DB_PREFIX}_publico' AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME = 'CLASS_FISCAL');
SET @sql := IF(@nulo = 1,
  'UPDATE `${DB_PREFIX}_publico`.`cad_prod` p LEFT JOIN `${DB_PREFIX}_publico`.`class_fiscal` c ON c.CODIGO = p.CLASS_FISCAL SET p.CLASS_FISCAL = NULL WHERE p.CLASS_FISCAL <> 0 AND c.CODIGO IS NULL',
  'SELECT ''cad_prod.CLASS_FISCAL órfão (não alterado: coluna NOT NULL)'' AS relatorio, p.CODIGO AS produto, p.CLASS_FISCAL AS classificacao_inexistente FROM `${DB_PREFIX}_publico`.`cad_prod` p LEFT JOIN `${DB_PREFIX}_publico`.`class_fiscal` c ON c.CODIGO = p.CLASS_FISCAL WHERE p.CLASS_FISCAL <> 0 AND c.CODIGO IS NULL');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
