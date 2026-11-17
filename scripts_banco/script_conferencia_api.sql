-- ==============================================================================
-- Conferência do SAX Separação (Windows) pela API: o aplicativo deixa de acessar o MySQL
-- Bancos: ${DB_PREFIX}_principal e ${DB_PREFIX}_xlog
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Plano: sax-separacao/docs/planejamento_api.md (seções 3.2, 3.3 e 3.6); decisões aprovadas em 17/11/2026
-- (saxweb-ia/decisoes/vendas/separacao_conferencia.md). A API usa tudo isto no módulo /conferencia
-- (services/vendas/conferencia/).
--
--  1. principal.separacao_trava (nova): um operador por pedido sem GET_LOCK de conexão. Uma linha por pedido
--     (chave primária ORCAMENTO), com a chave secreta da sessão e a validade renovada pelo sinal do SAX Separação
--     (a cada 30 s; validade de 120 s). DADOS guarda a foto das quantidades na abertura (concorrência), o carrinho e
--     os movimentos do celular. O aplicativo de celular também consulta esta tabela antes de iniciar a separação.
--  2. xlog.separacao_sessao: ID_GRAVACAO e RESPOSTA (gravação idempotente: repetir o mesmo id_gravacao devolve o
--     resultado já gravado, sem gravar de novo).
--  3. xlog.separacao_ocorrencia: ID_LOCAL com chave única (SESSAO_ID, ID_LOCAL) — a fila de ocorrências do SAX
--     Separação reenvia sem duplicar.
--  4. xlog.conferencia_diferenca (nova): auditoria da conferência às cegas — cada diferença (pedido, item, produto,
--     esperado, lido, usuário, estação, data/hora) e se o conferente finalizou com ela (S) ou voltou a ler (N).
--  5. xlog.conferencia_autorizacao (nova): autorizações na hora (580.02 e 580.04) de uso único — quem autorizou,
--     para quem, em que pedido/sessão, quando foi criada e usada.
--  6. principal.empresa_parametros: conferencia_aceita_digitacao (S/N, padrão S: com N só o leitor; digitar exige
--     a 580.05) e conferencia_cega (S/N, padrão N).
--  7. Índices: cad_orca (FILIAL, SIT_SEPAR, SITUACAO) para a lista de pedidos a conferir; movimento_pro_orca
--     (CAIXA_ID) para a busca pelo carrinho.
--  8. Órfãos: movimento_pro_orca.PRO_ORCA_ID que aponta para item que não existe mais em pro_orca recebe NULL
--     (o registro não é excluído).
--  9. principal.item_cotacao_frete_pedido: CAIXA_PADRAO_ID (caixa padronizada escolhida para o volume; nulo = à mão).
--
-- A permissão 433.113 (Permitir informar volumes na cotação de frete) já entra em permissoes_funcoes pelo
-- script_permissoes_catalogo_desktop.sql e está no PERMISSOES.xml do desktop; a 580.05 pelo
-- script_separacao_assumir_digitar_permissoes.sql. Este script não mexe no catálogo de permissões.
--
-- Sem chave estrangeira (padrão do banco; a API confere os vínculos). Reexecutável.
-- Impacto no SAX desktop: nenhum na lógica (tabelas e colunas novas só do SAX Web e do SAX Separação). Os dois
-- índices novos podem levar alguns minutos em clientes grandes; no MySQL 5.6+ (InnoDB) são criados sem bloquear
-- leituras e gravações, mas prefira um horário de pouco movimento.
-- Rodar depois do script_separacao_ocorrencias.sql (cria separacao_sessao e separacao_ocorrencia) e do
-- script_separacao_caixa_parametros.sql (cria empresa_parametros).
-- ==============================================================================

SET NAMES utf8mb4;

-- 1. Trava da conferência ------------------------------------------------------

USE `${DB_PREFIX}_principal`;

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`separacao_trava` (
  `ORCAMENTO` int(10) NOT NULL COMMENT 'Pedido (cad_orca.CODIGO): uma trava por pedido',
  `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0' COMMENT 'xlog.separacao_sessao.ID',
  `CHAVE` char(36) NOT NULL COMMENT 'Segredo da sessão (só a estação dona conhece)',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Empresa do pedido (cad_orca.FILIAL)',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente (publico.cad_vend.CODIGO)',
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `ESTACAO` varchar(60) NOT NULL DEFAULT '' COMMENT 'Nome do computador',
  `INICIO` datetime NOT NULL,
  `ULTIMO_SINAL` datetime NOT NULL,
  `VALIDADE` datetime NOT NULL COMMENT 'Vencida (< NOW()) pode ser tomada por outra estação',
  `DADOS` mediumtext COMMENT 'JSON: foto dos itens na abertura, carrinho, setor, às cegas, contadores',
  PRIMARY KEY (`ORCAMENTO`),
  UNIQUE KEY `UNQ_SEPARACAO_TRAVA_SESSAO` (`SESSAO_ID`),
  KEY `IDX_SEPARACAO_TRAVA_VALIDADE` (`VALIDADE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Trava da conferência do SAX Separação pela API (um operador por pedido)';

-- 6. Parâmetros da empresa ------------------------------------------------------

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'conferencia_aceita_digitacao'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `conferencia_aceita_digitacao` char(1) NOT NULL DEFAULT ''S'' COMMENT ''Conferência (SAX Separação): aceitar código digitado; N = só o leitor (digitar exige 580.05)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'conferencia_cega'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`empresa_parametros` ADD COLUMN `conferencia_cega` char(1) NOT NULL DEFAULT ''N'' COMMENT ''Conferência às cegas no SAX Separação (não mostra as quantidades lidas)''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 7. Índices --------------------------------------------------------------------

SET @sql = IF(
    NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'cad_orca' AND INDEX_NAME = 'IDX_CAD_ORCA_SEPARACAO'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`cad_orca` ADD INDEX `IDX_CAD_ORCA_SEPARACAO` (`FILIAL`, `SIT_SEPAR`, `SITUACAO`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movimento_pro_orca')
    AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movimento_pro_orca' AND INDEX_NAME = 'IDX_MOVIMENTO_PRO_ORCA_CAIXA'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`movimento_pro_orca` ADD INDEX `IDX_MOVIMENTO_PRO_ORCA_CAIXA` (`CAIXA_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 9. Caixa padronizada de cada volume (cadastro Caixas padronizadas, script_caixa_padrao.sql): nulo = medidas à mão.
--    O cadastro de caixas bloqueia a exclusão de caixa usada em qualquer tabela do principal com CAIXA_PADRAO_ID.

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'item_cotacao_frete_pedido')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'item_cotacao_frete_pedido' AND COLUMN_NAME = 'CAIXA_PADRAO_ID'),
    'ALTER TABLE `${DB_PREFIX}_principal`.`item_cotacao_frete_pedido` ADD COLUMN `CAIXA_PADRAO_ID` int(11) DEFAULT NULL COMMENT ''Caixa padronizada do volume (caixa_padrao.id); NULL = medidas informadas à mão'', ADD INDEX `IDX_ITEM_COTACAO_FRETE_CAIXA` (`CAIXA_PADRAO_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 8. Órfãos: item do pedido que não existe mais vira NULL (o movimento fica) -------

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'movimento_pro_orca'),
    'UPDATE `${DB_PREFIX}_principal`.`movimento_pro_orca` SET `PRO_ORCA_ID` = NULL WHERE `PRO_ORCA_ID` > 0 AND NOT EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`pro_orca` x WHERE x.`CODIGO` = `movimento_pro_orca`.`PRO_ORCA_ID`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 2 e 3. Sessão e ocorrências ---------------------------------------------------

USE `${DB_PREFIX}_xlog`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_sessao')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_sessao' AND COLUMN_NAME = 'ID_GRAVACAO'),
    'ALTER TABLE `${DB_PREFIX}_xlog`.`separacao_sessao` ADD COLUMN `ID_GRAVACAO` varchar(64) DEFAULT NULL COMMENT ''Identificador da gravação (UUID do SAX Separação): repetir não grava de novo'', ADD COLUMN `RESPOSTA` text COMMENT ''Resultado da gravação (JSON), devolvido na repetição''',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_ocorrencia')
    AND NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_xlog' AND TABLE_NAME = 'separacao_ocorrencia' AND COLUMN_NAME = 'ID_LOCAL'),
    'ALTER TABLE `${DB_PREFIX}_xlog`.`separacao_ocorrencia` ADD COLUMN `ID_LOCAL` varchar(40) DEFAULT NULL COMMENT ''Identificador da ocorrência na fila do SAX Separação (reenvio sem duplicar)'' AFTER `SESSAO_ID`, ADD UNIQUE KEY `UNQ_SEPARACAO_OCORRENCIA_LOCAL` (`SESSAO_ID`, `ID_LOCAL`)',
    'DO 0');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- 4. Auditoria da conferência às cegas ------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`conferencia_diferenca` (
  `ID` bigint(20) NOT NULL AUTO_INCREMENT,
  `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0' COMMENT 'separacao_sessao.ID',
  `DATA_HORA` datetime NOT NULL,
  `ORCAMENTO` int(10) NOT NULL COMMENT 'Pedido (principal.cad_orca.CODIGO)',
  `EMPRESA_ID` int(10) NOT NULL DEFAULT '0',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente (publico.cad_vend.CODIGO)',
  `APELIDO` varchar(20) NOT NULL DEFAULT '',
  `ESTACAO` varchar(60) NOT NULL DEFAULT '',
  `SEQUENCIA` int(10) NOT NULL DEFAULT '0' COMMENT 'Item do pedido (pro_orca.SEQUENCIA)',
  `PRODUTO` int(10) NOT NULL DEFAULT '0' COMMENT 'publico.cad_prod.CODIGO',
  `QTDE_ESPERADA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Vendido menos o já movimentado',
  `QTDE_LIDA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Contado pelo conferente',
  `DIFERENCA` decimal(16,7) NOT NULL DEFAULT '0.0000000' COMMENT 'Lido menos esperado (negativo = faltou)',
  `FINALIZOU` char(1) NOT NULL DEFAULT 'S' COMMENT 'S = gravou com a diferença; N = voltou a ler',
  PRIMARY KEY (`ID`),
  KEY `IDX_CONFERENCIA_DIFERENCA_DATA` (`DATA_HORA`),
  KEY `IDX_CONFERENCIA_DIFERENCA_PEDIDO` (`ORCAMENTO`),
  KEY `IDX_CONFERENCIA_DIFERENCA_USUARIO` (`USUARIO_ID`, `DATA_HORA`),
  KEY `IDX_CONFERENCIA_DIFERENCA_EMPRESA` (`EMPRESA_ID`, `DATA_HORA`),
  KEY `IDX_CONFERENCIA_DIFERENCA_SESSAO` (`SESSAO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Diferenças da conferência às cegas (SAX Separação)';

-- 5. Autorizações na hora --------------------------------------------------------

CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_xlog`.`conferencia_autorizacao` (
  `JTI` char(36) NOT NULL COMMENT 'Identificador do token de autorização (uso único)',
  `PERMISSAO` varchar(10) NOT NULL COMMENT '580.02 ou 580.04',
  `AUTORIZADOR_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Quem autorizou (publico.cad_vend.CODIGO)',
  `AUTORIZADOR` varchar(20) NOT NULL DEFAULT '',
  `USUARIO_ID` int(10) NOT NULL DEFAULT '0' COMMENT 'Conferente que pediu',
  `ORCAMENTO` int(10) NOT NULL DEFAULT '0',
  `SESSAO_ID` bigint(20) NOT NULL DEFAULT '0',
  `ESTACAO` varchar(60) NOT NULL DEFAULT '',
  `CRIADA` datetime NOT NULL,
  `USADA` datetime DEFAULT NULL COMMENT 'NULL = ainda não usada',
  PRIMARY KEY (`JTI`),
  KEY `IDX_CONFERENCIA_AUTORIZACAO_CRIADA` (`CRIADA`),
  KEY `IDX_CONFERENCIA_AUTORIZACAO_PEDIDO` (`ORCAMENTO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Autorizações na hora da conferência (SAX Separação)';
