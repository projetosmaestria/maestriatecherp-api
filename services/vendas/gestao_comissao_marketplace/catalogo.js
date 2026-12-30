const t = require('./tabelas');
const { deRotulos } = require('../filtro_lista');
const { ORIGEM_SQL } = require('./regras');

/*
 * Colunas da grid do Gerenciador de Comissão Marketplace: as da consulta do desktop (cadastro, pedido, código
 * interno, tipo, marketplace, integração, parcela, base, comissão, %, liberação, pagamento, cancelamento, forma de
 * lançamento e identificado na conciliação) e as que a tela tem a mais (empresa, origem e tipo de lançamento).
 */
function colunas() {
	return {
		cadastro: { rotulo: 'Cadastro', grupo: 'Comissão', tipo: 'data_hora', padrao: true, dado: 'cadastro', ordem: 'cadastro' },
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'pedido', padrao: true, fixa: true, dado: 'pedido', ordem: 'pedido' },
		tipo: { rotulo: 'Tipo', grupo: 'Comissão', tipo: 'tipo', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		vendedor: { rotulo: 'Vendedor/marketplace', grupo: 'Comissão', tipo: 'vendedor', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor' },
		api: { rotulo: 'Integração', grupo: 'Comissão', tipo: 'texto', padrao: true, dado: 'api_nome', ordem: 'api' },
		base: { rotulo: 'Base (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'base', ordem: 'base' },
		comissao: { rotulo: 'Comissão (R$)', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'comissao', ordem: 'comissao' },
		percentual: { rotulo: '%', grupo: 'Valores', tipo: 'percentual', padrao: true, dado: 'percentual' },
		origem: { rotulo: 'Origem', grupo: 'Comissão', tipo: 'origem', padrao: true, dado: 'origem_nome' },
		parcela: { rotulo: 'Parcela', grupo: 'Comissão', tipo: 'numero', dado: 'parcela' },
		liberacao: { rotulo: 'Liberação', grupo: 'Datas', tipo: 'data', dado: 'liberacao', ordem: 'liberacao' },
		pagamento: { rotulo: 'Pagamento', grupo: 'Datas', tipo: 'data', dado: 'pagamento', ordem: 'pagamento' },
		cancelamento: { rotulo: 'Cancelamento', grupo: 'Datas', tipo: 'data', dado: 'cancelamento' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		tipo_lancamento: { rotulo: 'Tipo de lançamento', grupo: 'Comissão', tipo: 'texto', dado: 'tipo_lancamento_nome' },
		identificado: { rotulo: 'Identificado na conciliação', grupo: 'Comissão', tipo: 'sn', dado: 'identificado_conciliacao' },
	};
}

/*
 * Campos do filtro avançado. Apelidos da lista (consulta.js): cm = comissao_marketplace, co = cad_orca, emp = empresas,
 * cv = cad_vend, tp = tipo de lançamento. `temPedido(coluna)` diz se este banco tem a coluna opcional no pedido.
 */
function campos(temPedido = () => true) {
	const data = (rotulo, coluna, grupo = 'Datas') => ({ rotulo, grupo, tipo: 'data', sql: `DATE(${coluna})` });
	const todos = {
		id: { rotulo: 'Código da comissão', grupo: 'Comissão', tipo: 'numero', sql: 'cm.ID' },
		tipo: { rotulo: 'Tipo', grupo: 'Comissão', tipo: 'lista', valorTexto: true, sql: 'cm.TIPO' },
		api: { rotulo: 'Integração', grupo: 'Comissão', tipo: 'lista', valorTexto: true, sql: 'cm.API_INTEGRACAO' },
		origem: { rotulo: 'Origem', grupo: 'Comissão', tipo: 'lista', valorTexto: true, sql: ORIGEM_SQL, semValor: '(1 = 0)' },
		parcela: { rotulo: 'Parcela', grupo: 'Comissão', tipo: 'numero', sql: 'cm.PARCELA' },
		tipo_lancamento: { rotulo: 'Tipo de lançamento', grupo: 'Comissão', tipo: 'texto', sql: 'tp.DESCRICAO' },
		tipo_valor: { rotulo: 'Débito/crédito', grupo: 'Comissão', tipo: 'lista', valorTexto: true, sql: 'tp.TIPO_VALOR' },
		vendedor_codigo: { rotulo: 'Código do vendedor', grupo: 'Vendedor/marketplace', tipo: 'numero', sql: 'cm.VENDEDOR_MARKETPLACE_ID' },
		vendedor: {
			rotulo: 'Vendedor/marketplace', grupo: 'Vendedor/marketplace', tipo: 'texto', sql: 'cv.NOME',
			algumTexto: (condicao) => `COALESCE((${condicao('cv.NOME')} OR ${condicao('cv.APELIDO')}), 0)`,
		},
		base: { rotulo: 'Base de cálculo', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cm.VALOR_BASE_CALCULO' },
		comissao: { rotulo: 'Valor da comissão', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'cm.VALOR_COMISSAO' },
		percentual: {
			rotulo: '% da comissão', grupo: 'Valores', tipo: 'numero', unidade: '%',
			sql: 'IF(cm.VALOR_BASE_CALCULO <> 0, ROUND(cm.VALOR_COMISSAO / cm.VALOR_BASE_CALCULO * 100, 2), 0)',
		},
		cadastro: data('Cadastro da comissão', 'cm.DATA_CADASTRO'),
		liberacao: data('Liberação', 'cm.DATA_LIBERACAO_COMISSAO'),
		pagamento: data('Pagamento', 'cm.DATA_PAGAMENTO_COMISSAO'),
		cancelamento: data('Cancelamento', 'cm.DATA_CANCELAMENTO_COMISSAO'),
		conciliada: { rotulo: 'Vinculada à conciliação financeira', grupo: 'Conciliação', tipo: 'sn', sql: "IF(cm.CONCILIACAO_FINANCEIRO_MKTP_ID > 0, 'S', 'N')" },
		identificado_conciliacao: { rotulo: 'Identificada na conciliação', grupo: 'Conciliação', tipo: 'sn', sql: 'cm.IDENTIFICADO_CONCILIACAO' },
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'numero', sql: 'cm.PEDIDO_ID' },
		id_interna: { rotulo: 'Código interno do pedido', grupo: 'Pedido', tipo: 'texto', coluna: 'ID_INTERNA', sql: 'co.ID_INTERNA' },
		pedido_cadastro: data('Cadastro do pedido', 'co.DATA_CADASTRO', 'Pedido'),
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'lista', sql: 'co.FILIAL' },
	};
	return Object.fromEntries(Object.entries(todos).filter(([, c]) => !c.coluna || temPedido(c.coluna)));
}

/** Opções das listas do filtro avançado (as empresas vêm já limitadas às liberadas ao usuário). */
const opcoes = (empresas = []) => ({
	tipo: deRotulos(t.TIPOS), api: deRotulos(t.APIS), origem: deRotulos(t.ORIGENS), tipo_valor: deRotulos(t.TIPOS_VALOR),
	empresa: empresas.map((e) => ({ valor: e.codigo, texto: e.texto })),
});

/** Filtros prontos do menu "Filtros salvos". */
const ATALHOS = [
	{ nome: 'Liberadas e não pagas', definicao: { op: 'E', itens: [{ campo: 'liberacao', operador: 'preenchido' }, { campo: 'pagamento', operador: 'vazio' }, { campo: 'cancelamento', operador: 'vazio' }] } },
	{ nome: 'Canceladas', definicao: { op: 'E', itens: [{ campo: 'cancelamento', operador: 'preenchido' }] } },
	{ nome: 'Não identificadas na conciliação', definicao: { op: 'E', itens: [{ campo: 'identificado_conciliacao', operador: 'nao' }] } },
];

module.exports = { colunas, campos, opcoes, ATALHOS };
