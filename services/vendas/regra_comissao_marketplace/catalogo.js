const t = require('./tabelas');
const { deRotulos } = require('../filtro_lista');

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

/*
 * Campos do filtro avançado. Apelido da lista (consulta.js): a = regra_comis_marketplace. `tem(coluna)` diz se este
 * banco tem a coluna (versões antigas do desktop não têm todas): sem ela o campo não entra no catálogo.
 */
function campos(bd, tem = () => true) {
	const aplicacao = (d) => ({ rotulo: d.rotulo, grupo: 'Aplicação', tipo: 'lista', valorTexto: true, coluna: d.coluna, sql: `a.${d.coluna}` });
	const sn = (rotulo, coluna) => ({ rotulo, grupo: 'Opções', tipo: 'sn', sql: `a.${coluna}` });
	const ITENS = {
		empresa: ['empresas', '', 'Empresa/filial específica', `${bd.PRI}.empresas`, 'FILIAL', ['RAZAO_SOCIAL', 'NOME_FANTASIA', 'NOME_REDUZ']],
		regiao: ['regioes', '', 'Região específica', `${bd.PUB}.regioes`, 'CODIGO', ['NOME']],
		vendedor: ['vendedores', '', 'Vendedor/canal específico', `${bd.PUB}.cad_vend`, 'CODIGO', ['NOME', 'APELIDO']],
		forma_pagamento: ['formas_pagamento', '', 'Forma de pagamento específica', `${bd.PUB}.cad_fpgt`, 'CODIGO', ['DESCRICAO']],
		produto: ['produtos', 'P', 'Produto específico', `${bd.PUB}.cad_prod`, 'CODIGO', ['DESCRICAO', 'NUM_ORIGINAL']],
		marca: ['produtos', 'M', 'Marca específica', `${bd.PUB}.cad_pmar`, 'CODIGO', ['DESCRICAO']],
		grupo: ['produtos', 'G', 'Grupo de produtos específico', `${bd.PUB}.cad_pgru`, 'CODIGO', ['NOME']],
	};
	const item = ([dimensao, lista, rotulo, tabela, codigo, nomes]) => {
		const dim = t.DIMENSAO[dimensao];
		const def = dim.listas[lista];
		// Só a lista em uso: trocar a aplicação para "Geral" não pode deixar a regra aparecer pelos itens antigos
		const emUso = `a.${dim.coluna} = 'E'${dim.sub ? ` AND a.${dim.sub} = '${lista}'` : ''}`;
		const algumTexto = (condicao) => `(${emUso} AND EXISTS (SELECT 1 FROM ${bd.PRI}.${def.tabela} i INNER JOIN ${tabela} x ON x.${codigo} = i.${def.campo}
			WHERE i.REGRA_ID = a.ID AND (${nomes.map((n) => condicao(`x.${n}`)).join(' OR ')})))`;
		return {
			rotulo, grupo: 'Itens da aplicação', tipo: 'texto', sql: 'NULL', algumTexto, colunas: [dim.coluna, dim.sub].filter(Boolean),
			semValor: `(NOT (${emUso} AND EXISTS (SELECT 1 FROM ${bd.PRI}.${def.tabela} i WHERE i.REGRA_ID = a.ID)))`,
		};
	};
	const todos = {
		id: { rotulo: 'Código', grupo: 'Regra', tipo: 'numero', sql: 'a.ID' },
		descricao: { rotulo: 'Descrição', grupo: 'Regra', tipo: 'texto', sql: 'a.DESCRICAO' },
		tipo_regra: { rotulo: 'Tipo de regra', grupo: 'Regra', tipo: 'lista', valorTexto: true, coluna: 'TIPO_REGRA', sql: 'a.TIPO_REGRA' },
		ativo: { rotulo: 'Ativa', grupo: 'Regra', tipo: 'sn', sql: 'a.ATIVO' },
		perc_comissao: { rotulo: '% comissão', grupo: 'Regra', tipo: 'numero', unidade: '%', sql: 'a.PERC_COMISSAO' },
		data_inicio: { rotulo: 'Início da validade', grupo: 'Datas', tipo: 'data', sql: 'a.DATA_VALIDADE_INICIO' },
		data_fim: { rotulo: 'Fim da validade', grupo: 'Datas', tipo: 'data', sql: 'a.DATA_VALIDADE_FIM' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'a.DATA_CADASTRO' },
		considerar_cancelamento: sn('Considera cancelamento', 'CONSIDERAR_CANCELAMENTO'),
		considerar_base_frete: sn('Considera a base no frete', 'CONSIDERAR_BASE_FRETE'),
		permitir_aplicacao_conjunta: sn('Permite aplicação conjunta', 'PERMITIR_APLICACAO_CONJUNTA'),
		frete_por_conta: { rotulo: 'Frete por conta', grupo: 'Frete', tipo: 'lista', valorTexto: true, coluna: 'FRETE_POR_CONTA', sql: 'a.FRETE_POR_CONTA' },
		perc_rateio_frete: { rotulo: '% rateio do frete (empresa)', grupo: 'Frete', tipo: 'numero', unidade: '%', coluna: 'PERC_RATEIO_FRETE_EMPRESA', sql: 'a.PERC_RATEIO_FRETE_EMPRESA' },
		coparticipacao_desconto: { rotulo: '% coparticipação desconto', grupo: 'Regra', tipo: 'numero', unidade: '%', coluna: 'PERCENTUAL_COPARTICIP_DESCONTO', sql: 'a.PERCENTUAL_COPARTICIP_DESCONTO' },
		...Object.fromEntries(t.DIMENSOES.map((d) => [`aplic_${d.chave}`, aplicacao(d)])),
		...Object.fromEntries(Object.entries(ITENS).map(([chave, def]) => [`item_${chave}`, item(def)])),
	};
	return Object.fromEntries(Object.entries(todos).filter(([, c]) => (c.colunas || [c.coluna]).every((x) => !x || tem(x))));
}

/** Opções das listas do filtro avançado. */
const opcoes = () => ({
	tipo_regra: deRotulos(t.TIPOS_REGRA), frete_por_conta: deRotulos(t.FRETE_POR_CONTA),
	...Object.fromEntries(t.DIMENSOES.map((d) => [`aplic_${d.chave}`, d.aplicacoes.map((valor) => ({ valor, texto: t.APLICACOES[valor] }))])),
});

/** Filtros prontos do menu "Filtros salvos". */
const ATALHOS = [
	{ nome: 'Cadastradas nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
	{ nome: 'Ativas sem comissão', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'perc_comissao', operador: 'igual', valor: 0 }] } },
	{ nome: 'Para vendedores/canais específicos', definicao: { op: 'E', itens: [{ campo: 'aplic_vendedores', operador: 'em', valor: ['E'] }] } },
];

module.exports = { colunas, campos, opcoes, ATALHOS };
