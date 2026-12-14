const { arredondar, algarismos } = require('./formatar');
const blocoC = require('./blocoC');

/*
 * SPED Fiscal: bloco D (parte 2b da etapa 2, docs/sped_fiscal/motor.md). Só memória.
 *
 *   D100/D190  notas de transporte do espelho (modelos 07, 08, 8B, 09, 10, 11, 26, 27, 57, 63, 67; na prática CT-e de
 *              entrada, modelo 57) e CT-e emitidos pela empresa (cad_cte_espelho). D190 dos itens da nota quando há; sem
 *              itens, um D190 com o cabeçalho (CST de TRAT_TRIBUT, alíquota = ICMS / base) e a regra de crédito de
 *              sped_fiscal_creditos pela transação, série e CFOP da nota. CT-e emitido: CST real (COD_CST), SUB vazio,
 *              TP_CTE do CT-e, municípios de origem e destino (o desktop mandava CST 000 fixo, SUB = série e TP_CTE 0).
 *   D500/D590  notas de comunicação e telecomunicação (21 e 22) de entrada; sem dados na base de testes (só os testes
 *              com dados simulados conferem).
 *   D101       (DIFAL/FCP do CT-e interestadual a não contribuinte) não está no leiaute carregado nem no escopo da
 *              decisão 1: fica para a etapa 4.
 * Cancelados próprios: só os campos de identificação (Guia, exceção 1 do D100). Cancelados de terceiros ficam fora.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const cfops = (t) => String(t || '').split(/[^0-9.]+/).map((c) => c.replace(/\D/g, '')).filter(Boolean);
const IND_FRT_CTE = { C: '0', R: '0', F: '1', D: '1', T: '2', S: '9' };
const municipio = (v) => { const t = algarismos(v); return t.length === 7 && t !== '0000000' ? t : ''; };

/** Analítico (D190/D590) a partir do cabeçalho da nota, com a regra de crédito nas entradas. */
function analiticoNota(nota, dados) {
	const g = blocoC.analiticoCabecalho(nota)[0];
	if (nota.ENT_SAI === 'E') {
		const regra = (dados.creditos || new Map()).get(`${nota.TRANSACAO}|${nota.ID_SERIE}|${blocoC.cfop4(cfops(nota.CFOP)[0])}`) || blocoC.REGRA_PADRAO;
		if (texto(regra.CREDITAR_ICMS).toUpperCase() !== 'S') { g.bc = 0; g.icms = 0; g.aliq = 0; }
	}
	return [g];
}

function montarD100Nota(nota, ctx, dados, ref, avisos, saida) {
	const modelo = nota.MODELO;
	const chave = algarismos(nota.CHAVE_NFE);
	const d100 = {
		REG: 'D100', IND_OPER: nota.ENT_SAI === 'S' ? '1' : '0', IND_EMIT: nota.ORIGEM === 'P' ? '0' : '1', COD_PART: '', COD_MOD: modelo,
		COD_SIT: nota.sit.codSit, SER: texto(nota.SERIE_FISCAL).slice(0, 4), SUB: '', NUM_DOC: Number(nota.NUMERO_NF),
		CHV_CTE: ['57', '67'].includes(modelo) && chave.length === 44 ? chave : '', _nota: nota.CODIGO,
	};
	if (nota.sit.cancelada) { saida.push({ ...d100, _dispensar: true }); return; }
	d100.COD_PART = ref.participante(`${nota.CLI_FOR}${nota.CODIGO_CLI_FOR}`, `D100 nota ${nota.NUMERO_NF}`) || '';
	const cfg = { empresa: dados.empresa || {}, opcoes: ctx.opcoes, creditos: dados.creditos || new Map(), avisos };
	const itens = (nota.itens || []).filter((it) => Number(it.PRODUTO) > 0);
	const analiticos = itens.length ? blocoC.analitico(itens.map((it) => blocoC.calcularItem(nota, it, cfg))) : analiticoNota(nota, dados);
	if (analiticos.some((g) => !g.cfop)) avisos.push({ reg: 'D190', chave: `nota ${nota.NUMERO_NF}`, mensagem: 'nota de transporte sem CFOP' });
	const vlOpr = r2(analiticos.reduce((s, g) => s + r2(g.vlOpr), 0));
	const reforma = ctx.dtIni >= '2027-01-01';
	const ibsCbs = itens.reduce((s, it) => s + n(it.IBS_CBS), 0);
	const saidaOp = nota.ENT_SAI === 'S';
	Object.assign(d100, {
		DT_DOC: isoData(nota.DATA_EMISSAO), DT_A_P: isoData(nota.DATA_SAIDA_ENTRADA), TP_CTE: ['57', '67'].includes(modelo) ? '0' : '', CHV_CTE_REF: '',
		VL_DOC: r2(vlOpr + (reforma ? ibsCbs : 0)), VL_DESC: r2(n(nota.DESC_PROD) + n(nota.DESC_SERV)), IND_FRT: IND_FRT_CTE[texto(nota.FRETE).toUpperCase()] || '9',
		VL_SERV: vlOpr, VL_BC_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.bc), 0)), VL_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.icms), 0)),
		VL_NT: 0, COD_INF: '', COD_CTA: '',
		COD_MUN_ORIG: saidaOp ? municipio(nota.COD_MUN_ORIG) : '', COD_MUN_DEST: saidaOp ? municipio(nota.CODIGO_IBGE_CLI_FOR) : '',
	});
	saida.push(d100);
	for (const g of analiticos) {
		saida.push({ REG: 'D190', CST_ICMS: g.cst, CFOP: g.cfop, ALIQ_ICMS: r2(g.aliq), VL_OPR: r2(g.vlOpr), VL_BC_ICMS: r2(g.bc), VL_ICMS: r2(g.icms), VL_RED_BC: r2(g.redBc), COD_OBS: '' });
	}
}

/** CST do CT-e: COD_CST inteiro (0, 20, 40, 90...) com a origem 0 [suposição: serviço de transporte não tem origem]. */
const cstCte = (v) => { const t = algarismos(v); return t ? t.padStart(3, '0').slice(-3) : '090'; };

function montarD100Cte(ct, ctx, ref, avisos, saida) {
	const chave = algarismos(ct.CHAVE_CTE);
	const cancelado = ct.SITUACAO_CTE === 'C' || texto(ct.CANCELADA).toUpperCase() === 'S';
	const d100 = {
		REG: 'D100', IND_OPER: '1', IND_EMIT: '0', COD_PART: '', COD_MOD: texto(ct.MODELO) || '57', COD_SIT: cancelado ? '02' : '00',
		SER: chave.length === 44 ? chave.slice(22, 25) : texto(ct.SERIE_CADASTRO).slice(0, 4), SUB: '', NUM_DOC: Number(ct.NUMERO_CTE),
		CHV_CTE: chave.length === 44 ? chave : '',
	};
	if (cancelado) { saida.push({ ...d100, _dispensar: true }); return; }
	if (ct.SITUACAO_CTE === 'D') return; // denegado: fora (código 04 descontinuado)
	d100.COD_PART = ref.participante(`C${ct.LIG_ID_TOMADOR}`, `D100 CT-e ${ct.NUMERO_CTE}`) || '';
	const total = r2(n(ct.TOTAL_PRESTACAO_SERVICO));
	const bc = r2(n(ct.VALOR_BC_ICMS));
	const reforma = ctx.dtIni >= '2027-01-01';
	Object.assign(d100, {
		DT_DOC: isoData(ct.DATA_EMISSAO), DT_A_P: isoData(ct.DATA_SAIDA_ENTRADA), TP_CTE: texto(ct.TIPO_CTE) || '0', CHV_CTE_REF: '',
		VL_DOC: r2(total + (reforma ? n(ct.IBS_CBS) : 0)), VL_DESC: 0, IND_FRT: IND_FRT_CTE[texto(ct.MODALIDADE_FRETE).toUpperCase()] || '9', VL_SERV: total,
		VL_BC_ICMS: bc, VL_ICMS: r2(n(ct.VALOR_ICMS)), VL_NT: 0, COD_INF: '', COD_CTA: '',
		COD_MUN_ORIG: municipio(ct.COD_MUN_INI), COD_MUN_DEST: municipio(ct.COD_MUN_FIM),
	});
	if (!d100.COD_MUN_ORIG || !d100.COD_MUN_DEST) avisos.push({ reg: 'D100', chave: `CT-e ${ct.NUMERO_CTE}`, mensagem: 'CT-e sem município de origem ou destino' });
	saida.push(d100);
	const cst = cstCte(ct.COD_CST);
	saida.push({
		REG: 'D190', CST_ICMS: cst, CFOP: blocoC.cfop4(ct.CFOP), ALIQ_ICMS: bc > 0 ? r2(n(ct.ALIQ_ICMS)) : 0, VL_OPR: total, VL_BC_ICMS: bc, VL_ICMS: r2(n(ct.VALOR_ICMS)),
		VL_RED_BC: n(ct.PERC_REDUCAO_BC) > 0 && bc > 0 ? r2(Math.max(0, total - bc)) : 0, COD_OBS: '',
	});
}

function montarD500(nota, ctx, dados, ref, avisos, saida) {
	const d500 = {
		REG: 'D500', IND_OPER: nota.ENT_SAI === 'S' ? '1' : '0', IND_EMIT: nota.ORIGEM === 'P' ? '0' : '1', COD_PART: '', COD_MOD: nota.MODELO,
		COD_SIT: nota.sit.codSit, SER: texto(nota.SERIE_FISCAL).slice(0, 4), SUB: '', NUM_DOC: Number(nota.NUMERO_NF),
	};
	if (nota.sit.cancelada) { saida.push({ ...d500, _dispensar: true }); return; }
	d500.COD_PART = ref.participante(`${nota.CLI_FOR}${nota.CODIGO_CLI_FOR}`, `D500 nota ${nota.NUMERO_NF}`) || '';
	const cfg = { empresa: dados.empresa || {}, opcoes: ctx.opcoes, creditos: dados.creditos || new Map(), avisos };
	const itens = (nota.itens || []).filter((it) => Number(it.PRODUTO) > 0);
	const servicos = (nota.servicos || []).filter((s) => Number(s.SERVICO) > 0);
	let analiticos;
	if (itens.length) analiticos = blocoC.analitico(itens.map((it) => blocoC.calcularItem(nota, it, cfg)));
	else analiticos = analiticoNota(nota, dados);
	const vlOpr = r2(analiticos.reduce((s, g) => s + r2(g.vlOpr), 0));
	const reforma = ctx.dtIni >= '2027-01-01';
	const ibsCbs = [...itens, ...servicos].reduce((s, it) => s + n(it.IBS_CBS), 0);
	const pc = ctx.opcoes.informarPisCofins !== false;
	const saidaOp = nota.ENT_SAI === 'S';
	Object.assign(d500, {
		DT_DOC: isoData(nota.DATA_EMISSAO), DT_A_P: isoData(nota.DATA_SAIDA_ENTRADA), VL_DOC: r2(vlOpr + (reforma ? ibsCbs : 0)), VL_DESC: r2(n(nota.DESC_SERV) + n(nota.DESC_PROD)),
		VL_SERV: r2(vlOpr + n(nota.DESC_SERV) + n(nota.DESC_PROD)), VL_SERV_NT: saidaOp ? 0 : '', VL_TERC: saidaOp ? 0 : '', VL_DA: saidaOp ? 0 : '',
		VL_BC_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.bc), 0)), VL_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.icms), 0)), COD_INF: '',
		VL_PIS: pc ? r2(n(nota.PIS_DEST)) : '', VL_COFINS: pc ? r2(n(nota.COFINS_DEST)) : '', COD_CTA: '', TP_ASSINANTE: '',
	});
	if (saidaOp) avisos.push({ reg: 'D500', chave: `nota ${nota.NUMERO_NF}`, mensagem: 'D500 de saída sem o tipo de assinante (TP_ASSINANTE)' });
	saida.push(d500);
	for (const g of analiticos) {
		saida.push({ REG: 'D590', CST_ICMS: g.cst, CFOP: g.cfop, ALIQ_ICMS: r2(g.aliq), VL_OPR: r2(g.vlOpr), VL_BC_ICMS: r2(g.bc), VL_ICMS: r2(g.icms),
			VL_BC_ICMS_UF: 0, VL_ICMS_UF: 0, VL_RED_BC: r2(g.redBc), COD_OBS: '' });
	}
}

/**
 * Bloco D. ctx = { dtIni, dtFin, codVer, opcoes }; grupos = blocoC.montar().grupos (D100 e D500 já classificados);
 * dados = espelho.ler() (ctes, creditos, empresa).
 */
function montar(ctx, grupos, dados, ref) {
	const c = { ...ctx, opcoes: { ...blocoC.OPCOES_PADRAO, ...(ctx.opcoes || {}) } };
	const avisos = [];
	const registros = [];
	const resumo = { D100: 0, D100_CTE: 0, D500: 0 };
	// D100: notas de transporte e CT-e emitidos, por data
	const docs = [
		...(grupos.D100 || []).map((nota) => ({ data: isoData(nota.DATA_SAIDA_ENTRADA), num: Number(nota.NUMERO_NF), f: () => montarD100Nota(nota, c, dados, ref, avisos, registros) })),
		...(dados.ctes || []).filter((ct) => ct.SITUACAO_CTE !== 'R').map((ct) => ({ data: isoData(ct.DATA_SAIDA_ENTRADA), num: Number(ct.NUMERO_CTE), cte: true, f: () => montarD100Cte(ct, c, ref, avisos, registros) })),
	].sort((a, b) => a.data.localeCompare(b.data) || a.num - b.num);
	for (const d of docs) { d.f(); resumo[d.cte ? 'D100_CTE' : 'D100']++; }
	for (const nota of grupos.D500 || []) { montarD500(nota, c, dados, ref, avisos, registros); resumo.D500++; }
	return { registros, avisos, resumo };
}

module.exports = { montar, cstCte };
