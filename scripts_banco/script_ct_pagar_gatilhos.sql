-- ==============================================================================
-- Gatilhos de ct_pagar (contas a pagar): aprovação por alçadas + pagamento por remessa
-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)
--
-- O MySQL 5.6 aceita um só gatilho por momento/evento na tabela: por isso as regras do SAX Web em ct_pagar ficam
-- todas aqui, num lugar só (antes estavam na seção 11 do script_alcadas_pagar.sql).
--
--   alcada_ct_pagar_bi / _ai   título novo de empresa com a alçada ativa entra no motor sem liberação
--   alcada_ct_pagar_bu         alçada (provisão que vira título, agrupamento, reabertura, trava da liberação e da
--                              baixa) + pagamento por remessa (título enviado ou agendado no banco só é baixado pelo
--                              retorno; alterado depois do envio é marcado para cancelamento no banco)
--   pagamento_ct_pagar_bd      título enviado ou agendado no banco não pode ser excluído
--
-- Impacto no SAX desktop: nas empresas com a alçada ativa, como antes (baixa e liberação recusadas antes da
-- autorização). Em qualquer empresa, título enviado ao banco pela remessa de pagamento não pode ser baixado nem
-- excluído pelo desktop (mensagem "Título enviado ao banco para pagamento..."); os demais títulos não mudam.
-- Rodar depois do script_alcadas_pagar.sql e do script_pagamento_remessa.sql (usa as tabelas dos dois). Para se
-- ct_pagar já tiver gatilho de outra origem nos mesmos momentos. Reexecutável.
-- ==============================================================================

SET NAMES utf8;

USE `${DB_PREFIX}_financeiro`;

SET @outro := (SELECT GROUP_CONCAT(TRIGGER_NAME) FROM information_schema.TRIGGERS
                WHERE EVENT_OBJECT_SCHEMA = '${DB_PREFIX}_financeiro' AND EVENT_OBJECT_TABLE = 'ct_pagar'
                  AND CONCAT(ACTION_TIMING, ' ', EVENT_MANIPULATION) IN ('BEFORE INSERT', 'AFTER INSERT', 'BEFORE UPDATE', 'BEFORE DELETE')
                  AND TRIGGER_NAME NOT IN ('alcada_ct_pagar_bi', 'alcada_ct_pagar_ai', 'alcada_ct_pagar_bu', 'pagamento_ct_pagar_bd'));
SET @sql := IF(@outro IS NULL, 'SELECT ''ct_pagar sem gatilhos de outra origem'' AS aviso',
  CONCAT('SIGNAL SQLSTATE ''45000'' SET MESSAGE_TEXT = ''ct_pagar já tem gatilho de outra origem: ', @outro, ''''));
PREPARE comando FROM @sql; EXECUTE comando; DEALLOCATE PREPARE comando;

-- Confere as tabelas usadas pelos gatilhos (sem elas toda gravação em ct_pagar falharia): se faltar alguma, o
-- comando abaixo para com "Table ... doesn't exist" — rode antes o script_alcadas_pagar.sql e o script_pagamento_remessa.sql
SELECT (SELECT COUNT(*) FROM `aprovacao_titulo` WHERE 1 = 0) + (SELECT COUNT(*) FROM `pagamento_titulo` WHERE 1 = 0) AS tabelas_conferidas;

DROP TRIGGER IF EXISTS `alcada_ct_pagar_bi`;
DROP TRIGGER IF EXISTS `alcada_ct_pagar_ai`;
DROP TRIGGER IF EXISTS `alcada_ct_pagar_bu`;
DROP TRIGGER IF EXISTS `pagamento_ct_pagar_bd`;

DELIMITER $$

-- Título novo em aberto (sem provisão, sem agrupamento) de empresa com a alçada ativa, a partir da data de corte:
-- nasce sem liberação (BEFORE) e entra no motor para montar a cadeia (AFTER, quando o código já existe).
-- Título que já nasce pago (conciliação, conciliadora) fica fora da alçada. Com @alcada_motor = 1 quem grava decide.
CREATE TRIGGER `alcada_ct_pagar_bi` BEFORE INSERT ON `ct_pagar` FOR EACH ROW
BEGIN
  IF IFNULL(@alcada_motor, 0) = 0 AND NEW.VALOR_PAGO = 0 AND NEW.PROVISAO <> 'S' AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    SET NEW.LIBERADO_PAGAMENTO = 'N';
  END IF;
END$$

CREATE TRIGGER `alcada_ct_pagar_ai` AFTER INSERT ON `ct_pagar` FOR EACH ROW
BEGIN
  -- Com @alcada_motor = 1 (ex.: restante da baixa parcial de título autorizado) quem grava decide a aprovação
  IF IFNULL(@alcada_motor, 0) = 0 AND NEW.VALOR_PAGO = 0 AND NEW.PROVISAO <> 'S' AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    INSERT IGNORE INTO `aprovacao_titulo` (`PAGAR_ID`, `FILIAL`, `SITUACAO`, `REABRIR`, `VALOR`, `FORNECEDOR`, `CRIADO_EM`, `ATUALIZADO_EM`)
    VALUES (NEW.CODIGO, NEW.FILIAL, 'A', 'S', NEW.VALOR, NEW.FORNECEDOR, NOW(), NOW());
  END IF;
END$$

-- Título na aprovação: (1) provisão que vira título entra no motor; (2) agrupado sai da fila e volta se o
-- agrupamento for desfeito; (3) valor, fornecedor, plano, centro de custo, projeto ou empresa alterados reabrem a
-- aprovação; (4) a liberação só é gravada pelo motor; (5) a baixa só depois de autorizado (AP).
-- A conexão do motor (SAX Web) marca @alcada_motor = 1 e grava a liberação; as conferências 3 a 5 não valem para ela.
CREATE TRIGGER `alcada_ct_pagar_bu` BEFORE UPDATE ON `ct_pagar` FOR EACH ROW
BEGIN
  DECLARE v_sit VARCHAR(2);
  DECLARE v_motor INT DEFAULT IFNULL(@alcada_motor, 0);
  DECLARE v_pg CHAR(2);
  SET v_sit = (SELECT `SITUACAO` FROM `aprovacao_titulo` WHERE `PAGAR_ID` = OLD.CODIGO);

  IF v_sit IS NULL AND OLD.PROVISAO = 'S' AND NEW.PROVISAO <> 'S' AND NEW.VALOR_PAGO = 0 AND NEW.AGRUP_DESTINO = 0
     AND EXISTS (SELECT 1 FROM `${DB_PREFIX}_principal`.`empresa_parametros` e
                  WHERE e.empresa_id = NEW.FILIAL AND e.alcada_ativa = 'S'
                    AND CURDATE() >= IFNULL(e.alcada_data_corte, CURDATE())) THEN
    INSERT IGNORE INTO `aprovacao_titulo` (`PAGAR_ID`, `FILIAL`, `SITUACAO`, `REABRIR`, `VALOR`, `FORNECEDOR`, `CRIADO_EM`, `ATUALIZADO_EM`)
    VALUES (OLD.CODIGO, NEW.FILIAL, 'A', 'S', NEW.VALOR, NEW.FORNECEDOR, NOW(), NOW());
    SET NEW.LIBERADO_PAGAMENTO = 'N';
    SET v_sit = 'A';
  END IF;

  IF v_sit IS NOT NULL THEN
    IF NEW.AGRUP_DESTINO <> 0 AND OLD.AGRUP_DESTINO = 0 THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'X', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET v_sit = 'X';
    ELSEIF NEW.AGRUP_DESTINO = 0 AND OLD.AGRUP_DESTINO <> 0 AND v_sit = 'X' THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'A', `REABRIR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET NEW.LIBERADO_PAGAMENTO = 'N';
      SET v_sit = 'A';
    END IF;
  END IF;

  IF v_sit IS NOT NULL AND v_sit <> 'X' AND v_motor = 0 THEN
    IF OLD.VALOR_PAGO = 0 AND NEW.VALOR_PAGO = 0
       AND (NEW.VALOR <> OLD.VALOR OR NEW.FORNECEDOR <> OLD.FORNECEDOR OR NEW.CENTRO_CUSTO <> OLD.CENTRO_CUSTO
            OR NEW.DEPART <> OLD.DEPART OR IFNULL(NEW.ID_PROJETO, 0) <> IFNULL(OLD.ID_PROJETO, 0) OR NEW.FILIAL <> OLD.FILIAL) THEN
      UPDATE `aprovacao_titulo` SET `SITUACAO` = 'A', `REABRIR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
      SET NEW.LIBERADO_PAGAMENTO = 'N';
      SET v_sit = 'A';
    END IF;
    IF NEW.LIBERADO_PAGAMENTO = 'S' AND OLD.LIBERADO_PAGAMENTO <> 'S' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título com aprovação por alçada: a liberação é feita pela cadeia de aprovação.';
    END IF;
    IF v_sit <> 'AP' AND (NEW.VALOR_PAGO > OLD.VALOR_PAGO OR (NEW.COD_CAIXA <> OLD.COD_CAIXA AND NEW.COD_CAIXA <> 0)) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título aguardando aprovação por alçada: a baixa só é permitida depois da cadeia concluída.';
    END IF;
  END IF;

  -- Pagamento por remessa: título enviado ao banco (RE) ou agendado (AG) só é baixado pelo retorno do banco
  -- (@pagamento_retorno = 1); alterado depois do envio (valor, fornecedor, vencimento, agrupamento ou liberação
  -- desfeita) é marcado para a remessa de cancelamento.
  SET v_pg = (SELECT `SITUACAO` FROM `pagamento_titulo` WHERE `PAGAR_ID` = OLD.CODIGO);
  IF v_pg IN ('RE', 'AG') AND IFNULL(@pagamento_retorno, 0) = 0 THEN
    IF NEW.VALOR_PAGO > OLD.VALOR_PAGO OR (NEW.COD_CAIXA <> OLD.COD_CAIXA AND NEW.COD_CAIXA <> 0) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título enviado ao banco para pagamento: a baixa vem do retorno do banco. Para pagar de outro jeito, cancele o envio em Financeiro > Pagamentos por remessa.';
    END IF;
    IF NEW.VALOR <> OLD.VALOR OR NEW.FORNECEDOR <> OLD.FORNECEDOR OR NEW.VENCIMENTO <> OLD.VENCIMENTO
       OR NEW.AGRUP_DESTINO <> OLD.AGRUP_DESTINO OR (NEW.LIBERADO_PAGAMENTO = 'N' AND OLD.LIBERADO_PAGAMENTO = 'S') THEN
      UPDATE `pagamento_titulo` SET `CANCELAR` = 'S', `ATUALIZADO_EM` = NOW() WHERE `PAGAR_ID` = OLD.CODIGO;
    END IF;
  END IF;
END$$

CREATE TRIGGER `pagamento_ct_pagar_bd` BEFORE DELETE ON `ct_pagar` FOR EACH ROW
BEGIN
  IF (SELECT `SITUACAO` FROM `pagamento_titulo` WHERE `PAGAR_ID` = OLD.CODIGO) IN ('RE', 'AG') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Título enviado ao banco para pagamento: cancele o envio em Financeiro > Pagamentos por remessa antes de excluir.';
  END IF;
END$$

DELIMITER ;
