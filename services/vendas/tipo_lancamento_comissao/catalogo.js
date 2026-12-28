const t = require('./tabelas');
const { deRotulos } = require('../filtro_lista');

/*
 * Colunas da grid dos Tipos de Lançamento de Comissão Marketplace: as da consulta do desktop (código, descrição, API
 * de integração, forma de lançamento, tipo de comissão, tipo de conciliação, D/C, ativo, fornecedor, plano financeiro,
 * centro de custo, tipo de pagamento, conta e data de cadastro).
 */
function colunas() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Tipo', tipo: 'descricao', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		layout: { rotulo: 'API de integração', grupo: 'Tipo', tipo: 'texto', padrao: true, dado: 'layout_nome', ordem: 'layout' },
		forma_lancamento: { rotulo: 'Forma de lançamento', grupo: 'Tipo', tipo: 'texto', padrao: true, dado: 'forma_lancamento_nome', ordem: 'forma_lancamento' },
		tipo_conciliacao: { rotulo: 'Tipo de conciliação', grupo: 'Tipo', tipo: 'texto', padrao: true, dado: 'tipo_conciliacao_nome', ordem: 'tipo_conciliacao' },
		tipo_comissao: { rotulo: 'Tipo de comissão', grupo: 'Tipo', tipo: 'texto', padrao: true, dado: 'tipo_comissao_nome', ordem: 'tipo_comissao' },
		tipo_valor: { rotulo: 'D/C', grupo: 'Tipo', tipo: 'debito_credito', padrao: true, dado: 'tipo_valor', ordem: 'tipo_valor' },
		ativo: { rotulo: 'Situação', grupo: 'Tipo', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },
		id: { rotulo: 'Código', grupo: 'Tipo', tipo: 'numero', dado: 'id', ordem: 'id' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Financeiro', tipo: 'cadastro', dado: 'fornecedor_nome' },
		plano_financeiro: { rotulo: 'Plano financeiro', grupo: 'Financeiro', tipo: 'cadastro', dado: 'plano_financeiro_nome' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Financeiro', tipo: 'cadastro', dado: 'centro_custo_nome' },
		tipo_pagamento: { rotulo: 'Tipo de pagamento', grupo: 'Financeiro', tipo: 'cadastro', dado: 'tipo_pagamento_nome' },
		conta: { rotulo: 'Conta', grupo: 'Financeiro', tipo: 'cadastro', dado: 'conta_nome' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Tipo', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

/*
 * Campos do filtro avançado. Apelidos da lista (consulta.js): a = tipo_lancamento_comis_marketplace, f = cad_forn,
 * p = plano_financeiro, c = centro_custo, tp = tip_rece, ct = ct_mvto.
 */
function campos(bd) {
	const lista = (rotulo, coluna, grupo = 'Tipo de lançamento') => ({ rotulo, grupo, tipo: 'lista', valorTexto: true, sql: `TRIM(a.${coluna})`, semValor: `(COALESCE(TRIM(a.${coluna}), '') = '')` });
	const codigo = (rotulo, coluna) => ({ rotulo, grupo: 'Financeiro', tipo: 'numero', sql: `a.${coluna}` });
	const nome = (rotulo, sql) => ({ rotulo, grupo: 'Financeiro', tipo: 'texto', sql });
	return {
		id: { rotulo: 'Código', grupo: 'Tipo de lançamento', tipo: 'numero', sql: 'a.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Tipo de lançamento', tipo: 'texto', sql: 'a.DESCRICAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Tipo de lançamento', tipo: 'sn', sql: 'a.ATIVO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Tipo de lançamento', tipo: 'data', sql: 'a.DATA_CADASTRO' },
		layout: lista('API de integração', 'LAYOUT_MARKETPLACE_CONCILIACAO'),
		forma_lancamento: lista('Forma de lançamento', 'FORMA_LANCAMENTO'),
		tipo_comissao: lista('Tipo de comissão', 'TIPO_COMISSAO_MARKETPLACE'),
		tipo_conciliacao: lista('Tipo de conciliação', 'TIPO_CONCILIACAO'),
		tipo_valor: lista('Débito/crédito', 'TIPO_VALOR'),
		fornecedor_codigo: codigo('Código do fornecedor', 'FORNECEDOR_ID'),
		fornecedor: { ...nome('Fornecedor', 'f.RAZAO_SOCIAL'), algumTexto: (condicao) => `COALESCE((${condicao('f.RAZAO_SOCIAL')} OR ${condicao('f.NOME_FANTASIA')}), 0)` },
		plano_financeiro_codigo: codigo('Código do plano financeiro', 'PLANO_FINANCEIRO_ID'),
		plano_financeiro: nome('Plano financeiro', 'p.NOME'),
		centro_custo_codigo: codigo('Código do centro de custo', 'CENTRO_CUSTO_ID'),
		centro_custo: nome('Centro de custo', 'c.NOME'),
		tipo_pagamento_codigo: codigo('Código do tipo de pagamento', 'TIPO_PAGAMENTO_ID'),
		tipo_pagamento: nome('Tipo de pagamento', 'tp.NOME'),
		conta_codigo: codigo('Código da conta', 'CONTA_ID'),
		conta: nome('Conta', 'ct.NOME'),
		em_uso: {
			rotulo: 'Usado em comissões', grupo: 'Tipo de lançamento', tipo: 'sn', ajuda: 'Alguma comissão de pedido usa o tipo.',
			sql: `IF(EXISTS (SELECT 1 FROM ${bd.PRI}.comissao_marketplace cm WHERE cm.TIPO_LANCAMENTO_ID = a.ID), 'S', 'N')`,
		},
	};
}

/** Opções das listas: as que o banco aceita (as mesmas da tela). */
const opcoes = (daTela) => Object.fromEntries(Object.keys(t.ENUMS).map((campo) => [campo, daTela[campo] || deRotulos(t.ENUMS[campo].rotulos)]));

/** Filtros prontos do menu "Filtros salvos". */
const ATALHOS = [
	{ nome: 'Manuais ativos', definicao: { op: 'E', itens: [{ campo: 'forma_lancamento', operador: 'em', valor: ['MANUAL'] }, { campo: 'ativo', operador: 'sim' }] } },
	{ nome: 'Sem plano financeiro', definicao: { op: 'E', itens: [{ campo: 'plano_financeiro', operador: 'vazio' }] } },
	{ nome: 'Nunca usados', definicao: { op: 'E', itens: [{ campo: 'em_uso', operador: 'nao' }] } },
];

module.exports = { colunas, campos, opcoes, ATALHOS };
