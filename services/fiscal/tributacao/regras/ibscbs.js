const banco = require('../banco');
const { asc, desc, especifico, prioridade, ordenar, texto, numero } = require('./ordenacao');

/*
 * Regra de IBS/CBS do item — TRegraIBSCBS.CreateBuscaRegra (produto) e CreateBuscaRegraServico (serviço)
 * (uRegraIBSCBS.pas:346 e :541; levantamento 01_regras.md seção 11 e 04_servicos_ibscbs.md seção 3.2).
 *
 * Tabelas (banco principal): `regra_ibscbs` (cabeçalho), `itens_regra_ibscbs` (TIPO + ITEM_ID), `itens_regra_ibscbs_uf`
 * (UF_DEST), `atividades_regra_ibscbs` (CNAE_ID), `situacao_tributaria_ibscbs` e `classificacao_tributaria_ibscbs`;
 * `cli_ativ` (CNAEs do cliente) e `cad_serv` no público. Só documento fiscal "NFE" (o CT-e tem busca própria).
 *
 * A seleção (filtros + ordem do `ORDER BY ... LIMIT 1`) é feita em JS por `candidata` e `escolher`, puras e testadas sem
 * banco; o SQL só traz as regras da empresa e do tipo de transação e os itens das chaves do item.
 *
 * Como no desktop:
 * - A transação é a `transacoes.ID` (não o CODIGO): é o ITEM_ID dos itens TIPO "T".
 * - Produto: UF de destino efetiva — consumidor final presencial sem frete usa a UF de origem (`ctx.ufDestinoEfetiva`).
 *   Serviço: sempre a UF do destino (o desktop não troca; trocar só se o fiscal confirmar o local da prestação).
 * - Ramo invertido (`INVERTER_DESTINATARIO_EMITENTE = 'S'`): papéis trocados e sem filtro de consumidor final
 *   (defeito 19 do 01 / D23 do 04: mantido até a equipe confirmar).
 * - "*" é indiferente; "N" nos campos de aplicação = não se aplica (decisão 12): regra com APLICACAO_PRODUTO = 'N' não
 *   vale para produto, com APLICACAO_SERVICO = 'N' não vale para serviço.
 * - Prioridades: transação (E antes de G), produto (E, C, G) e subaplicação (P, C, G, N), local, atividade; depois o
 *   valor específico antes do "*" em cada coluna; desempate final pelo ID (menor primeiro).
 * - Sem regra: tudo zerado (Create(0) do desktop), `regraId = 0`, CST e classificação vazios.
 *
 * Diferença do desktop (erros corrigidos):
 * - UF (decisão 9): o desktop filtrava `itens_regra_ibscbs_uf.UF_DESTINATARIO`, coluna que não existe ali (é UF_DEST);
 *   o MySQL resolvia pelo cabeçalho, ignorando a lista de UFs, e regra sem linha de UF nunca casava. Aqui vale a lista
 *   (`UF_DEST` = UF ou "*") e regra sem UF vale para todas; o `UF_DESTINATARIO` do cabeçalho (combo de uma UF) continua
 *   filtrando como filtrava de fato. A regra com a UF na lista vem antes da regra com "*" ou sem UF.
 * - TIPO dos itens filtrado (decisão 11): "T" transação, "L" localidade, "P" produto, "C" classificação, "S" serviço,
 *   "I" item da lista de serviço, "B" NBS. Grupo ("G") e CEST ("N") não existem no ENUM de `itens_regra_ibscbs.TIPO`
 *   (o desktop grava e o MySQL, sem modo estrito, guarda ''): aceitos como "G"/"N" ou ''.
 * - CEST: o ITEM_ID é o número do CEST (o cadastro grava `StrToInt` do CEST); compara com o número do CEST do produto.
 * - Serviço (decisão 10): o desktop comparava o mesmo código (o item da lista do cabeçalho da nota) com as três chaves.
 *   Aqui: APLICACAO_SERVICO = 'G', ou 'C' ("condicional", o modo da lista de serviços na tela) com item "S" = código do
 *   serviço, "I" = item da lista (`lista_servicos.CODIGO`) ou "B" = NBS (`lista_servicos_nbs.ID`); a subprioridade é a
 *   do item que casou (S, I, B). Regra específica ou condicional de produto (APLICACAO_PRODUTO 'E'/'C') não vale para
 *   serviço.
 * - Atividade: CNAEs do cliente sempre que o parceiro for cliente (o desktop mandava o código do parceiro só na saída,
 *   inclusive o de fornecedor, e 0 na entrada).
 */

const PREFIXO_ERRO = 'Regra de IBS/CBS';

const SEM_REGRA = Object.freeze({
	regraId: 0,
	descricao: '',
	situacaoTributaria: '',
	regimeTributacao: '',
	classificacaoTributariaId: 0,
	classificacaoTributariaCodigo: '',
	aliquotaIbsEstadual: 0,
	aliquotaIbsMunicipal: 0,
	aliquotaCbs: 0,
	reducaoAliquotaIbsEstadual: 0,
	reducaoAliquotaIbsMunicipal: 0,
	reducaoAliquotaCbs: 0,
	aliquotaEfetivaIbsEstadual: 0,
	aliquotaEfetivaIbsMunicipal: 0,
	aliquotaEfetivaCbs: 0,
	diferimentoIbsEstadual: 0,
	diferimentoIbsMunicipal: 0,
	diferimentoCbs: 0,
	devolucaoIbsEstadual: 'N',
	devolucaoIbsMunicipal: 'N',
	devolucaoCbs: 'N',
	situacaoTributariaRegular: '',
	regimeTributacaoRegular: '',
	classificacaoTributariaRegularId: 0,
	classificacaoTributariaRegularCodigo: '',
	aliquotaIbsEstadualRegular: 0,
	aliquotaIbsMunicipalRegular: 0,
	aliquotaCbsRegular: 0,
});

const sn = (v) => (v ? 'S' : 'N');
const em = (valor, lista) => lista.includes(texto(valor));
const indiferenteOu = (coluna, valor) => texto(coluna) === '*' || texto(coluna) === texto(valor);
const cestNumero = (cest) => numero(String(cest || '').replace(/\D/g, ''));

/**
 * Valores da busca a partir do cabeçalho e do item. Puro.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ produto }` (linha de contexto.carregarProdutos) ou `{ servico: { codigo, itemLista, nbs } }`
 * @param {number[]} [cnaes] CNAEs do cliente (cli_ativ.ATIVIDADE)
 */
function montarEntrada(ctx, item = {}, cnaes = []) {
	const origem = ctx.origem || {};
	const destino = ctx.destino || {};
	const transacao = ctx.transacao || {};
	const servico = item.servico !== undefined && item.servico !== null;
	const s = servico ? (typeof item.servico === 'object' ? item.servico : { codigo: item.servico }) : null;
	const p = item.produto || {};
	return {
		familia: servico ? 'S' : 'P',
		empresaId: numero(ctx.empresaId),
		tipoTransacao: texto(transacao.tipo) || 'V',
		transacaoId: numero(transacao.id),
		ufOrigem: texto(origem.uf),
		ufDestino: servico ? texto(destino.uf) : texto(ctx.ufDestinoEfetiva || destino.uf),
		regimeOrigem: texto(origem.regime),
		regimeDestino: texto(destino.regime),
		suframaOrigem: sn(texto(origem.suframa) !== ''),
		suframaDestino: sn(texto(destino.suframa) !== ''),
		atividadeOrigem: texto(origem.atividade),
		atividadeDestino: texto(destino.atividade),
		contribuinte: texto(destino.contribuinte) || 'N',
		consumidorFinal: texto(ctx.consumidorFinal) || 'N',
		localidade: numero(destino.ibge),
		cnaes: (cnaes || []).map(numero).filter((c) => c > 0),
		produto: servico ? null : {
			codigo: numero(p.codigo),
			grupo: numero(p.grupo),
			subgrupo: numero(p.subgrupo),
			marca: numero(p.marca),
			classFiscal: numero(p.classFiscal),
			tipo: numero(p.tipo),
			origem: texto(p.origem).charAt(0) || '0',
			cest: cestNumero(p.cest),
		},
		servico: servico ? {
			codigo: numero(s.codigo),
			itemLista: numero(s.itemLista !== undefined ? s.itemLista : item.itemListaServico),
			nbs: numero(s.nbs !== undefined ? s.nbs : item.nbs),
		} : null,
	};
}

/** A regra tem um item do tipo (um dos tipos) com o código? */
function temItem(regra, tipos, codigo) {
	if (!(codigo > 0)) return false;
	return (regra.itens || []).some((i) => tipos.includes(texto(i.TIPO)) && numero(i.ITEM_ID) === codigo);
}

/** Lista de UFs da regra: sem linha = todas (decisão 9). 0 = UF na lista, 1 = "*" ou sem lista, null = fora. */
function situacaoUf(regra, uf) {
	const ufs = (regra.ufs || []).map(texto);
	if (ufs.includes(uf)) return 0;
	if (!ufs.length || ufs.includes('*')) return 1;
	return null;
}

/** Subaplicação de serviço que casou (1 = serviço, 2 = item da lista, 3 = NBS), 4 = geral, null = não casa. */
function casamentoServico(regra, s) {
	const aplic = texto(regra.APLICACAO_SERVICO);
	if (aplic === 'G') return 4;
	if (aplic !== 'C') return null;
	if (temItem(regra, ['S'], s.codigo)) return 1;
	if (temItem(regra, ['I'], s.itemLista)) return 2;
	if (temItem(regra, ['B'], s.nbs)) return 3;
	return null;
}

function casaProduto(regra, p) {
	const aplic = texto(regra.APLICACAO_PRODUTO);
	if (aplic === 'G') return true;
	if (aplic === 'C') {
		return [['GRUPO_ID', p.grupo], ['SUBGRUPO_ID', p.subgrupo], ['MARCA_ID', p.marca], ['CLASSIFICACAO_FISCAL_ID', p.classFiscal]]
			.every(([col, v]) => numero(regra[col]) === 0 || numero(regra[col]) === v)
			&& String(regra.TIPO_PRODUTO || '').charAt(p.tipo).toUpperCase() === 'S';
	}
	if (aplic === 'E') {
		switch (texto(regra.SUBAPLICACAO_PRODUTO)) {
		case 'P': return temItem(regra, ['P'], p.codigo);
		case 'C': return temItem(regra, ['C'], p.classFiscal);
		case 'N': return temItem(regra, ['N', ''], p.cest);
		case 'G': return temItem(regra, ['G', ''], p.grupo);
		default: return false;
		}
	}
	return false; // "N" = não se aplica a produtos
}

/**
 * A regra vale para a entrada? Devolve os dados usados na ordem (ou null). Puro.
 * @param {object} regra linha de `regra_ibscbs` com `itens` [{ TIPO, ITEM_ID }], `ufs` [UF_DEST] e `cnaes` [CNAE_ID]
 */
function candidata(regra, e) {
	if (texto(regra.DOCUMENTO_FISCAL || 'NFE') !== 'NFE') return null;
	if (!indiferenteOu(regra.TIPO_TRANSACAO, e.tipoTransacao)) return null;
	if (!(numero(regra.EMPRESA_ID) === 0 || numero(regra.EMPRESA_ID) === e.empresaId)) return null;

	let prioridadeUf;
	if (texto(regra.INVERTER_DESTINATARIO_EMITENTE) === 'S') {
		const ok = indiferenteOu(regra.UF_EMITENTE, e.ufDestino) && indiferenteOu(regra.REGIME_EMITENTE, e.regimeDestino)
			&& indiferenteOu(regra.SUFRAMA_EMITENTE, e.suframaDestino) && indiferenteOu(regra.ATIVIDADE_EMITENTE, e.atividadeDestino)
			&& indiferenteOu(regra.CONTRIBUINTE, e.contribuinte)
			&& indiferenteOu(regra.REGIME_DESTINATARIO, e.regimeOrigem) && indiferenteOu(regra.SUFRAMA_DESTINATARIO, e.suframaOrigem)
			&& indiferenteOu(regra.ATIVIDADE_DESTINATARIO, e.atividadeOrigem) && indiferenteOu(regra.UF_DESTINATARIO, e.ufOrigem);
		if (!ok) return null;
		prioridadeUf = situacaoUf(regra, e.ufOrigem);
	} else {
		const ok = indiferenteOu(regra.UF_EMITENTE, e.ufOrigem) && indiferenteOu(regra.REGIME_EMITENTE, e.regimeOrigem)
			&& indiferenteOu(regra.SUFRAMA_EMITENTE, e.suframaOrigem) && indiferenteOu(regra.ATIVIDADE_EMITENTE, e.atividadeOrigem)
			&& indiferenteOu(regra.CONTRIBUINTE, e.contribuinte) && indiferenteOu(regra.CONSUMIDOR_FINAL, e.consumidorFinal)
			&& indiferenteOu(regra.REGIME_DESTINATARIO, e.regimeDestino) && indiferenteOu(regra.SUFRAMA_DESTINATARIO, e.suframaDestino)
			&& indiferenteOu(regra.ATIVIDADE_DESTINATARIO, e.atividadeDestino) && indiferenteOu(regra.UF_DESTINATARIO, e.ufDestino);
		if (!ok) return null;
		prioridadeUf = situacaoUf(regra, e.ufDestino);
	}
	if (prioridadeUf === null) return null;

	const aplicLocal = texto(regra.APLICACAO_LOCAL);
	if (!(aplicLocal === 'G' || (aplicLocal === 'E' && temItem(regra, ['L'], e.localidade)))) return null;
	const aplicTrans = texto(regra.APLICACAO_TRANSACAO);
	if (!(aplicTrans === 'G' || (aplicTrans === 'E' && temItem(regra, ['T'], e.transacaoId)))) return null;
	const aplicAtiv = texto(regra.APLICACAO_ATIVIDADE);
	if (!(aplicAtiv === 'G' || (aplicAtiv === 'E' && (regra.cnaes || []).some((c) => e.cnaes.includes(numero(c)))))) return null;

	let subprioridadeServico = 0;
	if (e.familia === 'P') {
		const origemCst = texto(regra.ORIGEM_CST);
		if (!(origemCst === '*' || origemCst.includes(`${e.produto.origem};`))) return null;
		if (!casaProduto(regra, e.produto)) return null;
	} else {
		if (em(regra.APLICACAO_PRODUTO, ['E', 'C'])) return null;
		subprioridadeServico = casamentoServico(regra, e.servico);
		if (subprioridadeServico === null) return null;
	}
	return { prioridadeUf, subprioridadeServico };
}

const textoDesc = (campo) => (a, b) => {
	const x = texto(a[campo]);
	const y = texto(b[campo]);
	if (x === y) return 0;
	if (x === '*') return 1;
	if (y === '*') return -1;
	return x > y ? -1 : 1;
};

const PRIOR_TRANS = prioridade({ E: 1, C: 2, G: 3 }, 4);
const PRIOR_PROD = prioridade({ E: 1, C: 2, G: 3 }, 4);
const SUBPRIOR_PROD = prioridade({ P: 1, C: 2, G: 3, S: 4 }, 5);
const PRIOR_SERV = prioridade({ E: 1, C: 2, G: 3 }, 4);
const PRIOR_LOCAL = prioridade({ E: 1 }, 2);
const PRIOR_ATIVIDADE = prioridade({ E: 1 }, 2);

const CRITERIOS_FINAIS = [
	asc((l) => PRIOR_LOCAL(l.APLICACAO_LOCAL)),
	asc((l) => PRIOR_ATIVIDADE(l.APLICACAO_ATIVIDADE)),
	especifico('TIPO_TRANSACAO'),
	especifico('UF_EMITENTE'),
	especifico('REGIME_EMITENTE'),
	especifico('SUFRAMA_EMITENTE'),
	especifico('ATIVIDADE_EMITENTE'),
	asc((l) => l.prioridadeUf),
	especifico('UF_DESTINATARIO'),
	especifico('REGIME_DESTINATARIO'),
	textoDesc('ORIGEM_CST'),
	especifico('CONSUMIDOR_FINAL'),
	especifico('CONTRIBUINTE'),
	especifico('SUFRAMA_DESTINATARIO'),
	especifico('ATIVIDADE_DESTINATARIO'),
	desc('GRUPO_ID'),
	desc('SUBGRUPO_ID'),
	desc('MARCA_ID'),
	desc('CLASSIFICACAO_FISCAL_ID'),
	desc('EMPRESA_ID'),
];

const CRITERIOS_PRODUTO = [
	asc((l) => PRIOR_TRANS(l.APLICACAO_TRANSACAO)),
	asc((l) => PRIOR_PROD(l.APLICACAO_PRODUTO)),
	asc((l) => SUBPRIOR_PROD(l.SUBAPLICACAO_PRODUTO)),
	...CRITERIOS_FINAIS,
];

const CRITERIOS_SERVICO = [
	asc((l) => PRIOR_TRANS(l.APLICACAO_TRANSACAO)),
	asc((l) => PRIOR_SERV(l.APLICACAO_SERVICO)),
	asc((l) => l.subprioridadeServico),
	...CRITERIOS_FINAIS,
];

/** A regra escolhida entre as linhas (ou null). Puro. */
function escolher(regras, e) {
	const validas = [];
	for (const r of regras || []) {
		const c = candidata(r, e);
		if (c) validas.push({ ...r, ...c, CODIGO: numero(r.ID) });
	}
	const ordem = ordenar(validas, e.familia === 'S' ? CRITERIOS_SERVICO : CRITERIOS_PRODUTO);
	return ordem[0] || null;
}

/** Resultado no formato do contrato a partir da linha da regra e das tabelas de CST/classificação. Puro. */
function formatar(regra, { situacao = null, classificacao = null, situacaoRegular = null, classificacaoRegular = null } = {}) {
	if (!regra) return { ...SEM_REGRA };
	const n = (c) => numero(regra[c]);
	const flag = (c) => (texto(regra[c]) === 'S' ? 'S' : 'N');
	return {
		regraId: n('ID'),
		descricao: String(regra.DESCRICAO || '').trim(),
		situacaoTributaria: texto(regra.SITUACAO_TRIBUTARIA_ID),
		regimeTributacao: texto(situacao && situacao.REGIME_TRIBUTACAO),
		classificacaoTributariaId: n('CLASSIFICACAO_TRIBUTARIA_ID'),
		classificacaoTributariaCodigo: texto(classificacao && classificacao.CODIGO),
		aliquotaIbsEstadual: n('ALIQUOTA_IBS_ESTADUAL'),
		aliquotaIbsMunicipal: n('ALIQUOTA_IBS_MUNICIPAL'),
		aliquotaCbs: n('ALIQUOTA_CBS'),
		reducaoAliquotaIbsEstadual: n('REDUCAO_ALIQUOTA_IBS_ESTADUAL'),
		reducaoAliquotaIbsMunicipal: n('REDUCAO_ALIQUOTA_IBS_MUNICIPAL'),
		reducaoAliquotaCbs: n('REDUCAO_ALIQUOTA_CBS'),
		aliquotaEfetivaIbsEstadual: n('ALIQUOTA_EFETIVA_IBS_ESTADUAL'),
		aliquotaEfetivaIbsMunicipal: n('ALIQUOTA_EFETIVA_IBS_MUNICIPAL'),
		aliquotaEfetivaCbs: n('ALIQUOTA_EFETIVA_CBS'),
		diferimentoIbsEstadual: n('DIFERIMENTO_IBS_ESTADUAL'),
		diferimentoIbsMunicipal: n('DIFERIMENTO_IBS_MUNICIPAL'),
		diferimentoCbs: n('DIFERIMENTO_CBS'),
		devolucaoIbsEstadual: flag('DEVOLUCAO_IBS_ESTADUAL'),
		devolucaoIbsMunicipal: flag('DEVOLUCAO_IBS_MUNICIPAL'),
		devolucaoCbs: flag('DEVOLUCAO_CBS'),
		situacaoTributariaRegular: texto(regra.SITUACAO_TRIBUTARIA_REGULAR_ID),
		regimeTributacaoRegular: texto(situacaoRegular && situacaoRegular.REGIME_TRIBUTACAO),
		classificacaoTributariaRegularId: n('CLASSIFICACAO_TRIBUT_REGULAR_ID'),
		classificacaoTributariaRegularCodigo: texto(classificacaoRegular && classificacaoRegular.CODIGO),
		aliquotaIbsEstadualRegular: n('ALIQUOTA_IBS_ESTADUAL_REGULAR'),
		aliquotaIbsMunicipalRegular: n('ALIQUOTA_IBS_MUNICIPAL_REGULAR'),
		aliquotaCbsRegular: n('ALIQUOTA_CBS_REGULAR'),
	};
}

/* ---------- banco ---------- */

const agrupar = (linhas, chave, valor) => {
	const mapa = new Map();
	for (const l of linhas) {
		const k = numero(l[chave]);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push(valor(l));
	}
	return mapa;
};

/** Cabeçalhos, UFs e atividades das regras NFE da empresa e do tipo de transação (guardados em `opts.cache`). */
async function carregarRegras(e, transaction, cache) {
	const chave = `regras:${e.empresaId}:${e.tipoTransacao}`;
	if (cache && cache.has(chave)) return cache.get(chave);
	const PRI = banco.PRI();
	const regras = await banco.consultar(
		`SELECT * FROM ${PRI}.regra_ibscbs
		WHERE DOCUMENTO_FISCAL = 'NFE' AND EMPRESA_ID IN (0, :empresa) AND TIPO_TRANSACAO IN ('*', :tipo)`,
		{ empresa: e.empresaId, tipo: e.tipoTransacao }, transaction);
	if (regras.length) {
		const ids = regras.map((r) => r.ID);
		const ufs = agrupar(await banco.consultar(
			`SELECT REGRA_IBSCBS_ID, UF_DEST FROM ${PRI}.itens_regra_ibscbs_uf WHERE REGRA_IBSCBS_ID IN (:ids)`, { ids }, transaction),
		'REGRA_IBSCBS_ID', (l) => texto(l.UF_DEST));
		const ativ = agrupar(await banco.consultar(
			`SELECT REGRA_IBSCBS_ID, CNAE_ID FROM ${PRI}.atividades_regra_ibscbs WHERE REGRA_IBSCBS_ID IN (:ids)`, { ids }, transaction),
		'REGRA_IBSCBS_ID', (l) => numero(l.CNAE_ID));
		for (const r of regras) {
			r.ufs = ufs.get(numero(r.ID)) || [];
			r.cnaes = ativ.get(numero(r.ID)) || [];
		}
	}
	if (cache) cache.set(chave, regras);
	return regras;
}

/** Itens das regras só com os códigos que interessam ao item (transação, localidade e chaves do produto/serviço). */
async function carregarItens(regras, e, transaction) {
	const ids = regras.map((r) => r.ID);
	const chaves = [e.transacaoId, e.localidade];
	if (e.produto) chaves.push(e.produto.codigo, e.produto.classFiscal, e.produto.cest, e.produto.grupo);
	if (e.servico) chaves.push(e.servico.codigo, e.servico.itemLista, e.servico.nbs);
	const lista = [...new Set(chaves.filter((c) => c > 0))];
	if (!ids.length || !lista.length) return new Map();
	const linhas = await banco.consultar(
		`SELECT REGRA_IBSCBS_ID, TIPO, ITEM_ID FROM ${banco.PRI()}.itens_regra_ibscbs WHERE REGRA_IBSCBS_ID IN (:ids) AND ITEM_ID IN (:lista)`,
		{ ids, lista }, transaction);
	return agrupar(linhas, 'REGRA_IBSCBS_ID', (l) => ({ TIPO: l.TIPO, ITEM_ID: l.ITEM_ID }));
}

async function carregarCnaes(clienteId, transaction, cache) {
	if (!(clienteId > 0)) return [];
	const chave = `cnaes:${clienteId}`;
	if (cache && cache.has(chave)) return cache.get(chave);
	const linhas = await banco.consultar(
		`SELECT DISTINCT ATIVIDADE FROM ${banco.PUB()}.cli_ativ WHERE CLIENTE = :cliente`, { cliente: clienteId }, transaction);
	const cnaes = linhas.map((l) => numero(l.ATIVIDADE));
	if (cache) cache.set(chave, cnaes);
	return cnaes;
}

/** Item da lista de serviço do cadastro do serviço (`cad_serv.CODIGO_LISTA_SERVICO` → `lista_servicos.CODIGO`). */
async function carregarServico(codigo, transaction) {
	const linha = codigo > 0
		? await banco.primeira(`SELECT CODIGO, CODIGO_LISTA_SERVICO FROM ${banco.PUB()}.cad_serv WHERE CODIGO = :codigo`, { codigo }, transaction)
		: null;
	return { codigo: numero(codigo), itemLista: numero(linha && linha.CODIGO_LISTA_SERVICO) };
}

async function carregarTabelas(regra, transaction) {
	const PRI = banco.PRI();
	const sit = (id) => (id ? banco.primeira(`SELECT ID, REGIME_TRIBUTACAO FROM ${PRI}.situacao_tributaria_ibscbs WHERE ID = :id`, { id }, transaction) : null);
	const cla = (id) => (id > 0 ? banco.primeira(`SELECT ID, CODIGO FROM ${PRI}.classificacao_tributaria_ibscbs WHERE ID = :id`, { id }, transaction) : null);
	const [situacao, classificacao, situacaoRegular, classificacaoRegular] = await Promise.all([
		sit(texto(regra.SITUACAO_TRIBUTARIA_ID)),
		cla(numero(regra.CLASSIFICACAO_TRIBUTARIA_ID)),
		sit(texto(regra.SITUACAO_TRIBUTARIA_REGULAR_ID)),
		cla(numero(regra.CLASSIFICACAO_TRIBUT_REGULAR_ID)),
	]);
	return { situacao, classificacao, situacaoRegular, classificacaoRegular };
}

/**
 * Busca a regra de IBS/CBS do item. Nunca lança erro por falta de regra.
 * @param {object} ctx cabeçalho (contexto.montarCabecalho)
 * @param {object} item `{ produto }` ou `{ servico }`; no serviço, `servico` pode ser o código ou
 *   `{ codigo, itemLista, nbs }` (itemLista = `lista_servicos.CODIGO`, nbs = `lista_servicos_nbs.ID`). Sem `itemLista`, vale o
 *   do cadastro do serviço e, se vazio, `item.itemListaServico` (o do cabeçalho do documento); o NBS não existe no cadastro
 *   do serviço e vem de `servico.nbs` ou `item.nbs` (o do cabeçalho, `ITEM_SERVICO_NBS`).
 * @param {object} [opts] `{ transaction, cache }` — `cache` (Map) reaproveita regras e CNAEs entre os itens do documento
 */
async function buscar(ctx, item = {}, { transaction = null, cache = null } = {}) {
	try {
		let itemBusca = item;
		if (item.servico !== undefined && item.servico !== null) {
			const s = typeof item.servico === 'object' ? item.servico : { codigo: item.servico };
			if (s.itemLista === undefined) {
				const cad = await carregarServico(numero(s.codigo), transaction);
				const itemLista = cad.itemLista || numero(item.itemListaServico);
				itemBusca = { ...item, servico: { ...s, itemLista } };
			}
		}
		const cnaes = await carregarCnaes(numero(ctx.clienteId), transaction, cache);
		const e = montarEntrada(ctx, itemBusca, cnaes);
		const regras = await carregarRegras(e, transaction, cache);
		if (!regras.length) return { ...SEM_REGRA };
		const itens = await carregarItens(regras, e, transaction);
		const comItens = regras.map((r) => ({ ...r, itens: itens.get(numero(r.ID)) || [] }));
		const regra = escolher(comItens, e);
		if (!regra) return { ...SEM_REGRA };
		return formatar(regra, await carregarTabelas(regra, transaction));
	} catch (erro) {
		erro.message = `${PREFIXO_ERRO}: ${erro.message}`;
		throw erro;
	}
}

module.exports = { buscar, montarEntrada, candidata, escolher, formatar, carregarTabelas, SEM_REGRA };
