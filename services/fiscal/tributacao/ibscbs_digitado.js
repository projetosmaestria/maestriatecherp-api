const banco = require('./banco');
const { SEM_REGRA } = require('./regras/ibscbs');
const { CST_IBSCBS, CST_REGULAR } = require('./valores_informados');

/*
 * IBS/CBS digitado no produto ou no serviço da nota (entrega 7 da nota de entrada, 23/12/2026; NF.pas, "Alterar a
 * tributação do IBS/CBS"): substitui a regra de IBS/CBS do item e o cálculo continua o mesmo (calculo/ibscbs.js).
 *   { cst, classificacao (código de 6 dígitos), ibs_estadual, ibs_municipal, cbs: { aliquota, reducao, diferimento, devolucao (S|N) },
 *     regular: { cst, classificacao, ibs_estadual, ibs_municipal, cbs (alíquotas) } }
 * `ler` confere o formato (pura); `completar` confere o CST e a classificação nas tabelas e preenche o regime.
 */

const TRIBUTOS = [['ibs_estadual', 'IbsEstadual', 'IBS estadual'], ['ibs_municipal', 'IbsMunicipal', 'IBS municipal'], ['cbs', 'Cbs', 'CBS']];
const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** Lê o IBS/CBS digitado: { digitado: regra no formato de regras/ibscbs.js (regra 0) | null, erros }. Pura. */
function ler(v, rotulo = 'Item') {
	const erros = [];
	if (v === undefined || v === null) return { digitado: null, erros };
	if (!objeto(v)) return { digitado: null, erros: [`${rotulo}: IBS/CBS inválido (informe um objeto)`] };
	const perc = (x, nome) => {
		if (x === undefined || x === null || x === '') return 0;
		const n = Number(String(x).replace(',', '.'));
		if (!Number.isFinite(n) || n < 0 || n > 100) { erros.push(`${rotulo}: ${nome} inválida (${x}); informe de 0 a 100`); return 0; }
		// As colunas de mvto_*_ibscbs têm 2 casas
		if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) { erros.push(`${rotulo}: ${nome} com mais de 2 casas decimais (${x})`); return 0; }
		return n;
	};
	const cst = texto(v.cst);
	const classificacao = texto(v.classificacao);
	if (!CST_IBSCBS.includes(cst)) erros.push(`${rotulo}: escolha o CST do IBS/CBS${cst ? ` (${cst} não é aceito)` : ''}`);
	if (!/^\d{6}$/.test(classificacao)) erros.push(`${rotulo}: escolha a classificação tributária do IBS/CBS`);
	const d = { ...SEM_REGRA, digitada: true, situacaoTributaria: cst, classificacaoTributariaCodigo: classificacao };
	for (const [chave, sufixo, nome] of TRIBUTOS) {
		const t = objeto(v[chave]) || {};
		d[`aliquota${sufixo}`] = perc(t.aliquota, `alíquota do ${nome}`);
		d[`reducaoAliquota${sufixo}`] = perc(t.reducao, `redução do ${nome}`);
		d[`diferimento${sufixo}`] = perc(t.diferimento, `alíquota de diferimento do ${nome}`);
		d[`devolucao${sufixo}`] = texto(t.devolucao).toUpperCase() === 'S' ? 'S' : 'N';
	}
	const r = objeto(v.regular);
	if (r && (texto(r.cst) || texto(r.classificacao))) {
		d.situacaoTributariaRegular = texto(r.cst);
		d.classificacaoTributariaRegularCodigo = texto(r.classificacao);
		if (!CST_REGULAR.includes(d.situacaoTributariaRegular)) erros.push(`${rotulo}: escolha o CST da tributação regular`);
		if (!/^\d{6}$/.test(d.classificacaoTributariaRegularCodigo)) erros.push(`${rotulo}: escolha a classificação da tributação regular`);
		for (const [chave, sufixo, nome] of TRIBUTOS) d[`aliquota${sufixo}Regular`] = perc(r[chave], `alíquota regular do ${nome}`);
	}
	return { digitado: erros.length ? null : d, erros };
}

/** Confere uma regra digitada nas tabelas e devolve os problemas; preenche regime e códigos no próprio objeto. Pura. */
function conferirNasTabelas(d, { situacoes, classificacoes }, rotulo = 'Item') {
	const erros = [];
	const parte = (cst, codigo, sufixo, nome) => {
		const s = situacoes.get(cst);
		const c = classificacoes.get(codigo);
		if (!s) erros.push(`${rotulo}: o CST ${cst}${nome} não está na tabela do IBS/CBS`);
		if (!c) erros.push(`${rotulo}: a classificação tributária ${codigo}${nome} não existe`);
		else if (c.cst !== cst) erros.push(`${rotulo}: a classificação ${codigo}${nome} não é do CST ${cst}`);
		d[`regimeTributacao${sufixo}`] = s ? s.regime : '';
		d[`classificacaoTributaria${sufixo}Id`] = c ? c.id : 0;
		return c;
	};
	const principal = parte(d.situacaoTributaria, d.classificacaoTributariaCodigo, '', '');
	if (d.situacaoTributariaRegular) parte(d.situacaoTributariaRegular, d.classificacaoTributariaRegularCodigo, 'Regular', ' da tributação regular');
	else if (principal && principal.regular === 'OBRIGATORIO') erros.push(`${rotulo}: a classificação ${d.classificacaoTributariaCodigo} exige a tributação regular`);
	return erros;
}

async function tabelas(transaction = null) {
	const PRI = banco.PRI();
	// SELECT *: REGIME_TRIBUTACAO não existe em todos os bancos
	const situacoes = await banco.consultar(`SELECT * FROM ${PRI}.situacao_tributaria_ibscbs ORDER BY ID`, {}, transaction);
	const classificacoes = await banco.consultar(`SELECT ID, SITUACAO_TRIBUTARIA_IBSCBS_ID CST, TRIM(CODIGO) CODIGO, TRIM(DESCRICAO) DESCRICAO, TRIBUTACAO_REGULAR,
		DATE_FORMAT(DATA_FIM_VIGENCIA, '%Y-%m-%d') FIM FROM ${PRI}.classificacao_tributaria_ibscbs ORDER BY CODIGO, ID`, {}, transaction);
	return {
		situacoes: new Map(situacoes.map((s) => [texto(s.ID), { cst: texto(s.ID), descricao: texto(s.DESCRICAO), regime: texto(s.REGIME_TRIBUTACAO) }])),
		classificacoes: new Map(classificacoes.map((c) => [texto(c.CODIGO), { id: Number(c.ID), cst: texto(c.CST), codigo: texto(c.CODIGO), descricao: texto(c.DESCRICAO), regular: texto(c.TRIBUTACAO_REGULAR), fim: c.FIM || null }])),
	};
}

/** lista: [{ digitado, rotulo }]. Completa cada um pelas tabelas e devolve todos os problemas. */
async function completar(lista, { transaction = null } = {}) {
	if (!lista.length) return [];
	const t = await tabelas(transaction);
	return lista.flatMap(({ digitado, rotulo }) => conferirNasTabelas(digitado, t, rotulo));
}

/** CSTs e classificações para a tela digitar. */
async function opcoes() {
	const t = await tabelas();
	const hoje = new Date().toLocaleDateString('sv-SE');
	const csts = [...t.situacoes.values()].filter((s) => CST_IBSCBS.includes(s.cst));
	return {
		csts: csts.map((s) => ({ cst: s.cst, descricao: s.descricao, regular: CST_REGULAR.includes(s.cst) })),
		classificacoes: [...t.classificacoes.values()].filter((c) => CST_IBSCBS.includes(c.cst) && !(c.fim && c.fim > '1900-01-01' && c.fim < hoje))
			.map(({ codigo, cst, descricao, regular }) => ({ codigo, cst, descricao, exige_regular: regular === 'OBRIGATORIO' })),
	};
}

module.exports = { ler, conferirNasTabelas, completar, opcoes };
