/*
 * Tabelas fixas das Notas Fiscais Qive (SAX desktop: _Shared/integracoes/Qive/uFrmPesquisaNFeQive e uIntegracaoQive).
 */

/** Papel da empresa na nota (o "Tipo" do desktop) e o caminho da API da Qive (/v1/nfe/{papel}). */
const TIPOS = {
	recebidas: { rotulo: 'Recebidas', ajuda: 'A empresa é a destinatária (notas de compra).', papel: 'received' },
	emitidas: { rotulo: 'Emitidas', ajuda: 'A empresa é a emitente.', papel: 'emitted' },
	transportador: { rotulo: 'Como transportadora', ajuda: 'A empresa é a transportadora da nota.', papel: 'transporter' },
	autorizadas: { rotulo: 'Autorizadas', ajuda: 'A empresa está autorizada a baixar o XML (autXML).', papel: 'authorized' },
};
const TIPO_PADRAO = 'recebidas';

/** Notas já lançadas no SAX (cad_nf com a mesma chave), como a coluna "Nota fiscal SAX" do desktop. */
const SITUACOES_SAX = {
	todas: 'Todas',
	fora_sax: 'Ainda não lançadas no MaestriaTech',
	no_sax: 'Já lançadas no MaestriaTech',
};

/** O desktop abre com os últimos 10 dias. */
const DIAS_PADRAO = 10;
/** A Qive devolve no máximo 50 notas por chamada. */
const POR_PAGINA_QIVE = 50;
/** Limite de notas de uma consulta (40 chamadas à Qive): acima disso, peça um período menor. */
const MAX_NOTAS = 2000;
/** A consulta fica guardada na API por este tempo (lista, busca, ordenação, exportação e prévia usam a mesma). */
const CACHE_MINUTOS = 10;

module.exports = { TIPOS, TIPO_PADRAO, SITUACOES_SAX, DIAS_PADRAO, POR_PAGINA_QIVE, MAX_NOTAS, CACHE_MINUTOS };
