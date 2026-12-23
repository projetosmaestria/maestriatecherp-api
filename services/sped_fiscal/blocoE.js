const { arredondar } = require('./formatar');

/*
 * SPED Fiscal: bloco E (apuração do ICMS, da ST, do DIFAL/FCP e do IPI), parte 2c da etapa 2 (docs/sped_fiscal/motor.md).
 * Só memória: tudo sai dos registros C e D já montados pelo motor (C100/C190/C197/C101/C500/C590/D100/D190/D500/D590),
 * de forma que o E110 feche com o próprio arquivo, e das opções da geração (ajustes, saldos anteriores) e dos
 * parâmetros da empresa (códigos de receita, código da obrigação e dia de vencimento).
 *
 * Regras do Guia Prático 3.2.4 (validações dos campos):
 *   E110  débitos = VL_ICMS dos C190/C590/D190/D590 com CFOP 5, 6 ou 7 (exceto 5.605) + 1.605; créditos = CFOP 1, 2 ou 3
 *         (exceto 1.605) + 5.605; documentos COD_SIT 01, 07 e 10 ficam fora (o motor não gera extemporâneos);
 *         VL_AJ_DEBITOS = C197 com 3º caractere 3, 4 ou 5 e 4º 0, 3–8; VL_AJ_CREDITOS = C197 com 3º 0, 1 ou 2 e 4º 0, 3–8;
 *         E111 por 4º caractere (0 outros débitos, 1 estorno de créditos, 2 outros créditos, 3 estorno de débitos,
 *         4 deduções, 5 débito especial); VL_TOT_DED = C197 "60" + E111 "04"; DEB_ESP = C197 "70" + E111 "05"; saldo
 *         credor anterior da opção (ou do arquivo anterior guardado); E116 = VL_ICMS_RECOLHER + DEB_ESP.
 *         O FCP somado ao ICMS e à ST do C190 entra nos débitos, e um aviso pede o ajuste quando a UF o recolhe à parte.
 *   E200  por UF do participante com ICMS ST no C190/C590, com C197 de 4º caractere 1 (UF do código) ou com inscrição de
 *         substituto informada (opção `ufsSubstituto`, como o 0015); E210 com devoluções (1.410/1.411/1.414/1.415/
 *         1.660–1.662 e 2.xxx), ressarcimentos (1.603/2.603, sem somar de novo em outros créditos), outros créditos,
 *         retenção (CFOP 5/6), ajustes do C197 e do E220 e o saldo credor anterior por UF; E250 com COD_OR 002 na UF
 *         própria e 999 nas demais [suposição].
 *   E300  por UF de destino do C101 (VL_ICMS_UF_DEST e VL_FCP_UF_DEST, nos campos certos: o desktop trocava o FCP do
 *         destino pelo FCP próprio) e pela UF própria quando há VL_ICMS_UF_REM; E316 com COD_OR 000 (DIFAL) e 006 (FCP)
 *         [suposição], vencimento no mês seguinte.
 *   E500  só com a apuração do IPI: E510 por CFOP e CST do IPI (valor contábil em todos os CST, defeito 11), E520 com o
 *         saldo anterior e os ajustes do E530 (opção `ajustesIpi`).
 *
 * Bloqueios (devolvidos em `bloqueios`, mensagens para o usuário): ajuste com código inválido, obrigação sem código de
 * receita, saldo que não fecha. Avisos: vencimento sem parâmetro, UF de substituto sem movimento etc.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const DEVOLUCOES_ST = new Set(['1410', '1411', '1414', '1415', '1660', '1661', '1662', '2410', '2411', '2414', '2415', '2660', '2661', '2662']);
const RESSARC_ST = new Set(['1603', '2603']);
const QUARTO_APURACAO = new Set(['0', '3', '4', '5', '6', '7', '8']);
const EXTEMPORANEOS = new Set(['01', '07', '10']);
const UFS = new Set(['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']);

/** Data de vencimento: dia `dia` do mês seguinte ao período (limitado ao último dia do mês). */
function vencimento(dtIni, dia) {
	const [a, m] = dtIni.split('-').map(Number);
	const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
	const d = Math.min(Math.max(Number(dia) || 10, 1), ultimo);
	const mes = m === 12 ? 1 : m + 1;
	const ano = m === 12 ? a + 1 : a;
	return `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Percorre os registros C e D e junta o que a apuração usa: analíticos (com o documento pai) e ajustes C197.
 * Devolve { analiticos: [{ reg, cfop, icms, st, icmsUf, uf, indOper, codSit }], c197: [...], c101: [...], ipi: [...] }
 */
function coletar(registros, ufPropria) {
	const out = { analiticos: [], c197: [], c101: [], ipi: [], fcpSaidas: 0, fcpStSaidas: 0 };
	let doc = null;
	for (const r of registros) {
		if (['C100', 'C500', 'D100', 'D500'].includes(r.REG)) {
			doc = { reg: r.REG, codSit: String(r.COD_SIT || '00'), indOper: String(r.IND_OPER), uf: texto(r._uf).toUpperCase() || ufPropria, cancelado: r._dispensar === true };
			if (r.REG === 'C100' && !doc.cancelado && !EXTEMPORANEOS.has(doc.codSit)) for (const g of r._ipi || []) out.ipi.push({ ...g, indOper: doc.indOper });
			continue;
		}
		if (!doc || doc.cancelado || EXTEMPORANEOS.has(doc.codSit)) continue;
		if (['C190', 'C590', 'D190', 'D590'].includes(r.REG)) {
			out.analiticos.push({ reg: r.REG, cfop: texto(r.CFOP), icms: n(r.VL_ICMS), st: n(r.VL_ICMS_ST), icmsUf: n(r.VL_ICMS_UF), uf: doc.uf, indOper: doc.indOper, codSit: doc.codSit });
		} else if (r.REG === 'C191' && doc.indOper === '1') {
			out.fcpSaidas += n(r.VL_FCP_OP); out.fcpStSaidas += n(r.VL_FCP_ST);
		} else if (r.REG === 'C197' || r.REG === 'D197') {
			out.c197.push({ codAj: texto(r.COD_AJ).toUpperCase(), icms: n(r.VL_ICMS), indOper: doc.indOper });
		} else if (r.REG === 'C101') {
			out.c101.push({ dest: n(r.VL_ICMS_UF_DEST), rem: n(r.VL_ICMS_UF_REM), fcp: n(r.VL_FCP_UF_DEST), uf: doc.uf, indOper: doc.indOper });
		}
	}
	return out;
}

const somaC197 = (lista, terceiro, quarto) => lista.filter((a) => terceiro.includes(a.codAj[2]) && quarto.includes(a.codAj[3])).reduce((s, a) => s + a.icms, 0);
const somaAjuste = (lista, terceiro, quarto) => lista.filter((a) => terceiro.includes(a.codigo[2]) && quarto.includes(a.codigo[3])).reduce((s, a) => s + n(a.valor), 0);

/** Ajustes informados nas opções, normalizados e conferidos. tipo: 'E111' | 'E220' | 'E311' | '1921'. */
function normalizarAjustes(lista, tipo, ufPropria, bloqueios) {
	const terceiros = { E111: ['0'], E220: ['1'], E311: ['2', '3'], 1921: ['0'] }[tipo];
	const quartos = ['0', '1', '2', '3', '4', '5'];
	const validos = [];
	for (const a of lista || []) {
		const codigo = texto(a.codigo).toUpperCase();
		const valor = r2(a.valor);
		const uf = texto(a.uf || codigo.slice(0, 2)).toUpperCase();
		if (!/^[A-Z]{2}\d{6}$/.test(codigo) || !UFS.has(codigo.slice(0, 2)) || !terceiros.includes(codigo[2]) || !quartos.includes(codigo[3])) {
			bloqueios.push({ reg: tipo, chave: codigo || '(vazio)', mensagem: `Código de ajuste "${codigo || '(vazio)'}" inválido para o ${tipo}: são 8 caracteres (UF + ${terceiros.join(' ou ')} no 3º + 0 a 5 no 4º + 4 algarismos).` });
			continue;
		}
		if (tipo !== 'E220' && tipo !== 'E311' && codigo.slice(0, 2) !== ufPropria) {
			bloqueios.push({ reg: tipo, chave: codigo, mensagem: `O ajuste ${codigo} é de outra UF: a apuração do ICMS próprio usa códigos de ${ufPropria}.` });
			continue;
		}
		if (valor <= 0) { bloqueios.push({ reg: tipo, chave: codigo, mensagem: `O ajuste ${codigo} precisa de valor maior que zero.` }); continue; }
		validos.push({ ...a, codigo, valor, uf });
	}
	return validos;
}

/** E116/E250/E316/1926: obrigação (sem valor não sai). */
function obrigacao(reg, codOr, valor, ctx, codRec, dia, bloqueios, avisos, txt) {
	if (r2(valor) <= 0) return null;
	if (!texto(codRec)) {
		bloqueios.push({ reg, chave: codOr, mensagem: `Falta o código de receita da obrigação do ${reg} (${txt}): informe nas opções ou em Empresas > Parâmetros da empresa > Contábil: SPED Fiscal.` });
	}
	if (!dia) avisos.push({ reg, chave: codOr, mensagem: `dia de vencimento da obrigação (${txt}) sem parâmetro na empresa: usado o dia 10 do mês seguinte` });
	return { REG: reg, COD_OR: codOr, VL_OR: r2(valor), DT_VCTO: vencimento(ctx.dtIni, dia), COD_REC: texto(codRec).slice(0, 255), NUM_PROC: '', IND_PROC: '', PROC: '', TXT_COMPL: '', MES_REF: ctx.dtIni.slice(0, 7) };
}

/**
 * Bloco E (sem E001/E990). ctx = { dtIni, dtFin, ufPropria, opcoes, parametros }:
 *   opcoes: saldoCredorAnterior, saldosAnteriores { st: {UF}, difal: {UF}, fcp: {UF}, ipi }, ajustesApuracao (E111),
 *           informacoesAdicionais (E115), ajustesSt (E220), ajustesDifal (E311), ufsSubstituto, codigosReceita
 *           { icms, st: {UF}|texto, difal: {UF}|texto, fcp: {UF}|texto }, apuracaoIpi, ajustesIpi (E530)
 *   parametros: codRecIcms, codRecSt, codRecDifal, codRecFcp, diaVencIcms, diaVencSt, diaVencDifal, codOrIcms
 *   beneficios: Map COD_AJ -> IND_BENEFICIO (leiaute 021)
 * Devolve { registros, avisos, bloqueios, apuracao } (apuracao = valores para o resumo e a próxima geração).
 */
function montar(ctx, registrosCD) {
	const { dtIni, dtFin, ufPropria, opcoes = {}, parametros = {}, codVer = '020', beneficios = new Map() } = ctx;
	const avisos = [];
	const bloqueios = [];
	const registros = [];
	const d = coletar(registrosCD, ufPropria);
	const comBeneficio = codVer >= '021';
	const rec = opcoes.codigosReceita || {};
	const recUf = (valor, uf, padrao) => (valor && typeof valor === 'object' ? valor[uf] : valor) || padrao || '';
	const saldos = opcoes.saldosAnteriores || {};

	/* ---------------- E100/E110 */
	const cfop1 = (a) => a.cfop[0];
	const debitos = d.analiticos.filter((a) => ['5', '6', '7'].includes(cfop1(a)) && a.cfop !== '5605').reduce((s, a) => s + a.icms, 0)
		+ d.analiticos.filter((a) => a.cfop === '1605').reduce((s, a) => s + a.icms, 0);
	const creditos = d.analiticos.filter((a) => ['1', '2', '3'].includes(cfop1(a)) && a.cfop !== '1605').reduce((s, a) => s + a.icms, 0)
		+ d.analiticos.filter((a) => a.cfop === '5605').reduce((s, a) => s + a.icms, 0);
	const c197 = d.c197.filter((a) => a.codAj.length === 10);
	const ajustes = normalizarAjustes(opcoes.ajustesApuracao, 'E111', ufPropria, bloqueios);
	const e110 = {
		REG: 'E110',
		VL_TOT_DEBITOS: r2(debitos),
		VL_AJ_DEBITOS: r2(somaC197(c197, ['3', '4', '5'], [...QUARTO_APURACAO])),
		VL_TOT_AJ_DEBITOS: r2(somaAjuste(ajustes, ['0'], ['0'])),
		VL_ESTORNOS_CRED: r2(somaAjuste(ajustes, ['0'], ['1'])),
		VL_TOT_CREDITOS: r2(creditos),
		VL_AJ_CREDITOS: r2(somaC197(c197, ['0', '1', '2'], [...QUARTO_APURACAO])),
		VL_TOT_AJ_CREDITOS: r2(somaAjuste(ajustes, ['0'], ['2'])),
		VL_ESTORNOS_DEB: r2(somaAjuste(ajustes, ['0'], ['3'])),
		VL_SLD_CREDOR_ANT: r2(opcoes.saldoCredorAnterior),
		VL_TOT_DED: r2(somaC197(c197, ['6'], ['0']) + somaAjuste(ajustes, ['0'], ['4'])),
		DEB_ESP: r2(somaC197(c197, ['7'], ['0']) + somaAjuste(ajustes, ['0'], ['5'])),
	};
	const saldo = r2((e110.VL_TOT_DEBITOS + e110.VL_AJ_DEBITOS + e110.VL_TOT_AJ_DEBITOS + e110.VL_ESTORNOS_CRED)
		- (e110.VL_TOT_CREDITOS + e110.VL_AJ_CREDITOS + e110.VL_TOT_AJ_CREDITOS + e110.VL_ESTORNOS_DEB + e110.VL_SLD_CREDOR_ANT));
	e110.VL_SLD_APURADO = saldo >= 0 ? saldo : 0;
	const recolher = r2(e110.VL_SLD_APURADO - e110.VL_TOT_DED);
	e110.VL_ICMS_RECOLHER = recolher > 0 ? recolher : 0;
	e110.VL_SLD_CREDOR_TRANSPORTAR = r2((saldo < 0 ? -saldo + e110.VL_TOT_DED : 0) + (saldo >= 0 && recolher < 0 ? -recolher : 0));
	// ordem dos campos do leiaute
	const e110Ordenado = {
		REG: 'E110', VL_TOT_DEBITOS: e110.VL_TOT_DEBITOS, VL_AJ_DEBITOS: e110.VL_AJ_DEBITOS, VL_TOT_AJ_DEBITOS: e110.VL_TOT_AJ_DEBITOS,
		VL_ESTORNOS_CRED: e110.VL_ESTORNOS_CRED, VL_TOT_CREDITOS: e110.VL_TOT_CREDITOS, VL_AJ_CREDITOS: e110.VL_AJ_CREDITOS,
		VL_TOT_AJ_CREDITOS: e110.VL_TOT_AJ_CREDITOS, VL_ESTORNOS_DEB: e110.VL_ESTORNOS_DEB, VL_SLD_CREDOR_ANT: e110.VL_SLD_CREDOR_ANT,
		VL_SLD_APURADO: e110.VL_SLD_APURADO, VL_TOT_DED: e110.VL_TOT_DED, VL_ICMS_RECOLHER: e110.VL_ICMS_RECOLHER,
		VL_SLD_CREDOR_TRANSPORTAR: e110.VL_SLD_CREDOR_TRANSPORTAR, DEB_ESP: e110.DEB_ESP,
	};
	registros.push({ REG: 'E100', DT_INI: dtIni, DT_FIN: dtFin }, e110Ordenado);
	for (const a of ajustes) {
		const e111 = { REG: 'E111', COD_AJ_APUR: a.codigo, DESCR_COMPL_AJ: texto(a.descricao).slice(0, 255), VL_AJ_APUR: a.valor };
		if (comBeneficio) e111.IND_BENEFICIO = String(a.beneficio ?? beneficios.get(a.codigo) ?? '0');
		registros.push(e111);
		const p = a.processo || {};
		if (p.numDa || p.numProc || p.txt) {
			if (p.numProc && (!p.indProc || !p.proc)) bloqueios.push({ reg: 'E112', chave: a.codigo, mensagem: `O ajuste ${a.codigo} tem número de processo: informe também a origem e a descrição do processo.` });
			registros.push({ REG: 'E112', NUM_DA: texto(p.numDa), NUM_PROC: texto(p.numProc).slice(0, 60), IND_PROC: p.numProc ? texto(p.indProc) : '', PROC: p.numProc ? texto(p.proc) : '', TXT_COMPL: texto(p.txt) });
		}
		for (const doc of a.documentos || []) {
			registros.push({ REG: 'E113', COD_PART: texto(doc.codPart), COD_MOD: texto(doc.modelo), SER: texto(doc.serie).slice(0, 4), SUB: '', NUM_DOC: Number(doc.numero) || '',
				DT_DOC: texto(doc.data), COD_ITEM: texto(doc.codItem), VL_AJ_ITEM: r2(doc.valor), CHV_DOCE: texto(doc.chave) });
		}
	}
	// E115: informações adicionais da apuração (só existem nas UFs que publicaram a tabela 5.2)
	for (const i of opcoes.informacoesAdicionais || []) {
		const cod = texto(i.codigo).toUpperCase();
		if (!/^[A-Z]{2}[A-Z0-9]{6}$/.test(cod) || cod.slice(0, 2) !== ufPropria) {
			bloqueios.push({ reg: 'E115', chave: cod || '(vazio)', mensagem: `Código de informação adicional "${cod}" inválido: 8 caracteres começando pela UF (${ufPropria}), da tabela publicada pela SEFAZ.` });
			continue;
		}
		registros.push({ REG: 'E115', COD_INF_ADIC: cod, VL_INF_ADIC: r2(i.valor), DESCR_COMPL_AJ: texto(i.descricao).slice(0, 255) });
	}
	const moeda = (v) => r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	if (r2(d.fcpSaidas) > 0) avisos.push({ reg: 'E110', chave: '', mensagem: `os débitos do ICMS incluem R$ ${moeda(d.fcpSaidas)} de FCP das saídas: se o estado recolhe o FCP em guia separada, informe o estorno nos ajustes da apuração` });
	if (r2(d.fcpStSaidas) > 0) avisos.push({ reg: 'E210', chave: '', mensagem: `o ICMS ST das saídas inclui R$ ${moeda(d.fcpStSaidas)} de FCP de ST: se o estado recolhe o FCP em guia separada, informe o estorno nos ajustes da ST` });
	const codOrIcms = texto(parametros.codOrIcms || '000');
	const e116 = [];
	const recIcms = rec.icms || parametros.codRecIcms;
	const o1 = obrigacao('E116', ['000', '003', '004', '005', '006', '090'].includes(codOrIcms) ? codOrIcms : '000', e110.VL_ICMS_RECOLHER, ctx, recIcms, parametros.diaVencIcms, bloqueios, avisos, 'ICMS próprio');
	if (o1) e116.push(o1);
	const o2 = obrigacao('E116', '090', e110.DEB_ESP, ctx, recIcms, parametros.diaVencIcms, bloqueios, avisos, 'débito especial do ICMS');
	if (o2) e116.push(o2);
	registros.push(...e116);

	/* ---------------- E200/E210/E220/E250 */
	const ajustesSt = normalizarAjustes(opcoes.ajustesSt, 'E220', ufPropria, bloqueios);
	const ufsSt = new Set((opcoes.ufsSubstituto || []).map((u) => texto(u).toUpperCase()).filter((u) => UFS.has(u)));
	for (const a of d.analiticos) if (['C190', 'C590'].includes(a.reg) && a.st > 0) ufsSt.add(a.uf);
	for (const a of c197) if (a.codAj[3] === '1' && UFS.has(a.codAj.slice(0, 2))) ufsSt.add(a.codAj.slice(0, 2));
	for (const a of ajustesSt) ufsSt.add(a.codigo.slice(0, 2));
	for (const uf of Object.keys(saldos.st || {})) if (r2(saldos.st[uf]) > 0) ufsSt.add(uf);
	const apuracaoSt = {};
	for (const uf of [...ufsSt].filter((u) => UFS.has(u)).sort()) {
		const doUf = d.analiticos.filter((a) => a.uf === uf && ['C190', 'C590', 'D590'].includes(a.reg));
		const st = (filtro) => doUf.filter(filtro).reduce((s, a) => s + (a.reg === 'D590' ? a.icmsUf : a.st), 0);
		const c197Uf = c197.filter((a) => a.codAj.slice(0, 2) === uf);
		const aj = ajustesSt.filter((a) => a.codigo.slice(0, 2) === uf);
		const e210 = {
			REG: 'E210', IND_MOV_ST: '0',
			VL_SLD_CRED_ANT_ST: r2((saldos.st || {})[uf]),
			VL_DEVOL_ST: r2(st((a) => DEVOLUCOES_ST.has(a.cfop))),
			VL_RESSARC_ST: r2(st((a) => RESSARC_ST.has(a.cfop))),
			VL_OUT_CRED_ST: r2(st((a) => ['1', '2'].includes(a.cfop[0]) && !DEVOLUCOES_ST.has(a.cfop) && !RESSARC_ST.has(a.cfop)) + somaAjuste(aj, ['1'], ['2', '3'])),
			VL_AJ_CREDITOS_ST: r2(somaC197(c197Uf, ['0', '1', '2'], ['1'])),
			VL_RETENCAO_ST: r2(st((a) => ['5', '6'].includes(a.cfop[0]))),
			VL_OUT_DEB_ST: r2(somaAjuste(aj, ['1'], ['0', '1'])),
			VL_AJ_DEBITOS_ST: r2(somaC197(c197Uf, ['3', '4', '5'], ['1'])),
		};
		const deb = e210.VL_RETENCAO_ST + e210.VL_OUT_DEB_ST + e210.VL_AJ_DEBITOS_ST;
		const cred = e210.VL_SLD_CRED_ANT_ST + e210.VL_DEVOL_ST + e210.VL_RESSARC_ST + e210.VL_OUT_CRED_ST + e210.VL_AJ_CREDITOS_ST;
		const ded = r2(somaAjuste(aj, ['1'], ['4']) + somaC197(c197Uf, ['6'], ['1']));
		e210.VL_SLD_DEV_ANT_ST = r2(Math.max(0, deb - cred));
		e210.VL_DEDUCOES_ST = ded;
		e210.VL_ICMS_RECOL_ST = r2(Math.max(0, e210.VL_SLD_DEV_ANT_ST - ded));
		e210.VL_SLD_CRED_ST_TRANSPORTAR = r2(Math.max(0, cred + ded - deb));
		e210.DEB_ESP_ST = r2(somaC197(c197Uf, ['7'], ['1']) + somaAjuste(aj, ['1'], ['5']));
		const comOperacoes = doUf.some((a) => a.st > 0 || a.icmsUf > 0) || c197Uf.some((a) => a.codAj[3] === '1') || aj.length > 0;
		e210.IND_MOV_ST = comOperacoes ? '1' : '0';
		registros.push({ REG: 'E200', UF: uf, DT_INI: dtIni, DT_FIN: dtFin }, e210);
		for (const a of aj) {
			const e220 = { REG: 'E220', COD_AJ_APUR: a.codigo, DESCR_COMPL_AJ: texto(a.descricao).slice(0, 255), VL_AJ_APUR: a.valor };
			if (comBeneficio) e220.IND_BENEFICIO = String(a.beneficio ?? beneficios.get(a.codigo) ?? '0');
			registros.push(e220);
		}
		const recSt = recUf(rec.st, uf, uf === ufPropria ? parametros.codRecSt : '');
		const total = r2(e210.VL_ICMS_RECOL_ST + e210.DEB_ESP_ST);
		const o = obrigacao('E250', uf === ufPropria ? '002' : '999', total, ctx, recSt || parametros.codRecSt, parametros.diaVencSt, bloqueios, avisos, `ICMS ST de ${uf}`);
		if (o) registros.push(o);
		apuracaoSt[uf] = { recolher: e210.VL_ICMS_RECOL_ST, transportar: e210.VL_SLD_CRED_ST_TRANSPORTAR };
	}
	if (d.analiticos.some((a) => a.reg === 'C190' && a.st > 0 && a.uf !== ufPropria && ['5', '6'].includes(a.cfop[0])) && !(opcoes.ufsSubstituto || []).length) {
		avisos.push({ reg: 'E200', chave: '', mensagem: 'há ST retida em saídas para outras UFs: confira as UFs em que a empresa tem inscrição de substituto (E250 com o código 999)' });
	}

	/* ---------------- E300/E310/E311/E316 */
	const ajustesDifal = normalizarAjustes(opcoes.ajustesDifal, 'E311', ufPropria, bloqueios);
	const ufsDifal = new Set();
	for (const c of d.c101) {
		if (c.indOper === '1' && (c.dest > 0 || c.fcp > 0)) ufsDifal.add(c.uf);
		if (c.indOper === '1' && c.rem > 0) ufsDifal.add(ufPropria);
	}
	for (const a of ajustesDifal) ufsDifal.add(a.codigo.slice(0, 2));
	for (const tipo of ['difal', 'fcp']) for (const uf of Object.keys(saldos[tipo] || {})) if (r2(saldos[tipo][uf]) > 0) ufsDifal.add(uf);
	const apuracaoDifal = {};
	for (const uf of [...ufsDifal].filter((u) => UFS.has(u)).sort()) {
		const propria = uf === ufPropria;
		const saidas = d.c101.filter((c) => c.indOper === '1');
		const debDifal = saidas.filter((c) => (propria ? true : c.uf === uf)).reduce((s, c) => s + (propria ? c.rem : c.dest), 0);
		const debFcp = propria ? 0 : saidas.filter((c) => c.uf === uf).reduce((s, c) => s + c.fcp, 0);
		const aj = ajustesDifal.filter((a) => a.codigo.slice(0, 2) === uf);
		const e310 = { REG: 'E310', IND_MOV_FCP_DIFAL: '0' };
		e310.VL_SLD_CRED_ANT_DIFAL = r2((saldos.difal || {})[uf]);
		e310.VL_TOT_DEBITOS_DIFAL = r2(debDifal);
		e310.VL_OUT_DEB_DIFAL = r2(somaAjuste(aj, ['2'], ['0', '1']));
		e310.VL_TOT_CREDITOS_DIFAL = 0; // devoluções (C101 nas entradas): o motor ainda não gera C101 de entrada
		e310.VL_OUT_CRED_DIFAL = r2(somaAjuste(aj, ['2'], ['2', '3']));
		const devDifal = e310.VL_TOT_DEBITOS_DIFAL + e310.VL_OUT_DEB_DIFAL - (e310.VL_SLD_CRED_ANT_DIFAL + e310.VL_TOT_CREDITOS_DIFAL + e310.VL_OUT_CRED_DIFAL);
		e310.VL_SLD_DEV_ANT_DIFAL = r2(Math.max(0, devDifal));
		e310.VL_DEDUCOES_DIFAL = r2(somaAjuste(aj, ['2'], ['4']));
		e310.VL_RECOL_DIFAL = r2(Math.max(0, e310.VL_SLD_DEV_ANT_DIFAL - e310.VL_DEDUCOES_DIFAL));
		e310.VL_SLD_CRED_TRANSPORTAR_DIFAL = r2(Math.max(0, -devDifal + e310.VL_DEDUCOES_DIFAL));
		e310.DEB_ESP_DIFAL = r2(somaAjuste(aj, ['2'], ['5']));
		e310.VL_SLD_CRED_ANT_FCP = r2((saldos.fcp || {})[uf]);
		e310.VL_TOT_DEB_FCP = r2(debFcp);
		e310.VL_OUT_DEB_FCP = r2(somaAjuste(aj, ['3'], ['0', '1']));
		e310.VL_TOT_CRED_FCP = 0;
		e310.VL_OUT_CRED_FCP = r2(somaAjuste(aj, ['3'], ['2', '3']));
		const devFcp = e310.VL_TOT_DEB_FCP + e310.VL_OUT_DEB_FCP - (e310.VL_SLD_CRED_ANT_FCP + e310.VL_TOT_CRED_FCP + e310.VL_OUT_CRED_FCP);
		e310.VL_SLD_DEV_ANT_FCP = r2(Math.max(0, devFcp));
		e310.VL_DEDUCOES_FCP = r2(somaAjuste(aj, ['3'], ['4']));
		e310.VL_RECOL_FCP = r2(Math.max(0, e310.VL_SLD_DEV_ANT_FCP - e310.VL_DEDUCOES_FCP));
		e310.VL_SLD_CRED_TRANSPORTAR_FCP = r2(Math.max(0, -devFcp + e310.VL_DEDUCOES_FCP));
		e310.DEB_ESP_FCP = r2(somaAjuste(aj, ['3'], ['5']));
		e310.IND_MOV_FCP_DIFAL = debDifal > 0 || debFcp > 0 || aj.length ? '1' : '0';
		registros.push({ REG: 'E300', UF: uf, DT_INI: dtIni, DT_FIN: dtFin }, e310);
		for (const a of aj) registros.push({ REG: 'E311', COD_AJ_APUR: a.codigo, DESCR_COMPL_AJ: texto(a.descricao).slice(0, 255), VL_AJ_APUR: a.valor });
		const oDifal = obrigacao('E316', '000', e310.VL_RECOL_DIFAL + e310.DEB_ESP_DIFAL, ctx, recUf(rec.difal, uf, parametros.codRecDifal), parametros.diaVencDifal, bloqueios, avisos, `DIFAL de ${uf}`);
		if (oDifal) registros.push(oDifal);
		const oFcp = obrigacao('E316', '006', e310.VL_RECOL_FCP + e310.DEB_ESP_FCP, ctx, recUf(rec.fcp, uf, parametros.codRecFcp), parametros.diaVencDifal, bloqueios, avisos, `FCP de ${uf}`);
		if (oFcp) registros.push(oFcp);
		apuracaoDifal[uf] = { difal: e310.VL_RECOL_DIFAL, fcp: e310.VL_RECOL_FCP, transportarDifal: e310.VL_SLD_CRED_TRANSPORTAR_DIFAL, transportarFcp: e310.VL_SLD_CRED_TRANSPORTAR_FCP };
	}

	/* ---------------- E500/E510/E520/E530 */
	let apuracaoIpi = null;
	if (opcoes.apuracaoIpi) {
		const grupos = new Map();
		for (const g of d.ipi) {
			const k = `${g.cfop}|${g.cstIpi}`;
			if (!grupos.has(k)) grupos.set(k, { cfop: g.cfop, cstIpi: g.cstIpi, vlCont: 0, bc: 0, ipi: 0 });
			const x = grupos.get(k);
			x.vlCont += g.vlCont; x.bc += g.bc; x.ipi += g.ipi;
		}
		const e510 = [...grupos.values()].sort((a, b) => a.cfop.localeCompare(b.cfop) || a.cstIpi.localeCompare(b.cstIpi))
			.map((g) => ({ REG: 'E510', CFOP: g.cfop, CST_IPI: g.cstIpi, VL_CONT_IPI: r2(g.vlCont), VL_BC_IPI: r2(g.bc), VL_IPI: r2(g.ipi) }));
		const ajIpi = (opcoes.ajustesIpi || []).filter((a) => {
			const ok = ['0', '1'].includes(String(a.indAj)) && /^\d{3}$/.test(texto(a.codigo)) && r2(a.valor) > 0;
			if (!ok) bloqueios.push({ reg: 'E530', chave: texto(a.codigo) || '(vazio)', mensagem: `Ajuste do IPI inválido: informe débito ou crédito, o código da tabela (3 algarismos) e o valor.` });
			return ok;
		});
		const e520 = { REG: 'E520', VL_SD_ANT_IPI: r2(saldos.ipi), VL_DEB_IPI: r2(e510.filter((x) => ['5', '6'].includes(x.CFOP[0])).reduce((s, x) => s + x.VL_IPI, 0)),
			VL_CRED_IPI: r2(e510.filter((x) => ['1', '2', '3'].includes(x.CFOP[0])).reduce((s, x) => s + x.VL_IPI, 0)),
			VL_OD_IPI: r2(ajIpi.filter((a) => String(a.indAj) === '0').reduce((s, a) => s + r2(a.valor), 0)),
			VL_OC_IPI: r2(ajIpi.filter((a) => String(a.indAj) === '1').reduce((s, a) => s + r2(a.valor), 0)) };
		const sd = r2(e520.VL_DEB_IPI + e520.VL_OD_IPI - (e520.VL_SD_ANT_IPI + e520.VL_CRED_IPI + e520.VL_OC_IPI));
		e520.VL_SC_IPI = sd < 0 ? -sd : 0;
		e520.VL_SD_IPI = sd >= 0 ? sd : 0;
		registros.push({ REG: 'E500', IND_APUR: '0', DT_INI: dtIni, DT_FIN: dtFin }, ...e510, e520);
		for (const a of ajIpi) {
			registros.push({ REG: 'E530', IND_AJ: String(a.indAj), VL_AJ: r2(a.valor), COD_AJ: texto(a.codigo), IND_DOC: texto(a.indDoc || '9'), NUM_DOC: texto(a.numDoc), DESCR_AJ: texto(a.descricao) || texto(a.codigo) });
		}
		apuracaoIpi = { recolher: e520.VL_SD_IPI, transportar: e520.VL_SC_IPI };
	}

	const apuracao = {
		icms: { debitos: e110.VL_TOT_DEBITOS, creditos: e110.VL_TOT_CREDITOS, recolher: e110.VL_ICMS_RECOLHER, transportar: e110.VL_SLD_CREDOR_TRANSPORTAR, debEsp: e110.DEB_ESP },
		st: apuracaoSt, difal: apuracaoDifal, ipi: apuracaoIpi,
	};
	return { registros, avisos, bloqueios, apuracao, e110: e110Ordenado };
}

/** Saldos credores a transportar desta apuração, no formato de opcoes.saldosAnteriores da próxima. */
function saldosParaProxima(apuracao) {
	if (!apuracao) return null;
	const st = {};
	const difal = {};
	const fcp = {};
	for (const [uf, v] of Object.entries(apuracao.st || {})) if (v.transportar > 0) st[uf] = v.transportar;
	for (const [uf, v] of Object.entries(apuracao.difal || {})) { if (v.transportarDifal > 0) difal[uf] = v.transportarDifal; if (v.transportarFcp > 0) fcp[uf] = v.transportarFcp; }
	const saldos = { icms: (apuracao.icms || {}).transportar || 0, st, difal, fcp, ipi: apuracao.ipi ? apuracao.ipi.transportar : 0 };
	const sub = Object.entries(apuracao.subApuracoes || {}).filter(([, v]) => v.transportar > 0);
	if (sub.length) saldos.subApuracoes = Object.fromEntries(sub.map(([ind, v]) => [ind, v.transportar]));
	return saldos;
}

module.exports = { montar, coletar, vencimento, saldosParaProxima, DEVOLUCOES_ST };
