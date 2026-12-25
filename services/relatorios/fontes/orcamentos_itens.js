const helper = require('../../../utils/helper.util');
const { catalogoPublico } = require('../../../utils/filtro_avancado');
const tela = require('../../../controllers/vendas/pedidos_produto_filtros');
const filtrosVenda = require('../../../controllers/vendas/pedido_venda_filtros');
const orcamentos = require('./orcamentos');
const itensPedidos = require('./pedidos_itens');
const c = require('./comum');

/*
 * Fonte "Itens de orçamentos" do gerador de relatórios: um item de produto por linha (principal.pro_orca "po"), dos
 * orçamentos da fonte Orçamentos de venda. Exige a 026.01 (Pedidos por produto, que também mostra os orçamentos) e aplica a
 * visibilidade da tela de Orçamentos. Só valores do item entram: o total do orçamento se repetiria em cada item.
 *
 * Custo: o gravado no item (por unidade vendida). Pede a 009.11 e a 017.42 (custos e margens no relatório de orçamentos).
 */

const CUSTOS = '009.11';
const MARGEM = '017.42';
const DO_CUSTO = ['custo', 'margem_valor', 'margem'];
const DO_PRODUTO = ['produto', 'produto_codigo', 'num_fabricante', 'num_original', 'grupo', 'marca', 'ult_fornecedor', 'unidade', 'quantidade_vendida', 'quantidade', 'peso', 'unitario'];

const TOTAL = tela.SQL.total;
const NO_ESTOQUE = `(${tela.SQL.quantidade} * ${tela.SQL.fator})`;
const CUSTO = `(COALESCE(po.CUSTO_MEDIO, 0) * ${tela.SQL.quantidade})`;
const LUCRO = `(${TOTAL} - ${CUSTO})`;

function campos() {
	const i = 'Item';
	const k = 'Custo e margem';
	const base = itensPedidos.campos();
	const custo = (rotulo, sql, ajuda) => c.moeda(rotulo, k, sql, { permissao: CUSTOS, ajuda });
	return {
		...Object.fromEntries(DO_PRODUTO.map((x) => [x, base[x]])),
		unidade: { ...base.unidade, rotulo: 'Unidade orçada' },
		quantidade_vendida: { ...base.quantidade_vendida, rotulo: 'Quantidade (unidade orçada)' },
		preco_medio: { rotulo: 'Preço médio', grupo: i, tipo: 'moeda', sql: `(${TOTAL} / NULLIF(${NO_ESTOQUE}, 0))`, razao: { parte: TOTAL, total: NO_ESTOQUE }, agrupa: false, ajuda: 'Total ÷ quantidade, na unidade do estoque, já com o desconto do item.' },
		desconto: base.desconto,
		total: base.total,
		custo: custo('Custo previsto', CUSTO, 'Quantidade × custo médio gravado no orçamento.'),
		margem_valor: custo('Margem prevista', LUCRO, 'Total do item menos o custo previsto. Item sem custo gravado conta inteiro como margem.'),
		margem: {
			rotulo: '% de margem prevista', grupo: k, tipo: 'percentual', permissao: CUSTOS, agrupa: false, ajuda: 'Margem prevista dividida pelo total dos itens.',
			sql: `IF(${TOTAL} > 0, ${LUCRO} / ${TOTAL} * 100, NULL)`, razao: { parte: LUCRO, total: TOTAL, vezes: 100 },
		},
		...orcamentos.camposDoOrcamento(),
	};
}

/** Os filtros da tela Pedidos por produto, sem o que só existe depois de virar pedido, com a validade do orçamento. */
function filtros() {
	const { saldo, separada, faturada, data_pedido, ...lista } = tela.campos();
	const doOrcamento = (x) => (x.grupo === 'Pedido' ? { ...x, grupo: 'Orçamento' } : x);
	const r = Object.fromEntries(Object.entries(lista).map(([k, x]) => [k, doOrcamento(x)]));
	r.pedido.rotulo = 'Número do orçamento';
	r.tipo.rotulo = 'Gerado no sistema ou fora';
	return { ...r, data_validade: { ...filtrosVenda.campos('orcamentos').data_validade, grupo: 'Orçamento' } };
}

async function listas(req) {
	const [daTela, doOrcamento] = await Promise.all([tela.opcoes(req), filtrosVenda.opcoes('orcamentos')]);
	const opcoes = { ...daTela, situacao: doOrcamento.situacao, tipo: doOrcamento.tipo };
	return c.doCatalogo(catalogoPublico(filtros(), () => true).map((x) => (opcoes[x.campo] ? { ...x, opcoes: opcoes[x.campo] } : x)));
}

async function acesso(req) {
	const r = await itensPedidos.acessoDaTela(req, 'consultar os itens dos orçamentos') || await orcamentos.acesso(req);
	if (r.negado) return r;
	const comMargem = await helper.verificarPermissao(MARGEM, req.userId);
	return { ...r, permitido: (chave) => comMargem || !DO_CUSTO.includes(chave) };
}

module.exports = {
	chave: 'orcamentos_itens', nome: 'Itens de orçamentos', modulo: 'Vendas', nivel: 'item do orçamento',
	descricao: 'Produtos orçados, com quantidades, preços, custo e margem prevista.',
	registro: ['c.CODIGO', 'po.CODIGO'],
	inicial: { colunas: ['orcamento', 'data_cadastro', 'cliente', 'produto', 'quantidade', 'total'], totais: [{ campo: 'quantidade', funcao: 'soma' }, { campo: 'total', funcao: 'soma' }] },
	datas: orcamentos.datas, opcoes: orcamentos.opcoes, campos, filtros, listas, acesso,
	condicoes: (opcoes) => ['po.PRODUTO > 0', ...orcamentos.condicoes(opcoes)],
	de: itensPedidos.de,
};
