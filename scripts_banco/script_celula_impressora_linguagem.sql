-- ==============================================================================
-- Linguagem da etiqueta da célula de trabalho (padrão da impressora)
-- Tabela: ${DB_PREFIX}_producao.celulas_trab (nova coluna IMPRESSORA_LINGUAGEM)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo: a API monta os comandos da etiqueta em ZPL (Zebra), ESC/POS (Epson) ou PPLA (Argox). Até aqui quem imprimia
-- escolhia a linguagem a cada impressão (tela PPCP > Etiquetas e app). Passa a ser configuração da célula
-- (Células de trabalho > Impressora > Linguagem da etiqueta): a impressão usa a linguagem cadastrada e o usuário não escolhe.
-- Valores: ZPL (padrão), ESCPOS, PPLA. Linhas existentes ficam em ZPL (o comportamento anterior).
-- Pode rodar mais de uma vez: a coluna só é criada se ainda não existir.
--
-- Impacto no desktop: o INSERT/UPDATE do SAX (CadCelulaTrab.pas) não cita a coluna; ela tem DEFAULT 'ZPL', então a
-- versão antiga do desktop continua funcionando (só não consegue ver nem alterar a linguagem).
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_producao`;

SET @sql = IF(
    EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${DB_PREFIX}_producao' AND TABLE_NAME = 'celulas_trab' AND COLUMN_NAME = 'IMPRESSORA_LINGUAGEM'),
    'DO 0',
    'ALTER TABLE `${DB_PREFIX}_producao`.`celulas_trab` ADD COLUMN `IMPRESSORA_LINGUAGEM` VARCHAR(10) NOT NULL DEFAULT ''ZPL'' COMMENT ''Linguagem da etiqueta: ZPL, ESCPOS ou PPLA'' AFTER `IMPRESSORA_ENDERECO`');
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;
