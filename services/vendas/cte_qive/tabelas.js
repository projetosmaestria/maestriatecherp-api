/*
 * Tabelas fixas dos Conhecimentos de Transporte Qive (SAX desktop: _Shared/integracoes/Qive/uFrmPesquisaCTeQive e
 * uIntegracaoQive, getListaJSONCTe).
 */

/** Papel da empresa no CT-e (o "Tipo" do desktop) e o IsTaker enviado à Qive. */
const TIPOS = {
	tomador: { rotulo: 'Tomador', ajuda: 'A empresa é a tomadora do serviço de transporte (fretes contratados).', tomador: true },
	nao_tomador: { rotulo: 'Não tomador', ajuda: 'A empresa aparece no CT-e sem ser a tomadora (emitente, remetente, destinatário...).', tomador: false },
};
const TIPO_PADRAO = 'tomador';

/** CT-e já lançados no SAX (cad_nf.CHAVE_NFE com a chave do CT-e, gravada pelo faturamento do desktop). */
const SITUACOES_SAX = {
	todas: 'Todas',
	fora_sax: 'Ainda não lançados no MaestriaTech',
	no_sax: 'Já lançados no MaestriaTech',
};

/** Quem é o tomador no CT-e (ide/toma3/toma ou toma4). */
const TOMADORES = { 0: 'remetente', 1: 'expedidor', 2: 'recebedor', 3: 'destinatario', 4: 'outros' };
const ROTULOS_TOMADOR = { remetente: 'Remetente', expedidor: 'Expedidor', recebedor: 'Recebedor', destinatario: 'Destinatário', outros: 'Outros' };

/** Modal (ide/modal) e tipo do CT-e (ide/tpCTe). */
const MODAIS = { '01': 'Rodoviário', '02': 'Aéreo', '03': 'Aquaviário', '04': 'Ferroviário', '05': 'Dutoviário', '06': 'Multimodal' };
const TIPOS_CTE = { 0: 'Normal', 1: 'Complemento de valores', 2: 'Anulação', 3: 'Substituto' };

/** O desktop abre com os últimos 10 dias. */
const DIAS_PADRAO = 10;
/** Limite de conhecimentos de uma consulta: acima disso, peça um período menor. */
const MAX_CONHECIMENTOS = 2000;
/** A consulta fica guardada na API por este tempo (lista, busca, ordenação, exportação e prévia usam a mesma). */
const CACHE_MINUTOS = 10;

module.exports = {
	TIPOS, TIPO_PADRAO, SITUACOES_SAX, TOMADORES, ROTULOS_TOMADOR, MODAIS, TIPOS_CTE, DIAS_PADRAO, MAX_CONHECIMENTOS, CACHE_MINUTOS,
};
