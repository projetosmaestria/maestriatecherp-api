const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const helper = require('../../../utils/helper.util');
const dev = require('../../../controllers/vendas/devolucoes_bi');
const calculo = require('../../../controllers/vendas/custos_lucros_calculo');
const tela = require('../../../controllers/vendas/vendas_custos_lucros_filtros');
const c = require('./comum');

/*
 * Fonte "Faturamento por item" do gerador de relatórios: um item de produto de nota por linha, com as mesmas notas,
 * transações e contas de Vendas, custos e lucros (relatório 321): notas não canceladas das transações com "Gerar BI" e as
 * devoluções de venda com o sinal trocado (devolucoes_bi.js, custos_lucros_calculo.js).
 * Exige a 321.01 e aplica a visibilidade do Gerenciador de faturamentos (outros vendedores 033.17, transações 033.36 e
 * fornecedores), mais restrita que a da tela 321 (decisão A de 24/12/2026). Custos e lucro pedem a 009.11.
 */

const PERMISSAO = '321.01';
const CUSTOS = '009.11';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o colaborador &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Relatório Gerencial &gt; 321 - Relatório de venda/custo/lucro - Produtos';
const consultar = (sql) => db_principal.query(sql, { type: QueryTypes.SELECT });
const S = (expr) => dev.assinado(expr);
const J = tela.JUNCOES;
const JUNCOES = ['m', 'g', 'sg', 'cat', 'v', 's', 'fp', 'e', 'se', 'rg'];

const LIQUIDO = S(calculo.LIQUIDO_ITEM);
const CUSTO = S(calculo.custoItem());
const LUCRO = S(calculo.lucroItem());

function campos() {
	const p = 'Produto';
	const n = 'Nota';
	const v = 'Valores';
	const k = 'Custo e lucro';
	const imposto = (rotulo, coluna) => c.moeda(rotulo, 'Impostos', S(`IFNULL(tt.${coluna}, 0)`), { precisa: 'tributos' });
	const custo = (rotulo, sql, ajuda) => c.moeda(rotulo, k, sql, { permissao: CUSTOS, ajuda });
	return {
		produto: c.texto('Produto', p, "COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), mp.PRODUTO)", { chave: 'mp.PRODUTO', distintos: 'Produtos' }),
		produto_codigo: { rotulo: 'Código do produto', grupo: p, tipo: 'numero', sql: 'mp.PRODUTO', agrupa: false },
		num_fabricante: c.texto('Código de barras', p, c.limpo('p.NUM_FABRICANTE'), { agrupa: false }),
		grupo: c.vinculo('Grupo', p, 'p.GRUPO', c.limpo('g.NOME'), 'Sem grupo'),
		subgrupo: c.texto('Subgrupo', p, c.limpo('sg.DESCRICAO'), { chave: "IF(p.SUBGRUPO > 0, CONCAT(p.GRUPO, '.', p.SUBGRUPO), NULL)", vazio: 'Sem subgrupo' }),
		marca: c.vinculo('Marca', p, 'p.MARCA', c.limpo('m.DESCRICAO'), 'Sem marca'),
		categoria: c.vinculo('Categoria', p, 'p.CATEGORIA', c.limpo('cat.DESCRICAO'), 'Sem categoria'),
		unidade: c.texto('Unidade', p, c.limpo('mp.UNIDADE'), { vazio: 'Sem unidade' }),
		setor: c.vinculo('Setor de estoque', p, 'mp.SETOR', c.limpo('se.NOME'), 'Sem setor'),

		cliente: c.vinculo('Cliente', 'Cliente', 'nf.CODIGO_CLI_FOR', c.nomePessoa('c'), 'Sem cliente', { distintos: 'Clientes' }),
		cliente_documento: c.texto('CPF/CNPJ', 'Cliente', c.limpo('c.CPF'), { vazio: 'Sem CPF/CNPJ' }),
		cliente_cidade: c.texto('Cidade do cliente', 'Cliente', "NULLIF(CONCAT_WS('/', NULLIF(TRIM(c.CIDADE), ''), NULLIF(TRIM(c.ESTADO), '')), '')", { vazio: 'Sem cidade' }),
		cliente_uf: c.texto('UF do cliente', 'Cliente', c.limpo('c.ESTADO'), { vazio: 'Sem UF' }),
		rede: c.vinculo('Rede/grupo do cliente', 'Cliente', 'c.REDE_GRUPO', c.limpo('rg.NOME'), 'Sem rede/grupo'),

		numero_nf: { rotulo: 'Número da nota', grupo: n, tipo: 'numero', sql: 'nf.NUMERO_NF', chave: 'nf.CODIGO', distintos: 'Notas' },
		serie: c.vinculo('Série', n, 'nf.SERIE', c.limpo('s.NOME'), 'Sem série'),
		empresa: c.empresa(n, 'nf.FILIAL'),
		vendedor: c.vinculo('Vendedor da nota', n, 'nf.VEND1', c.nomePessoa('v'), 'Sem vendedor'),
		transacao: c.texto('Transação', n, c.limpo('t.NOME'), { chave: "CONCAT(nf.FILIAL, '/', nf.TRANSACAO)", vazio: 'Sem nome' }),
		forma_pagamento: c.vinculo('Forma de pagamento', n, 'nf.FORMA_PAGAMENTO', c.limpo('fp.DESCRICAO'), 'Personalizada'),
		devolucao: c.sn('É devolução', n, `IF(${dev.DEVOLUCAO()}, 'S', 'N')`),
		data_saida: c.data('Data de saída / entrada', 'nf.DATA_SAIDA_ENTRADA'),
		data_emissao: c.data('Data de emissão', 'nf.DATA_EMISSAO'),

		quantidade: c.quantidade('Quantidade', v, S('mp.QUANTIDADE')),
		peso: c.quantidade('Peso (kg)', v, S('(mp.QUANTIDADE * IFNULL(p.PESO, 0))')),
		unitario: c.moeda('Valor unitário', v, 'mp.VALOR_UNITARIO', { somar: false }),
		bruto: c.moeda('Total sem desconto', v, S('mp.TOTAL')),
		desconto: c.moeda('Desconto', v, S('mp.VALOR_DESCONTO')),
		liquido: c.moeda('Faturamento líquido', v, LIQUIDO, { ajuda: 'Total do item menos o desconto. As devoluções entram negativas.' }),
		preco_medio: { rotulo: 'Preço médio', grupo: v, tipo: 'moeda', sql: `(${calculo.LIQUIDO_ITEM} / NULLIF(mp.QUANTIDADE, 0))`, razao: { parte: LIQUIDO, total: S('mp.QUANTIDADE') }, agrupa: false },
		devolvido: c.moeda('Devoluções', v, dev.daDevolucao(calculo.LIQUIDO_ITEM)),
		frete: c.moeda('Frete', v, S(calculo.FRETE_ITEM)),

		custo: custo('Custo', CUSTO, 'Quantidade × custo médio gravado na venda.'),
		lucro: custo('Lucro bruto', LUCRO, 'Faturamento líquido menos o custo.'),
		margem: {
			rotulo: '% de lucro', grupo: k, tipo: 'percentual', permissao: CUSTOS, agrupa: false, ajuda: 'Lucro bruto dividido pelo faturamento líquido.',
			sql: `IF(${LIQUIDO} > 0, ${LUCRO} / ${LIQUIDO} * 100, NULL)`, razao: { parte: LUCRO, total: LIQUIDO, vezes: 100 },
		},

		icms: imposto('ICMS', 'VALOR_ICMS'), icms_st: imposto('ICMS-ST', 'VALOR_SUBST'), ipi: imposto('IPI', 'VALOR_IPI'),
		pis: imposto('PIS', 'VALOR_PIS'), cofins: imposto('COFINS', 'VALOR_COFINS'),
	};
}

/** Os filtros da tela sem os de serviço (a fonte é de produtos); os que revelam custo pedem a 009.11. */
function filtros() {
	const { tipo_item, servico, grupo_servico, ...lista } = tela.campos();
	for (const k of ['margem_item', 'sem_custo']) if (lista[k]) lista[k] = { ...lista[k], permissao: CUSTOS };
	return lista;
}

async function listas(req) {
	const r = c.doCatalogo((await tela.montarCatalogo(req, consultar)).campos);
	return r;
}

async function acesso(req) {
	if (!(await helper.verificarPermissao(PERMISSAO, req.userId))) return c.negado('ver o faturamento por item', CAMINHO, 'Acessar', PERMISSAO);
	const { condicao } = require('../../../controllers/financeiro/faturamento_acoes');
	// Sem estas permissões o relatório pode sair menor, ou vazio: quem lê precisa saber
	const limites = [
		!(await helper.verificarPermissao('033.17', req.userId)) && 'só as notas em que você é vendedor (033.17)',
		!(await helper.verificarPermissao('033.36', req.userId)) && 'só as transações vinculadas a você (033.36)',
	].filter(Boolean);
	const aviso = (await c.avisoEmpresas(req)) || (limites.length ? `Pelas suas permissões, o relatório traz ${limites.join(' e ')}.` : null);
	return { onde: [c.semAnd(await condicao(req, 'nf'))].filter(Boolean), aviso };
}

module.exports = {
	chave: 'faturamento_itens', nome: 'Faturamento por item', modulo: 'Vendas', nivel: 'item da nota',
	descricao: 'Produtos faturados, já descontadas as devoluções, com cliente, vendedor, impostos, custo e lucro.',
	registro: ['nf.CODIGO', 'mp.ITEM', 'mp.PRODUTO'],
	inicial: { colunas: ['numero_nf', 'data_saida', 'cliente', 'produto', 'quantidade', 'liquido'], totais: [{ campo: 'quantidade', funcao: 'soma' }, { campo: 'liquido', funcao: 'soma' }] },
	datas: {
		data_saida: { rotulo: 'Data de saída / entrada', sql: 'nf.DATA_SAIDA_ENTRADA' },
		data_emissao: { rotulo: 'Data de emissão', sql: 'nf.DATA_EMISSAO' },
	},
	opcoes: { todas_transacoes: { rotulo: 'Incluir vendas sem "Gerar BI"', ajuda: 'Sem marcar, entram só as transações de venda com "Gerar BI", como nos painéis de vendas.' } },
	condicoes: (opcoes = {}) => [
		"IFNULL(nf.CANCELADA, 'N') <> 'S'", "mp.TIPO = 'F' AND IFNULL(mp.CANCELADA, 'N') <> 'S'",
		opcoes.todas_transacoes === 'S' ? dev.TRANSACAO('t', 'nf', (ot) => `(${ot}.ENT_SAI = 'S' AND ${ot}.TIPO = 'V')`) : dev.TRANSACAO(),
	],
	de: (precisa = new Set()) => `${c.PRI()}.cad_nf nf
	JOIN ${c.PRI()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL
	JOIN ${c.PRI()}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO
	LEFT JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = mp.PRODUTO
	LEFT JOIN ${c.PUB()}.cad_clie c ON c.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'C'
	${precisa.has('tributos') ? `LEFT JOIN ${c.PRI()}.mvto_tributos tt ON tt.CHAVE_MVTO = mp.CHAVE_MVTO AND tt.ITEM = mp.ITEM AND tt.PROD_SERV = 'P'` : ''}
	${JUNCOES.map((k) => J[k].sql()).join('\n	')}`,
	campos, filtros, listas, acesso,
};
