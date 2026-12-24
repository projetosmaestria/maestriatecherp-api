const { catalogoPublico } = require('../../../utils/filtro_avancado');
const filtrosVenda = require('../../../controllers/vendas/pedido_venda_filtros');
const c = require('./comum');

/*
 * Fonte "Pedidos de venda" do gerador de relatórios: um pedido por linha (principal.cad_orca "c", já finalizado: a fase da
 * tela Vendas > Pedidos). O acesso é o da tela (filtrosDaTela de pedido_venda.js): 019.03 / 019.04 conforme a origem, 019.09
 * para ver os de outros vendedores, empresas liberadas e setor. Cancelados ficam de fora, a menos que o relatório peça.
 */

const tela = () => require('../../../controllers/vendas/pedido_venda');

const DATAS = {
	data_pedido: { rotulo: 'Data do pedido', sql: 'c.DATA_PEDIDO' },
	data_cadastro: { rotulo: 'Data de cadastro', sql: 'c.DATA_CADASTRO' },
	previsao_entrega: { rotulo: 'Previsão de entrega', sql: 'c.PREVISAO_ENTREGA' },
};
const ORIGENS = { 1: 'Orçamento', 2: 'Orçamento (gerado fora do sistema)', 3: 'Ordem de serviço' };

/** Campos do pedido que também valem na fonte dos itens (mesmos apelidos c, cl e v). */
function camposDoPedido() {
	const { SITUACOES } = tela();
	const g = 'Pedido';
	return {
		pedido: { rotulo: 'Número do pedido', grupo: g, tipo: 'numero', sql: 'c.CODIGO', distintos: 'Pedidos' },
		empresa: c.empresa(g, 'c.FILIAL'),
		situacao: c.texto('Situação', g, c.casos('c.SITUACAO', SITUACOES), { chave: 'c.SITUACAO' }),
		status: c.vinculo('Status', g, 'c.STATUS', c.nomeDe(`${c.PUB()}.cad_status`, 'c.STATUS', { nome: 'DESCRICAO' }), 'Sem status'),
		origem: c.texto('Origem', g, c.casos('c.TIPO', ORIGENS), { chave: 'c.TIPO' }),
		tipo_pedido: c.vinculo('Tipo de pedido', g, 'c.TIPO_PEDIDO', c.nomeDe(`${c.PUB()}.tipos_pedidos`, 'c.TIPO_PEDIDO', { nome: 'TIPO' }), 'Sem tipo de pedido'),
		id_interna: c.texto('Identificação interna', g, c.limpo('c.ID_INTERNA'), { agrupa: false }),
		projeto: c.vinculo('Projeto', g, 'c.ID_PROJETO', c.nomeDe(`${c.PUB()}.projeto`, 'c.ID_PROJETO', { chave: 'ID_PROJETO', nome: 'DESCRICAO' }), 'Sem projeto'),
		vendedor: c.vinculo('Vendedor', g, 'c.VENDEDOR', c.nomePessoa('v'), 'Sem vendedor'),
		forma_pagamento: c.vinculo('Forma de pagamento', g, 'c.FORMA_PAGAMENTO', c.nomeDe(`${c.PUB()}.cad_fpgt`, 'c.FORMA_PAGAMENTO', { nome: 'DESCRICAO' }), 'Sem forma de pagamento'),
		transportadora: c.vinculo('Transportadora', g, 'c.TRANSPORTADORA', `(SELECT ${c.nomeFornecedor('f')} FROM ${c.PUB()}.cad_forn f WHERE f.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0)`, 'Sem transportadora'),

		cliente: c.vinculo('Cliente', 'Cliente', 'c.CLIENTE', c.nomePessoa('cl'), 'Sem cliente', { distintos: 'Clientes' }),
		cliente_documento: c.texto('CPF/CNPJ', 'Cliente', c.limpo('cl.CPF'), { vazio: 'Sem CPF/CNPJ' }),
		cliente_cidade: c.texto('Cidade do cliente', 'Cliente', "NULLIF(CONCAT_WS('/', NULLIF(TRIM(cl.CIDADE), ''), NULLIF(TRIM(cl.ESTADO), '')), '')", { vazio: 'Sem cidade' }),
		cliente_uf: c.texto('UF do cliente', 'Cliente', c.limpo('cl.ESTADO'), { vazio: 'Sem UF' }),
		rede: c.vinculo('Rede/grupo do cliente', 'Cliente', 'cl.REDE_GRUPO', c.nomeDe(`${c.PUB()}.redes_grupos`, 'cl.REDE_GRUPO'), 'Sem rede/grupo'),
		cidade_entrega: c.texto('Cidade de entrega', 'Cliente', "NULLIF(CONCAT_WS('/', NULLIF(TRIM(c.CIDADE_CLI), ''), NULLIF(TRIM(c.ESTADO_CLI), '')), '')", { vazio: 'Sem cidade' }),

		data_pedido: c.data('Data do pedido', 'c.DATA_PEDIDO'),
		data_cadastro: c.data('Data de cadastro', 'c.DATA_CADASTRO'),
		previsao_entrega: c.data('Previsão de entrega', 'c.PREVISAO_ENTREGA'),
	};
}

function campos() {
	const t = filtrosVenda.colunas('pedidos');
	const daTela = (chave, extra) => c.texto(t[chave].rotulo, t[chave].grupo, t[chave].sql, extra);
	const contagem = (rotulo, tabela) => c.quantidade(rotulo, 'Valores', `(SELECT COUNT(*) FROM ${c.PRI()}.${tabela} i WHERE i.ORCAMENTO = c.CODIGO)`);
	return {
		...camposDoPedido(),
		separacao: daTela('sit_separ', { vazio: 'Não separado' }),
		prioridade: daTela('prioridade'),
		frete_modalidade: daTela('frete', { vazio: 'Sem modalidade' }),
		observacoes: daTela('observacoes', { agrupa: false }),
		tecnico_execucao: daTela('tecnico_execucao', { chave: 'NULLIF(c.TECNICO_EXECUCAO_OS_ID, 0)', vazio: 'Sem técnico' }),
		total_geral: c.moeda('Total', 'Valores', 'c.TOTAL_GERAL'),
		total_produtos: c.moeda('Total dos produtos', 'Valores', 'c.TOTAL_PRODUTOS'),
		total_servicos: c.moeda('Total dos serviços', 'Valores', 'c.TOTAL_SERVICOS'),
		desconto: c.moeda('Desconto', 'Valores', '(c.DESC_PROD + c.DESC_SERV)'),
		valor_frete: c.moeda('Frete', 'Valores', 'c.VALOR_FRETE'),
		itens: contagem('Itens de produto', 'pro_orca'),
		servicos: contagem('Itens de serviço', 'ser_orca'),
	};
}

async function listas(req) {
	const opcoes = await filtrosVenda.opcoes('pedidos');
	const publicos = catalogoPublico(filtrosVenda.campos('pedidos'), () => true).map((x) => (opcoes[x.campo] ? { ...x, opcoes: opcoes[x.campo] } : x));
	const r = c.doCatalogo(publicos);
	r.listas.filial = await c.soLiberadas(req, r.listas.filial);
	return r;
}

/** Pedidos que o usuário vê, pela mesma função da tela, com os valores já no SQL. Usada também pela fonte dos itens. */
async function acesso(req) {
	const base = await tela().interno.filtrosDaTela(Object.create(req, { query: { value: {} } }), 'pedidos');
	if (base.erro) {
		const [oque, ...permissoes] = base.erro.negado || ['consultar pedidos de venda'];
		if (!permissoes.length) throw new Error(base.erro.message);
		return c.negado(oque, permissoes[0].caminho, permissoes.map((p) => `${p.nome} (${p.codigo})`).join(' ou ').replace(/ \([\d.]+\)$/, ''), permissoes[permissoes.length - 1].codigo);
	}
	return { onde: base.filtros.map((f) => c.comValores(f, base.valores)), aviso: await c.avisoEmpresas(req) };
}

const OPCOES = { incluir_cancelados: { rotulo: 'Incluir pedidos cancelados' } };
const condicoes = (opcoes = {}) => (opcoes.incluir_cancelados === 'S' ? [] : ["c.SITUACAO <> 'CA'"]);
const JUNCOES = () => `
	LEFT JOIN ${c.PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
	LEFT JOIN ${c.PUB()}.cad_vend v ON v.CODIGO = c.VENDEDOR`;

module.exports = {
	chave: 'pedidos', nome: 'Pedidos de venda', modulo: 'Vendas', nivel: 'pedido',
	descricao: 'Pedidos com cliente, vendedor, situação e totais.',
	registro: ['c.CODIGO'],
	inicial: { colunas: ['pedido', 'data_pedido', 'cliente', 'vendedor', 'situacao', 'total_geral'], totais: [{ campo: 'total_geral', funcao: 'soma' }] },
	datas: DATAS, opcoes: OPCOES, condicoes, campos, listas, acesso,
	filtros: () => filtrosVenda.campos('pedidos'),
	de: () => `${c.PRI()}.cad_orca c${JUNCOES()}`,
	camposDoPedido, JUNCOES,
};
