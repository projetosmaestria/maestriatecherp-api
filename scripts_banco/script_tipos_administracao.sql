-- ==============================================================================
-- Imobiliária > Tipos de administração: um tipo (Própria / Administrada) por empresa
-- Tabela: ${DB_PREFIX}_principal.box_tipoadmin
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: cada empresa tem no máximo um tipo "Própria" e um "Administrada". O SAX desktop
-- (u_cadastroTipoAdmin.pas) e a API conferem isso antes de gravar, mas só a chave única impede a
-- repetição quando o desktop e o SAX Web gravam ao mesmo tempo.
--
-- Pode rodar mais de uma vez. A chave só é criada se ainda não existir e se não houver tipos repetidos
-- na mesma empresa (o script não apaga nada). Se houver, a lista aparece no fim do script: ajuste os
-- imóveis que usam o tipo repetido, exclua-o e rode de novo.
--
-- Impacto no desktop: nenhum na lógica (a tela já impedia a repetição). Uma tentativa de gravar um
-- tipo repetido pelo desktop passa a ser recusada pelo banco, com a mensagem de erro do MySQL.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

SET @repetidos = (
    SELECT COUNT(*) FROM (
        SELECT `TIPOADM`, `LIG_ID_FILIAL` FROM `${DB_PREFIX}_principal`.`box_tipoadmin`
         GROUP BY `TIPOADM`, `LIG_ID_FILIAL` HAVING COUNT(*) > 1
    ) r
);

SET @sql = IF(
    @repetidos = 0
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'box_tipoadmin' AND INDEX_NAME = 'UK_BOX_TIPOADMIN_EMPRESA'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`box_tipoadmin` ADD UNIQUE INDEX `UK_BOX_TIPOADMIN_EMPRESA` (`LIG_ID_FILIAL`, `TIPOADM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Tipos repetidos que impediram a chave (vazio = chave criada ou já existente)
SELECT `LIG_ID_FILIAL` AS empresa, `TIPOADM` AS tipo, GROUP_CONCAT(`ID_TIPO` ORDER BY `ID_TIPO`) AS codigos
  FROM `${DB_PREFIX}_principal`.`box_tipoadmin`
 GROUP BY `LIG_ID_FILIAL`, `TIPOADM`
HAVING COUNT(*) > 1;
