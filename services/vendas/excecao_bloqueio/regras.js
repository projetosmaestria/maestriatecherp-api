const b = require('../../financeiro/baixa/banco');

/*
 * Exceções de bloqueio de vendas (SAX desktop: VENDAS/RegrasLiberaVenda.pas e CadRegraLiberaVenda.pas, permissão
 * 361). A exceção libera, nas etapas marcadas, a venda que os Parâmetros de bloqueio de vendas (362) barrariam (cliente
 * bloqueado, atraso, limite de crédito, cheques...). O desktop confere em TClienteUtils.LiberaVenda: vale a primeira
 * exceção ativa que se encaixa em todas as dimensões, na etapa, na data e no valor.
 * Funções puras: dimensões, etapas, conferência e normalização do que a tela manda, conflito e prioridade.
 *
 * Cada dimensão é Geral (vale para todos) ou Específica (lista em itens_regra_liberacao, com o TIPO da dimensão).
 * Clientes e produtos também têm a Condicional. Clientes (clientes, regiões ou subregiões, TIPO 'R') e produtos
 * (classificação fiscal, grupo, marca, produto ou subgrupo, TIPO 'P') escolhem a lista em SUBAPLIC_*.
 */

const DIMENSOES = [
	{ chave: 'pedidos', rotulo: 'Pedidos de venda', coluna: 'APLIC_PED', item: 'O', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Pedidos de venda', busca: 'pedido' } } },
	{ chave: 'clientes', rotulo: 'Clientes, regiões e subregiões', coluna: 'APLIC_REG', sub: 'SUBAPLIC_REG', item: 'R', aplicacoes: ['G', 'C', 'E'],
		listas: { C: { rotulo: 'Clientes', busca: 'cliente' }, R: { rotulo: 'Regiões', busca: 'regiao' }, S: { rotulo: 'Subregiões', busca: 'subregiao' } }, padraoLista: 'C' },
	{ chave: 'centros', rotulo: 'Centros de custo', coluna: 'APLIC_CENTR', item: 'E', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Centros de custo', busca: 'centro' } } },
	{ chave: 'transacoes', rotulo: 'Transações', coluna: 'APLIC_TRANS', item: 'T', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Transações', busca: 'transacao', aux: true } } },
	{ chave: 'series', rotulo: 'Séries', coluna: 'APLIC_SERIES', item: 'I', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Séries', busca: 'serie', aux: true } } },
	{ chave: 'pagamentos', rotulo: 'Formas de pagamento', coluna: 'APLIC_PGTO', item: 'F', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Formas de pagamento', busca: 'forma_pagamento' } } },
	{ chave: 'vendedores', rotulo: 'Vendedores e indicações', coluna: 'APLIC_VEND', item: 'V', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Vendedores', busca: 'vendedor' } } },
	{ chave: 'tabelas', rotulo: 'Tabelas de preço', coluna: 'APLIC_TAB', item: 'B', aplicacoes: ['G', 'E'], listas: { '': { rotulo: 'Tabelas de preço', busca: 'tabela' } } },
	{ chave: 'produtos', rotulo: 'Produtos', coluna: 'APLIC_PROD', sub: 'SUBAPLIC_PROD', item: 'P', aplicacoes: ['G', 'C', 'E'],
		listas: {
			C: { rotulo: 'Classificações fiscais', busca: 'class_fiscal' }, G: { rotulo: 'Grupos de produtos', busca: 'grupo' }, M: { rotulo: 'Marcas', busca: 'marca' },
			P: { rotulo: 'Produtos', busca: 'produto' }, S: { rotulo: 'Subgrupos de produtos', busca: 'subgrupo', aux: true },
		}, padraoLista: 'P' },
	{ chave: 'servicos', rotulo: 'Serviços', coluna: 'APLIC_SERV', sub: 'SUBAPLIC_SERV', item: 'S', aplicacoes: ['G', 'E'],
		listas: { G: { rotulo: 'Grupos de serviços', busca: 'grupo_servico' }, S: { rotulo: 'Serviços', busca: 'servico' } }, padraoLista: 'S' },
];
const DIMENSAO = Object.fromEntries(DIMENSOES.map((d) => [d.chave, d]));
const APLICACOES = { G: 'Geral', C: 'Condicional', E: 'Específica' };

// Etapas em que o desktop confere o bloqueio (o "Local" de TClienteUtils.LiberaVenda), na ordem da tela do desktop
const ETAPAS = [
	{ chave: 'orcamento_inicio', coluna: 'ORCAMENTO_INICIO', rotulo: 'Início do orçamento', curto: 'Início orç.' },
	{ chave: 'orcamento_fim', coluna: 'ORCAMENTO_FIM', rotulo: 'Finalização do orçamento', curto: 'Fim orç.' },
	{ chave: 'fin_orcamento', coluna: 'FIN_ORCAMENTO', rotulo: 'Finalizar orçamento (F9)', curto: 'F9 orç.' },
	{ chave: 'fin_pedido', coluna: 'FIN_PEDIDO', rotulo: 'Finalizar pedido (F9)', curto: 'F9 pedido' },
	{ chave: 'faturamento_inicio', coluna: 'FATURAMENTO_INICIO', rotulo: 'Início do faturamento', curto: 'Início fat.' },
	{ chave: 'faturamento_fim', coluna: 'FATURAMENTO_FIM', rotulo: 'Finalização do faturamento', curto: 'Fim fat.' },
	{ chave: 'ordem_faturamento', coluna: 'ORDEM_FATUR', rotulo: 'Ordem de faturamento', curto: 'Ordem fat.' },
	{ chave: 'alteracao_pedido', coluna: 'ALT_PEDIDO', rotulo: 'Alteração de pedido', curto: 'Alt. pedido' },
];

const OPCOES = {
	dominio: [['*', '(Indiferente)'], ['E', 'Estadual'], ['I', 'Interestadual'], ['N', 'Internacional']],
	pessoa: [['*', '(Indiferente)'], ['F', 'Física'], ['J', 'Jurídica']],
	consumidor_final: [['*', '(Indiferente)'], ['N', 'Não'], ['S', 'Sim']],
	atividade: [['*', '(Indiferente)'], ['D', 'Distribuidora'], ['I', 'Indústria'], ['O', 'O.N.G.'], ['M', 'Órgão público municipal'], ['E', 'Órgão público estadual'],
		['F', 'Órgão público federal'], ['P', 'Prestadora de serviços'], ['R', 'Revendedora'], ['U', '(Outro)']],
	tipos_produto: ['Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para constr./reforma', 'Material para escritório',
		'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação'],
};
const VALIDOS = Object.fromEntries(Object.entries(OPCOES).filter(([, v]) => Array.isArray(v[0])).map(([k, v]) => [k, v.map(([c]) => c)]));
const MAX_VALOR = 99999999.99; // DECIMAL(10,2)
const DATA_VAZIA = '0000-00-00 00:00:00';

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = texto(v);
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}
const umDe = (v, lista, padrao) => (lista.includes(v) ? v : padrao);

/** Data AAAA-MM-DD válida (aceita também DD/MM/AAAA). '' quando vazia ou inválida. */
function data(v) {
	const t = texto(v);
	const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/) || t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	if (!m) return '';
	const [a, me, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
	const dt = new Date(Date.UTC(+a, +me - 1, +d));
	return dt.getUTCFullYear() === +a && dt.getUTCMonth() === +me - 1 && dt.getUTCDate() === +d && +a > 1900 ? `${a}-${me}-${d}` : '';
}

/** Itens de uma lista: { codigo, aux } sem repetir (aux = empresa da transação/série ou grupo do subgrupo). */
function itensDaLista(brutos, comAux) {
	const vistos = new Set();
	const saida = [];
	for (const x of Array.isArray(brutos) ? brutos : []) {
		const objeto = typeof x === 'object' && x !== null;
		const codigo = inteiro(objeto ? x.codigo : x);
		const aux = comAux && objeto ? inteiro(x.aux) : 0;
		if (!codigo) continue;
		const k = `${codigo}/${aux}`;
		if (vistos.has(k)) continue;
		vistos.add(k);
		saida.push({ codigo, aux });
	}
	return saida;
}

/**
 * Exceção conferida e normalizada a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (regras_liberacao), itens: [{ tipo, codigo, aux }], aplicacao }.
 */
function normalizar(d) {
	const problemas = [];
	const descricao = texto(d.descricao);
	if (!descricao) problemas.push('Informe a descrição.');
	if (descricao.length > 100) problemas.push('A descrição vai até 100 caracteres.');
	const colunas = { DESCRICAO: descricao, ATIVO: d.ativo === 'N' ? 'N' : 'S' };

	const ap = d.aplicacao || {};
	const itens = [];
	const aplicacao = {};
	for (const dim of DIMENSOES) {
		const a = ap[dim.chave] || {};
		const tipo = umDe(a.tipo, dim.aplicacoes, 'G');
		const lista = dim.sub ? umDe(a.lista, Object.keys(dim.listas), dim.padraoLista) : '';
		const def = dim.listas[lista];
		colunas[dim.coluna] = tipo;
		if (dim.sub) colunas[dim.sub] = tipo === 'E' ? lista : dim.padraoLista;
		const lidos = tipo === 'E' ? itensDaLista(a.itens, !!def.aux) : [];
		if (tipo === 'E' && !lidos.length) problemas.push(`${dim.rotulo}: inclua ao menos um item na lista (aplicação específica).`);
		lidos.forEach((x) => itens.push({ tipo: dim.item, ...x }));
		aplicacao[dim.chave] = { tipo, lista: dim.sub ? colunas[dim.sub] : '', itens: lidos };
	}

	// Clientes condicional: domínio, pessoa, consumidor final e tipo de empresa
	const cc = (ap.clientes && ap.clientes.condicional) || {};
	const condicionalCli = colunas.APLIC_REG === 'C';
	colunas.DOMINIO = condicionalCli ? umDe(cc.dominio, VALIDOS.dominio, '*') : '*';
	colunas.PESSOA = condicionalCli ? umDe(cc.pessoa, VALIDOS.pessoa, '*') : '*';
	colunas.CONSUM_FINAL = condicionalCli ? umDe(cc.consumidor_final, VALIDOS.consumidor_final, '*') : '*';
	colunas.ATIV_EMPR = condicionalCli ? umDe(cc.atividade, VALIDOS.atividade, '*') : '*';

	// Produtos condicional: grupo, subgrupo, marca, classificação fiscal, fornecedor e os tipos de produto
	const pc = (ap.produtos && ap.produtos.condicional) || {};
	const condicionalProd = colunas.APLIC_PROD === 'C';
	colunas.GRUPO = condicionalProd ? inteiro(pc.grupo) : 0;
	colunas.SUBGRUPO = condicionalProd ? inteiro(pc.subgrupo) : 0;
	colunas.MARCA = condicionalProd ? inteiro(pc.marca) : 0;
	colunas.CLASS_FISCAL = condicionalProd ? inteiro(pc.classificacao_fiscal) : 0;
	colunas.FORNECEDOR = condicionalProd ? inteiro(pc.fornecedor) : 0;
	const tipos = Array.isArray(pc.tipos) ? pc.tipos : [];
	colunas.TIPO_PROD = condicionalProd ? OPCOES.tipos_produto.map((_, i) => (tipos[i] === true || tipos[i] === 'S' ? 'S' : 'N')).join('') : 'NNNNNNNNNN';
	if (condicionalProd && !colunas.TIPO_PROD.includes('S')) problemas.push('Produtos (condicional): marque ao menos um tipo de produto.');
	if (colunas.SUBGRUPO && !colunas.GRUPO) problemas.push('Produtos (condicional): escolha o grupo do subgrupo.');

	// Validade e faixa de valores: desligadas gravam zero (o cálculo do desktop olha os valores, não a marcação)
	const c = d.condicoes || {};
	colunas.DATA = sn(c.data);
	const dataIni = colunas.DATA === 'S' ? data(c.data_inicial) : '';
	const dataFim = colunas.DATA === 'S' ? data(c.data_final) : '';
	if (colunas.DATA === 'S') {
		if (!dataIni && !dataFim) problemas.push('Validade: informe a data inicial e/ou a final.');
		if ((texto(c.data_inicial) && !dataIni) || (texto(c.data_final) && !dataFim)) problemas.push('Validade: data inválida.');
		if (dataIni && dataFim && dataFim < dataIni) problemas.push('Validade: a data final deve ser igual ou posterior à inicial.');
	}
	colunas.DATA_INICIAL = dataIni ? `${dataIni} 00:00:00` : DATA_VAZIA;
	colunas.DATA_FINAL = dataFim ? `${dataFim} 00:00:00` : DATA_VAZIA;
	colunas.VALOR = sn(c.valor);
	const valIni = colunas.VALOR === 'S' ? numero(c.valor_inicial) : 0;
	const valFim = colunas.VALOR === 'S' ? numero(c.valor_final) : 0;
	if (colunas.VALOR === 'S') {
		if (![valIni, valFim].every((v) => Number.isFinite(v) && v >= 0 && v <= MAX_VALOR)) problemas.push('Faixa de valores: informe valores válidos (zero ou mais).');
		else if (!(valIni > 0) && !(valFim > 0)) problemas.push('Faixa de valores: informe o valor inicial e/ou o final.');
		else if (valIni > 0 && valFim > 0 && valFim < valIni) problemas.push('Faixa de valores: o valor final deve ser maior ou igual ao inicial.');
	}
	colunas.VALOR_INICIAL = Number.isFinite(valIni) ? b.r2(valIni) : 0;
	colunas.VALOR_FINAL = Number.isFinite(valFim) ? b.r2(valFim) : 0;

	// Etapas: sem nenhuma a exceção nunca vale (o desktop deixava gravar)
	const etapas = d.etapas || {};
	ETAPAS.forEach((e) => { colunas[e.coluna] = sn(etapas[e.chave]); });
	if (!ETAPAS.some((e) => colunas[e.coluna] === 'S')) problemas.push('Marque ao menos uma etapa da venda em que a exceção libera o bloqueio.');

	if (problemas.length) throw erro(422, problemas.join(' '), [...new Set(problemas)]);
	return { colunas, itens, aplicacao };
}

// Colunas que, iguais, tornam duas exceções candidatas a conflito: as aplicações, as condições e as etapas
const CHAVE_CONFLITO = [...DIMENSOES.flatMap((d) => (d.sub ? [d.coluna, d.sub] : [d.coluna])), 'DATA', 'DATA_INICIAL', 'DATA_FINAL', 'VALOR', 'VALOR_INICIAL',
	'VALOR_FINAL', ...ETAPAS.map((e) => e.coluna)];
const CONDICIONAL_CLI = ['DOMINIO', 'PESSOA', 'CONSUM_FINAL', 'ATIV_EMPR'];
const CONDICIONAL_PROD = ['GRUPO', 'SUBGRUPO', 'MARCA', 'CLASS_FISCAL', 'FORNECEDOR'];

// O banco devolve decimal como texto ("10.00"), data como Date ou texto e a data zerada como null: compara pelo valor
// ("" = sem data)
function comparavel(v) {
	if (v === null || v === undefined) return '';
	if (v instanceof Date) return Number.isNaN(v.getTime()) || v.getUTCFullYear() < 1900 ? '' : v.toISOString().slice(0, 10);
	const t = String(v);
	if (/^-?\d+(\.\d+)?$/.test(t)) return String(b.r2(Number(t)));
	if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t < '1900' ? '' : t.slice(0, 10);
	return t;
}

/**
 * Conflito entre a exceção nova e outra (btnGravarClick do desktop, conferido regra a regra): as duas ativas, mesmas
 * aplicações, condições e etapas; na condicional, os mesmos filtros (e, nos produtos, algum tipo em comum); em cada
 * dimensão específica, algum item em comum. `outra` = { colunas, itens }. Devolve [] ou as listas em comum.
 */
function conflito(nova, outra) {
	const a = nova.colunas;
	const o = outra.colunas;
	if (a.ATIVO !== 'S' || o.ATIVO !== 'S') return [];
	const igual = (k) => comparavel(a[k]) === comparavel(o[k]);
	if (!CHAVE_CONFLITO.every(igual)) return [];
	if (a.APLIC_REG === 'C' && !CONDICIONAL_CLI.every(igual)) return [];
	if (a.APLIC_PROD === 'C' && (!CONDICIONAL_PROD.every(igual) || ![...a.TIPO_PROD].some((t, i) => t === 'S' && String(o.TIPO_PROD || '')[i] === 'S'))) return [];
	const emComum = [];
	for (const dim of DIMENSOES) {
		if (a[dim.coluna] !== 'E') continue;
		const deles = new Set(outra.itens.filter((x) => x.tipo === dim.item).map((x) => `${x.codigo}/${x.aux || 0}`));
		if (!nova.itens.some((x) => x.tipo === dim.item && deles.has(`${x.codigo}/${x.aux || 0}`))) return [];
		emComum.push(dim.rotulo);
	}
	return emComum.length ? emComum : ['as mesmas condições de aplicação'];
}

/** Prioridade como as cores da listagem do desktop: 1 específica por produto ou serviço, 2 condicional por produto, 3 geral. */
function prioridade(colunas) {
	if (colunas.APLIC_PROD === 'E' || colunas.APLIC_SERV === 'E') return 1;
	if (colunas.APLIC_PROD === 'C') return 2;
	return 3;
}

module.exports = { DIMENSOES, DIMENSAO, APLICACOES, ETAPAS, OPCOES, CHAVE_CONFLITO, DATA_VAZIA, erro, inteiro, numero, data, comparavel, normalizar, conflito, prioridade };
