-- ==============================================================================
-- PPCP no SAX Web: ferramenta OU conjunto na etapa do roteiro de produção
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O cadastro de roteiro do desktop (u_cadastroroteirooperacoes.pas) deixa escolher "Ferramenta" ou "Conjunto"
-- na etapa, mas grava o código dos dois no mesmo campo FERRAMENTA, sem marcar qual é; todas as leituras
-- (cadastro de produção, lote, consultas) tratam o código como ferramenta. Esta coluna guarda o tipo:
--   F = ferramenta (tabela ferramentas)   C = conjunto (tabela conjunto)
-- Etapas existentes ficam como F (o que o desktop já mostra). A OP copia o tipo para operacao_producao.
-- Impacto no SAX desktop: nenhum (as inserções do desktop listam as colunas e ficam com o padrão F).
-- Executar uma vez por cliente; rodar de novo dá erro de coluna duplicada (Duplicate column), que pode ser ignorado.
-- ==============================================================================

USE `${DB_PREFIX}_producao`;

ALTER TABLE `${DB_PREFIX}_producao`.`itemoperacao`
  ADD COLUMN `FERRAMENTA_TIPO` ENUM('F','C') NOT NULL DEFAULT 'F' COMMENT 'F = ferramenta; C = conjunto (código em FERRAMENTA)' AFTER `FERRAMENTA`;

ALTER TABLE `${DB_PREFIX}_producao`.`operacao_producao`
  ADD COLUMN `FERRAMENTA_TIPO` ENUM('F','C') NOT NULL DEFAULT 'F' COMMENT 'F = ferramenta; C = conjunto (código em FERRAMENTA)' AFTER `FERRAMENTA`;
