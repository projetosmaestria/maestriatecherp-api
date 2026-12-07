-- ==============================================================================
-- Integração SysNF (NFS-e, NFC-e e NF-e) no SAX Web (07/12/2026)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: manzano)
-- Serviço: services/fiscal/sysnf (guia do SysNF: https://sysnf.com.br/downloads/postman/SysNF-API.md)
--
--   1. empresas (principal)   colunas novas e opcionais com a configuração do SysNF da empresa (FILIAL), a mesma para os
--                             três documentos (o token do emitente é um só, do CNPJ da empresa):
--        SYSNF_URL              endereço do SysNF (ex.: https://sysnf.com.br). Vazio = a empresa NÃO emite pelo SysNF
--        SYSNF_TOKEN            token da aplicação (cabeçalho X-API-Key)
--        SYSNF_TOKEN_EMITENTE   token do emitente (cabeçalho X-Emitente-Token, prefixo et_)
--        SYSNF_TIPOS            documentos que a empresa pode emitir pelo SysNF, separados por vírgula (nfse,nfce,nfe).
--                               Vazio = nenhum
--   param_nfse, param_nfce e param_nfe ficam só com os dados do respectivo documento (nada do SysNF se repete nelas).
--
-- Impacto no SAX desktop: colunas opcionais (NULL) em tabela que ele já usa; o desktop as ignora. Nenhuma tabela nova,
-- nenhuma chave estrangeira, nenhum dado existente alterado. As colunas SYSNF_* que a param_nfse já tem (NFS-e do desktop)
-- continuam como estão até a etapa do desktop. O resultado das notas segue em cad_nf e a numeração em series.
-- Reexecutável (cada coluna é conferida antes de criar).
-- ==============================================================================

SET NAMES utf8;
USE `${DB_PREFIX}_principal`;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresas' AND COLUMN_NAME = 'SYSNF_URL') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresas` ADD COLUMN `SYSNF_URL` VARCHAR(255) NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresas' AND COLUMN_NAME = 'SYSNF_TOKEN') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresas` ADD COLUMN `SYSNF_TOKEN` VARCHAR(255) NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresas' AND COLUMN_NAME = 'SYSNF_TOKEN_EMITENTE') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresas` ADD COLUMN `SYSNF_TOKEN_EMITENTE` VARCHAR(255) NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal'
                 AND TABLE_NAME = 'empresas' AND COLUMN_NAME = 'SYSNF_TIPOS') = 0,
  'ALTER TABLE `${DB_PREFIX}_principal`.`empresas` ADD COLUMN `SYSNF_TIPOS` VARCHAR(30) NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- conferência: 4 linhas (SYSNF_TIPOS, SYSNF_TOKEN, SYSNF_TOKEN_EMITENTE, SYSNF_URL)
SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = '${DB_PREFIX}_principal' AND TABLE_NAME = 'empresas' AND COLUMN_NAME LIKE 'SYSNF%' ORDER BY COLUMN_NAME;
