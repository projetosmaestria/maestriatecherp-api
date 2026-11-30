-- ==============================================================================
-- Financeiro > Cobrança registrada pelo SAX Web (motor único de cobrança; etapa 1: Sicoob pela API v3)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O título continua em ct_receb (desktop e SAX Web), que segue recebendo NUM_BLOQUETO, LINHA_DIGITAVEL,
-- BOLETO_API_ID, DATA_REGISTRO_BOLETO_API e BAIXADO_API para o desktop enxergar o boleto. A situação no banco fica
-- em tabelas próprias, ligadas pelos códigos, sem chave estrangeira para ct_receb (o desktop pode excluir o título
-- e o SAX Web precisa saber que o boleto ficou aberto no banco para baixá-lo lá).
--
--   _financeiro
--   1. tip_rece.COBRANCA_SAXWEB  S = o SAX Web é o dono da cobrança do tipo: gera o nosso número (PROX_NOSSO_NUM,
--                                com trava), registra, altera e baixa no banco e baixa o título pela liquidação.
--                                O desktop deixa de gerar boleto novo, remessa e registro por API nesses tipos
--                                (continua imprimindo a 2ª via). Padrão N: nada muda.
--   2. cobranca_convenio         um por tipo de recebimento: banco, canal, ambiente, dados do contrato, registro
--                                automático (padrão) ou manual, Pix no boleto (padrão ligado), credenciais e
--                                certificado A1 cifrados (AES-256-GCM, chave fora do banco), webhook e conferência
--   3. cobranca_titulo           cada boleto enviado ao banco: nosso número, situação (PENDENTE, REGISTRADO,
--                                REJEITADO, LIQUIDADO, BAIXADO), linha digitável, Pix, última mensagem do banco
--   4. cobranca_fila             comandos ao banco (REGISTRAR, ALTERAR, BAIXAR) com repetição em caso de falha
--   5. cobranca_evento           o que o banco informou (movimentações, webhook): chave única, para o mesmo
--                                pagamento nunca baixar duas vezes
--   _principal
--   6. permissões 113.03 Registrar no banco, 113.04 Alterar e prorrogar no banco, 113.05 Configurar o convênio
--      (a 113 "Bloquetos e arquivos de remessa para cobrança" já existe no desktop; mesmo grupo e
--      NUMERO_LINHA_ARQUIVO da 113.01). Também no PERMISSOES.xml do desktop.
--
-- "Quem gera o nosso número" continua em tip_rece.QUEM_NOSSONUM (B = banco, C = empresa/SAX Web) e a sequência em
-- tip_rece.PROX_NOSSO_NUM, os mesmos campos do desktop.
-- Impacto no SAX desktop: coluna nova com padrão N em tip_rece (nenhum efeito até ser marcada); as tabelas novas são
-- só do SAX Web. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @existe := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_financeiro' AND TABLE_NAME = 'tip_rece' AND COLUMN_NAME = 'COBRANCA_SAXWEB');
SET @sql := IF(@existe = 0, 'ALTER TABLE `tip_rece` ADD COLUMN `COBRANCA_SAXWEB` ENUM(''N'',''S'') NOT NULL DEFAULT ''N'' COMMENT ''S = cobrança registrada feita pelo SAX Web (o desktop não gera boleto novo, remessa nem registro por API deste tipo)''', 'SELECT ''tip_rece.COBRANCA_SAXWEB já existe'' AS aviso');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

CREATE TABLE IF NOT EXISTS `cobranca_convenio` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `TIPO_RECEBIMENTO_ID` INT(10) NOT NULL COMMENT 'tip_rece.CODIGO',
  `BANCO` CHAR(3) NOT NULL DEFAULT '756' COMMENT 'Perfil do banco (756 = Sicoob)',
  `CANAL` VARCHAR(10) NOT NULL DEFAULT 'API' COMMENT 'API, CNAB240 ou CNAB400',
  `AMBIENTE` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P = produção; T = testes (sandbox do banco)',
  `NUMERO_CLIENTE` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Código do beneficiário no banco (Sicoob: numeroCliente; no desktop, tip_rece.CEDENTE)',
  `MODALIDADE` SMALLINT(4) NOT NULL DEFAULT 1 COMMENT 'Modalidade/carteira no banco (Sicoob: 1 = simples com registro)',
  `CONTA_CORRENTE` VARCHAR(20) NOT NULL DEFAULT '' COMMENT 'Conta corrente do contrato (só dígitos, sem o DV quando o banco pedir)',
  `REGISTRO` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A = automático (todo título novo do tipo); M = manual (pelo usuário)',
  `REGISTRAR_A_PARTIR_DE` DATE DEFAULT NULL COMMENT 'Registro automático só de títulos lançados a partir desta data (os anteriores já foram registrados por remessa)',
  `PIX` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = boleto com Pix (híbrido)',
  `ENVIAR_PDF` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = pedir o PDF do banco no registro (senão o SAX Web desenha o boleto)',
  `CERTIFICADO_ORIGEM` CHAR(1) NOT NULL DEFAULT 'P' COMMENT 'P = certificado próprio do convênio; D = o da empresa enviado no Manifesto do destinatário',
  `CLIENT_ID_CIFRADO` TEXT COMMENT 'client_id do aplicativo no portal do banco (cifrado)',
  `CERTIFICADO_CIFRADO` MEDIUMTEXT COMMENT 'Certificado A1 (.pfx) cifrado',
  `CERTIFICADO_SENHA_CIFRADA` TEXT COMMENT 'Senha do .pfx cifrada',
  `CERTIFICADO_TITULAR` VARCHAR(150) NOT NULL DEFAULT '',
  `CERTIFICADO_DOCUMENTO` VARCHAR(14) NOT NULL DEFAULT '' COMMENT 'CNPJ/CPF lido do certificado',
  `CERTIFICADO_VALIDADE` DATETIME DEFAULT NULL,
  `WEBHOOK_CHAVE` VARCHAR(64) DEFAULT NULL COMMENT 'Chave secreta do endereço do webhook (identifica o convênio)',
  `WEBHOOK_ID` VARCHAR(40) NOT NULL DEFAULT '' COMMENT 'Identificação do webhook no banco',
  `WEBHOOK_SITUACAO` VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Última situação informada pelo banco',
  `CONFERIDO_ATE` DATE DEFAULT NULL COMMENT 'Movimentações do banco já lidas até esta data',
  `ULTIMA_CONFERENCIA` DATETIME DEFAULT NULL,
  `ULTIMO_TESTE` DATETIME DEFAULT NULL,
  `ULTIMA_MENSAGEM` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Resultado do último teste ou conferência',
  `ATIVO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = em uso (o tipo de recebimento passa a ter COBRANCA_SAXWEB = S)',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `CRIADO_POR` INT(10) NOT NULL DEFAULT 0,
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_POR` INT(10) NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_CONVENIO_TIPO` (`TIPO_RECEBIMENTO_ID`),
  UNIQUE KEY `UK_COBRANCA_CONVENIO_WEBHOOK` (`WEBHOOK_CHAVE`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: convênio de cobrança registrada do tipo de recebimento';

CREATE TABLE IF NOT EXISTS `cobranca_titulo` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` INT(11) NOT NULL COMMENT 'cobranca_convenio.ID',
  `CONTA_RECEBER_ID` INT(10) NOT NULL COMMENT 'ct_receb.CODIGO (sem chave estrangeira: o desktop pode excluir o título)',
  `NOSSO_NUMERO` BIGINT(20) DEFAULT NULL COMMENT 'Nosso número sem o dígito (como vai ao banco); nulo até o banco devolver, quando ele gera',
  `NOSSO_NUMERO_TEXTO` VARCHAR(25) NOT NULL DEFAULT '' COMMENT 'Como fica em ct_receb.NUM_BLOQUETO (ex.: 0063296-6)',
  `SEU_NUMERO` VARCHAR(18) NOT NULL DEFAULT '',
  `SITUACAO` VARCHAR(12) NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE, REGISTRADO, REJEITADO, LIQUIDADO, BAIXADO',
  `ORIGEM` CHAR(1) NOT NULL DEFAULT 'A' COMMENT 'A = registro automático; M = pedido pelo usuário',
  `VALOR` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `VENCIMENTO` DATE DEFAULT NULL,
  `LINHA_DIGITAVEL` VARCHAR(60) NOT NULL DEFAULT '',
  `CODIGO_BARRAS` VARCHAR(50) NOT NULL DEFAULT '',
  `PIX_COPIA_COLA` TEXT,
  `MENSAGEM` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Última mensagem do banco (rejeição, erro de comunicação)',
  `PAGAMENTO_AVISADO` DATETIME DEFAULT NULL COMMENT 'Pagamento avisado pelo webhook, aguardando a conferência das movimentações',
  `REGISTRADO_EM` DATETIME DEFAULT NULL,
  `LIQUIDADO_EM` DATETIME DEFAULT NULL,
  `BAIXADO_EM` DATETIME DEFAULT NULL,
  `DATA_PAGAMENTO` DATE DEFAULT NULL,
  `VALOR_PAGO` DECIMAL(15,2) DEFAULT NULL,
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `ATUALIZADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_TITULO_NOSSO_NUMERO` (`CONVENIO_ID`, `NOSSO_NUMERO`),
  KEY `IX_COBRANCA_TITULO_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IX_COBRANCA_TITULO_SITUACAO` (`CONVENIO_ID`, `SITUACAO`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: boleto de cobrança registrada no banco';

CREATE TABLE IF NOT EXISTS `cobranca_fila` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` INT(11) NOT NULL,
  `COBRANCA_TITULO_ID` INT(11) NOT NULL DEFAULT 0,
  `CONTA_RECEBER_ID` INT(10) NOT NULL DEFAULT 0,
  `OPERACAO` VARCHAR(20) NOT NULL COMMENT 'REGISTRAR, ALTERAR ou BAIXAR',
  `DADOS` TEXT COMMENT 'JSON com o que alterar (vencimento, valor, desconto...)',
  `SITUACAO` VARCHAR(12) NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE, PROCESSANDO, FEITO, ERRO (desistiu), CANCELADO',
  `TENTATIVAS` SMALLINT(4) NOT NULL DEFAULT 0,
  `PROXIMA_TENTATIVA` DATETIME DEFAULT NULL,
  `MENSAGEM` VARCHAR(500) NOT NULL DEFAULT '',
  `USUARIO_ID` INT(10) NOT NULL DEFAULT 0,
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `CONCLUIDO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  KEY `IX_COBRANCA_FILA_PENDENTE` (`SITUACAO`, `PROXIMA_TENTATIVA`),
  KEY `IX_COBRANCA_FILA_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IX_COBRANCA_FILA_TITULO` (`COBRANCA_TITULO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: comandos de cobrança a enviar ao banco';

CREATE TABLE IF NOT EXISTS `cobranca_evento` (
  `ID` INT(11) NOT NULL AUTO_INCREMENT,
  `CONVENIO_ID` INT(11) NOT NULL,
  `COBRANCA_TITULO_ID` INT(11) NOT NULL DEFAULT 0,
  `CONTA_RECEBER_ID` INT(10) NOT NULL DEFAULT 0,
  `CHAVE` VARCHAR(120) NOT NULL COMMENT 'Identifica o evento no banco: o mesmo aviso nunca é processado duas vezes',
  `ORIGEM` VARCHAR(12) NOT NULL COMMENT 'MOVIMENTACAO, WEBHOOK, RETORNO ou CONSULTA',
  `TIPO` VARCHAR(12) NOT NULL COMMENT 'ENTRADA, LIQUIDACAO, BAIXA, ALTERACAO, PROTESTO, AVISO',
  `NOSSO_NUMERO` BIGINT(20) DEFAULT NULL,
  `DATA_OCORRENCIA` DATE DEFAULT NULL,
  `DATA_CREDITO` DATE DEFAULT NULL,
  `VALOR_PAGO` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `VALOR_JUROS` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `VALOR_DESCONTO` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `VALOR_ABATIMENTO` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `VALOR_TARIFA` DECIMAL(15,2) NOT NULL DEFAULT 0,
  `CANAL` VARCHAR(40) NOT NULL DEFAULT '' COMMENT 'Onde foi pago (caixa, compensação, Pix...) ou motivo da baixa',
  `SITUACAO` VARCHAR(12) NOT NULL DEFAULT 'PENDENTE' COMMENT 'PENDENTE, PROCESSADO, IGNORADO, ERRO',
  `MENSAGEM` VARCHAR(500) NOT NULL DEFAULT '',
  `COD_BAIXA` INT(10) NOT NULL DEFAULT 0,
  `DADOS` MEDIUMTEXT COMMENT 'JSON recebido do banco',
  `CRIADO_EM` DATETIME DEFAULT NULL,
  `PROCESSADO_EM` DATETIME DEFAULT NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `UK_COBRANCA_EVENTO_CHAVE` (`CONVENIO_ID`, `CHAVE`),
  KEY `IX_COBRANCA_EVENTO_SITUACAO` (`SITUACAO`),
  KEY `IX_COBRANCA_EVENTO_RECEBER` (`CONTA_RECEBER_ID`),
  KEY `IX_COBRANCA_EVENTO_TITULO` (`COBRANCA_TITULO_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='SAX Web: ocorrências de cobrança informadas pelo banco';

-- ------------------------------------------------------------------------------
-- Permissões: funções novas na 113 (Bloquetos e arquivos de remessa para cobrança)
-- ------------------------------------------------------------------------------
USE `${DB_PREFIX}_principal`;

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '113', f.ITEM_NOME, 'Registrar no banco', '03', '113.03', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '113.01';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '113', f.ITEM_NOME, 'Alterar e prorrogar no banco', '04', '113.04', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '113.01';

INSERT IGNORE INTO `${DB_PREFIX}_principal`.`permissoes_funcoes` (PERMISSOES_ITEM_ID, ITEM_CODIGO, ITEM_NOME, ITEM, ITEM_NUMERO, ITEM_IDX, NUMERO_LINHA_ARQUIVO)
SELECT f.PERMISSOES_ITEM_ID, '113', f.ITEM_NOME, 'Configurar o convênio', '05', '113.05', f.NUMERO_LINHA_ARQUIVO
  FROM `${DB_PREFIX}_principal`.`permissoes_funcoes` f WHERE f.ITEM_IDX = '113.01';
