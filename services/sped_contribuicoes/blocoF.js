const regras = require('./regras');
const T = require('./tabelas');
const { documento } = require('../sped_fiscal/bloco0');
const { cortar } = require('../sped_fiscal/formatar');

/*
 * SPED PIS/COFINS: bloco F a partir dos lançamentos digitados (sped_contrib_lancamento, decisão 10). Um F010 por
 * estabelecimento, com F100 (outras receitas e créditos), F120 (depreciação), F130 (aquisição de imobilizado), F600 (retenções)
 * e F700 (deduções). Os ajustes e o uso de créditos vão para a apuração (apuracao.js).
 */

const { n, r2, texto, cst2, REGIME } = regras;
const ORDEM = ['OUTRA_OPERACAO', 'DEPRECIACAO', 'AQUISICAO_IMOBILIZADO', 'RETENCAO', 'DEDUCAO'];
const REG = { OUTRA_OPERACAO: 'F100', DEPRECIACAO: 'F120', AQUISICAO_IMOBILIZADO: 'F130', RETENCAO: 'F600', DEDUCAO: 'F700' };
const TRIBUTADAS = new Set(['01', '02', '05']);
const meses = (de, ate) => { const [a, b] = [de, ate].map((d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7))); return b - a; };

/** Base, alíquota e valor das duas contribuições: valor = base x alíquota. */
function impostos(l, basePis = l.BASE_PIS, baseCofins = l.BASE_COFINS) {
	const cst = cst2(l.CST);
	const [bcPis, bcCofins, aliqPis, aliqCofins] = [r2(basePis), r2(baseCofins), n(l.ALIQUOTA_PIS), n(l.ALIQUOTA_COFINS)];
	return { CST_PIS: cst, VL_BC_PIS: bcPis, ALIQ_PIS: aliqPis, VL_PIS: r2((bcPis * aliqPis) / 100), CST_COFINS: cst, VL_BC_COFINS: bcCofins, ALIQ_COFINS: aliqCofins, VL_COFINS: r2((bcCofins * aliqCofins) / 100) };
}

/** Base do mês no crédito sobre a aquisição: partes iguais, com o resíduo na última. null = fora do prazo. */
function parcelaDoMes(l, mes) {
	const qtd = Math.max(1, n(l.PARCELAS));
	const base = r2(n(l.VALOR) - n(l.VALOR_EXCLUIDO));
	const k = meses(l.MES_AQUISICAO || l.COMPETENCIA, mes);
	if (k < 0 || k >= qtd) return null;
	const parte = r2(base / qtd);
	return k === qtd - 1 ? r2(base - parte * (qtd - 1)) : parte;
}

function f100(l, ctx, ref, chave) {
	const cst = cst2(l.CST);
	const credito = regras.CST_CREDITO.has(cst);
	const valor = r2(l.VALOR);
	const imp = credito || TRIBUTADAS.has(cst) ? impostos(l) : impostos({ CST: cst });
	const part = l.PARTICIPANTE ? ref.participante(`${l.PARTICIPANTE_TIPO === 'CLIENTE' ? 'C' : 'F'}${l.PARTICIPANTE}`, 'F100') || '' : '';
	if (credito && !part) ctx.bloqueios.push({ reg: 'F100', chave, mensagem: 'Lançamento de crédito sem o fornecedor.' });
	if (cst === '02') ctx.resumo.aliquotaEspecifica = true;
	const cumulativa = ctx.regime === REGIME.CUMULATIVO || (ctx.regime === REGIME.AMBOS && l.CUMULATIVO === 'S');
	if (!credito && l.RECEITA_BRUTA === 'S') {
		const campo = cumulativa ? 'cumulativa' : ['01', '02', '05'].includes(cst) ? 'tributada' : 'naoTributada';
		ctx.resumo.receitaBruta[campo] = r2(ctx.resumo.receitaBruta[campo] + valor);
	}
	return {
		IND_OPER: credito ? '0' : TRIBUTADAS.has(cst) ? '1' : '2', COD_PART: part, COD_ITEM: '', DT_OPER: l.DATA_OPERACAO || ctx.dtFin, VL_OPER: valor, ...imp,
		NAT_BC_CRED: credito ? cst2(l.NATUREZA_CREDITO) || '13' : '', IND_ORIG_CRED: credito ? (l.IMPORTADO === 'S' ? '1' : '0') : '',
		COD_CTA: ctx.contas.doLancamento(credito ? 'CREDITO' : 'RECEITA', l.CONTA), COD_CCUS: '', DESC_DOC_OPER: texto(l.DESCRICAO), _natRec: texto(l.NATUREZA_RECEITA),
	};
}

const bem = (l) => ({ IDENT_BEM_IMOB: T.BENS[l.BEM] || '99', IND_ORIG_CRED: l.IMPORTADO === 'S' ? '1' : '0', IND_UTIL_BEM_IMOB: T.UTILIZACOES[l.UTILIZACAO] || '9' });
const fimBem = (l, ctx) => ({ COD_CTA: ctx.contas.doLancamento('CREDITO', l.CONTA), COD_CCUS: '', DESC_BEM_IMOB: texto(l.DESCRICAO) });

function f120(l, ctx) {
	const base = r2(n(l.VALOR) - n(l.VALOR_EXCLUIDO));
	return { NAT_BC_CRED: cst2(l.NATUREZA_CREDITO) === '11' ? '11' : '09', ...bem(l), VL_OPER_DEP: r2(l.VALOR), PARC_OPER_NAO_BC_CRED: r2(l.VALOR_EXCLUIDO), ...impostos(l, base, base), ...fimBem(l, ctx) };
}

function f130(l, ctx) {
	const base = parcelaDoMes(l, ctx.dtIni);
	if (base === null) return null;
	return {
		NAT_BC_CRED: '10', ...bem(l), MES_OPER_AQUIS: l.MES_AQUISICAO ? `${l.MES_AQUISICAO.slice(5, 7)}${l.MES_AQUISICAO.slice(0, 4)}` : '', VL_OPER_AQUIS: r2(l.VALOR), PARC_OPER_NAO_BC_CRED: r2(l.VALOR_EXCLUIDO),
		VL_BC_CRED: r2(n(l.VALOR) - n(l.VALOR_EXCLUIDO)), IND_NR_PARC: T.PARCELAS[Math.max(1, n(l.PARCELAS))] || '9', ...impostos(l, base, base), ...fimBem(l, ctx),
	};
}

const cumulativo = (l, ctx) => (ctx.regime === REGIME.CUMULATIVO || (ctx.regime === REGIME.AMBOS && l.CUMULATIVO === 'S') ? '1' : '0');
const f600 = (l, ctx) => ({
	IND_NAT_RET: T.RETENCOES[l.NATUREZA_RETENCAO] || '99', DT_RET: l.DATA_OPERACAO || ctx.dtFin, VL_BC_RET: r2(l.VALOR), VL_RET: r2(n(l.VALOR_PIS) + n(l.VALOR_COFINS)), COD_REC: texto(l.CODIGO_RECEITA),
	IND_NAT_REC: cumulativo(l, ctx), CNPJ: documento(l.CNPJ, 14), VL_RET_PIS: r2(l.VALOR_PIS), VL_RET_COFINS: r2(l.VALOR_COFINS), IND_DEC: '0',
});

/** F700: a mesma origem, natureza e CNPJ não se repete; os lançamentos são somados. */
function deducoes(lista, ctx) {
	const grupos = new Map();
	for (const l of lista) {
		const f = { REG: 'F700', IND_ORI_DED: T.DEDUCOES[l.ORIGEM_DEDUCAO] || '99', IND_NAT_DED: cumulativo(l, ctx), VL_DED_PIS: 0, VL_DED_COFINS: 0, VL_BC_OPER: 0, CNPJ: documento(l.CNPJ, 14), INF_COMP: cortar(l.DESCRICAO, 90) };
		const k = [f.IND_ORI_DED, f.IND_NAT_DED, f.CNPJ].join('|');
		if (!grupos.has(k)) grupos.set(k, f);
		const g = grupos.get(k);
		g.VL_DED_PIS = r2(g.VL_DED_PIS + n(l.VALOR_PIS));
		g.VL_DED_COFINS = r2(g.VL_DED_COFINS + n(l.VALOR_COFINS));
		g.VL_BC_OPER = r2(g.VL_BC_OPER + n(l.VALOR));
	}
	return [...grupos.values()];
}

const MONTADORES = { OUTRA_OPERACAO: f100, DEPRECIACAO: f120, AQUISICAO_IMOBILIZADO: f130, RETENCAO: f600 };

/** Bloco F. estabelecimentos = [{ empresa, ref, ... }]: marca comDocumentos nos que tiverem lançamento. */
function montar(ctx, estabelecimentos, lancamentos) {
	const saida = [];
	const conhecidos = new Set(estabelecimentos.map((e) => Number(e.empresa.FILIAL)));
	for (const l of lancamentos) if (!conhecidos.has(Number(l.FILIAL))) ctx.bloqueios.push({ reg: 'F010', chave: texto(l.DESCRICAO), mensagem: 'Lançamento de uma empresa que não é deste CNPJ.' });
	for (const e of estabelecimentos) {
		const meus = lancamentos.filter((l) => Number(l.FILIAL) === Number(e.empresa.FILIAL));
		const linhas = [];
		for (const tipo of ORDEM) {
			const lista = meus.filter((l) => l.TIPO === tipo);
			if (tipo === 'DEDUCAO') { linhas.push(...deducoes(lista, ctx)); continue; }
			for (const l of lista) {
				const credito = tipo === 'DEPRECIACAO' || tipo === 'AQUISICAO_IMOBILIZADO' || (tipo === 'OUTRA_OPERACAO' && regras.CST_CREDITO.has(cst2(l.CST)));
				if (credito && ctx.regime === REGIME.CUMULATIVO) {
					ctx.avisos.push({ reg: REG[tipo], chave: texto(l.DESCRICAO), mensagem: 'Lançamento de crédito numa empresa do lucro presumido: o regime cumulativo não tem crédito e ele não entrou.' });
					continue;
				}
				const r = MONTADORES[tipo](l, ctx, e.ref, texto(l.DESCRICAO));
				if (r) linhas.push({ REG: REG[tipo], ...r });
			}
		}
		if (!linhas.length) continue;
		e.comDocumentos = true;
		saida.push({ REG: 'F010', CNPJ: documento(e.empresa.CNPJ, 14) }, ...linhas);
	}
	return saida;
}

module.exports = { montar, parcelaDoMes, meses };
