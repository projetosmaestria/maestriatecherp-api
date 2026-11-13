-- ==============================================================================
-- Imobiliária > Contratos de locação: índices de vínculo e parcelas/décimos órfãos
-- Tabelas: ${DB_PREFIX}_principal.locacoes e filhas (locacao_*, mvto_locacoes, locacao_ct_receb)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: ingaempreendimentos)
--
-- Motivo (revisão do banco da tela de contratos de locação do SAX Web, 13/11/2026):
--   as tabelas filhas só tinham a chave primária (locacao_imoveis e locacao_descontos têm também a chave única que
--   começa pelo contrato); toda consulta das linhas de um contrato percorria a tabela inteira (locacao_parcelas tem
--   99 mil linhas, mvto_locacoes 101 mil e locacao_ct_receb 58 mil na base de teste).
--
-- Revisão dos vínculos na base de teste (ingaempreendimentos, 3.298 contratos):
--   - locatário, empresa e imóveis sem zerados nem órfãos; fiador 1 vazio em 998 contratos (opcional), fiador 1
--     órfão em 11, fiador 2 órfão em 25 e representante órfão em 8 (cadastros de clientes excluídos; não alterados:
--     são opcionais e o contrato continua válido; a tela mostra "cliente não encontrado");
--   - parcelas: 18 em aberto sem contrato (12 do contrato 1563, que não existe mais, e 6 com contrato 0) e
--     décimos: 8 em aberto com contrato 0. Ficavam em aberto e podiam entrar na geração das ordens de aluguel:
--     passam a canceladas (SITUACAO = 'C', decisão de 13/11/2026), sem apagar nem mudar a estrutura;
--   - repetidos: 280 grupos (contrato, imóvel, tipo, parcela) com mais de uma linha, quase todos com parcelas
--     canceladas guardadas como histórico de recálculo — por isso não há chave única. 40 grupos parecem erro
--     (mais de uma parcela em aberto, mais de uma faturada, ou aberta e faturada juntas; ex.: 30 com duas em aberto):
--     listados na conferência no fim, para a equipe analisar; não são alterados.
-- Sem chave estrangeira (o desktop grava 0 para "sem vínculo"); a API confere os códigos ao gravar.
--
-- Pode rodar mais de uma vez: só cria o índice que falta (índice já existente começando pela coluna não é recriado)
-- e só cancela parcela/décimo em aberto sem contrato.
--
-- Impacto no desktop: nenhum na lógica (índices); as parcelas/décimos órfãos deixam de aparecer em aberto.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

-- 1. locacao_parcelas: parcelas do contrato (cadastro, cálculo, exclusão, ordens de aluguel)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_parcelas' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_parcelas` ADD INDEX `IDX_LOCACAO_PARCELAS_LOCACAO` (`LIG_ID_LOCACAO`, `LIG_ID_IMOVEL`, `TIPO_IMOVEL`, `PARCELA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2. locacao_parcelas: parcelas de uma ordem de faturamento (estorno da ordem)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_parcelas' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_parcelas` ADD INDEX `IDX_LOCACAO_PARCELAS_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 3. mvto_locacoes: movimento do contrato (exclusão bloqueada por movimento definitivo, estorno da Res Sperata)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_locacoes' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_locacoes` ADD INDEX `IDX_MVTO_LOCACOES_LOCACAO` (`LIG_ID_LOCACAO`, `TIPO_LANCAMENTO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. mvto_locacoes: movimento de uma ordem de faturamento
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'mvto_locacoes' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`mvto_locacoes` ADD INDEX `IDX_MVTO_LOCACOES_ORDEM` (`LIG_ID_ORDEM`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 5. locacao_ct_receb: títulos a receber de um movimento (estorno)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_MVTO_LOCA' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_MVTO` (`LIG_ID_MVTO_LOCA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 6. locacao_ct_receb: títulos a receber do contrato (prévia: financeiro do contrato)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_ct_receb' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_ct_receb` ADD INDEX `IDX_LOCACAO_CT_RECEB_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 7. locacao_auditoria: histórico de observações do contrato
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_auditoria' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_auditoria` ADD INDEX `IDX_LOCACAO_AUDITORIA_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 8. locacao_decimo: 13º do contrato
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_decimo' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_decimo` ADD INDEX `IDX_LOCACAO_DECIMO_LOCACAO` (`LIG_ID_LOCACAO`, `PARCELA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 9. locacao_luvas: Res Sperata do contrato
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_luvas' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_luvas` ADD INDEX `IDX_LOCACAO_LUVAS_LOCACAO` (`LIG_ID_LOCACAO`, `PARCELA`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 10. locacao_extras: extras do contrato (exclusão bloqueada por extra faturado)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_extras' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_extras` ADD INDEX `IDX_LOCACAO_EXTRAS_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 11. locacao_faturloja: faturamento de loja do contrato
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_faturloja' AND COLUMN_NAME = 'LIG_ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_faturloja` ADD INDEX `IDX_LOCACAO_FATURLOJA_LOCACAO` (`LIG_ID_LOCACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 12. locacao_imoveis: imóvel em outra locação ativa (conferência ao gravar, ativar e na prévia do imóvel)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacao_imoveis' AND COLUMN_NAME = 'LIG_ID_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacao_imoveis` ADD INDEX `IDX_LOCACAO_IMOVEIS_IMOVEL` (`LIG_ID_IMOVEL`, `TIPO_IMOVEL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 13. locacoes: contratos do locatário (filtro da listagem, prévia do cliente)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacoes' AND COLUMN_NAME = 'LIG_ID_LOCATARIO' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacoes` ADD INDEX `IDX_LOCACOES_LOCATARIO` (`LIG_ID_LOCATARIO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 14. locacoes: visibilidade por empresa (filiais liberadas ao usuário)
SET @tem_indice = EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
    AND TABLE_NAME = 'locacoes' AND COLUMN_NAME = 'LIG_ID_FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql = IF(NOT @tem_indice,
    'ALTER TABLE `${DB_PREFIX}_principal`.`locacoes` ADD INDEX `IDX_LOCACOES_FILIAL` (`LIG_ID_FILIAL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 15. Parcelas e décimos em aberto sem contrato: passam a cancelados -----------------------------------

UPDATE `${DB_PREFIX}_principal`.locacao_parcelas P
  LEFT JOIN `${DB_PREFIX}_principal`.locacoes L ON L.ID_LOCACAO = P.LIG_ID_LOCACAO
   SET P.SITUACAO = 'C',
       P.OBSERVACAO = CONCAT(IFNULL(P.OBSERVACAO, ''), IF(IFNULL(P.OBSERVACAO, '') = '', '', ' '),
                             'Cancelada pela revisão do banco em 13/11/2026: contrato inexistente.')
 WHERE L.ID_LOCACAO IS NULL AND P.SITUACAO = 'A';

UPDATE `${DB_PREFIX}_principal`.locacao_decimo D
  LEFT JOIN `${DB_PREFIX}_principal`.locacoes L ON L.ID_LOCACAO = D.LIG_ID_LOCACAO
   SET D.SITUACAO = 'C'
 WHERE L.ID_LOCACAO IS NULL AND D.SITUACAO = 'A';

-- Conferência --------------------------------------------------------------------------------------------------

SELECT TABLE_NAME AS tabela, INDEX_NAME AS indice, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS colunas
  FROM information_schema.STATISTICS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
   AND TABLE_NAME IN ('locacao_parcelas', 'mvto_locacoes', 'locacao_ct_receb', 'locacao_auditoria', 'locacao_decimo', 'locacao_luvas', 'locacao_extras', 'locacao_faturloja', 'locacao_imoveis', 'locacoes')
 GROUP BY TABLE_NAME, INDEX_NAME;

-- Parcelas repetidas que parecem erro (mais de uma em aberto, ou mais de uma faturada): para análise da equipe
SELECT LIG_ID_LOCACAO AS contrato, LIG_ID_IMOVEL AS imovel, TIPO_IMOVEL AS tipo, PARCELA AS parcela,
       GROUP_CONCAT(SITUACAO ORDER BY SITUACAO) AS situacoes, GROUP_CONCAT(ID_CONTROLE) AS controles
  FROM `${DB_PREFIX}_principal`.locacao_parcelas
 GROUP BY LIG_ID_LOCACAO, LIG_ID_IMOVEL, TIPO_IMOVEL, PARCELA
HAVING SUM(SITUACAO = 'A') > 1 OR SUM(SITUACAO = 'F') > 1 OR (SUM(SITUACAO = 'A') > 0 AND SUM(SITUACAO = 'F') > 0);
