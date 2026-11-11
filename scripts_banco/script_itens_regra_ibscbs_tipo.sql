-- ==============================================================================
-- Regras de IBS/CBS: tipos "G" (grupo) e "N" (CEST) nos itens da regra
-- Tabela: ${DB_PREFIX}_principal.itens_regra_ibscbs (TIPO)
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- Motivo:
--   - A tela de regras de IBS/CBS do desktop (uFrmCadastroRegraIBSCBS.pas) grava no TIPO do item a subaplicação
--     do produto: P (produto), C (classificação fiscal), N (CEST) ou G (grupo). O ENUM da coluna não tem G nem N,
--     e o MySQL sem modo estrito guarda '' — as regras por grupo e por CEST ficam sem o tipo e não se distinguem.
--   - O cálculo de impostos do SAX Web filtra os itens pelo tipo (decisão 11 do levantamento fiscal).
-- Os itens já gravados com '' ficam como estão (decisão de 11/11/2026); só as gravações novas passam a guardar G/N.
-- Pode rodar mais de uma vez: o ENUM fica igual. Os valores novos entram no fim (os existentes mantêm a posição).
--
-- Impacto no desktop: nenhum na lógica; a tela passa a gravar G e N como já pretendia.
-- ==============================================================================

USE `${DB_PREFIX}_principal`;

ALTER TABLE `${DB_PREFIX}_principal`.`itens_regra_ibscbs`
    MODIFY `TIPO` ENUM('C','L','P','T','U','F','S','I','B','G','N') NOT NULL DEFAULT 'P';
