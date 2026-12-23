const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar } = require('./formatar');
const { vencimento } = require('./blocoE');
const informados = require('./bloco1_informados');
const { DESCRICAO_SUBAPURACAO } = require('./regrasUf');

/*
 * SPED Fiscal: bloco 1 (outras informações), parte 2c da etapa 2 (docs/sped_fiscal/motor.md). Só leitura.
 *
 *   1010  indicadores coerentes com o arquivo: IND_FORM 'S' só quando sai o 1700 (o desktop marcava 'S' no PR sempre que
 *         havia inutilização, defeito 22); IND_EXP e IND_VA 'S' com o 1100 e o 1400; os demais 'N' (registros 1200, 1300,
 *         1390, 1500, 1600, 1800, 1960–1980 e 1250 não são gerados). Nota de exportação do período fora do 1100 gera aviso.
 *   1100, 1105 e 1400  informados na tela (bloco1_informados.js).
 *   1700  documentos em formulário (opção `documentosPapel`: [{ codDisp 00–05, modelo, serie, numAut }]): faixa usada no
 *         período = menor e maior número das notas próprias de saída daquele modelo e série no arquivo (inclusive as
 *         canceladas). O desktop gerava o 1700 para as séries de NF-e com o número da autorização da tela (defeito 21).
 *   1710  canceladas próprias da série (em faixas contínuas) e inutilizações da série gravadas no período e dentro da
 *         faixa do 1700; inutilização fora da faixa vira aviso.
 *   1900–1926  só com apuração em separado de fato (C197 com o 4º caractere de 3 a 8; o desktop gerava sempre que havia
 *         C197, defeito 13): 1900 por indicador, 1910 com o período, 1920 com transferências de débitos (C197 3º caractere
 *         2) e de créditos (3º caractere 5) nos campos certos (o desktop trocava, defeito 12), 1921 dos ajustes informados
 *         (opção `subApuracoes`) e 1926 com a obrigação (código de receita do parâmetro SPED_REG1926).
 * Fora do escopo: 1601 (pagamentos por instituição; decisão de 22/12/2026). 1250 e 1110 só quando houver cliente.
 */

const PRI = bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));

/** Inutilizações gravadas no período (num_inut_serie), com a série do cadastro. */
async function lerInutilizacoes(filial, dtIni, dtFin) {
	return principal.query(`SELECT I.SERIE ID_SERIE, TRIM(S.SERIE) SERIE, IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO, I.NUM_INICIO, I.NUM_FIM, I.DATA
		FROM ${PRI}.num_inut_serie I LEFT JOIN ${PRI}.series S ON S.FILIAL = I.FILIAL AND S.CODIGO = I.SERIE
		WHERE I.FILIAL = :filial AND I.DATA >= :dtIni AND I.DATA < DATE_ADD(:dtFin, INTERVAL 1 DAY) ORDER BY I.SERIE, I.NUM_INICIO`, {
		replacements: { filial: Number(filial), dtIni, dtFin }, type: QueryTypes.SELECT,
	});
}

/** Números em faixas contínuas: [3,4,5,9] -> [[3,5],[9,9]] */
function faixas(numeros) {
	const lista = [...new Set(numeros.map(Number).filter((x) => x > 0))].sort((a, b) => a - b);
	const out = [];
	for (const x of lista) {
		const u = out[out.length - 1];
		if (u && x === u[1] + 1) u[1] = x; else out.push([x, x]);
	}
	return out;
}

/** 1700/1710 */
function documentosUtilizados(ctx, registrosC, inutilizacoes, avisos, bloqueios) {
	const saida = [];
	for (const p of ctx.opcoes.documentosPapel || []) {
		const codDisp = String(p.codDisp ?? '').padStart(2, '0');
		const modelo = texto(p.modelo).toUpperCase();
		const serie = texto(p.serie);
		if (!['00', '01', '02', '03', '04', '05'].includes(codDisp) || !modelo || !/^\d{1,60}$/.test(texto(p.numAut))) {
			bloqueios.push({ reg: '1700', chave: `${modelo} ${serie}`, mensagem: 'Documentos em formulário: informe o dispositivo (00 a 05), o modelo, a série e o número da autorização (só algarismos).' });
			continue;
		}
		const notas = registrosC.filter((r) => r.REG === 'C100' && String(r.IND_EMIT) === '0' && String(r.IND_OPER) === '1' && texto(r.COD_MOD).toUpperCase() === modelo && texto(r.SER) === serie);
		if (!notas.length) { avisos.push({ reg: '1700', chave: `${modelo} ${serie}`, mensagem: 'nenhuma nota própria de saída do modelo e da série no período: 1700 não gerado' }); continue; }
		const numeros = notas.map((r) => Number(r.NUM_DOC));
		const ini = Math.min(...numeros);
		const fim = Math.max(...numeros);
		saida.push({ REG: '1700', COD_DISP: codDisp, COD_MOD: modelo, SER: serie, SUB: '', NUM_DOC_INI: ini, NUM_DOC_FIN: fim, NUM_AUT: texto(p.numAut) });
		const canceladas = notas.filter((r) => r.COD_SIT === '02').map((r) => Number(r.NUM_DOC));
		const lista = faixas(canceladas);
		for (const i of inutilizacoes.filter((x) => texto(x.SERIE) === serie && texto(x.MODELO).toUpperCase() === modelo)) {
			const a = Number(i.NUM_INICIO);
			const b = Number(i.NUM_FIM) || a;
			if (a < ini || b > fim) { avisos.push({ reg: '1710', chave: `${a}-${b}`, mensagem: `inutilização da série ${serie} fora da faixa usada no período (${ini} a ${fim}): não entra no 1710` }); continue; }
			lista.push([a, b]);
		}
		lista.sort((x, y) => x[0] - y[0]);
		for (const [a, b] of lista) saida.push({ REG: '1710', NUM_DOC_INI: a, NUM_DOC_FIN: b });
	}
	return saida;
}

/** 1900–1926 */
function subApuracoes(ctx, registrosCD, avisos, bloqueios, apuracao = {}) {
	const { dtIni, dtFin, opcoes = {}, parametros = {} } = ctx;
	const c197 = [];
	let doc = null;
	for (const r of registrosCD) {
		if (['C100', 'C500', 'D100', 'D500'].includes(r.REG)) { doc = r; continue; }
		if ((r.REG === 'C197' || r.REG === 'D197') && doc && !['01', '07', '10'].includes(String(doc.COD_SIT))) c197.push({ codAj: texto(r.COD_AJ).toUpperCase(), icms: n(r.VL_ICMS) });
	}
	const config = opcoes.subApuracoes || {};
	const indicadores = new Set(c197.filter((a) => '345678'.includes(a.codAj[3]) && a.codAj.length === 10).map((a) => a.codAj[3]));
	for (const [ind, c] of Object.entries(config)) if ('345678'.includes(ind) && (r2(c.saldoCredorAnterior) > 0 || (c.ajustes || []).length)) indicadores.add(ind);
	const saida = [];
	for (const ind of [...indicadores].sort()) {
		const c = config[ind] || {};
		const soma = (terceiro) => c197.filter((a) => a.codAj[2] === terceiro && a.codAj[3] === ind).reduce((s, a) => s + a.icms, 0);
		const ajustes = [];
		for (const a of c.ajustes || []) {
			const codigo = texto(a.codigo).toUpperCase();
			if (!/^[A-Z]{2}0[0-5]\d{4}$/.test(codigo) || r2(a.valor) <= 0) { bloqueios.push({ reg: '1921', chave: codigo || '(vazio)', mensagem: `Ajuste da apuração em separado ${ind} inválido: código de 8 caracteres (UF + 0 + 0 a 5 + 4 algarismos) e valor maior que zero.` }); continue; }
			ajustes.push({ ...a, codigo, valor: r2(a.valor) });
		}
		const aj = (q) => ajustes.filter((a) => a.codigo[3] === q).reduce((s, a) => s + a.valor, 0);
		const v = {
			REG: '1920', VL_TOT_TRANSF_DEBITOS_OA: r2(soma('2')), VL_TOT_AJ_DEBITOS_OA: r2(aj('0')), VL_ESTORNOS_CRED_OA: r2(aj('1')),
			VL_TOT_TRANSF_CREDITOS_OA: r2(soma('5')), VL_TOT_AJ_CREDITOS_OA: r2(aj('2')), VL_ESTORNOS_DEB_OA: r2(aj('3')),
			VL_SLD_CREDOR_ANT_OA: r2(c.saldoCredorAnterior), VL_TOT_DED: r2(aj('4')), DEB_ESP_OA: r2(aj('5')),
		};
		const saldo = r2((v.VL_TOT_TRANSF_DEBITOS_OA + v.VL_TOT_AJ_DEBITOS_OA + v.VL_ESTORNOS_CRED_OA)
			- (v.VL_TOT_TRANSF_CREDITOS_OA + v.VL_TOT_AJ_CREDITOS_OA + v.VL_ESTORNOS_DEB_OA + v.VL_SLD_CREDOR_ANT_OA));
		v.VL_SLD_APURADO_OA = saldo > 0 ? saldo : 0;
		const recolher = r2(v.VL_SLD_APURADO_OA - v.VL_TOT_DED);
		v.VL_ICMS_RECOLHER_OA = recolher > 0 ? recolher : 0;
		v.VL_SLD_CREDOR_TRANSP_OA = r2((saldo < 0 ? -saldo + v.VL_TOT_DED : 0) + (saldo >= 0 && recolher < 0 ? -recolher : 0));
		apuracao[ind] = { debitos: v.VL_TOT_TRANSF_DEBITOS_OA, creditos: v.VL_TOT_TRANSF_CREDITOS_OA, recolher: v.VL_ICMS_RECOLHER_OA, transportar: v.VL_SLD_CREDOR_TRANSP_OA };
		const descr = texto(c.descricao) || (DESCRICAO_SUBAPURACAO[ctx.ufPropria] || {})[ind];
		if (!descr) avisos.push({ reg: '1900', chave: ind, mensagem: `apuração em separado ${ind} sem a norma legal que a exige: informe a descrição nas opções` });
		saida.push({ REG: '1900', IND_APUR_ICMS: ind, DESCR_COMPL_OUT_APUR: descr || `Apuração em separado ${ind - 2} (ajustes de documentos fiscais)` },
			{ REG: '1910', DT_INI: dtIni, DT_FIN: dtFin }, v);
		for (const a of ajustes) {
			const r = { REG: '1921', COD_AJ_APUR: a.codigo, DESCR_COMPL_AJ: texto(a.descricao).slice(0, 255), VL_AJ_APUR: a.valor };
			if (ctx.codVer >= '021') r.IND_BENEFICIO = String(a.beneficio ?? (ctx.beneficios && ctx.beneficios.get(a.codigo)) ?? '0');
			saida.push(r);
		}
		const total = r2(v.VL_ICMS_RECOLHER_OA + v.DEB_ESP_OA);
		if (total > 0) {
			const codRec = texto(c.codigoReceita || parametros.codRec1926);
			if (!codRec) bloqueios.push({ reg: '1926', chave: ind, mensagem: `Falta o código de receita da apuração em separado ${ind}: informe nas opções ou em Empresas > Parâmetros da empresa > Contábil: SPED Fiscal.` });
			saida.push({ REG: '1926', COD_OR: texto(c.codigoObrigacao || '000'), VL_OR: total, DT_VCTO: vencimento(dtIni, parametros.diaVencIcms), COD_REC: codRec,
				NUM_PROC: '', IND_PROC: '', PROC: '', TXT_COMPL: '', MES_REF: dtIni.slice(0, 7) });
		}
	}
	return saida;
}

/**
 * Registros do bloco 1 (sem 1001/1990). ctx = { filial, dtIni, dtFin, codVer, opcoes, parametros, beneficios, inutilizacoes (testes) }.
 * registrosCD = registros dos blocos C e D já montados; ref = coletor do bloco 0 (itens do 1105 e do 1400).
 */
async function montar(ctx, registrosCD, ref) {
	const avisos = [];
	const bloqueios = [];
	const opcoes = ctx.opcoes || {};
	const registrosC = registrosCD.filter((r) => r.REG[0] === 'C');
	const inutilizacoes = (opcoes.documentosPapel || []).length ? (ctx.inutilizacoes || await lerInutilizacoes(ctx.filial, ctx.dtIni, ctx.dtFin)) : [];
	const docs = documentosUtilizados({ ...ctx, opcoes }, registrosC, inutilizacoes, avisos, bloqueios);
	const apuracao = {};
	const sub = subApuracoes({ ...ctx, opcoes }, registrosCD, avisos, bloqueios, apuracao);
	const exp = await informados.exportacoes({ ...ctx, opcoes }, ref, avisos, bloqueios);
	const va = await informados.valoresAgregados({ ...ctx, opcoes }, ref, bloqueios);
	let doc = null;
	const semDeclaracao = new Set();
	for (const r of registrosC) {
		if (r.REG === 'C100') doc = r;
		else if (r.REG === 'C190' && doc && String(r.CFOP || '')[0] === '7' && !exp.notas.has(Number(doc._nota))) semDeclaracao.add(doc.NUM_DOC);
	}
	for (const numero of semDeclaracao) avisos.push({ reg: '1100', chave: `nota ${numero}`, mensagem: 'nota de exportação do período sem a declaração informada: se a averbação foi neste mês, inclua em "Exportações averbadas no mês"' });
	const r1010 = { REG: '1010', IND_EXP: exp.registros.length ? 'S' : 'N', IND_CCRF: 'N', IND_COMB: 'N', IND_USINA: 'N', IND_VA: va.length ? 'S' : 'N', IND_EE: 'N', IND_CART: 'N',
		IND_FORM: docs.some((r) => r.REG === '1700') ? 'S' : 'N', IND_AER: 'N', IND_GIAF1: 'N', IND_GIAF3: 'N', IND_GIAF4: 'N', IND_REST_RESSARC: 'N' };
	return { registros: [r1010, ...exp.registros, ...va, ...docs, ...sub], avisos, bloqueios, apuracao };
}

module.exports = { montar, faixas, lerInutilizacoes, isoData };
