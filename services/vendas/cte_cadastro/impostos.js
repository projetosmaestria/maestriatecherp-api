const b = require('../../financeiro/baixa/banco');
const { calcularIbsCbs } = require('../../fiscal/tributacao/calculo/ibscbs');
const ibscbsRegras = require('../../fiscal/tributacao/regras/ibscbs');
const t = require('./tabelas');
const { arred, texto } = require('./regras');

/*
 * Impostos do CT-e pelas regras do CT-e (regra_icms_cte, regra_pis_cofins_cte e regra_ibscbs com DOCUMENTO_FISCAL = 'CTE'),
 * como calcularICMS, calcularPISCofins e calcularIBSCBS do desktop (u_cadastroCTE.pas). A escolha e as contas são puras; o
 * banco só traz as regras.
 *
 * Diferente do desktop (correções):
 *   - a UF de origem da regra é a do início da prestação, onde o ICMS do transporte é devido (o desktop usava a de envio);
 *   - a redução da base (REDUCAO_BASE_ICMS) é aplicada e gravada: o CST 20 não é aceito pela SEFAZ sem ela;
 *   - IBS/CBS calculado antes do ICMS, que pode somá-los na base (SOMA_IBSCBS_BASE_ICMS, coluna que nem todo banco tem);
 *   - CST isento, não tributado, diferido ou do Simples grava base e valor zerados;
 *   - sem regra para um imposto, valem os valores digitados dele.
 */

const n = (v) => Number(v) || 0;
const INDIFERENTE = 'INDIFERENTE';
const REGIMES = { S: 'SIMPLES_NACIONAL', SE: 'SIMPLES', N: 'NORMAL' };
const ATIVIDADES = {
	D: 'DISTRIBUIDORA', I: 'INDUSTRIA', O: 'ONG', M: 'ORGAO_PUBLICO_MUNICIPAL', E: 'ORGAO_PUBLICO_ESTADUAL', F: 'ORGAO_PUBLICO_FEDERAL', P: 'PRESTADOR_SERVICOS',
	R: 'REVENDEDORA', U: 'OUTRO',
};

/** A regra da empresa vem antes da de todas; depois a mais específica; empate, a mais antiga. */
function primeiraRegra(regras, pontos) {
	return [...regras].sort((x, y) => {
		const px = pontos(x);
		const py = pontos(y);
		for (let i = 0; i < px.length; i++) if (px[i] !== py[i]) return py[i] - px[i];
		return n(x.ID) - n(y.ID);
	})[0] || null;
}
const daEmpresa = (codigo, filial) => [0, n(filial)].includes(n(codigo));

/** Regra de ICMS: linhas com `origem` e `destino` (UFs). ctx: { filial, ufInicio, ufFim, contribuinte 'S'|'N' }. */
function escolherIcms(regras, ctx) {
	const validas = regras.filter((r) => daEmpresa(r.EMPRESA_ID, ctx.filial) && r.origem.includes(ctx.ufInicio) && r.destino.includes(ctx.ufFim)
		&& [INDIFERENTE, ctx.contribuinte].includes(r.DESTINATARIO_CONTRIBUINTE || INDIFERENTE));
	return primeiraRegra(validas, (r) => [n(r.EMPRESA_ID) > 0 ? 1 : 0, (r.DESTINATARIO_CONTRIBUINTE || INDIFERENTE) !== INDIFERENTE ? 1 : 0]);
}

const CAMPOS_PIS_COFINS = [
	['ORIGEM_EMITENTE', () => 'BRASIL'], ['REGIME_TRIBUTARIO_EMITENTE', (c) => REGIMES[c.regimeEmitente]], ['TIPO_EMPRESA_EMITENTE', (c) => ATIVIDADES[c.atividadeEmitente]],
	['ORIGEM_DESTINO', (c) => (c.ufFim === 'EX' ? 'EXTERIOR' : 'BRASIL')], ['PESSOA_DESTINO', (c) => (c.pessoaFisica ? 'FISICA' : 'JURIDICA')],
	['CONSUMIDOR_FINAL_DESTINO', (c) => (c.consumidorFinal ? 'S' : 'N')], ['SUFRAMA_DESTINO', (c) => (c.suframa ? 'S' : 'N')],
	['TIPO_EMPRESA_DESTINO', (c) => ATIVIDADES[c.atividadeDestino]], ['REGIME_TRIBUTARIO_DESTINO', (c) => REGIMES[c.regimeDestino]],
];
/** Regra de PIS/COFINS: linhas com `destino` (UFs). */
function escolherPisCofins(regras, ctx) {
	const valor = (r, campo) => texto(r[campo]) || INDIFERENTE;
	const validas = regras.filter((r) => daEmpresa(r.EMPRESA_EMITENTE_ID, ctx.filial) && r.destino.includes(ctx.ufFim)
		&& CAMPOS_PIS_COFINS.every(([campo, de]) => [INDIFERENTE, de(ctx)].includes(valor(r, campo))));
	return primeiraRegra(validas, (r) => [n(r.EMPRESA_EMITENTE_ID) > 0 ? 1 : 0, ...CAMPOS_PIS_COFINS.map(([campo]) => (valor(r, campo) !== INDIFERENTE ? 1 : 0))]);
}

/** Regra de IBS/CBS do CT-e: linhas com `origem` e `destino` (UFs). */
function escolherIbsCbs(regras, ctx) {
	const contrib = (r) => texto(r.CONTRIBUINTE) || '*';
	const validas = regras.filter((r) => daEmpresa(r.EMPRESA_ID, ctx.filial) && r.origem.includes(ctx.ufInicio) && r.destino.includes(ctx.ufFim)
		&& ['*', ctx.contribuinte].includes(contrib(r)));
	return primeiraRegra(validas, (r) => [n(r.EMPRESA_ID) > 0 ? 1 : 0, contrib(r) !== '*' ? 1 : 0]);
}

/**
 * Contas do CT-e. Pura.
 * @param {object} p { total, digitados (d.impostos), regras: { icms, pisCofins, ibscbs (formato de regras/ibscbs.formatar) } }
 * @returns {{ icms, pis_cofins, ibscbs: object|null, erros: string[] }}
 */
function calcular({ total, digitados, regras = {} }) {
	const erros = [];
	const usaRegra = digitados.calcular;
	const ibscbs = usaRegra && regras.ibscbs && regras.ibscbs.regraId ? calcularIbsCbs({ base: total, regra: regras.ibscbs }) : null;

	const rI = usaRegra ? regras.icms : null;
	const di = digitados.icms;
	let icms;
	if (rI) {
		const cst = t.CST_DA_REGRA[texto(rI.CST)];
		if (cst === undefined) erros.push(`A regra de ICMS ${rI.ID} usa o CST ${texto(rI.CST)}, que não existe no CT-e. Corrija a regra em Regras de ICMS do CT-e.`);
		const soma = texto(rI.SOMA_IBSCBS_BASE_ICMS) === 'S' && ibscbs ? ibscbs.ibsEstadual.valor + ibscbs.ibsMunicipal.valor + ibscbs.cbs.valor : 0;
		let reducao = n(rI.REDUCAO_BASE_ICMS);
		// 0 na regra é "sem incidência informada", como no desktop
		let incidencia = n(rI.INCIDENCIA_ICMS) || 100;
		// No CST 20 a regra antiga trazia a redução na incidência: vai no campo que a SEFAZ exige
		if (cst === 20 && !(reducao > 0) && incidencia < 100) { reducao = arred(100 - incidencia); incidencia = 100; }
		icms = {
			regra: n(rI.ID), cst: cst === undefined ? null : cst, base: arred((total + soma) * (1 - reducao / 100)), aliquota: n(rI.ALIQUOTA_ICMS), reducao, incidencia,
			beneficio: texto(rI.CODIGO_BENEFICIO_FISCAL, 10),
		};
	} else icms = { regra: 0, cst: di.cst, base: arred(di.base), aliquota: di.aliquota, reducao: di.reducao, incidencia: 100, beneficio: di.beneficio };
	if (!rI && (icms.cst === null || t.CSTS[icms.cst] === undefined)) erros.push('Escolha a situação tributária (CST) do ICMS.');
	if (icms.cst !== null && !t.CST_COM_VALOR.includes(icms.cst)) Object.assign(icms, { base: 0, aliquota: 0, reducao: 0, incidencia: 100 });
	if (icms.cst === 0) icms.reducao = rI ? icms.reducao : 0;
	if (icms.cst === 20 && !(icms.reducao > 0)) erros.push('Com o CST 20, informe a redução da base do ICMS.');
	icms.valor = arred((icms.base * (icms.incidencia / 100) * icms.aliquota) / 100);

	const rP = usaRegra ? regras.pisCofins : null;
	const dp = digitados.pis_cofins;
	const pc = rP ? { regra: n(rP.ID), base: total, aliq_pis: n(rP.ALIQUOTA_PIS), aliq_cofins: n(rP.ALIQUOTA_COFINS) }
		: { regra: 0, base: arred(dp.base), aliq_pis: dp.aliq_pis, aliq_cofins: dp.aliq_cofins };
	pc.valor_pis = arred((pc.base * pc.aliq_pis) / 100);
	pc.valor_cofins = arred((pc.base * pc.aliq_cofins) / 100);
	return { icms, pis_cofins: pc, ibscbs, erros };
}

/* ---------- banco ---------- */

const ausente = (e) => ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
/** Banco sem a tabela da regra: segue sem regra. */
const opcional = (promessa) => promessa.catch((e) => { if (ausente(e)) return []; throw e; });

async function comUfs(regras, tabelas, coluna, tr) {
	if (!regras.length) return regras;
	const ids = regras.map((r) => r.ID);
	for (const [lado, tabela] of tabelas) {
		const linhas = await opcional(b.consultar(`SELECT ${coluna} AS regra, UF AS uf FROM ${b.PRI()}.${tabela} WHERE ${coluna} IN (:ids)`, { ids }, tr));
		for (const r of regras) r[lado] = linhas.filter((l) => n(l.regra) === n(r.ID)).map((l) => texto(l.uf).toUpperCase());
	}
	return regras;
}

/** Contexto fiscal: a empresa que emite e o destinatário (como o desktop). */
async function contexto({ filial, destinatario, ufInicio, ufFim }, tr) {
	const [e] = await b.consultar(`SELECT REGIME_TRIBUT, ATIV_EMPR FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial }, tr);
	const [c] = await b.consultar(`SELECT CONTRIB, FIS_JUR, CONSUMIDOR_FINAL, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT FROM ${b.PUB()}.cad_clie WHERE CODIGO = :codigo`, { codigo: destinatario }, tr);
	const cli = c || {};
	return {
		filial, ufInicio, ufFim, contribuinte: texto(cli.CONTRIB).toUpperCase() === 'S' ? 'S' : 'N', regimeEmitente: texto(e && e.REGIME_TRIBUT), atividadeEmitente: texto(e && e.ATIV_EMPR),
		pessoaFisica: texto(cli.FIS_JUR).toUpperCase() === 'F', consumidorFinal: texto(cli.CONSUMIDOR_FINAL).toUpperCase() === 'S', suframa: /[1-9]/.test(texto(cli.SUFRAMA)),
		atividadeDestino: texto(cli.ATIV_EMPR), regimeDestino: texto(cli.REGIME_TRIBUT),
	};
}

/** As três regras que valem para a prestação: { icms, pisCofins, ibscbs } (nulas quando não há). */
async function buscarRegras(ctx, tr = null) {
	const P = b.PRI();
	const filial = n(ctx.filial);
	const icms = await comUfs(await opcional(b.consultar(`SELECT * FROM ${P}.regra_icms_cte WHERE EMPRESA_ID IN (0, :filial)`, { filial }, tr)),
		[['origem', 'regra_icms_cte_uf_origem'], ['destino', 'regra_icms_cte_uf_destino']], 'REGRA_ICMS_CTE_ID', tr);
	const pisCofins = await comUfs(await opcional(b.consultar(`SELECT * FROM ${P}.regra_pis_cofins_cte WHERE EMPRESA_EMITENTE_ID IN (0, :filial)`, { filial }, tr)),
		[['destino', 'regra_pis_cofins_cte_uf_destino']], 'REGRA_PIS_COFINS_CTE_ID', tr);
	const ibscbs = await comUfs(await opcional(b.consultar(`SELECT * FROM ${P}.regra_ibscbs WHERE DOCUMENTO_FISCAL = 'CTE' AND EMPRESA_ID IN (0, :filial)`, { filial }, tr)),
		[['origem', 'regra_ibscbs_cte_uf_origem'], ['destino', 'regra_ibscbs_cte_uf_destino']], 'REGRA_IBSCBS_ID', tr);
	const escolhida = escolherIbsCbs(ibscbs, ctx);
	return {
		icms: escolherIcms(icms, ctx), pisCofins: escolherPisCofins(pisCofins, ctx),
		ibscbs: escolhida ? ibscbsRegras.formatar(escolhida, await ibscbsRegras.carregarTabelas(escolhida, tr)) : null,
	};
}

/** Calcula os impostos do CT-e normalizado (regras.normalizar). Devolve o resultado de `calcular` com os nomes das regras. */
async function doCte(d, tr = null) {
	let regras = {};
	if (d.impostos.calcular) regras = await buscarRegras(await contexto({ filial: d.filial, destinatario: d.destinatario, ufInicio: d.inicio.uf, ufFim: d.fim.uf }, tr), tr);
	const r = calcular({ total: d.total, digitados: d.impostos, regras });
	const avisos = [];
	if (d.impostos.calcular) {
		if (!regras.icms) avisos.push(`Nenhuma regra de ICMS do CT-e serve para ${d.inicio.uf} → ${d.fim.uf}: vale o ICMS digitado.`);
		if (!regras.pisCofins) avisos.push('Nenhuma regra de PIS/COFINS do CT-e serve para esta prestação: vale o digitado.');
		if (!regras.ibscbs) avisos.push('Nenhuma regra de IBS/CBS do CT-e serve para esta prestação: o CT-e vai sem IBS/CBS.');
	}
	return {
		...r, avisos,
		nomes: { icms: texto(regras.icms && regras.icms.DESCRICAO), pis_cofins: texto(regras.pisCofins && regras.pisCofins.DESCRICAO), ibscbs: texto(regras.ibscbs && regras.ibscbs.descricao) },
	};
}

module.exports = { escolherIcms, escolherPisCofins, escolherIbsCbs, calcular, contexto, buscarRegras, doCte };
