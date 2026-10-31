-- ==============================================================================
-- Script de Criação das Tabelas e Modificações de Banco de Dados
-- Módulo: Parâmetros da Empresa, Cadastro de Caixa/Carrinho e Separação no Aplicativo
-- Banco Alvo: MySQL (${DB_PREFIX}_principal)
-- ==============================================================================

-- 1. Tabela de Parâmetros da Empresa (Parâmetros Sax Web e Aplicativo)
CREATE TABLE IF NOT EXISTS `empresa_parametros` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `empresa_id` INT NOT NULL,
  `separacao_cegas` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = Não exibe quantidade dos produtos (às cegas), N = Exibe quantidade',
  `permitir_encerrar_pendente` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = Permite encerrar separação com itens pendentes, N = Bloqueia encerramento faltando itens',
  `habilitar_separacao_caixa` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = Habilita separação vinculada a caixa/carrinho, N = Desabilitada',
  `nomenclatura_caixa` VARCHAR(50) NOT NULL DEFAULT 'Caixa' COMMENT 'Nomenclatura do recurso (ex: Caixa, Carrinho)',
  `data_cadastro` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `data_alteracao` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_empresa_parametros_empresa` (`empresa_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 2. Tabela de Cadastro de Caixa (Carrinho)
CREATE TABLE IF NOT EXISTS `caixa_carrinho` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `empresa_id` INT NOT NULL,
  `codigo` VARCHAR(100) NOT NULL COMMENT 'Código de barras / QR Code único da caixa ou carrinho',
  `nome` VARCHAR(150) NOT NULL COMMENT 'Nomenclatura / Nome de identificação (ex: Carrinho 01, Caixa A)',
  `situacao` ENUM('LIVRE', 'EM_USO', 'MANUTENCAO') NOT NULL DEFAULT 'LIVRE',
  `usuario_atual_id` INT NULL COMMENT 'ID do usuário atualmente vinculado (cad_vend)',
  `pedido_atual_id` INT NULL COMMENT 'ID do pedido atualmente em separação (cad_orca)',
  `data_vinculo` DATETIME NULL COMMENT 'Data e hora do vínculo do usuário com o caixa',
  `ativo` CHAR(1) NOT NULL DEFAULT 'S' COMMENT 'S = Ativo, N = Inativo',
  `data_cadastro` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `data_alteracao` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_caixa_carrinho_codigo` (`empresa_id`, `codigo`),
  KEY `idx_caixa_carrinho_empresa` (`empresa_id`),
  KEY `idx_caixa_carrinho_usuario` (`usuario_atual_id`),
  KEY `idx_caixa_carrinho_situacao` (`situacao`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 3. Tabela de Histórico de Uso do Caixa (Carrinho)
CREATE TABLE IF NOT EXISTS `caixa_carrinho_historico` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `caixa_id` INT NOT NULL,
  `empresa_id` INT NOT NULL,
  `usuario_id` INT NOT NULL COMMENT 'ID do usuário/vendedor (cad_vend)',
  `pedido_id` INT NOT NULL COMMENT 'ID do pedido/orçamento (cad_orca)',
  `data_inicio` DATETIME NOT NULL COMMENT 'Data e hora de início do uso do caixa/separação',
  `data_fim` DATETIME NULL COMMENT 'Data e hora de encerramento do uso do caixa',
  `status` VARCHAR(30) NOT NULL DEFAULT 'FINALIZADO' COMMENT 'INICIADO, FINALIZADO, CANCELADO',
  `observacao` TEXT NULL,
  `data_cadastro` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_caixa_hist_caixa` (`caixa_id`),
  KEY `idx_caixa_hist_usuario` (`usuario_id`),
  KEY `idx_caixa_hist_pedido` (`pedido_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

-- 4. Inserção de colunas na tabela movimento_pro_orca para controle da separação pelo aplicativo
-- (Compatível com MySQL 5.7+ e MariaDB)
SET @dbname = DATABASE();
SET @tablename = "movimento_pro_orca";

-- Adiciona CAIXA_ID se não existir
SET @columnname = "CAIXA_ID";
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      TABLE_SCHEMA = @dbname
      AND TABLE_NAME = @tablename
      AND COLUMN_NAME = @columnname
  ) > 0,
  "SELECT 1",
  CONCAT("ALTER TABLE ", @tablename, " ADD COLUMN ", @columnname, " INT NULL AFTER CONTATO_ID;")
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- Adiciona DATA_INICIO_SEPARACAO se não existir
SET @columnname = "DATA_INICIO_SEPARACAO";
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      TABLE_SCHEMA = @dbname
      AND TABLE_NAME = @tablename
      AND COLUMN_NAME = @columnname
  ) > 0,
  "SELECT 1",
  CONCAT("ALTER TABLE ", @tablename, " ADD COLUMN ", @columnname, " DATETIME NULL AFTER CAIXA_ID;")
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- Adiciona DATA_FIM_SEPARACAO se não existir
SET @columnname = "DATA_FIM_SEPARACAO";
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      TABLE_SCHEMA = @dbname
      AND TABLE_NAME = @tablename
      AND COLUMN_NAME = @columnname
  ) > 0,
  "SELECT 1",
  CONCAT("ALTER TABLE ", @tablename, " ADD COLUMN ", @columnname, " DATETIME NULL AFTER DATA_INICIO_SEPARACAO;")
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- Adiciona ORIGEM se não existir
SET @columnname = "ORIGEM";
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      TABLE_SCHEMA = @dbname
      AND TABLE_NAME = @tablename
      AND COLUMN_NAME = @columnname
  ) > 0,
  "SELECT 1",
  CONCAT("ALTER TABLE ", @tablename, " ADD COLUMN ", @columnname, " VARCHAR(20) DEFAULT 'SAXWEB' AFTER DATA_FIM_SEPARACAO;")
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- Adiciona SITUACAO se não existir (A = Aberto, AL = Alterado, L = Liberado)
SET @columnname = "SITUACAO";
SET @preparedStatement = (SELECT IF(
  (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
    WHERE
      TABLE_SCHEMA = @dbname
      AND TABLE_NAME = @tablename
      AND COLUMN_NAME = @columnname
  ) > 0,
  "SELECT 1",
  CONCAT("ALTER TABLE ", @tablename, " ADD COLUMN ", @columnname, " ENUM('A', 'AL', 'L') NOT NULL DEFAULT 'A' AFTER DATA_REGISTRO;")
));
PREPARE alterIfNotExists FROM @preparedStatement;
EXECUTE alterIfNotExists;
DEALLOCATE PREPARE alterIfNotExists;

-- 5. Parâmetros de Status do Aplicativo (Início, Fim e Grid de Exibição)
ALTER TABLE `empresa_parametros` 
  ADD COLUMN IF NOT EXISTS `status_iniciar_separacao` INT NULL AFTER `nomenclatura_caixa`,
  ADD COLUMN IF NOT EXISTS `status_finalizar_separacao` INT NULL AFTER `status_iniciar_separacao`;

CREATE TABLE IF NOT EXISTS `empresa_param_status_separacao` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `empresa_id` INT NOT NULL,
  `status_id` INT NOT NULL,
  `data_cadastro` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_empresa_status` (`empresa_id`, `status_id`),
  KEY `idx_empresa_id` (`empresa_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
