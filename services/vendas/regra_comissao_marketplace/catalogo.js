/*
 * Colunas da grid das Regras de Comissão Marketplace: as da consulta do desktop (código, descrição, % comissão,
 * validade, as opções, a aplicação de cada lista, o frete e a data de cadastro) e a prioridade no cálculo.
 */
function colunas() {
	return {
		prioridade: { rotulo: 'Prior.', grupo: 'Regra', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'descricao', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		tipo_regra: { rotulo: 'Tipo', grupo: 'Regra', tipo: 'texto', padrao: true, dado: 'tipo_regra_nome', ordem: 'tipo_regra' },
		perc_comissao: { rotulo: 'Comissão', grupo: 'Regra', tipo: 'comissao', padrao: true, dado: 'perc_comissao', ordem: 'perc_comissao' },
		validade: { rotulo: 'Validade', grupo: 'Regra', tipo: 'validade', padrao: true, dado: 'data_fim', ordem: 'data_fim' },
		produtos: { rotulo: 'Produtos', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'produtos' },
		vendedores: { rotulo: 'Vendedores/canais', grupo: 'Aplicação', tipo: 'aplicacao', padrao: true, dado: 'vendedores' },
		outras: { rotulo: 'Outras aplicações', grupo: 'Aplicação', tipo: 'outras', padrao: true, dado: 'outras' },
		id: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', dado: 'id', ordem: 'id' },
		empresas: { rotulo: 'Empresas', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'empresas' },
		regioes: { rotulo: 'Regiões', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'regioes' },
		formas_pagamento: { rotulo: 'Formas de pagamento', grupo: 'Aplicação', tipo: 'aplicacao', dado: 'formas_pagamento' },
		frete: { rotulo: 'Frete por conta', grupo: 'Cálculo', tipo: 'frete', dado: 'frete_por_conta_nome' },
		coparticipacao_desconto: { rotulo: 'Coparticipação desconto', grupo: 'Cálculo', tipo: 'percentual', dado: 'coparticipacao_desconto' },
		permitir_aplicacao_conjunta: { rotulo: 'Aplicação conjunta', grupo: 'Cálculo', tipo: 'sn', dado: 'permitir_aplicacao_conjunta' },
		considerar_cancelamento: { rotulo: 'Considera cancelamento', grupo: 'Cálculo', tipo: 'sn', dado: 'considerar_cancelamento' },
		considerar_base_frete: { rotulo: 'Base no frete', grupo: 'Cálculo', tipo: 'sn', dado: 'considerar_base_frete' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Regra', tipo: 'data', dado: 'data_cadastro' },
	};
}

module.exports = { colunas };
