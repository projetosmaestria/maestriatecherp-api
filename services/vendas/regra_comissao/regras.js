const b = require('../../financeiro/baixa/banco');

/*
 * Regras de aplicação de comissão (SAX desktop: VENDAS/RegrasComis.pas e CadRegraComis.pas, permissão 360).
 * Funções puras: a definição das dimensões de aplicação, a conferência e normalização do que a tela manda, o
 * conflito com outra regra e a prioridade. Quem lê e grava é consulta.js / gravacao.js.
 *
 * Cada dimensão é Geral (vale para todos) ou Específica (vale para a lista de itens em itens_regra_comis, com o TIPO
 * da dimensão). Clientes e produtos também têm a aplicação Condicional; produtos e serviços podem ser "não
 * aplicável". Algumas dimensões têm mais de uma lista (clientes, regiões ou subregiões no mesmo TIPO 'R'; produtos
 * por classificação fiscal, grupo, marca, produto ou subgrupo no TIPO 'P'), escolhida pela coluna SUBAPLIC_*.
 */

/** Listas possíveis de cada dimensão (código da SUBAPLIC → rótulo, tabela do nome, se o item leva AUX). */
const DIMENSOES = [
	{ chave: 'clientes', rotulo: 'Clientes, regiões e subregiões', coluna: 'APLIC_REG', sub: 'SUBAPLIC_REG', item: 'R', aplicacoes: ['G', 'C', 'E'],
		listas: { C: { rotulo: 'Clientes', busca: 'cliente' }, R: { rotulo: 'Regiões', busca: 'regiao' }, S: { rotulo: 'Subregiões', busca: 'subregiao' } }, padraoLista: 'C' },
	{ chave: 'centros', rotulo: 'Centros de custo', coluna: 'APLIC_CENTR', item: 'E', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Centros de custo', busca: 'centro' } } },
	{ chave: 'transacoes', rotulo: 'Transações', coluna: 'APLIC_TRANS', item: 'T', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Transações', busca: 'transacao', aux: true } } },
	{ chave: 'empresas', rotulo: 'Empresas', coluna: 'APLICACAO_EMPRESAS', item: 'EMPRESA', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Empresas', busca: 'empresa' } } },
	{ chave: 'series', rotulo: 'Séries', coluna: 'APLIC_SERIES', item: 'I', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Séries', busca: 'serie', aux: true } } },
	{ chave: 'pagamentos', rotulo: 'Formas de pagamento', coluna: 'APLIC_PGTO', item: 'F', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Formas de pagamento', busca: 'forma_pagamento' } } },
	{ chave: 'tipos_recebimento', rotulo: 'Tipos de recebimento', coluna: 'APLICAVEL_TIPO_RECEBIMENTO', item: 'TR', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Tipos de recebimento', busca: 'tipo_recebimento' } } },
	{ chave: 'vendedores', rotulo: 'Vendedores e indicações', coluna: 'APLIC_VEND', item: 'V', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Vendedores', busca: 'vendedor' } } },
	{ chave: 'tabelas', rotulo: 'Tabelas de preço', coluna: 'APLIC_TAB', item: 'B', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Tabelas de preço', busca: 'tabela' } } },
	{ chave: 'produtos', rotulo: 'Produtos', coluna: 'APLIC_PROD', sub: 'SUBAPLIC_PROD', item: 'P', aplicacoes: ['N', 'G', 'C', 'E'],
		listas: {
			C: { rotulo: 'Classificações fiscais', busca: 'class_fiscal' }, G: { rotulo: 'Grupos de produtos', busca: 'grupo' }, M: { rotulo: 'Marcas', busca: 'marca' },
			P: { rotulo: 'Produtos', busca: 'produto' }, S: { rotulo: 'Subgrupos de produtos', busca: 'subgrupo', aux: true },
		}, padraoLista: 'P' },
	{ chave: 'servicos', rotulo: 'Serviços', coluna: 'APLIC_SERV', sub: 'SUBAPLIC_SERV', item: 'S', aplicacoes: ['N', 'G', 'E'],
		listas: { G: { rotulo: 'Grupos de serviços', busca: 'grupo_servico' }, S: { rotulo: 'Serviços', busca: 'servico' } }, padraoLista: 'S' },
];
const DIMENSAO = Object.fromEntries(DIMENSOES.map((d) => [d.chave, d]));
const APLICACOES = { G: 'Geral', C: 'Condicional', E: 'Específica', N: 'Não aplicável' };

const OPCOES = {
	dominio: [['*', '(Indiferente)'], ['E', 'Estadual'], ['I', 'Interestadual'], ['N', 'Internacional']],
	pessoa: [['*', '(Indiferente)'], ['F', 'Física'], ['J', 'Jurídica']],
	consumidor_final: [['*', '(Indiferente)'], ['N', 'Não'], ['S', 'Sim']],
	atividade: [['*', '(Indiferente)'], ['D', 'Distribuidora'], ['I', 'Indústria'], ['O', 'O.N.G.'], ['M', 'Órgão público municipal'], ['E', 'Órgão público estadual'],
		['F', 'Órgão público federal'], ['P', 'Prestadora de serviços'], ['R', 'Revendedora'], ['U', '(Outro)']],
	sinal: [['=', '='], ['>=', '≥'], ['<=', '≤'], ['>', '>'], ['<', '<']],
	tipos_produto: ['Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para constr./reforma', 'Material para escritório',
		'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação'],
};
const VALIDOS = Object.fromEntries(Object.entries(OPCOES).filter(([, v]) => Array.isArray(v[0])).map(([k, v]) => [k, new Set(v.map(([c]) => c))]));

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}
const r = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const umDe = (v, lista, padrao) => (lista.includes(v) ? v : padrao);

/** Itens de uma lista: códigos (ou { codigo, aux } nas listas com AUX), sem repetir. */
function itensDaLista(brutos, comAux) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos : []) {
		const codigo = inteiro(typeof x === 'object' && x !== null ? x.codigo : x);
		const aux = comAux ? inteiro(typeof x === 'object' && x !== null ? x.aux : 0) : 0;
		if (!codigo) continue;
		const k = `${codigo}/${aux}`;
		if (vistos.has(k)) continue;
		vistos.add(k);
		saida.push({ codigo, aux });
	}
	return saida;
}

/**
 * Regra conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_comis), itens: [{ tipo, codigo, aux }], faixas: [{ ate, percentual }], aplicacao }.
 */
function normalizar(d) {
	const problemas = [];
	const descricao = texto(d.descricao);
	if (!descricao) problemas.push('Informe a descrição.');
	if (descricao.length > 100) problemas.push('A descrição vai até 100 caracteres.');
	const comissao = numero(d.comissao);
	if (!Number.isFinite(comissao) || comissao < 0 || comissao > 100) problemas.push('Informe a comissão entre 0 e 100%.');
	const incidencia = d.incidencia === undefined || d.incidencia === '' ? 100 : numero(d.incidencia);
	if (!Number.isFinite(incidencia) || incidencia <= 0 || incidencia > 100) problemas.push('A incidência na base de cálculo vai de 0,01 a 100%.');
	const lbv = numero(d.lbv_base);
	if (!Number.isFinite(lbv) || lbv < 0 || lbv > 9999999) problemas.push('Informe uma LBV base válida.');

	const ap = d.aplicacao || {};
	const colunas = {
		DESCRICAO: descricao, COMISSAO: r(comissao), TIPO_PERC: umDe(d.tipo_percentual, ['F', 'V'], 'F'), USAR_LBV: 'N', LBV_BASE: r(lbv, 3),
		INCIDENCIA: r(incidencia), LIMIT_COMIS: sn(d.limitar_teto), VENDA_COMPART: d.venda_compartilhada === 'C' ? 'C' : 'G',
		BASE_COMPART: d.base_compartilhada === 'R' ? 'R' : 'D', INDICACAO: sn(d.indicacao), GERAR_CREDITO: sn(d.gerar_credito),
		DESCONTAR_ICMS_BASE_CALCULO: sn(d.descontar_icms_base), COMISSAO_POR_FAIXA_DE_VALOR: sn(d.faixa_valor),
	};
	// Como no desktop (ComboTipoChange), a LBV só vale para o percentual variável
	if (colunas.TIPO_PERC === 'V') colunas.USAR_LBV = sn(d.usar_lbv);
	const itens = [];
	const aplicacao = {};
	for (const dim of DIMENSOES) {
		const a = ap[dim.chave] || {};
		const tipo = umDe(a.tipo, dim.aplicacoes, dim.aplicacoes.includes('G') ? 'G' : dim.aplicacoes[0]);
		const lista = dim.sub ? umDe(a.lista, Object.keys(dim.listas), dim.padraoLista) : '';
		const def = dim.listas[lista];
		colunas[dim.coluna] = tipo;
		if (dim.sub) colunas[dim.sub] = tipo === 'E' ? lista : dim.padraoLista;
		const lidos = tipo === 'E' ? itensDaLista(a.itens, !!def.aux) : [];
		if (tipo === 'E' && !lidos.length) problemas.push(`${dim.rotulo}: escolha ao menos um item na lista (aplicação específica).`);
		lidos.forEach((x) => itens.push({ tipo: dim.item, ...x }));
		aplicacao[dim.chave] = { tipo, lista: dim.sub ? colunas[dim.sub] : '', itens: lidos };
	}
	if (colunas.APLIC_PROD === 'N' && colunas.APLIC_SERV === 'N') problemas.push('A regra precisa valer para produtos e/ou serviços.');

	// Clientes condicional: domínio, pessoa, consumidor final e tipo de empresa
	const cc = (ap.clientes && ap.clientes.condicional) || {};
	const condicionalCli = colunas.APLIC_REG === 'C';
	colunas.DOMINIO = condicionalCli ? umDe(cc.dominio, [...VALIDOS.dominio], '*') : '*';
	colunas.PESSOA = condicionalCli ? umDe(cc.pessoa, [...VALIDOS.pessoa], '*') : '*';
	colunas.CONSUM_FINAL = condicionalCli ? umDe(cc.consumidor_final, [...VALIDOS.consumidor_final], '*') : '*';
	colunas.ATIV_EMPR = condicionalCli ? umDe(cc.atividade, [...VALIDOS.atividade], '*') : '*';

	// Produtos condicional: grupo, subgrupo, marca, classificação fiscal, fornecedor e os tipos de produto
	const pc = (ap.produtos && ap.produtos.condicional) || {};
	const condicionalProd = colunas.APLIC_PROD === 'C';
	colunas.GRUPO = condicionalProd ? inteiro(pc.grupo) : 0;
	colunas.SUBGRUPO = condicionalProd ? inteiro(pc.subgrupo) : 0;
	colunas.MARCA = condicionalProd ? inteiro(pc.marca) : 0;
	colunas.CLASS_FISCAL = condicionalProd ? inteiro(pc.classificacao_fiscal) : 0;
	colunas.FORNECEDOR = condicionalProd ? inteiro(pc.fornecedor) : 0;
	const tipos = Array.isArray(pc.tipos) ? pc.tipos : [];
	colunas.TIPO_PROD = condicionalProd ? OPCOES.tipos_produto.map((_, i) => (tipos[i] ? 'S' : 'N')).join('') : 'NNNNNNNNNN';
	if (condicionalProd && !colunas.TIPO_PROD.includes('S')) problemas.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO && !colunas.GRUPO) problemas.push('Produtos (condicional): escolha o grupo do subgrupo.');

	// Condições: rentabilidade, desconto, ICMS e prazo
	const c = d.condicoes || {};
	const condicao = (chave, rotulo, { tipo = true, sinal = true } = {}) => {
		const x = c[chave] || {};
		const ativo = sn(x.ativo);
		const valor = numero(x.valor);
		if (ativo === 'S' && (!Number.isFinite(valor) || valor < 0)) problemas.push(`${rotulo}: informe um valor válido.`);
		return { ativo, tipo: tipo ? (x.tipo === 'V' ? 'V' : 'P') : 'P', sinal: sinal ? umDe(x.sinal, [...VALIDOS.sinal], '=') : '=', valor: ativo === 'S' ? r(valor) : 0 };
	};
	const rent = condicao('rentabilidade', 'Rentabilidade');
	Object.assign(colunas, { RENTAB: rent.ativo, RENTAB_TIPO: rent.tipo, RENTAB_SINAL: rent.sinal, RENTAB_VAL: rent.valor });
	const icms = condicao('icms', 'ICMS');
	Object.assign(colunas, { ICMS: icms.ativo, ICMS_TIPO: icms.tipo, ICMS_SINAL: icms.sinal, ICMS_VAL: icms.valor });
	const prazo = condicao('prazo', 'Prazo', { tipo: false });
	Object.assign(colunas, { PRAZO: prazo.ativo, PRAZO_SINAL: prazo.sinal, PRAZO_VAL: prazo.valor });
	const ds = c.desconto || {};
	const descAtivo = sn(ds.ativo);
	const descIni = numero(ds.inicial);
	const descFim = numero(ds.final);
	if (descAtivo === 'S') {
		if (!Number.isFinite(descIni) || !Number.isFinite(descFim) || descIni < 0 || descFim < 0) problemas.push('Desconto: informe a faixa de desconto.');
		else if (descFim < descIni) problemas.push('Desconto: o valor final deve ser maior ou igual ao inicial.');
	}
	Object.assign(colunas, {
		DESCONTO: descAtivo, DESC_TIPO: ds.tipo === 'V' ? 'V' : 'P', DESC_VAL_INICIAL: descAtivo === 'S' ? r(descIni) : 0, DESC_VAL_FINAL: descAtivo === 'S' ? r(descFim) : 0,
		TIPOVALORCALCULODESCONTO: ds.base === 'U' ? 'U' : 'T',
	});

	// Faixas de valor: só as preenchidas, em ordem crescente de valor (o cálculo usa a primeira que cobre o total)
	const faixas = [];
	if (colunas.COMISSAO_POR_FAIXA_DE_VALOR === 'S') {
		for (const f of Array.isArray(d.faixas) ? d.faixas : []) {
			const ate = numero(f.ate);
			const percentual = numero(f.percentual);
			if (!(ate > 0) && !(percentual > 0)) continue;
			if (!Number.isFinite(ate) || !(ate > 0)) problemas.push('Faixas de valor: informe o "valor até" de cada faixa.');
			else if (!Number.isFinite(percentual) || percentual < 0 || percentual > 100) problemas.push(`Faixa até ${b.moeda(ate)}: o percentual vai de 0 a 100%.`);
			else faixas.push({ ate: r(ate), percentual: r(percentual) });
		}
		faixas.sort((x, y) => x.ate - y.ate);
		if (!faixas.length) problemas.push('Faixas de valor: inclua ao menos uma faixa ou desligue a comissão por faixa de valor.');
		faixas.forEach((f, i) => { if (i && f.ate === faixas[i - 1].ate) problemas.push(`Faixas de valor: o valor ${b.moeda(f.ate)} se repete.`); });
	}
	if (problemas.length) throw erro(422, problemas.join(' '), [...new Set(problemas)]);
	return { colunas, itens, faixas, aplicacao };
}

// Colunas que, iguais, tornam duas regras candidatas a conflito (a mesma "chave" de aplicação e de condições)
const CHAVE_CONFLITO = ['APLIC_REG', 'SUBAPLIC_REG', 'APLIC_CENTR', 'APLIC_TRANS', 'APLICACAO_EMPRESAS', 'APLIC_SERIES', 'APLIC_PGTO',
	'APLICAVEL_TIPO_RECEBIMENTO', 'APLIC_VEND', 'APLIC_TAB', 'RENTAB', 'RENTAB_TIPO', 'RENTAB_SINAL', 'RENTAB_VAL', 'DESCONTO', 'DESC_TIPO',
	'DESC_VAL_INICIAL', 'DESC_VAL_FINAL', 'ICMS', 'ICMS_TIPO', 'ICMS_SINAL', 'ICMS_VAL', 'PRAZO', 'PRAZO_SINAL', 'PRAZO_VAL', 'GERAR_CREDITO',
	'VENDA_COMPART', 'INDICACAO'];

/**
 * Conflito entre a regra nova e outra (btnGravarClick do desktop, conferido regra a regra): mesma chave de aplicação
 * e de condições, os produtos ou os serviços se cruzam e, em cada dimensão específica, as listas têm algum item em
 * comum. `outra` = { colunas, itens }. Devolve [] (não conflita) ou a lista das dimensões em comum.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	const igual = (k) => String(a[k]) === String(o[k]) || (typeof a[k] === 'number' && Math.abs(a[k] - Number(o[k])) < 0.005);
	if (!CHAVE_CONFLITO.every(igual)) return [];
	const itensDe = (regra, tipo) => new Set(regra.itens.filter((x) => x.tipo === tipo).map((x) => `${x.codigo}/${x.aux || 0}`));
	const cruza = (dim) => {
		const s = itensDe(outra, dim.item);
		return [...itensDe(nova, dim.item)].some((k) => s.has(k));
	};
	const mesmoProduto = a.APLIC_PROD !== 'N' && a.APLIC_PROD === o.APLIC_PROD && a.SUBAPLIC_PROD === o.SUBAPLIC_PROD
		&& (a.APLIC_PROD !== 'C' || ['GRUPO', 'SUBGRUPO', 'MARCA', 'CLASS_FISCAL', 'FORNECEDOR'].every(igual)
			&& [...a.TIPO_PROD].some((t, i) => t === 'S' && String(o.TIPO_PROD || '')[i] === 'S'))
		&& (a.APLIC_PROD !== 'E' || cruza(DIMENSAO.produtos));
	const mesmoServico = a.APLIC_SERV !== 'N' && a.APLIC_SERV === o.APLIC_SERV && a.SUBAPLIC_SERV === o.SUBAPLIC_SERV
		&& (a.APLIC_SERV !== 'E' || cruza(DIMENSAO.servicos));
	if (!mesmoProduto && !mesmoServico) return [];
	const emComum = [];
	for (const dim of DIMENSOES.filter((x) => !['produtos', 'servicos'].includes(x.chave))) {
		if (a[dim.coluna] !== 'E') continue;
		if (!cruza(dim)) return [];
		emComum.push(dim.rotulo);
	}
	if (mesmoProduto && a.APLIC_PROD === 'E') emComum.push('Produtos');
	if (mesmoServico && a.APLIC_SERV === 'E') emComum.push('Serviços');
	return emComum.length ? emComum : ['as mesmas condições de aplicação'];
}

/** Prioridade da regra como a listagem do desktop: 1 específica, 2 condicional, 3 geral (por produto/serviço). */
function prioridade(colunas) {
	if (colunas.APLIC_PROD === 'E' || colunas.APLIC_SERV === 'E') return 1;
	if (colunas.APLIC_PROD === 'C') return 2;
	return 3;
}

module.exports = { DIMENSOES, DIMENSAO, APLICACOES, OPCOES, CHAVE_CONFLITO, erro, inteiro, numero, sn, normalizar, conflito, prioridade };
