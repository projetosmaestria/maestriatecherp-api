/*** SAX WEB: script_contabil_lote_indices.sql (gerar contabilidade em Recebimentos e Pagamentos) ***/

/***CRIANDO O INDICE DA BAIXA EM CONTABIL_LOTE (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote` ADD KEY `IDX_CONTABIL_LOTE_BAIXA` (`MODULO`, `LIG_ID_CODBAIXA`);

/***CRIANDO O INDICE DO TITULO EM CONTABIL_LOTE_MVTO (SAX WEB)***/
/***IGNORAR_FALHA***/
ALTER TABLE `banco_principal`.`contabil_lote_mvto` ADD KEY `IDX_CONTABIL_LOTE_MVTO_CHAVE` (`TIPO_LANCAMENTO`, `CHAVE_MVTO`);
