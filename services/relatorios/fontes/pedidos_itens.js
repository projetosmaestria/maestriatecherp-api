const helper = require('../../../utils/helper.util');
const { catalogoPublico } = require('../../../utils/filtro_avancado');
const tela = require('../../../controllers/vendas/pedidos_produto_filtros');
const pedidos = require('./pedidos');
const c = require('./comum');

/*
 * Fonte "Itens de pedidos" do gerador de relatórios: um item de produto por linha (principal.pro_orca "po"), dos pedidos da
 * fonte Pedidos. Exige a 026.01 (Pedidos por produto) e aplica a visibilidade dos pedidos, mais restrita que a da tela 026
 * (decisão A de 24/12/2026). Só valores do item entram: o total do pedido se repetiria em cada item.
 */

const { SQL } = tela;
const PERMISSAO = '026.01';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 026 - Relatório de pedidos por produto';
const noEstoque = (expr) => `(${expr} * ${SQL.fator})`;

function campos() {
	const p = 'Produto';
	const i = 'Item';
	const base = 'Na unidade do estoque, para somar itens vendidos em unidades diferentes.';
	return {
		produto: c.texto('Produto', p, "COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), po.PRODUTO)", { chave: 'po.PRODUTO', distintos: 'Produtos' }),
		produto_codigo: { rotulo: 'Código do produto', grupo: p, tipo: 'numero', sql: 'po.PRODUTO', agrupa: false },
		num_fabricante: c.texto('Código de barras / nº do fabricante', p, c.limpo('p.NUM_FABRICANTE'), { agrupa: false }),
		num_original: c.texto('Referência / nº original', p, c.limpo('p.NUM_ORIGINAL'), { vazio: 'Sem referência' }),
		grupo: c.vinculo('Grupo', p, 'p.GRUPO', c.limpo('g.NOME'), 'Sem grupo'),
		marca: c.vinculo('Marca', p, 'p.MARCA', c.limpo('m.DESCRICAO'), 'Sem marca'),
		ult_fornecedor: c.vinculo('Último fornecedor', p, 'p.ULT_FORNECEDOR', tela.nomeFornecedor('uf'), 'Sem fornecedor'),

		unidade: c.texto('Unidade vendida', i, c.limpo('po.UNIDADE'), { vazio: 'Sem unidade' }),
		quantidade_vendida: { rotulo: 'Quantidade (unidade vendida)', grupo: i, tipo: 'quantidade', sql: SQL.quantidade, agrupa: false },
		quantidade: c.quantidade('Quantidade', i, noEstoque(SQL.quantidade), { ajuda: base }),
		saldo: c.quantidade('Saldo a atender', i, noEstoque(SQL.saldo), { ajuda: base }),
		separada: c.quantidade('Quantidade separada', i, noEstoque(SQL.separada), { ajuda: base }),
		faturada: c.quantidade('Quantidade faturada', i, noEstoque(SQL.faturada), { ajuda: base }),
		peso: c.quantidade('Peso líquido (kg)', i, SQL.peso),
		unitario: c.moeda('Valor unitário', i, 'po.UNITARIO', { somar: false }),
		desconto: c.moeda('Desconto do item', i, 'COALESCE(po.DESCONTO, 0)'),
		total: c.moeda('Total do item', i, SQL.total),
		...pedidos.camposDoPedido(),
	};
}

async function listas(req) {
	const opcoes = await tela.opcoes(req);
	return c.doCatalogo(catalogoPublico(tela.campos(), () => true).map((x) => (opcoes[x.campo] ? { ...x, opcoes: opcoes[x.campo] } : x)));
}

/** O 403 de quem não tem a tela Pedidos por produto; null para quem tem. Usada também pela fonte dos itens de orçamentos. */
async function acessoDaTela(req, oque) {
	return (await helper.verificarPermissao(PERMISSAO, req.userId)) ? null : c.negado(oque, CAMINHO, 'Acessar', PERMISSAO);
}

const acesso = async (req) => (await acessoDaTela(req, 'consultar os itens dos pedidos')) || pedidos.acesso(req);

module.exports = {
	chave: 'pedidos_itens', nome: 'Itens de pedidos', modulo: 'Vendas', nivel: 'item do pedido',
	descricao: 'Produtos vendidos nos pedidos, com quantidades, saldo a atender e valores.',
	registro: ['c.CODIGO', 'po.CODIGO'],
	inicial: { colunas: ['pedido', 'data_pedido', 'cliente', 'produto', 'quantidade', 'total'], totais: [{ campo: 'quantidade', funcao: 'soma' }, { campo: 'total', funcao: 'soma' }] },
	datas: pedidos.datas, opcoes: pedidos.opcoes, campos, listas, acesso, acessoDaTela,
	filtros: () => tela.campos(),
	condicoes: (opcoes) => ['po.PRODUTO > 0', ...pedidos.condicoes(opcoes)],
	de: () => `${c.PRI()}.pro_orca po
	JOIN ${c.PRI()}.cad_orca c ON c.CODIGO = po.ORCAMENTO${pedidos.JUNCOES()}
	LEFT JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = po.PRODUTO
	LEFT JOIN ${c.PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO
	LEFT JOIN ${c.PUB()}.cad_pmar m ON m.CODIGO = p.MARCA
	LEFT JOIN ${c.PUB()}.cad_forn uf ON uf.CODIGO = p.ULT_FORNECEDOR AND p.ULT_FORNECEDOR > 0`,
};
