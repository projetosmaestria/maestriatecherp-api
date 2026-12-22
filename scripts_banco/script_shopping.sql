-- ==============================================================================
-- Shopping (etapa 2): histórico dos boxes e índices das tabelas de locação, extras e faturamento
-- Desktop: Forms And Units/SHOPPING (FuncoesShopping.pas e cadastros)
-- Tabelas: box_historico, shp_box_ct_receb, shp_extras, shp_fatur_box, shp_fatur_ordem, shp_locacoes, shp_locacoes_box,
--          shp_previa_fatur, shp_previa_finalizado e shp_previa_mvto_servicos (${DB_PREFIX}_principal)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- NENHUM REGISTRO é alterado ou apagado:
--   * box_historico: criada só se não existir, igual à dos clientes que já a têm (o TIPO_MVTO de uma letra é o que o
--     desktop grava);
--   * índices não únicos: cada um só é criado se a coluna ainda não for a primeira de outro índice.
-- Repetidos em shp_box_ct_receb (mesmo box e título) e códigos de box ou nota excluídos continuam como estão, por
-- decisão de 22/12/2026: a API conta cada título uma vez e as telas mostram "box excluído". Por isso não há chave
-- única nem chave estrangeira aqui.
-- Reexecutável. Impacto no desktop: nenhum. O ALTER copia a tabela no MySQL 5.6: em bases com muitas ordens de
-- faturamento, aplicar fora do horário de uso.
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

-- 1. box_historico --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`box_historico` (
  `ID` int(10) NOT NULL AUTO_INCREMENT,
  `ID_BOX` int(10) NOT NULL DEFAULT '0',
  `ID_SUBBOX` int(10) DEFAULT NULL,
  `TIPO_IMOVEL` enum('B','S') DEFAULT 'B',
  `TIPO_MVTO` enum('B','C','E','F','L','O') NOT NULL DEFAULT 'O' COMMENT 'B=Boleto, C=Cadastro, E=Extras, F=Faturamento, L=Locacao, O=Outros',
  `HISTORICO` varchar(2000) DEFAULT '',
  `DATA_MVTO` date NOT NULL DEFAULT '0000-00-00',
  `HORA_MVTO` time DEFAULT NULL,
  `ID_USUARIO` int(10) DEFAULT NULL,
  PRIMARY KEY (`ID`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=COMPACT COMMENT='Historicos de movimentacao do Box/Sub-box';

-- 2. Índices --------------------------------------------------------------------

-- shp_box_ct_receb.ID_CODIGO_IMOVEL: títulos de um box
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_box_ct_receb' AND COLUMN_NAME = 'ID_CODIGO_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_box_ct_receb` ADD INDEX `IDX_SHP_BOX_CTREC_IMOVEL` (`ID_CODIGO_IMOVEL`)',
  'SELECT ''shp_box_ct_receb já tem índice em ID_CODIGO_IMOVEL'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_box_ct_receb.ID_CT_RECEB: boxes de um título
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_box_ct_receb' AND COLUMN_NAME = 'ID_CT_RECEB' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_box_ct_receb` ADD INDEX `IDX_SHP_BOX_CTREC_TITULO` (`ID_CT_RECEB`)',
  'SELECT ''shp_box_ct_receb já tem índice em ID_CT_RECEB'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_box_ct_receb.LIG_ID_ORDEM: títulos de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_box_ct_receb' AND COLUMN_NAME = 'LIG_ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_box_ct_receb` ADD INDEX `IDX_SHP_BOX_CTREC_ORDEM` (`LIG_ID_ORDEM`)',
  'SELECT ''shp_box_ct_receb já tem índice em LIG_ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_extras.LIG_ID_IMOVEL: extras de um box no vencimento
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_extras' AND COLUMN_NAME = 'LIG_ID_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_extras` ADD INDEX `IDX_SHP_EXTRAS_IMOVEL` (`LIG_ID_IMOVEL`, `VENCIMENTO`)',
  'SELECT ''shp_extras já tem índice em LIG_ID_IMOVEL'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_extras.VENCIMENTO: extras do período
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_extras' AND COLUMN_NAME = 'VENCIMENTO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_extras` ADD INDEX `IDX_SHP_EXTRAS_VENCIMENTO` (`VENCIMENTO`)',
  'SELECT ''shp_extras já tem índice em VENCIMENTO'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_extras.ID_FATUR: extras de uma nota
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_extras' AND COLUMN_NAME = 'ID_FATUR' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_extras` ADD INDEX `IDX_SHP_EXTRAS_FATUR` (`ID_FATUR`)',
  'SELECT ''shp_extras já tem índice em ID_FATUR'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_extras.ID_ORDEMFATUR: extras de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_extras' AND COLUMN_NAME = 'ID_ORDEMFATUR' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_extras` ADD INDEX `IDX_SHP_EXTRAS_ORDEM` (`ID_ORDEMFATUR`)',
  'SELECT ''shp_extras já tem índice em ID_ORDEMFATUR'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_extras.ID_LOTE: extras lançados juntos
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_extras' AND COLUMN_NAME = 'ID_LOTE' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_extras` ADD INDEX `IDX_SHP_EXTRAS_LOTE` (`ID_LOTE`)',
  'SELECT ''shp_extras já tem índice em ID_LOTE'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_fatur_box.ID_FATUR: boxes de uma nota
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_fatur_box' AND COLUMN_NAME = 'ID_FATUR' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_fatur_box` ADD INDEX `IDX_SHP_FATUR_BOX_FATUR` (`ID_FATUR`)',
  'SELECT ''shp_fatur_box já tem índice em ID_FATUR'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_fatur_box.ID_CODIGO_IMOVEL: notas de um box
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_fatur_box' AND COLUMN_NAME = 'ID_CODIGO_IMOVEL' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_fatur_box` ADD INDEX `IDX_SHP_FATUR_BOX_IMOVEL` (`ID_CODIGO_IMOVEL`)',
  'SELECT ''shp_fatur_box já tem índice em ID_CODIGO_IMOVEL'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_fatur_box.ID_CT_RECEB: nota de um título
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_fatur_box' AND COLUMN_NAME = 'ID_CT_RECEB' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_fatur_box` ADD INDEX `IDX_SHP_FATUR_BOX_TITULO` (`ID_CT_RECEB`)',
  'SELECT ''shp_fatur_box já tem índice em ID_CT_RECEB'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_fatur_ordem.ID_ORDEM: notas de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_fatur_ordem' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_fatur_ordem` ADD INDEX `IDX_SHP_FATUR_ORDEM_ORDEM` (`ID_ORDEM`)',
  'SELECT ''shp_fatur_ordem já tem índice em ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_fatur_ordem.ID_FATUR: ordem de uma nota
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_fatur_ordem' AND COLUMN_NAME = 'ID_FATUR' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_fatur_ordem` ADD INDEX `IDX_SHP_FATUR_ORDEM_FATUR` (`ID_FATUR`)',
  'SELECT ''shp_fatur_ordem já tem índice em ID_FATUR'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_fatur_ordem.ID_LOCACAO: notas de uma locação
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_fatur_ordem' AND COLUMN_NAME = 'ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_fatur_ordem` ADD INDEX `IDX_SHP_FATUR_ORDEM_LOCACAO` (`ID_LOCACAO`)',
  'SELECT ''shp_fatur_ordem já tem índice em ID_LOCACAO'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_locacoes.ID_LOCATARIO: locações de um cliente
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_locacoes' AND COLUMN_NAME = 'ID_LOCATARIO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_locacoes` ADD INDEX `IDX_SHP_LOCACOES_LOCATARIO` (`ID_LOCATARIO`)',
  'SELECT ''shp_locacoes já tem índice em ID_LOCATARIO'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_locacoes.ID_FILIAL: locações ativas de uma empresa
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_locacoes' AND COLUMN_NAME = 'ID_FILIAL' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_locacoes` ADD INDEX `IDX_SHP_LOCACOES_FILIAL_ATIVO` (`ID_FILIAL`, `ATIVO`)',
  'SELECT ''shp_locacoes já tem índice em ID_FILIAL'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_locacoes_box.ID_LOCACAO: boxes de uma locação
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_locacoes_box' AND COLUMN_NAME = 'ID_LOCACAO' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_locacoes_box` ADD INDEX `IDX_SHP_LOC_BOX_LOCACAO` (`ID_LOCACAO`)',
  'SELECT ''shp_locacoes_box já tem índice em ID_LOCACAO'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_locacoes_box.ID_BOX: locações de um box
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_locacoes_box' AND COLUMN_NAME = 'ID_BOX' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_locacoes_box` ADD INDEX `IDX_SHP_LOC_BOX_BOX` (`ID_BOX`)',
  'SELECT ''shp_locacoes_box já tem índice em ID_BOX'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_previa_fatur.ID_ORDEM: prévia de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_previa_fatur' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_previa_fatur` ADD INDEX `IDX_SHP_PREVIA_FATUR_ORDEM` (`ID_ORDEM`)',
  'SELECT ''shp_previa_fatur já tem índice em ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_previa_finalizado.ID_ORDEM: prévia agrupada de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_previa_finalizado' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_previa_finalizado` ADD INDEX `IDX_SHP_PREVIA_FINAL_ORDEM` (`ID_ORDEM`)',
  'SELECT ''shp_previa_finalizado já tem índice em ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_previa_mvto_servicos.ID_ORDEM: serviços da prévia de uma ordem
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_previa_mvto_servicos' AND COLUMN_NAME = 'ID_ORDEM' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_previa_mvto_servicos` ADD INDEX `IDX_SHP_PREVIA_SERV_ORDEM` (`ID_ORDEM`)',
  'SELECT ''shp_previa_mvto_servicos já tem índice em ID_ORDEM'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- shp_previa_mvto_servicos.ID_FATUR: serviços de uma nota
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'shp_previa_mvto_servicos' AND COLUMN_NAME = 'ID_FATUR' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`shp_previa_mvto_servicos` ADD INDEX `IDX_SHP_PREVIA_SERV_FATUR` (`ID_FATUR`)',
  'SELECT ''shp_previa_mvto_servicos já tem índice em ID_FATUR'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- box_historico.ID_BOX: histórico de um box
SET @existe := (SELECT COUNT(*) FROM information_schema.STATISTICS
                 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'box_historico' AND COLUMN_NAME = 'ID_BOX' AND SEQ_IN_INDEX = 1);
SET @sql := IF(@existe = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`box_historico` ADD INDEX `IDX_BOX_HISTORICO_BOX` (`ID_BOX`, `DATA_MVTO`)',
  'SELECT ''box_historico já tem índice em ID_BOX'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
