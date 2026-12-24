const helper = require('../../../utils/helper.util');
const { catalogoPublico } = require('../../../utils/filtro_avancado');
const tela = require('../../../controllers/compra/orcamento_compra_filtros');
const regras = require('../../../controllers/compra/orcamento_compra_regras');
const c = require('./comum');

/*
 * Fonte "Pedidos de compra" do gerador de relatórios: um pedido por linha (principal.cad_comp "c"), os mesmos da tela
 * Compras > Pedidos de compra (regras.TIPOS.pedido): orçamentos em aberto e reprovados ficam de fora. Exige a 028.01 e
 * mostra só as empresas liberadas e os fornecedores da lista do colaborador (regras.visibilidade). Cancelados ficam de
 * fora, a menos que o relatório peça.
 */

const PEDIDO = regras.TIPOS.pedido;
const DATAS = {
	data_pedido: { rotulo: 'Data do pedido', sql: 'c.DATA_PEDIDO' },
	previsao_entrega: { rotulo: 'Previsão de entrega', sql: 'c.DATA_RECEB' },
	data_cadastro: { rotulo: 'Data de cadastro', sql: 'c.DATA_CADASTRO' },
};
// Baixado e finalizado não esperam mais nada, mesmo com quantidade não recebida
const ABERTO = "c.SITUACAO IN ('AI', 'AP', 'FP')";
const ATRASADO = `(${ABERTO} AND c.DATA_RECEB > '1900-01-01' AND c.DATA_RECEB < CURDATE())`;
const ATRASO = `IF(${ATRASADO}, DATEDIFF(CURDATE(), c.DATA_RECEB), NULL)`;
const CONFERENCIA = { N: 'Não conferido', P: 'Conferido em parte', I: 'Conferido' };

/** Campos do pedido que também valem na fonte dos itens (mesmos apelidos c, f e v). */
function camposDoPedido() {
	const g = 'Pedido';
	const colaborador = (coluna) => `(SELECT ${c.nomePessoa('t')} FROM ${c.PUB()}.cad_vend t WHERE t.CODIGO = ${coluna} AND ${coluna} > 0)`;
	return {
		pedido: { rotulo: 'Número do pedido', grupo: g, tipo: 'numero', sql: 'c.CODIGO', distintos: 'Pedidos' },
		empresa: c.empresa(g, 'c.FILIAL'),
		situacao: c.texto('Situação', g, c.casos('c.SITUACAO', tela.SITUACOES), { chave: 'c.SITUACAO' }),
		status: c.vinculo('Status', g, 'c.status', c.nomeDe(`${c.PUB()}.cad_status`, 'c.status', { nome: 'DESCRICAO' }), 'Sem status'),
		conferencia: c.texto('Conferência do recebimento', g, c.casos('c.SIT_SEPAR', CONFERENCIA), { chave: 'c.SIT_SEPAR' }),
		numero_fornecedor: c.texto('Nº do pedido no fornecedor', g, c.limpo('c.NUMERO_PEDIDO_FORNECEDOR'), { agrupa: false }),
		identificacao_interna: c.texto('Identificação interna', g, c.limpo('c.IDENTIFICACAO_INTERNA'), { agrupa: false }),
		comprador: c.vinculo('Comprador', g, 'c.COMPRADOR', c.nomePessoa('v'), 'Sem comprador'),
		solicitante: c.vinculo('Solicitante', g, 'c.SOLICITANTE', colaborador('c.SOLICITANTE'), 'Sem solicitante'),
		centro_custo: c.vinculo('Centro de custo', g, 'c.DEPART', c.nomeDe(`${c.PRI()}.centro_custo`, 'c.DEPART'), 'Sem centro de custo'),
		setor: c.vinculo('Setor de entrada', g, 'c.SETOR', c.nomeDe(`${c.PRI()}.setores`, 'c.SETOR'), 'Sem setor'),
		forma_pagamento: c.vinculo('Forma de pagamento', g, 'c.FORMA_PAGAMENTO', c.nomeDe(`${c.PUB()}.cad_fpgt`, 'c.FORMA_PAGAMENTO', { nome: 'DESCRICAO' }), 'Sem forma de pagamento'),

		fornecedor: c.vinculo('Fornecedor', 'Fornecedor', 'c.FORNECEDOR', c.nomeFornecedor('f'), 'Sem fornecedor', { distintos: 'Fornecedores' }),
		fornecedor_documento: c.texto('CNPJ/CPF', 'Fornecedor', c.limpo('f.CNPJ'), { vazio: 'Sem CNPJ/CPF' }),
		fornecedor_cidade: c.texto('Cidade do fornecedor', 'Fornecedor', "NULLIF(CONCAT_WS('/', NULLIF(TRIM(f.CIDADE), ''), NULLIF(TRIM(f.ESTADO), '')), '')", { vazio: 'Sem cidade' }),
		fornecedor_uf: c.texto('UF do fornecedor', 'Fornecedor', c.limpo('f.ESTADO'), { vazio: 'Sem UF' }),

		data_pedido: c.data('Data do pedido', 'c.DATA_PEDIDO'),
		previsao_entrega: c.data('Previsão de entrega', 'c.DATA_RECEB'),
		data_cadastro: c.data('Data de cadastro', 'c.DATA_CADASTRO'),
		atrasado: c.sn('Entrega atrasada', 'Datas', `IF(${ATRASADO}, 'S', 'N')`),
		dias_atraso: { rotulo: 'Dias de atraso', grupo: 'Datas', tipo: 'numero', sql: ATRASO, medida: ATRASO, somar: false, agrupa: false, ajuda: 'Só dos pedidos ainda não recebidos por inteiro.' },
	};
}

function campos() {
	const v = 'Valores';
	const transportadora = `(SELECT ${c.nomeFornecedor('t')} FROM ${c.PUB()}.cad_forn t WHERE t.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0)`;
	return {
		...camposDoPedido(),
		data_aprovacao: c.data('Data da aprovação', 'c.DATA_APROVACAO'),
		frete_modalidade: c.texto('Modalidade do frete', 'Pedido', c.casos('c.FRETE', tela.FRETES), { chave: 'c.FRETE' }),
		transportadora: c.vinculo('Transportadora', 'Pedido', 'c.TRANSPORTADORA', transportadora, 'Sem transportadora'),
		observacoes: c.texto('Observações', 'Pedido', "NULLIF(TRIM(CAST(LEFT(c.OBSERVACOES, 200) AS CHAR)), '')", { agrupa: false }),
		total_geral: c.moeda('Total', v, 'c.TOTAL_GERAL'),
		total_produtos: c.moeda('Total dos produtos', v, 'c.TOTAL_PRODUTOS'),
		total_servicos: c.moeda('Total dos serviços', v, 'c.TOTAL_SERVICOS'),
		desconto: c.moeda('Desconto', v, '(c.DESC_PROD + c.DESC_SERV)'),
		valor_frete: c.moeda('Frete', v, 'c.VALOR_FRETE'),
		total_ipi: c.moeda('IPI', v, 'c.TOTAL_IPI'),
		total_icms_st: c.moeda('ICMS ST', v, 'c.TOTAL_ICMS_ST'),
		outras_despesas: c.moeda('Seguro e outras despesas', v, '(c.VALOR_SEGURO + c.OUTRAS_DESPESAS)'),
		itens: c.quantidade('Itens de produto', v, `(SELECT COUNT(*) FROM ${c.PRI()}.pro_comp i WHERE i.ORDEM = c.CODIGO)`),
	};
}

async function listas(req) {
	const opcoes = await tela.opcoes('pedido');
	const r = c.doCatalogo(catalogoPublico(tela.campos(), () => true).map((x) => (opcoes[x.campo] ? { ...x, opcoes: opcoes[x.campo] } : x)));
	r.listas.filial = await c.soLiberadas(req, r.listas.filial);
	return r;
}

/** Os pedidos que o usuário vê na tela Pedidos de compra. Usado também pela fonte dos itens. */
async function acesso(req) {
	const p = PEDIDO.consultar;
	if (!(await helper.verificarPermissao(p.codigo, req.userId))) return { negado: regras.avisoPermissao(p), permissao: p.codigo };
	const visivel = c.semAnd(await regras.visibilidade(req, 'c'));
	return { onde: [PEDIDO.condicao('c'), ...(visivel ? [`(${visivel})`] : [])], aviso: await c.avisoEmpresas(req) };
}

const OPCOES = { incluir_cancelados: { rotulo: 'Incluir pedidos cancelados' } };
const condicoes = (opcoes = {}) => (opcoes.incluir_cancelados === 'S' ? [] : ["c.SITUACAO <> 'CA'"]);
const JUNCOES = () => `
	LEFT JOIN ${c.PUB()}.cad_forn f ON f.CODIGO = c.FORNECEDOR
	LEFT JOIN ${c.PUB()}.cad_vend v ON v.CODIGO = c.COMPRADOR`;

module.exports = {
	chave: 'pedidos_compra', nome: 'Pedidos de compra', modulo: 'Compras', nivel: 'pedido de compra',
	descricao: 'Pedidos feitos aos fornecedores, com comprador, situação, entrega e totais.',
	registro: ['c.CODIGO'],
	inicial: { colunas: ['pedido', 'data_pedido', 'fornecedor', 'comprador', 'previsao_entrega', 'situacao', 'total_geral'], totais: [{ campo: 'total_geral', funcao: 'soma' }] },
	datas: DATAS, opcoes: OPCOES, condicoes, campos, listas, acesso,
	filtros: () => tela.campos(),
	de: () => `${c.PRI()}.cad_comp c${JUNCOES()}`,
	camposDoPedido, JUNCOES, ABERTO,
};
