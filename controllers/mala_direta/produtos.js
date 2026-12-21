const helper = require('../../utils/helper.util');
const malaDireta = require('../../services/mala_direta/produtos');
const { enumParaTela } = require('../../services/mala_direta/comum');

/*
 * Mala direta de produtos (SAX desktop: TForm_EtiqProdutos, Utilitários > Etiquetas > Produtos): só a parte HTTP.
 * Regras e consultas em services/mala_direta/produtos/; o PDF sai por POST /etiquetas/gerar com a origem PRODUTO.
 *
 *   GET /mala_direta/produtos                     linhas do cadastro (filtros) ou dos itens de um documento
 *   GET /mala_direta/produtos/opcoes              grupos/subgrupos, marcas, grades, setores, tabelas de preço e enums
 *   GET /mala_direta/produtos/produto/:id/opcoes  unidades, séries/lotes e referências de um produto (linha avulsa)
 *   GET /mala_direta/produtos/linha               uma linha avulsa (produto, unidade, tabela, série/lote, referência)
 *
 * Permissão 023.01 (Acessar), a mesma do desktop, em tudo e na geração das etiquetas. Outra tabela de preços que não a
 * padrão do colaborador exige a 017.36, como no desktop.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Utilitários &gt; Etiquetas &gt; 023 - Produtos';
const PERMISSAO = { codigo: '023.01', funcao: 'Acessar (023.01)', acao: 'imprimir etiquetas de produtos (mala direta)' };

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${PERMISSAO.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${PERMISSAO.funcao}</small>`,
		permissao: PERMISSAO.codigo,
	});
	return false;
}

const decodificar = (v) => helper.verificarDecodificarPk(v);
const pk = (v) => (v ? helper.verificarCodificarPk(v) : null);

function erro(res, e, contexto) {
	if (e instanceof malaDireta.ErroMalaDireta) return res.status(e.status || 422).json({ message: e.message, ...(e.detalhes || {}) });
	console.error(`Mala direta de produtos - erro ao ${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

/** Linha da grid com os códigos codificados (produto, documento e série/lote), como a geração espera receber. */
const paraTela = (l) => ({
	...l,
	id: pk(l.id),
	documento: l.documento ? { ...l.documento, id: pk(l.documento.id) } : null,
	lote: l.lote ? { ...l.lote, id: pk(l.lote.id) } : null,
});

module.exports.listar = async function (req, res) {
	try {
		if (!await exigir(req, res)) return;
		const f = malaDireta.filtros(req.query, decodificar);
		const r = await malaDireta.listar(req, f);
		res.json({ ...r, data: r.data.map(paraTela), filtros: { origem: f.origem, copias: f.copias, ordem: f.ordem } });
	} catch (e) { erro(res, e, 'listar os produtos'); }
};

module.exports.opcoes = async function (req, res) {
	try {
		if (!await exigir(req, res)) return;
		const o = await malaDireta.opcoes(req);
		res.json({
			...o,
			origens: enumParaTela(malaDireta.ORIGENS), copias: enumParaTela(malaDireta.COPIAS), copias_da_origem: malaDireta.COPIAS_DA_ORIGEM,
			situacoes: enumParaTela(malaDireta.SITUACOES), indexados: enumParaTela(malaDireta.INDEXADOS), ordens: enumParaTela(malaDireta.ORDENS),
			max_listagem: malaDireta.MAX_LISTAGEM, max_estoque_real: malaDireta.MAX_ESTOQUE_REAL, max_copias: malaDireta.MAX_COPIAS,
		});
	} catch (e) { erro(res, e, 'carregar as opções da mala direta'); }
};

module.exports.opcoesDoProduto = async function (req, res) {
	try {
		if (!await exigir(req, res)) return;
		const produto = Number(decodificar(req.params.id)) || 0;
		if (!produto) return res.status(404).json({ message: 'Produto não encontrado.' });
		const o = await malaDireta.opcoesDoProduto(produto);
		res.json({ ...o, produto: pk(o.produto), lotes: o.lotes.map((l) => ({ ...l, id: pk(l.id) })) });
	} catch (e) { erro(res, e, 'carregar as opções do produto'); }
};

module.exports.linha = async function (req, res) {
	try {
		if (!await exigir(req, res)) return;
		const q = req.query;
		const r = malaDireta.registroDaGeracao({ ...q, id: q.produto, documento: null }, decodificar);
		if (!r.produto) return res.status(422).json({ message: 'Escolha o produto.' });
		if (r.copias < 1) return res.status(422).json({ message: 'O número de cópias deve ser maior que zero.' });
		const l = await malaDireta.linhaAvulsa(req, r, Number(decodificar(q.setor)) || 0);
		res.json(paraTela(l));
	} catch (e) { erro(res, e, 'acrescentar o produto'); }
};

module.exports._internos = { PERMISSAO, CAMINHO, paraTela };
