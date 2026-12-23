const { arredondar, algarismos } = require('./formatar');
const ressarcimentoSt = require('./ressarcimentoSt');
const regrasUf = require('./regrasUf');
const icmsRs = require('./icmsRs');
const moedaBr = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const { motivoExclusao, temItens, serieFiscal, MODELOS_C100, MODELOS_C500, MODELOS_D100, MODELOS_D500 } = require('./referencias');

/*
 * SPED Fiscal: bloco C (parte 2b da etapa 2, docs/sped_fiscal/motor.md), a partir do espelho fiscal lido por
 * espelho.ler(). Só memória: as regras de crédito (sped_fiscal_creditos) são aplicadas aqui, sem gravar nada.
 *
 * Registros: C100, C101, C110/C112 (guia da importação no RS), C110/C113 (documentos referenciados), C120 (importação), C170, C176 (básico), C190, C191 (FCP),
 * C195/C197 (crédito presumido do item), C500, C590 e C591. Cada código citado (participante, item, unidade, natureza,
 * informação complementar e observação) vai para o coletor de referências, que monta o bloco 0 depois.
 *
 * Regras do Guia Prático 3.2.4 aplicadas (com as diferenças do desktop listadas no motor.md, parte 2b):
 *   - cancelada própria: C100 só com REG, IND_OPER, IND_EMIT, COD_MOD, COD_SIT 02, SER, NUM_DOC e CHV_NFE, sem filhos;
 *     cancelada de terceiros não é escriturada; denegada e inutilizada (códigos 04 e 05, descontinuados em 2023 e
 *     dispensados desde 12/2021) ficam de fora, salvo a opção `denegadas` em período anterior a 2023;
 *   - NF-e própria (entrada ou saída): só C100 e C190 (C170 só com C176); NFC-e (65) sem COD_PART, ST, IPI, PIS e COFINS;
 *   - entradas: imposto, base e alíquota só com direito ao crédito (item do espelho com CREDITAR_* = 'S' e a regra de
 *     sped_fiscal_creditos por transação, série e CFOP; sem regra, credita ICMS, ST e IPI); ST e IPI sem crédito
 *     vão para VL_OUT_DA quando a regra manda para outras despesas, senão entram no VL_ITEM/VL_MERC (Guia,
 *     informação adicional 3); IPI só é creditado com a apuração do IPI (contribuinte do IPI);
 *   - saídas: CST x30, x40, x41, x50 e x60 sem base, alíquota e ICMS; ST só nos CST x10, x30 e x70;
 *   - C170 na unidade do documento (sigla da unidade do item no cadastro do produto, quantidade dividida pelo fator), com
 *     o 0220 gerado pelo bloco 0 quando ela difere da unidade do 0200;
 *   - VL_OPR (C190) = mercadorias + frete + seguro + outras despesas + ST + FCP-ST + IPI − desconto, sem IBS/CBS/IS;
 *     VL_DOC = soma dos VL_OPR (e, a partir de 2027, + IBS + CBS da nota); VL_RED_BC = parte da base não tributada pela
 *     redução (CST x20/x70), 0 nos demais;
 *   - FCP (documentos 55, 65, 01, 1B e 04): o próprio soma no VL_ICMS e o de ST no VL_ICMS_ST do C190 e, para os totais
 *     fecharem, do C170 e do C100. O C191 repete os dois separados, só como informação (não conta no bloco E), nos CST que
 *     o Guia aceita. ALIQ_ICMS segue sem o percentual do FCP [suposição: o Guia não diz]. Nos C500/C590 e no bloco D o
 *     texto do Guia não manda somar o FCP, e ele fica só no C591. Nas notas próprias, VALOR_FCP nem sempre é o FCP
 *     próprio: ver fcpProprio().
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const cfops = (t) => String(t || '').split(/[^0-9.]+/).map((c) => c.replace(/\D/g, '')).filter(Boolean);

/** Opções da geração com os padrões do motor (as mesmas do form do desktop, sem as que o Guia não permite). */
const OPCOES_PADRAO = {
	regimeST: false, // regime de ST do PR: ICMS de 1.403/2.403 sem crédito
	gerarC176: true,
	gerarC101: true,
	gerarC120: false,
	documentosReferenciados: false, // C110/C113 a partir das notas referenciadas (fatur_refer)
	notasServico: false, // modelo 01 e CFOP 1.933/2.933 fora do modelo 55
	creditoPresumido: false, // C195/C197 do crédito presumido gravado no item
	denegadas: false, // só para período anterior a 2023 (código 04 descontinuado)
	informarPisCofins: true, // PIS/COFINS no C100/C170 (dispensado para quem entrega a EFD-Contribuições)
	apuracaoIpi: false,
	gerarCiap: true, // bloco G e o crédito no E111 (sem bens com crédito no CIAP, nada sai)
	gerarBlocoK: true, // bloco K com o estoque fechado do mês (nada sai com o parâmetro sped_bloco_k em NAO_GERA)
};

const REGRA_PADRAO = { CREDITAR_ICMS: 'S', CREDITAR_ICMSST: 'S', CREDITAR_IPI: 'S', CREDITAR_ICMSST_OUTRAS_DESPESAS: 'N', CREDITAR_IPI_OUTRAS_DESPESAS: 'N' };

// CSOSN (Simples Nacional) -> CST da tabela B [suposição: conversão usual; o Guia manda informar o CST nas entradas]
const CSOSN_PARA_CST = { 101: '90', 102: '90', 103: '90', 300: '90', 400: '90', 900: '90', 201: '60', 202: '60', 203: '60', 500: '60' };

// CST (tabela B) em que o Guia aceita o FCP próprio e o de ST no C191, e no C591 (NF3e)
const CST_FCP_PROPRIO = new Set(['00', '10', '20', '51', '70', '90']);
const CST_FCP_ST = new Set(['10', '30', '70', '90']);
const CST_FCP_PROPRIO_C591 = new Set(['00', '20']);
const CST_FCP_ST_C591 = new Set(['10']);

// UF em que o SAX não informa o FCP no XML da nota própria (NFe.pas e services/fiscal/sysnf/nfe_payload.js)
const UF_SEM_FCP = new Set(['SC', 'AC', 'AP', 'CE', 'PA']);

/**
 * FCP próprio (vFCP) do item ou do cabeçalho. Na nota de terceiros VALOR_FCP vem do vFCP do XML. Na própria, o SAX desktop
 * grava na mesma coluna o FCP que a regra calculou e só separa ao montar o XML (NFe.pas); aqui valem as mesmas regras:
 *   - interestadual para consumidor final não contribuinte: é o FCP do destino (vFCPUFDest), que vai no C101 e no E300;
 *   - com ST (CST x10, x30, x70 ou x90 com ST): não sai como vFCP; na interestadual ele é o FCP de ST. Fica fora, com aviso;
 *   - CSOSN, menos o 900, e as UF sem FCP no XML: não sai.
 * x = { valor, c2, csosn, temSt, cfop }; avisar(mensagem) é chamado quando o valor fica fora e precisa de conferência.
 */
function fcpProprio(nota, x, empresa, avisar) {
	if (!(x.valor > 0) || !CST_FCP_PROPRIO.has(x.c2)) return 0;
	if (nota.ORIGEM !== 'P') return x.valor;
	if (UF_SEM_FCP.has(texto((empresa || {}).ESTADO).toUpperCase())) return 0;
	const naoContribuinte = texto(nota.CONSUMIDOR_FINAL).toUpperCase() === 'S' && texto(nota.CONTRIB).toUpperCase() !== 'S';
	if (['2', '6'].includes(x.cfop[0]) && naoContribuinte) return 0;
	if (['10', '70'].includes(x.c2) || (x.c2 === '90' && x.temSt)) {
		avisar(`há FCP de R$ ${moedaBr(x.valor)} num item com ST, gravado como FCP próprio: ele não foi somado ao ICMS nem à ST, confira a nota`);
		return 0;
	}
	return x.csosn && !/900$/.test(x.csosn) ? 0 : x.valor;
}

/** CST do ICMS com 3 algarismos (origem + tributação). O espelho guarda 3 ou 4 caracteres (4 = origem + CSOSN). */
function normalizarCst(valor) {
	const t = algarismos(valor);
	if (!t) return { cst: '', csosn: false };
	if (t.length === 4) {
		const resto = Number(t.slice(1));
		if (CSOSN_PARA_CST[resto]) return { cst: `${t[0]}${CSOSN_PARA_CST[resto]}`, csosn: true };
		return { cst: t.slice(1), csosn: false };
	}
	if (t.length >= 3) return { cst: t.slice(-3), csosn: false };
	return { cst: t.padStart(3, '0'), csosn: false };
}

const cfop4 = (v) => { const t = algarismos(v); return t ? t.padStart(4, '0').slice(-4) : ''; };
const cstPisCofins = (v) => { const t = algarismos(v); return t && Number(t) > 0 ? t.padStart(2, '0').slice(-2) : ''; };
const IND_FRT = { C: '0', F: '1', T: '2', R: '3', D: '4', S: '9' };
const serieAvulsa = (s) => /^89\d$/.test(texto(s));

function indPgto(nota) {
	const fp = nota.FORMA_PAGAMENTO;
	if (fp === null || fp === undefined || Number(fp) === 0) return '2';
	if (Number(fp) === 1) return '0';
	return n(nota.PRAZO_MEDIO) > 0 ? '1' : '0';
}

/** Situação da nota para o arquivo: { codSit, incluir, motivo } */
function situacao(nota, dtIni, opcoes) {
	const cancelada = nota.SITUACAO_NFE === 'C' || texto(nota.CANCELADA).toUpperCase() === 'S';
	if (cancelada) {
		if (nota.ORIGEM === 'T') return { incluir: false, motivo: 'cancelada de terceiros' };
		return { incluir: true, codSit: '02', cancelada: true };
	}
	if (nota.SITUACAO_NFE === 'D') {
		if (opcoes.denegadas && dtIni < '2023-01-01') return { incluir: true, codSit: '04', cancelada: true };
		return { incluir: false, motivo: 'denegada (código 04 descontinuado; informação dispensada desde 12/2021)' };
	}
	if (nota.TIPO_TRANS === 'L') return { incluir: true, codSit: '06' };
	if (serieAvulsa(nota.SERIE_FISCAL)) return { incluir: true, codSit: '08' };
	return { incluir: true, codSit: '00' };
}

/**
 * Valores de um item de produto como vão para o C170/C190, com as regras de crédito, CST e monofásico.
 * cfg = { empresa, opcoes, creditos, avisos }
 */
function calcularItem(nota, it, cfg) {
	const { empresa = {}, opcoes, creditos } = cfg;
	const entrada = nota.ENT_SAI === 'E';
	const modelo = texto(nota.MODELO);
	const { cst, csosn } = normalizarCst(it.CST);
	let cstFinal = cst;
	if (!cstFinal) {
		cstFinal = '090';
		cfg.avisos.push({ reg: 'C170', chave: `nota ${nota.NUMERO_NF} item ${it.ITEM}`, mensagem: 'item sem CST do ICMS: usado 090' });
	} else if (csosn && !entrada) {
		cfg.avisos.push({ reg: 'C170', chave: `nota ${nota.NUMERO_NF} item ${it.ITEM}`, mensagem: `CSOSN ${it.CST} convertido para o CST ${cstFinal}` });
	}
	const c2 = cstFinal.slice(1);
	const cfop = cfop4(it.CFOP) || cfop4(cfops(nota.CFOP)[0]);
	const v = {
		item: it, cst: cstFinal, cfop,
		vlItem: n(it.TOTAL), desc: n(it.VALOR_DESCONTO), frete: n(it.FRETE), seguro: n(it.SEGURO), outras: n(it.OUTRAS_DESP), extra: 0,
		bc: n(it.BASE_ICMS), aliq: n(it.ALIQ_ICMS), icms: n(it.VALOR_ICMS), fcp: n(it.VALOR_FCP),
		bcSt: n(it.BASE_SUBST), aliqSt: n(it.ALIQ_SUBST), st: n(it.VALOR_SUBST), fcpSt: n(it.VALOR_FCPST),
		bcIpi: n(it.BASE_IPI), aliqIpi: n(it.ALIQ_VAL_IPI), ipi: n(it.VALOR_IPI),
		bcPis: n(it.BASE_PIS), aliqPis: n(it.ALIQ_PIS), pis: n(it.VALOR_PIS), bcCofins: n(it.BASE_COFINS), aliqCofins: n(it.ALIQ_COFINS), cofins: n(it.VALOR_COFINS),
		ibsCbs: n(it.IBS_CBS),
	};
	// VL_OPR: valor da operação no documento (não muda com as regras de crédito)
	v.vlOpr = v.vlItem + v.frete + v.seguro + v.outras + v.st + v.fcpSt + v.ipi - v.desc;
	// redução de base: o que a redução deixou fora da base (CST x20/x70)
	const baseCheia = v.vlItem + v.frete + v.seguro + v.outras - v.desc;
	v.redBc = ['20', '70'].includes(c2) && v.bc > 0 ? Math.max(0, baseCheia - v.bc) : 0;

	const zerarIcms = () => { v.bc = 0; v.aliq = 0; v.icms = 0; v.fcp = 0; };
	const zerarSt = () => { v.bcSt = 0; v.aliqSt = 0; v.st = 0; v.fcpSt = 0; };
	const zerarIpi = () => { v.bcIpi = 0; v.aliqIpi = 0; v.ipi = 0; };

	if (!entrada) {
		if (['30', '40', '41', '50', '60'].includes(c2)) zerarIcms();
		if (!['10', '30', '70'].includes(c2)) zerarSt();
	} else {
		// monofásico de combustíveis (como o desktop): x02, x15, x53 e x61
		const cfgMono = ['55', '66'].includes(modelo);
		if (cfgMono && ['02', '15', '53', '61'].includes(c2)) {
			if (texto(empresa.SPED_TRANSPORTADORA).toUpperCase() === 'S') {
				v.bc = 0; v.bcSt = 0; v.icms = n(it.VALOR_ICMS_MONOFASICO);
				if (['02', '15'].includes(c2)) v.aliq = n(it.ALIQUOTA_ICMS_MONOFASICO);
				v.aliqSt = c2 === '15' ? n(it.ALIQUOTA_ICMS_MONOFASICO) : 0;
			} else {
				v.bc = 0;
			}
			if (c2 === '61') v.aliq = 0;
		} else if (c2 === '61' && v.aliq === 0 && n(it.ALIQUOTA_ICMS_MONOFASICO) > 0) {
			v.aliq = n(it.ALIQUOTA_ICMS_MONOFASICO); v.bc = n(it.BASE_ICMS_MONOFASICO); v.icms = n(it.VALOR_ICMS_MONOFASICO);
		}
		// regras de crédito: flag do item no espelho E regra da transação/série/CFOP
		const regra = creditos.get(`${nota.TRANSACAO}|${nota.ID_SERIE}|${cfop}`) || REGRA_PADRAO;
		v.regra = regra === REGRA_PADRAO ? null : regra;
		const sim = (x) => texto(x).toUpperCase() === 'S';
		const credIcms = sim(it.CREDITAR_ICMS) && sim(regra.CREDITAR_ICMS);
		const stParaOutras = sim(regra.CREDITAR_ICMSST_OUTRAS_DESPESAS) || sim(it.CREDITAR_ICMSST_OUTRAS_DESPESAS);
		const ipiParaOutras = sim(regra.CREDITAR_IPI_OUTRAS_DESPESAS) || sim(it.CREDITAR_IPI_OUTRAS_DESPESAS);
		const credSt = sim(it.CREDITAR_ICMSST) && sim(regra.CREDITAR_ICMSST) && !stParaOutras;
		const cfopSemIpi = nota.ORIGEM === 'T' && modelo === '55' && ['1933', '2933', '1353', '2353'].includes(cfop);
		const credIpi = sim(it.CREDITAR_IPI) && sim(regra.CREDITAR_IPI) && !ipiParaOutras && !!opcoes.apuracaoIpi && !cfopSemIpi;
		if (opcoes.regimeST && ['1403', '2403'].includes(cfop)) { v.bc = 0; v.icms = 0; v.fcp = 0; }
		if (!credIcms) zerarIcms();
		const stTotal = v.st + v.fcpSt;
		if (stTotal && !credSt) {
			if (stParaOutras) v.extra += stTotal; else v.vlItem += stTotal;
			zerarSt();
		} else if (stTotal && texto(empresa.REGIME_TRIBUT).toUpperCase() === 'N' && texto(empresa.SPED_SOMAR_ICMSST_AOPRODUTO).toUpperCase() === 'S'
			&& ['R', 'P'].includes(texto(empresa.LUCRO).toUpperCase())) {
			v.vlItem += stTotal;
			zerarSt();
		}
		if (v.ipi && !credIpi) {
			if (ipiParaOutras) v.extra += v.ipi; else v.vlItem += v.ipi;
			zerarIpi();
		} else if (!credIpi) {
			zerarIpi();
		}
		if (!v.bc) v.aliq = 0;
	}
	if (!v.bc && !v.icms) v.aliq = 0;
	v.fcp = fcpProprio(nota, { valor: v.fcp, c2, csosn: csosn ? algarismos(it.CST) : '', temSt: n(it.VALOR_SUBST) > 0, cfop }, empresa,
		(mensagem) => cfg.avisos.push({ reg: 'C190', chave: `nota ${nota.NUMERO_NF} item ${it.ITEM}`, mensagem }));
	return v;
}

/** Valores de um item de serviço (modelo 01/55 conjugada): CST 090 [suposição], ICMS do tributo do serviço. */
function calcularServico(nota, s) {
	const cfop = cfop4(s.CFOP) || cfop4(cfops(nota.CFOP)[0]);
	const vlOpr = n(s.TOTAL) - n(s.VALOR_DESCONTO);
	return {
		cst: '090', cfop, vlOpr, bc: n(s.BASE_ICMS), aliq: n(s.BASE_ICMS) > 0 ? r2((n(s.VALOR_ICMS) * 100) / n(s.BASE_ICMS)) : 0, icms: n(s.VALOR_ICMS),
		bcSt: 0, st: 0, ipi: 0, redBc: 0, pis: n(s.VALOR_PIS), cofins: n(s.VALOR_COFINS), ibsCbs: n(s.IBS_CBS), desc: n(s.VALOR_DESCONTO),
	};
}

/** Agrupa os itens calculados por CST, CFOP e alíquota (C190, C590). */
function analitico(calculados) {
	const grupos = new Map();
	for (const v of calculados) {
		const aliq = r2(v.aliq);
		const chave = `${v.cst}|${v.cfop}|${aliq.toFixed(2)}`;
		if (!grupos.has(chave)) grupos.set(chave, { cst: v.cst, cfop: v.cfop, aliq, vlOpr: 0, bc: 0, icms: 0, bcSt: 0, st: 0, redBc: 0, ipi: 0, fcp: 0, fcpSt: 0 });
		const g = grupos.get(chave);
		g.vlOpr += v.vlOpr; g.bc += v.bc; g.icms += v.icms; g.bcSt += v.bcSt || 0; g.st += v.st || 0; g.redBc += v.redBc || 0; g.ipi += v.ipi || 0;
		g.fcp += v.fcp || 0; g.fcpSt += v.fcpSt || 0;
	}
	return [...grupos.values()].sort((a, b) => a.cst.localeCompare(b.cst) || a.cfop.localeCompare(b.cfop) || a.aliq - b.aliq);
}

/** Soma o FCP ao ICMS e à ST do analítico (C190 e C100). */
const comFcp = (g) => ({ ...g, icms: r2(g.icms + g.fcp), st: r2(g.st + g.fcpSt) });

/** C190 único com os valores do cabeçalho (nota sem itens no espelho ou complemento sem itens). */
function analiticoCabecalho(nota, empresa = {}, avisos = []) {
	const { cst, csosn } = normalizarCst(nota.TRAT_TRIBUT);
	const cfop = cfop4(cfops(nota.CFOP)[0]);
	const bc = n(nota.BASE_ICMS);
	return [{
		cst: cst || '090', cfop, aliq: bc > 0 ? r2((n(nota.VALOR_ICMS) * 100) / bc) : 0,
		vlOpr: n(nota.TOTAL_NF), bc, icms: n(nota.VALOR_ICMS), bcSt: n(nota.BASE_ICMS_SUB), st: n(nota.VALOR_ICMS_SUB), redBc: 0, ipi: n(nota.VALOR_IPI),
		fcp: fcpProprio(nota, { valor: n(nota.VALOR_FCP), c2: (cst || '090').slice(1), csosn: csosn ? algarismos(nota.TRAT_TRIBUT) : '', temSt: n(nota.VALOR_ICMS_SUB) > 0, cfop },
			empresa, (mensagem) => avisos.push({ reg: 'C190', chave: `nota ${nota.NUMERO_NF}`, mensagem })),
		fcpSt: n(nota.VALOR_FCPST),
	}];
}

/**
 * Classifica as notas do espelho: quais vão para C100, C500, D100 e D500 e quais ficam de fora (com o motivo).
 */
function classificar(notas, ctx) {
	const { dtIni, opcoes } = ctx;
	const resumo = { notas: notas.length, excluidas: {}, C100: 0, C500: 0, D100: 0, D500: 0 };
	const grupos = { C100: [], C500: [], D100: [], D500: [] };
	for (const nota of notas) {
		nota.MODELO = texto(nota.MODELO).toUpperCase();
		nota.SERIE_FISCAL = serieFiscal(nota);
		nota.PARTICIPANTE_EX = texto(nota.ESTADO_CLI_FOR || nota.UF_CADASTRO).toUpperCase() === 'EX';
		const fora = (m) => { resumo.excluidas[m] = (resumo.excluidas[m] || 0) + 1; };
		const motivo = motivoExclusao(nota, opcoes);
		if (motivo) { fora(motivo); continue; }
		const sit = situacao(nota, dtIni, opcoes);
		if (!sit.incluir) { fora(sit.motivo); continue; }
		nota.sit = sit;
		const reg = MODELOS_C100.includes(nota.MODELO) ? 'C100' : MODELOS_C500.includes(nota.MODELO) ? 'C500' : MODELOS_D100.includes(nota.MODELO) ? 'D100' : MODELOS_D500.includes(nota.MODELO) ? 'D500' : null;
		if (!reg) { fora(`modelo ${nota.MODELO}`); continue; }
		grupos[reg].push(nota);
		resumo[reg]++;
	}
	return { grupos, resumo };
}

const somar = (lista, campo) => lista.reduce((s, x) => s + n(x[campo]), 0);

/** CST do IPI do item (49 outras entradas / 99 outras saídas quando o item não tem). */
function cstIpiItem(nota, it) {
	const t = algarismos(it && it.CST_IPI);
	return t && Number(t) > 0 ? t.padStart(2, '0').slice(-2) : (nota.ENT_SAI === 'S' ? '99' : '49');
}

/** E510 da nota: valor contábil (VL_OPR), base e IPI por CFOP e CST do IPI, em todos os CST (o desktop só somava o 50). */
function consolidarIpi(nota, valores) {
	const grupos = new Map();
	for (const v of valores) {
		const cst = cstIpiItem(nota, v.item);
		const k = `${v.cfop}|${cst}`;
		if (!grupos.has(k)) grupos.set(k, { cfop: v.cfop, cstIpi: cst, vlCont: 0, bc: 0, ipi: 0 });
		const g = grupos.get(k);
		g.vlCont += n(v.vlOpr); g.bc += n(v.bcIpi); g.ipi += n(v.ipi);
	}
	return [...grupos.values()];
}

/** Registros C100 (e filhos) de uma nota. */
function montarC100(nota, ctx, dados, ref, avisos, saida) {
	const { opcoes, codVer, dtIni } = ctx;
	const modelo = nota.MODELO;
	const entrada = nota.ENT_SAI === 'E';
	const chave = algarismos(nota.CHAVE_NFE);
	const eletronica = ['55', '65'].includes(modelo);
	const c100 = {
		REG: 'C100', IND_OPER: entrada ? '0' : '1', IND_EMIT: nota.ORIGEM === 'P' ? '0' : '1', COD_PART: '', COD_MOD: modelo, COD_SIT: nota.sit.codSit,
		SER: texto(nota.SERIE_FISCAL).slice(0, 3), NUM_DOC: Number(nota.NUMERO_NF), CHV_NFE: eletronica && chave.length === 44 ? chave : '',
		_nota: nota.CODIGO,
	};
	if (nota.sit.cancelada) {
		saida.push({ ...c100, _dispensar: true });
		return;
	}
	const nfce = modelo === '65';
	if (!nfce) c100.COD_PART = ref.participante(`${nota.CLI_FOR}${nota.CODIGO_CLI_FOR}`, `C100 nota ${nota.NUMERO_NF}`) || '';
	const cfg = { empresa: dados.empresa || {}, opcoes, creditos: dados.creditos || new Map(), avisos };
	const calculados = (nota.itens || []).filter((it) => Number(it.PRODUTO) > 0).map((it) => calcularItem(nota, it, cfg));
	const servicos = (nota.servicos || []).filter((s) => Number(s.SERVICO) > 0).map((s) => calcularServico(nota, s));
	// RS: o ICMS da importação vai só no E111; no C170 e no C190 ele seria somado de novo no E110
	const importacaoRs = icmsRs.importacaoDaNota(nota, dados);
	if (importacaoRs) icmsRs.zerarIcms(calculados);
	let analiticos;
	let servicosNoAnalitico = false;
	if (calculados.length) analiticos = analitico(calculados);
	else if (servicos.length && modelo === '01') { analiticos = analitico(servicos); servicosNoAnalitico = true; }
	else {
		analiticos = analiticoCabecalho(nota, cfg.empresa, avisos);
		avisos.push({ reg: 'C190', chave: `nota ${nota.NUMERO_NF}`, mensagem: 'nota sem itens no espelho: o resumo da nota usa os valores do cabeçalho' });
	}
	analiticos = analiticos.map(comFcp);
	const t = (campo) => r2(somar(calculados, campo));
	const vlOprTotal = analiticos.reduce((s, g) => s + r2(g.vlOpr), 0);
	const servicoLiquido = servicosNoAnalitico ? 0 : servicos.reduce((s, x) => s + x.vlOpr, 0);
	const ibsCbs = somar(calculados, 'ibsCbs') + somar(servicos, 'ibsCbs');
	const reforma = dtIni >= '2027-01-01';
	const vlDoc = r2(vlOprTotal + servicoLiquido + (reforma ? ibsCbs : 0));
	if (!reforma && Math.abs(vlDoc - r2(nota.TOTAL_NF)) > 0.05 && calculados.length) {
		avisos.push({ reg: 'C100', chave: `nota ${nota.NUMERO_NF}`, mensagem: `soma do resumo por CST/CFOP (R$ ${moedaBr(vlDoc)}) diferente do total da nota (R$ ${moedaBr(r2(nota.TOTAL_NF))})` });
	}
	const semItens = !calculados.length;
	const pisCofins = opcoes.informarPisCofins !== false && !nfce;
	Object.assign(c100, {
		DT_DOC: isoData(nota.DATA_EMISSAO), DT_E_S: isoData(nota.DATA_SAIDA_ENTRADA), VL_DOC: vlDoc, IND_PGTO: indPgto(nota),
		VL_DESC: semItens ? r2(n(nota.DESC_PROD)) : t('desc'), VL_ABAT_NT: 0,
		VL_MERC: semItens ? r2(n(nota.TOTAL_PRODUTOS)) : t('vlItem'), IND_FRT: IND_FRT[texto(nota.FRETE).toUpperCase()] || '9',
		VL_FRT: semItens ? r2(n(nota.VALOR_FRETE)) : t('frete'), VL_SEG: semItens ? r2(n(nota.VALOR_SEGURO)) : t('seguro'),
		VL_OUT_DA: semItens ? r2(n(nota.VALOR_OUTRAS_DESPESAS)) : r2(somar(calculados, 'outras') + somar(calculados, 'extra')),
		VL_BC_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.bc), 0)), VL_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.icms), 0)),
		VL_BC_ICMS_ST: nfce ? '' : r2(analiticos.reduce((s, g) => s + r2(g.bcSt), 0)), VL_ICMS_ST: nfce ? '' : r2(analiticos.reduce((s, g) => s + r2(g.st), 0)),
		VL_IPI: nfce ? '' : r2(analiticos.reduce((s, g) => s + r2(g.ipi), 0)),
		VL_PIS: pisCofins ? r2(somar(calculados, 'pis') + somar(servicos, 'pis')) : '', VL_COFINS: pisCofins ? r2(somar(calculados, 'cofins') + somar(servicos, 'cofins')) : '',
		VL_PIS_ST: pisCofins ? 0 : '', VL_COFINS_ST: pisCofins ? 0 : '',
	});
	if (nfce) c100._dispensar = ['COD_PART'];
	// metadados para o bloco E (não vão para o arquivo): UF do participante (E200/E300) e a consolidação do IPI (E510)
	c100._uf = nfce ? texto((dados.empresa || {}).ESTADO).toUpperCase() : texto(nota.ESTADO_CLI_FOR || nota.UF_CADASTRO).toUpperCase();
	c100._ipi = consolidarIpi(nota, calculados.length ? calculados : analiticos.map((g) => ({ cfop: g.cfop, vlOpr: g.vlOpr, bcIpi: g.ipi ? n(nota.BASE_IPI) : 0, ipi: g.ipi, item: {} })));
	saida.push(c100);

	// C101: interestadual para consumidor final não contribuinte (EC 87/2015)
	if (opcoes.gerarC101 && !entrada && modelo === '55' && texto(nota.CONSUMIDOR_FINAL).toUpperCase() === 'S' && texto(nota.CONTRIB).toUpperCase() !== 'S'
		&& calculados.some((v) => v.cfop.startsWith('6'))) {
		const fcp = r2(somar(calculados.map((v) => v.item), 'VL_FCP_UF_DEST'));
		const dest = r2(somar(calculados.map((v) => v.item), 'VL_ICMS_UF_DEST'));
		const rem = r2(somar(calculados.map((v) => v.item), 'VL_ICMS_UF_REM'));
		if (fcp + dest + rem > 0) saida.push({ REG: 'C101', VL_FCP_UF_DEST: fcp, VL_ICMS_UF_DEST: dest, VL_ICMS_UF_REM: rem });
	}

	// C110/C113: documentos referenciados
	const daUf = regrasUf.ajustesDaNota({ nota, calculados, analiticos, uf: c100._uf, codSit: nota.sit.codSit, codVer }, ctx, dados, ref,
		(item) => ref.item(`P${item.PRODUTO}`, unidadeDoc(item).unid) || '', avisos);
	if ((opcoes.documentosReferenciados || daUf.devolucao) && (nota.referenciadas || []).length) {
		const codInf = 'DOCREF';
		ref.informacaoComplementar(codInf, 'Documento fiscal referenciado');
		saida.push({ REG: 'C110', COD_INF: codInf, TXT_COMPL: '' });
		for (const r of nota.referenciadas) {
			const chaveRef = algarismos(r.CHAVE_NFE);
			const modeloRef = texto(r.MODELO).toUpperCase();
			const serieRef = serieFiscal({ ...r, ENT_SAI: r.ENT_SAI, ORIGEM: r.ORIGEM, MODELO: modeloRef });
			saida.push({
				REG: 'C113', IND_OPER: r.ENT_SAI === 'S' ? '1' : '0', IND_EMIT: r.ORIGEM === 'P' ? '0' : '1',
				COD_PART: ref.participante(`${r.CLI_FOR}${r.CODIGO_CLI_FOR}`, `C113 da nota ${nota.NUMERO_NF}`) || '',
				COD_MOD: modeloRef, SER: texto(serieRef).slice(0, 4), SUB: '', NUM_DOC: Number(r.NUMERO_NF), DT_DOC: isoData(r.DATA_EMISSAO),
				CHV_DOCE: ['55', '65', '57'].includes(modeloRef) && chaveRef.length === 44 ? chaveRef : '',
			});
		}
	}

	saida.push(...icmsRs.guiaDaNota(importacaoRs, ref));

	// C120: importação (entrada com CFOP 3.xxx), um por DI/DUIMP
	if (opcoes.gerarC120 && entrada && calculados.some((v) => v.cfop.startsWith('3')) && (nota.dis || []).length) {
		const porDoc = new Map();
		for (const d of nota.dis) {
			const doc = texto(d.DOCUMENTO).toUpperCase();
			if (!doc) continue;
			if (!porDoc.has(doc)) porDoc.set(doc, new Set());
			porDoc.get(doc).add(Number(d.ITEM));
		}
		for (const [doc, itensDoc] of porDoc) {
			const doItem = calculados.filter((v) => itensDoc.has(Number(v.item.ITEM)));
			const drawback = doItem.map((v) => texto(v.item.CODIGO_DRAWBACK)).find(Boolean) || '';
			saida.push({
				REG: 'C120', COD_DOC_IMP: /BR/.test(doc) ? '2' : '0', NUM_DOC_IMP: doc.slice(0, 15),
				PIS_IMP: pisCofins ? r2(somar(doItem, 'pis')) : '', COFINS_IMP: pisCofins ? r2(somar(doItem, 'cofins')) : '', NUM_ACDRAW: drawback.slice(0, 20),
			});
		}
	}

	// C170 (+C176)
	const recuperacao = opcoes.gerarC176 && !entrada ? (dados.recuperacaoPorNota || new Map()).get(Number(nota.CODIGO)) || [] : [];
	const comItens = temItens(nota);
	const ressarcimento = opcoes.gerarC176 && !entrada ? (dados.ressarcimentoPorNota || new Map()).get(Number(nota.CODIGO)) || [] : [];
	const itensC170 = comItens ? calculados : calculados.filter((v) => [...recuperacao, ...ressarcimento].some((r) => Number(r.ITEM_SAI) === Number(v.item.ITEM)));
	for (const v of itensC170) {
		saida.push(montarC170(nota, v, opcoes, ref, avisos));
		for (const r of recuperacao.filter((x) => Number(x.ITEM_SAI) === Number(v.item.ITEM))) saida.push(montarC176(nota, v, r, ref));
		const { qtd } = unidadeDoc(v.item);
		saida.push(...ressarcimentoSt.montarC176(nota, ressarcimento.filter((x) => Number(x.ITEM_SAI) === Number(v.item.ITEM)), qtd, qtd > 0 ? n(v.item.QUANTIDADE) / qtd : 1, ref));
	}
	if (comItens && !calculados.length && servicos.length) {
		for (const s of nota.servicos.filter((x) => Number(x.SERVICO) > 0)) saida.push(montarC170Servico(nota, s, opcoes, ref));
	}

	// C190
	for (const g of analiticos) {
		saida.push({
			REG: 'C190', CST_ICMS: g.cst, CFOP: g.cfop, ALIQ_ICMS: r2(g.aliq), VL_OPR: r2(g.vlOpr), VL_BC_ICMS: r2(g.bc), VL_ICMS: r2(g.icms),
			VL_BC_ICMS_ST: r2(g.bcSt), VL_ICMS_ST: r2(g.st), VL_RED_BC: r2(g.redBc), VL_IPI: r2(g.ipi), COD_OBS: '',
		});
		// C191: o FCP que já está no C190, separado (só NF-e e NFC-e). O FCP retido antes (VL_FCP_RET) não está no banco
		if (eletronica) {
			const c2 = g.cst.slice(1);
			const fcpOp = CST_FCP_PROPRIO.has(c2) ? r2(g.fcp) : 0;
			const fcpSt = CST_FCP_ST.has(c2) ? r2(g.fcpSt) : 0;
			if (fcpOp > 0 || fcpSt > 0) saida.push({ REG: 'C191', VL_FCP_OP: fcpOp || '', VL_FCP_ST: fcpSt || '', VL_FCP_RET: '' });
		}
	}

	// C195/C197 pelas regras do estado; o item tratado por elas não repete o crédito gravado nele
	saida.push(...daUf.registros);
	saida.push(...icmsRs.ajustesDaNota(importacaoRs, codVer, dados, ref, (produto) => {
		const v = calculados.find((x) => Number(x.item.PRODUTO) === produto);
		return ref.item(`P${produto}`, v ? unidadeDoc(v.item).unid : '') || '';
	}));

	// C195/C197: crédito presumido gravado nos itens
	if (opcoes.creditoPresumido) {
		const comCredito = calculados.filter((v) => !daUf.itens.has(v.item) && n(v.item.VALOR_CREDITO_PRESUMIDO) > 0 && texto(v.item.CODIGO_CREDITO_PRESUMIDO));
		const ajustes = [];
		for (const v of comCredito) {
			const codAj = texto(v.item.CODIGO_CREDITO_PRESUMIDO).toUpperCase();
			if (codAj.length !== 10) {
				avisos.push({ reg: 'C197', chave: `nota ${nota.NUMERO_NF} item ${v.item.ITEM}`, mensagem: `código do crédito presumido "${codAj}" não é um código de ajuste da tabela 5.3 (10 caracteres)` });
				continue;
			}
			const codItem = ref.item(`P${v.item.PRODUTO}`, unidadeDoc(v.item).unid);
			const aj = { REG: 'C197', COD_AJ: codAj, DESCR_COMPL_AJ: 'Crédito presumido', COD_ITEM: codItem || '', VL_BC_ICMS: r2(n(v.item.BASE_ICMS)),
				ALIQ_ICMS: r2(n(v.item.PERCENTUAL_CREDITO_PRESUMIDO)), VL_ICMS: r2(n(v.item.VALOR_CREDITO_PRESUMIDO)), VL_OUTROS: 0 };
			if (codVer >= '021') aj.IND_BENEFICIO = (dados.beneficios || new Map()).get(codAj) || '0';
			ajustes.push(aj);
		}
		if (ajustes.length) {
			ref.observacao('CREDPR', 'Crédito presumido de ICMS');
			saida.push({ REG: 'C195', COD_OBS: 'CREDPR', TXT_COMPL: '' }, ...ajustes);
		}
	}
}

/** Unidade e quantidade do item no documento: sigla da unidade do cadastro (ITEM_UNID) e a quantidade nela. */
function unidadeDoc(it) {
	const sigla = texto(it.SIGLA).toUpperCase();
	const fator = n(it.FATOR_QTDE) || n(it.FATOR_CADASTRO) || 1;
	if (sigla) return { unid: sigla.slice(0, 6), qtd: n(it.QUANTIDADE) / fator };
	// unidade do item não achada no cadastro: a do XML, na quantidade gravada (o bloco 0 avisa se não houver 0220)
	return { unid: texto(it.UNIDADE_XML).toUpperCase().slice(0, 6) || 'UN', qtd: n(it.QUANTIDADE) };
}

function montarC170(nota, v, opcoes, ref, avisos) {
	const it = v.item;
	const { unid, qtd } = unidadeDoc(it);
	if (!texto(it.SIGLA)) avisos.push({ reg: 'C170', chave: `nota ${nota.NUMERO_NF} item ${it.ITEM}`, mensagem: `unidade do item não encontrada no cadastro do produto: usada ${unid} do documento` });
	const codItem = ref.item(`P${it.PRODUTO}`, unid);
	ref.natureza(nota.TRANSACAO);
	const ipi = !!opcoes.apuracaoIpi;
	const pc = opcoes.informarPisCofins !== false;
	const cstIpi = () => cstIpiItem(nota, it);
	return {
		REG: 'C170', NUM_ITEM: Number(it.ITEM), COD_ITEM: codItem || '', DESCR_COMPL: '', QTD: arredondar(qtd, 5), UNID: unid, VL_ITEM: r2(v.vlItem), VL_DESC: r2(v.desc),
		IND_MOV: '0', CST_ICMS: v.cst, CFOP: v.cfop, COD_NAT: String(nota.TRANSACAO || ''), VL_BC_ICMS: r2(v.bc), ALIQ_ICMS: r2(v.aliq), VL_ICMS: r2(v.icms + v.fcp),
		VL_BC_ICMS_ST: r2(v.bcSt), ALIQ_ST: r2(v.aliqSt), VL_ICMS_ST: r2(v.st + v.fcpSt), IND_APUR: ipi && v.ipi ? '0' : '', CST_IPI: ipi ? cstIpi() : '', COD_ENQ: '',
		VL_BC_IPI: ipi ? r2(v.bcIpi) : '', ALIQ_IPI: ipi ? r2(v.aliqIpi) : '', VL_IPI: ipi ? r2(v.ipi) : '',
		CST_PIS: pc ? cstPisCofins(it.CST_PIS) : '', VL_BC_PIS: pc && cstPisCofins(it.CST_PIS) ? r2(v.bcPis) : '', ALIQ_PIS_PERC: pc && cstPisCofins(it.CST_PIS) ? arredondar(v.aliqPis, 4) : '',
		QUANT_BC_PIS: '', ALIQ_PIS_QUANT: '', VL_PIS: pc && cstPisCofins(it.CST_PIS) ? r2(v.pis) : '',
		CST_COFINS: pc ? cstPisCofins(it.CST_COFINS) : '', VL_BC_COFINS: pc && cstPisCofins(it.CST_COFINS) ? r2(v.bcCofins) : '',
		ALIQ_COFINS_PERC: pc && cstPisCofins(it.CST_COFINS) ? arredondar(v.aliqCofins, 4) : '', QUANT_BC_COFINS: '', ALIQ_COFINS_QUANT: '',
		VL_COFINS: pc && cstPisCofins(it.CST_COFINS) ? r2(v.cofins) : '', COD_CTA: '', VL_ABAT_NT: '',
	};
}

function montarC170Servico(nota, s, opcoes, ref) {
	const codItem = ref.item(`S${s.SERVICO}`, 'UN');
	ref.natureza(nota.TRANSACAO);
	const pc = opcoes.informarPisCofins !== false;
	return {
		REG: 'C170', NUM_ITEM: Number(s.ITEM), COD_ITEM: codItem || '', DESCR_COMPL: '', QTD: arredondar(n(s.QUANTIDADE) || 1, 5), UNID: 'UN', VL_ITEM: r2(n(s.TOTAL)),
		VL_DESC: r2(n(s.VALOR_DESCONTO)), IND_MOV: '1', CST_ICMS: '090', CFOP: cfop4(s.CFOP) || cfop4(cfops(nota.CFOP)[0]), COD_NAT: String(nota.TRANSACAO || ''),
		VL_BC_ICMS: r2(n(s.BASE_ICMS)), ALIQ_ICMS: n(s.BASE_ICMS) > 0 ? r2((n(s.VALOR_ICMS) * 100) / n(s.BASE_ICMS)) : 0, VL_ICMS: r2(n(s.VALOR_ICMS)),
		VL_BC_ICMS_ST: 0, ALIQ_ST: 0, VL_ICMS_ST: 0, IND_APUR: '', CST_IPI: '', COD_ENQ: '', VL_BC_IPI: '', ALIQ_IPI: '', VL_IPI: '',
		CST_PIS: pc ? cstPisCofins(s.CST_PIS) : '', VL_BC_PIS: pc && cstPisCofins(s.CST_PIS) ? r2(n(s.BASE_PIS)) : '', ALIQ_PIS_PERC: pc && cstPisCofins(s.CST_PIS) ? arredondar(n(s.ALIQ_PIS), 4) : '',
		QUANT_BC_PIS: '', ALIQ_PIS_QUANT: '', VL_PIS: pc && cstPisCofins(s.CST_PIS) ? r2(n(s.VALOR_PIS)) : '',
		CST_COFINS: pc ? cstPisCofins(s.CST_COFINS) : '', VL_BC_COFINS: pc && cstPisCofins(s.CST_COFINS) ? r2(n(s.BASE_COFINS)) : '',
		ALIQ_COFINS_PERC: pc && cstPisCofins(s.CST_COFINS) ? arredondar(n(s.ALIQ_COFINS), 4) : '', QUANT_BC_COFINS: '', ALIQ_COFINS_QUANT: '',
		VL_COFINS: pc && cstPisCofins(s.CST_COFINS) ? r2(n(s.VALOR_COFINS)) : '', COD_CTA: '', VL_ABAT_NT: '',
	};
}

/**
 * C176 básico (ressarcimento de ST na saída) da empresa que ainda calcula no SAX desktop, a partir de
 * sped_efd.recuperacao_mvto: a última entrada do item. O calculado no SAX Web está em ressarcimentoSt.js.
 * COD_RESP_RET 1 (remetente direto) e COD_MOT_RES 1 (saída para outra UF) ou 9 (outros) [suposição: o desktop
 * deixava o motivo vazio e o responsável 2 com a chave da própria saída].
 */
function montarC176(nota, v, r, ref) {
	const qtdUltE = n(r.QTDE_ULT_E) || n(r.QTD_ITEM_ULT_E);
	const chave = algarismos(r.CHAVE_ULT_E);
	const modelo = texto(r.MODELO_ULT_E).toUpperCase();
	const vlUnitBcIcms = n(r.QTD_ITEM_ULT_E) > 0 ? n(r.BASE_ICMS_ULT_E) / n(r.QTD_ITEM_ULT_E) : 0;
	return {
		REG: 'C176', COD_MOD_ULT_E: modelo, NUM_DOC_ULT_E: Number(r.NUM_ULT_E) || 0,
		SER_ULT_E: modelo === '55' && chave.length === 44 ? chave.slice(22, 25) : texto(r.SERIE_ULT_E).slice(0, 3), DT_ULT_E: isoData(r.DATA_EMISSAO_ULT_E),
		COD_PART_ULT_E: ref.participante(`${r.CLI_FOR_ULT_E}${r.COD_CLI_FOR_ULT_E}`, `C176 da nota ${nota.NUMERO_NF}`) || '',
		QUANT_ULT_E: arredondar(qtdUltE, 3), VL_UNIT_ULT_E: arredondar(n(r.VL_UNIT_ULT_E), 3), VL_UNIT_BC_ST: arredondar(n(r.VL_UNIT_BC_ST), 3),
		CHAVE_NFE_ULT_E: modelo === '55' && chave.length === 44 ? chave : '', NUM_ITEM_ULT_E: Number(r.ITEM_ENT) || '',
		VL_UNIT_BC_ICMS_ULT_E: r2(vlUnitBcIcms), ALIQ_ICMS_ULT_E: r2(n(r.ALIQ_ICMS_ULT_E)), VL_UNIT_LIMITE_BC_ICMS_ULT_E: r2(n(r.VL_UNIT_LIMITE_BC_ICMS_ULT_E)),
		VL_UNIT_ICMS_ULT_E: arredondar(n(r.VL_UNIT_ICMS_ULT_E), 3), ALIQ_ST_ULT_E: r2(n(r.ALIQ_ST_ULT_E)), VL_UNIT_RES: arredondar(n(r.VL_UNIT_RES), 3),
		COD_RESP_RET: '1', COD_MOT_RES: v.cfop.startsWith('6') ? '1' : '9', CHAVE_NFE_RET: '', COD_PART_NFE_RET: '', SER_NFE_RET: '', NUM_NFE_RET: '',
		ITEM_NFE_RET: '', COD_DA: '', NUM_DA: '', VL_UNIT_RES_FCP_ST: '',
	};
}

// Classe de consumo e tipo de ligação da conta (parâmetros da empresa): só no modelo em papel; o Guia proíbe no 66 e no 76
const CLASSES_ENERGIA = { COMERCIAL: '01', CONSUMO_PROPRIO: '02', ILUMINACAO_PUBLICA: '03', INDUSTRIAL: '04', PODER_PUBLICO: '05', RESIDENCIAL: '06', RURAL: '07', SERVICO_PUBLICO: '08' };
const LIGACOES_ENERGIA = { MONOFASICO: '1', BIFASICO: '2', TRIFASICO: '3' };

/** Registros C500 (e filhos) de uma nota de energia, gás, água (06, 28, 29, 66, 76). Só entradas (saídas ficam fora). */
function montarC500(nota, ctx, dados, ref, avisos, saida) {
	const { opcoes, dtIni, parametros = {} } = ctx;
	const modelo = nota.MODELO;
	const eletronico = ['66', '76'].includes(modelo);
	const chave = algarismos(nota.CHAVE_NFE);
	const c500 = {
		REG: 'C500', IND_OPER: nota.ENT_SAI === 'S' ? '1' : '0', IND_EMIT: nota.ORIGEM === 'P' ? '0' : '1', COD_PART: '', COD_MOD: modelo, COD_SIT: nota.sit.codSit,
		SER: eletronico && chave.length === 44 ? chave.slice(22, 25) : texto(nota.SERIE_FISCAL).slice(0, 4), SUB: '', COD_CONS: '', NUM_DOC: Number(nota.NUMERO_NF),
		DT_DOC: isoData(nota.DATA_EMISSAO), DT_E_S: isoData(nota.DATA_SAIDA_ENTRADA), _nota: nota.CODIGO,
	};
	if (nota.sit.cancelada) { saida.push({ ...c500, _dispensar: true }); return; }
	c500.COD_PART = ref.participante(`${nota.CLI_FOR}${nota.CODIGO_CLI_FOR}`, `C500 nota ${nota.NUMERO_NF}`) || '';
	const cfg = { empresa: dados.empresa || {}, opcoes, creditos: dados.creditos || new Map(), avisos };
	const calculados = (nota.itens || []).filter((it) => Number(it.PRODUTO) > 0).map((it) => calcularItem(nota, it, cfg));
	let analiticos;
	if (calculados.length) analiticos = analitico(calculados);
	else if ((nota.servicos || []).length) {
		// serviço (conta de energia lançada como serviço): CST do cabeçalho e o crédito pela regra da nota
		const { cst } = normalizarCst(nota.TRAT_TRIBUT);
		const regra = (dados.creditos || new Map()).get(`${nota.TRANSACAO}|${nota.ID_SERIE}|${cfop4(cfops(nota.CFOP)[0])}`) || REGRA_PADRAO;
		const credita = nota.ENT_SAI !== 'E' || texto(regra.CREDITAR_ICMS).toUpperCase() === 'S';
		analiticos = analitico(nota.servicos.filter((s) => Number(s.SERVICO) > 0).map((s) => {
			const v = calcularServico(nota, s);
			v.cst = cst || '090';
			v.cfop = v.cfop || cfop4(cfops(nota.CFOP)[0]);
			if (!credita) { v.bc = 0; v.aliq = 0; v.icms = 0; }
			return v;
		}));
	} else {
		analiticos = analiticoCabecalho(nota, cfg.empresa, avisos);
	}
	const vlOpr = r2(analiticos.reduce((s, g) => s + r2(g.vlOpr), 0));
	const ibsCbs = somar(calculados, 'ibsCbs') + somar(nota.servicos || [], 'IBS_CBS');
	const vlDoc = r2(vlOpr + (dtIni >= '2027-01-01' ? ibsCbs : 0));
	const desc = r2(somar(calculados, 'desc') + somar(nota.servicos || [], 'VALOR_DESCONTO'));
	const pc = opcoes.informarPisCofins !== false;
	const finalidade = !eletronico ? '' : (['1', '2', '3'].includes(texto(nota.FIN_DOCE)) ? texto(nota.FIN_DOCE) : '1');
	if (finalidade === '2') avisos.push({ reg: 'C500', chave: `nota ${nota.NUMERO_NF}`, mensagem: 'conta de energia de substituição: complete no validador da Receita os dados da conta substituída' });
	Object.assign(c500, {
		COD_CONS: (['06', '28'].includes(modelo) && CLASSES_ENERGIA[parametros.energiaClasse]) || '',
		VL_DOC: vlDoc, VL_DESC: desc, VL_FORN: r2(vlDoc + desc), VL_SERV_NT: 0, VL_TERC: 0, VL_DA: 0,
		VL_BC_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.bc), 0)), VL_ICMS: r2(analiticos.reduce((s, g) => s + r2(g.icms), 0)),
		VL_BC_ICMS_ST: r2(analiticos.reduce((s, g) => s + r2(g.bcSt), 0)), VL_ICMS_ST: r2(analiticos.reduce((s, g) => s + r2(g.st), 0)), COD_INF: '',
		VL_PIS: pc ? r2(n(nota.PIS_DEST)) : '', VL_COFINS: pc ? r2(n(nota.COFINS_DEST)) : '', TP_LIGACAO: (modelo === '06' && LIGACOES_ENERGIA[parametros.energiaLigacao]) || '', COD_GRUPO_TENSAO: '',
		CHV_DOCE: eletronico && chave.length === 44 ? chave : '', FIN_DOCE: finalidade, CHV_DOCE_REF: '', IND_DEST: '', COD_MUN_DEST: '', COD_CTA: '',
		COD_MOD_DOC_REF: '', HASH_DOC_REF: '', SER_DOC_REF: '', NUM_DOC_REF: '', MES_DOC_REF: '', ENER_INJET: '', OUTRAS_DED: '',
	});
	if (eletronico && chave.length !== 44) avisos.push({ reg: 'C500', chave: `nota ${nota.NUMERO_NF}`, mensagem: `modelo ${modelo} sem a chave de acesso` });
	saida.push(c500);
	for (const g of analiticos) {
		saida.push({ REG: 'C590', CST_ICMS: g.cst, CFOP: g.cfop, ALIQ_ICMS: r2(g.aliq), VL_OPR: r2(g.vlOpr), VL_BC_ICMS: r2(g.bc), VL_ICMS: r2(g.icms),
			VL_BC_ICMS_ST: r2(g.bcSt), VL_ICMS_ST: r2(g.st), VL_RED_BC: r2(g.redBc), COD_OBS: '' });
		// C591: FCP da NF3e (modelo 66), próprio e de ST separados (o desktop repetia o FCP da UF de destino nos dois)
		const c2 = g.cst.slice(1);
		const fcpOp = CST_FCP_PROPRIO_C591.has(c2) ? r2(g.fcp) : 0;
		const fcpSt = CST_FCP_ST_C591.has(c2) ? r2(g.fcpSt) : 0;
		if (modelo === '66' && (fcpOp > 0 || fcpSt > 0)) saida.push({ REG: 'C591', VL_FCP_OP: fcpOp || '', VL_FCP_ST: fcpSt || '' });
	}
}

/**
 * Bloco C. ctx = { filial, dtIni, dtFin, codVer, opcoes }; dados = espelho.ler(); ref = Referencias.
 * Devolve { registros, avisos, resumo, grupos } (grupos.D100/D500: notas para o bloco D).
 */
function montar(ctx, dados, ref) {
	const opcoes = { ...OPCOES_PADRAO, ...(ctx.opcoes || {}) };
	const c = { ...ctx, opcoes };
	const avisos = [];
	const { grupos, resumo } = classificar(dados.notas || [], c);
	const porNota = (linhas) => {
		const mapa = new Map();
		for (const r of linhas || []) {
			const k = Number(r.CHAVE_MVTO_SAI);
			if (!mapa.has(k)) mapa.set(k, []);
			mapa.get(k).push(r);
		}
		return mapa;
	};
	const d = { ...dados, recuperacaoPorNota: porNota(dados.recuperacao), ressarcimentoPorNota: porNota(ressarcimentoSt.linhasC176(dados.ressarcimentoSt)) };
	const registros = [];
	for (const nota of grupos.C100) montarC100(nota, c, d, ref, avisos, registros);
	for (const nota of grupos.C500) montarC500(nota, c, d, ref, avisos, registros);
	avisos.push(...regrasUf.conferir(c, dados, registros));
	return { registros, avisos, resumo, grupos };
}

module.exports = { montar, classificar, calcularItem, calcularServico, analitico, analiticoCabecalho, normalizarCst, unidadeDoc, indPgto, situacao, cfop4, OPCOES_PADRAO, REGRA_PADRAO };
