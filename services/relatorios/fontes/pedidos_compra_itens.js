const { catalogoPublico } = require('../../../utils/filtro_avancado');
const pedidos = require('./pedidos_compra');
const c = require('./comum');

/*
 * Fonte "Itens de pedidos de compra" do gerador de relatórios: um produto por linha (principal.pro_comp "it"), dos pedidos
 * da fonte Pedidos de compra, com o mesmo acesso. Só valores do item entram: o total do pedido se repetiria em cada item.
 * Quantidades na unidade do estoque (× FATOR_QTDE), para somar itens comprados em unidades diferentes. Serviços do pedido
 * (ser_comp) não são itens. Custos do cadastro do produto pedem a 009.11.
 */

const CUSTOS = '009.11';
const FATOR = 'IF(COALESCE(it.FATOR_QTDE, 0) = 0, 1, it.FATOR_QTDE)';
const noEstoque = (expr) => `(${expr} * ${FATOR})`;
// QTDE_MOV = o que já entrou no estoque (a mesma conta da conferência do recebimento e da necessidade de compra)
const FALTA = `IF(${pedidos.ABERTO} AND it.APROVADO = 'A', GREATEST(it.QUANTIDADE - it.QTDE_MOV, 0), 0)`;
const QUANTIDADE = noEstoque('it.QUANTIDADE');
const SALDO = noEstoque(FALTA);
const TOTAL = '(ROUND(it.QUANTIDADE * it.UNITARIO, 2) - it.DESCONTO)';
const SALDO_VALOR = `COALESCE(${TOTAL} * ${FALTA} / NULLIF(it.QUANTIDADE, 0), 0)`;

function campos() {
	const p = 'Produto';
	const i = 'Item';
	const base = 'Na unidade do estoque, para somar itens comprados em unidades diferentes.';
	return {
		produto: c.texto('Produto', p, "COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), it.PRODUTO)", { chave: 'it.PRODUTO', distintos: 'Produtos' }),
		produto_codigo: { rotulo: 'Código do produto', grupo: p, tipo: 'numero', sql: 'it.PRODUTO', agrupa: false },
		num_fabricante: c.texto('Código de barras / nº do fabricante', p, c.limpo('p.NUM_FABRICANTE'), { agrupa: false }),
		num_original: c.texto('Referência / nº original', p, c.limpo('p.NUM_ORIGINAL'), { vazio: 'Sem referência' }),
		grupo: c.vinculo('Grupo', p, 'p.GRUPO', c.limpo('g.NOME'), 'Sem grupo'),
		marca: c.vinculo('Marca', p, 'p.MARCA', c.limpo('m.DESCRICAO'), 'Sem marca'),

		unidade: c.texto('Unidade comprada', i, c.limpo('it.UNIDADE'), { vazio: 'Sem unidade' }),
		quantidade_comprada: { rotulo: 'Quantidade (unidade comprada)', grupo: i, tipo: 'quantidade', sql: 'it.QUANTIDADE', agrupa: false },
		quantidade: c.quantidade('Quantidade', i, QUANTIDADE, { ajuda: base }),
		recebida: c.quantidade('Quantidade recebida', i, noEstoque('it.QTDE_MOV'), { ajuda: base }),
		conferida: c.quantidade('Quantidade conferida', i, noEstoque('it.QTDE_SEPARADA'), { ajuda: 'Conferida no recebimento e ainda sem nota de entrada, na unidade do estoque.' }),
		saldo: c.quantidade('Saldo a receber', i, SALDO, { ajuda: 'Só de pedidos aprovados ou faturados em parte, na unidade do estoque. Baixado e finalizado não têm saldo.' }),
		unitario: c.moeda('Valor unitário', i, 'it.UNITARIO', { somar: false, ajuda: 'Na unidade comprada, sem desconto e sem impostos.' }),
		preco_medio: { rotulo: 'Preço médio de compra', grupo: i, tipo: 'moeda', sql: `(${TOTAL} / NULLIF(${QUANTIDADE}, 0))`, razao: { parte: TOTAL, total: QUANTIDADE }, agrupa: false, ajuda: 'Total ÷ quantidade, na unidade do estoque, com o desconto e sem impostos.' },
		desconto: c.moeda('Desconto do item', i, 'it.DESCONTO'),
		total: c.moeda('Total do item', i, TOTAL, { ajuda: 'Com o desconto; sem impostos e frete.' }),
		saldo_valor: c.moeda('Valor a receber', i, SALDO_VALOR, { ajuda: 'A parte do total do item que ainda não chegou.' }),

		custo_medio: c.moeda('Custo médio atual', 'Custos', 'p.CUSTO_MEDIO', { somar: false, permissao: CUSTOS }),
		ult_custo: c.moeda('Último custo atual', 'Custos', 'p.ULT_CUSTO', { somar: false, permissao: CUSTOS }),
		...pedidos.camposDoPedido(),
	};
}

/** Os filtros do pedido, com o produto e o grupo do próprio item no lugar de "contém o produto". */
function filtros() {
	const { produto, grupo_produto, itens, ...doPedido } = pedidos.filtros();
	const p = 'Produto';
	return {
		produto: { rotulo: 'Produto', grupo: p, tipo: 'lista', sql: 'it.PRODUTO', busca: produto.busca },
		grupo_produto: { rotulo: 'Grupo do produto', grupo: p, tipo: 'lista', sql: 'p.GRUPO', semValor: '(COALESCE(p.GRUPO, 0) = 0)' },
		referencia: { rotulo: 'Referência / nº original', grupo: p, tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Item', tipo: 'numero', sql: QUANTIDADE },
		saldo: { rotulo: 'Saldo a receber', grupo: 'Item', tipo: 'numero', sql: SALDO },
		unitario: { rotulo: 'Valor unitário', grupo: 'Item', tipo: 'numero', unidade: 'R$', sql: 'it.UNITARIO' },
		total: { rotulo: 'Total do item', grupo: 'Item', tipo: 'numero', unidade: 'R$', sql: TOTAL },
		...doPedido,
	};
}

async function listas(req) {
	const { listas: doPedido } = await pedidos.listas(req);
	return c.doCatalogo(catalogoPublico(filtros(), () => true).map((x) => (doPedido[x.campo] ? { ...x, opcoes: doPedido[x.campo] } : x)));
}

module.exports = {
	chave: 'pedidos_compra_itens', nome: 'Itens de pedidos de compra', modulo: 'Compras', nivel: 'item do pedido de compra',
	descricao: 'Produtos comprados, com quantidades, saldo a receber, preço e valores.',
	registro: ['c.CODIGO', 'it.CODIGO'],
	inicial: { colunas: ['pedido', 'data_pedido', 'fornecedor', 'produto', 'quantidade', 'saldo', 'total'], totais: [{ campo: 'quantidade', funcao: 'soma' }, { campo: 'total', funcao: 'soma' }] },
	datas: pedidos.datas, opcoes: pedidos.opcoes, condicoes: pedidos.condicoes, campos, filtros, listas, acesso: pedidos.acesso,
	de: () => `${c.PRI()}.pro_comp it
	JOIN ${c.PRI()}.cad_comp c ON c.CODIGO = it.ORDEM${pedidos.JUNCOES()}
	LEFT JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = it.PRODUTO
	LEFT JOIN ${c.PUB()}.cad_pgru g ON g.CODIGO = p.GRUPO
	LEFT JOIN ${c.PUB()}.cad_pmar m ON m.CODIGO = p.MARCA`,
};
