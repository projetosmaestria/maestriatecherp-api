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

module.exports = { colunas };
