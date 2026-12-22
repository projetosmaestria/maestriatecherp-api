const seriesLotes = require('../../services/mala_direta/series_lotes');
const { ErroMalaDireta, enumParaTela, COPIAS, MAX_LISTAGEM, MAX_COPIAS } = require('../../services/mala_direta/comum');
const { criarBase, decodificar, codigo, pk } = require('./base');

/*
 * Mala direta de séries/lotes (SAX desktop: TForm_EtiqSeriesLotes): só a parte HTTP. Regras e consultas em
 * services/mala_direta/series_lotes/; o PDF sai por POST /etiquetas/gerar com a origem SERIE_LOTE. Permissão 349.01, a do
 * desktop.
 *
 *   GET /mala_direta/series_lotes                     séries/lotes do cadastro (filtros) ou de um documento
 *   GET /mala_direta/series_lotes/opcoes              grupos/subgrupos, marcas, setores e enums
 *   GET /mala_direta/series_lotes/produto/:id/opcoes  séries/lotes de um produto (linha avulsa)
 *   GET /mala_direta/series_lotes/linha               uma série/lote avulsa
 */
const { rota } = criarBase({ codigo: '349.01', item: '349 - Série/Lotes', nome: 'séries/lotes' });

const paraTela = (l) => ({ ...l, id: pk(l.id), documento: l.documento ? { ...l.documento, id: pk(l.documento.id) } : null });

module.exports.listar = rota('listar as séries/lotes', async (req) => {
	const r = await seriesLotes.listar(req, seriesLotes.filtros(req.query, decodificar));
	return { ...r, data: r.data.map(paraTela) };
});

module.exports.opcoes = rota('carregar as opções da mala direta', async (req) => ({
	...await seriesLotes.opcoes(req),
	origens: enumParaTela(seriesLotes.ORIGENS), copias: enumParaTela(COPIAS), situacoes: enumParaTela(seriesLotes.SITUACOES), indexados: enumParaTela(seriesLotes.INDEXADOS),
	ordens: enumParaTela(seriesLotes.ORDENS), max_listagem: MAX_LISTAGEM, max_copias: MAX_COPIAS,
}));

module.exports.opcoesDoProduto = rota('carregar as séries/lotes do produto', async (req) => {
	const produto = codigo(req.params.id);
	if (!produto) throw new ErroMalaDireta('Produto não encontrado.', 404);
	const o = await seriesLotes.opcoesDoProduto(produto);
	return { produto: pk(o.produto), descricao: o.descricao, controla_lote: o.controla_lote, lotes: o.lotes.map((l) => ({ ...l, id: pk(l.id) })) };
});

module.exports.linha = rota('acrescentar a série/lote', async (req) => {
	const r = seriesLotes.registroDaGeracao({ ...req.query, id: req.query.lote, documento: null }, decodificar);
	if (!r.codigo) throw new ErroMalaDireta('Escolha a série/lote.');
	if (r.copias < 1) throw new ErroMalaDireta('O número de cópias deve ser maior que zero.');
	return paraTela(await seriesLotes.linhaAvulsa(req, r, codigo(req.query.setor)));
});
