const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar } = require('./formatar');

/*
 * SPED Fiscal: ajustes por documento (C195/C197) que dependem da regra de cada estado (etapa 4d, docs/sped_fiscal/regras_uf.md).
 * As regras ficam em principal.sped_regra_uf (scripts_banco/script_sped_regra_uf.sql), uma linha por código de ajuste, CFOP e
 * alíquota, com a carga efetiva e a vigência: mudança da legislação é linha nova, sem mexer no motor.
 *
 *   SC_TTD_478  venda pela internet ou telemarketing a consumidor de outro estado (RICMS/SC, Anexo 2, art. 21, XV). Só com a opção
 *               `ttd478` (valor inicial: parâmetro sped_ttd_478 da empresa). Crédito presumido = ICMS da nota menos a carga
 *               efetiva sobre a base. Na venda, o débito e o crédito presumido passam para a sub-apuração 2 (indicador 4); na
 *               devolução, o crédito presumido é estornado e o imposto que foi pago passa para a sub-apuração.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const pct = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

const TTD478 = 'SC_TTD_478';
const OBSERVACOES = {
	CREDITO: ['TTD478', 'Crédito Presumido - An2, Artigo 21, Inciso XV - RICMS/SC'],
	SUBAPURACAO: ['SUBAPU', 'Sub-Apuração'],
	DEVOLUCAO: ['DEVCRP', 'Estorno do Crédito Presumido por Devolução ou Desfazimento de Venda'],
};
// 1900: norma que exige a apuração em separado (guia de SC, tabela 5.3, C)
const DESCRICAO_SUBAPURACAO = { SC: { 4: 'Crédito presumido - RICMS/SC, Anexo 2, art. 23, V' } };

/** Regras do estado que valem em algum dia do período. Tabela ausente: nenhuma. */
async function ler(uf, dtIni, dtFin) {
	try {
		return await principal.query(`SELECT UF, REGRA, OPERACAO, CFOP, ALIQUOTA, CARGA_EFETIVA, CODIGO, VALOR, COMPLEMENTO,
				DATE_FORMAT(VIGENCIA_INICIO, '%Y-%m-%d') VIGENCIA_INICIO, DATE_FORMAT(VIGENCIA_FIM, '%Y-%m-%d') VIGENCIA_FIM
			FROM ${bancoEmpresa.banco('principal')}.sped_regra_uf
			WHERE UF = :uf AND VIGENCIA_INICIO <= :dtFin AND (VIGENCIA_FIM IS NULL OR VIGENCIA_FIM >= :dtIni)
			ORDER BY REGRA, OPERACAO, CFOP, ALIQUOTA, CODIGO`, { replacements: { uf, dtIni, dtFin }, type: QueryTypes.SELECT });
	} catch (e) {
		if (!/doesn't exist|não existe|ER_NO_SUCH_TABLE/i.test(String(e.message))) throw e;
		return [];
	}
}

/** CFOPs dos itens de cada nota: Map código -> Set. */
async function cfopsDasNotas(codigos) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await principal.query(`SELECT DISTINCT CHAVE_MVTO, CFOP FROM ${bancoEmpresa.banco('principal')}.mvto_produtos_espelho
		WHERE CHAVE_MVTO IN (:codigos) AND TIPO <> 'ORIGEM'`, { replacements: { codigos }, type: QueryTypes.SELECT });
	for (const l of linhas) {
		if (!mapa.has(Number(l.CHAVE_MVTO))) mapa.set(Number(l.CHAVE_MVTO), new Set());
		mapa.get(Number(l.CHAVE_MVTO)).add(texto(l.CFOP).replace(/\D/g, ''));
	}
	return mapa;
}

/** ICMS, base e crédito presumido de cada parte; os centavos do arredondamento ficam na última, para fechar com o C190. */
function ratear(partes, base, icms, carga) {
	const total = { base: r2(base), icms: r2(icms) };
	total.credito = Math.max(0, r2(total.icms - r2((total.base * carga) / 100)));
	const falta = { ...total };
	return partes.map((p, i) => {
		const ultima = i === partes.length - 1;
		const x = ultima ? { ...falta } : { base: r2(p.bc), icms: r2(p.icms) };
		if (!ultima) x.credito = Math.min(falta.credito, Math.max(0, r2(x.icms - r2((x.base * carga) / 100))));
		for (const k of ['base', 'icms', 'credito']) falta[k] = r2(falta[k] - x[k]);
		return { ...x, item: p.item };
	});
}

/** O TTD 478 vale para o arquivo? */
function ttd478Ativo(ctx, dados) {
	return !!(ctx.opcoes || {}).ttd478 && texto((dados.empresa || {}).ESTADO).toUpperCase() === 'SC';
}

/**
 * C195/C197 da nota pelas regras do estado. calculados e analiticos = os do C170 e do C190; codItem(item) = código do item
 * no 0200. Uma linha por alíquota; quando a nota tem item fora da regra, uma por item, como pede a tabela 5.3 de SC.
 * Devolve { registros, itens (Set dos itens tratados), devolucao }.
 */
function ajustesDaNota({ nota, calculados, analiticos, uf, codSit, codVer }, ctx, dados, ref, codItem, avisos) {
	const nada = { registros: [], itens: new Set(), devolucao: false };
	if (!ttd478Ativo(ctx, dados) || nota.MODELO !== '55' || !uf || ['SC', 'EX'].includes(uf)) return nada;
	const operacao = nota.ENT_SAI === 'S' ? 'VENDA' : 'DEVOLUCAO';
	if (nota.ORIGEM !== 'P') return nada;
	const data = nota.DATA_SAIDA_ENTRADA instanceof Date ? nota.DATA_SAIDA_ENTRADA.toISOString().slice(0, 10) : texto(nota.DATA_SAIDA_ENTRADA).slice(0, 10);
	const doTtd = (dados.regrasUf || []).filter((r) => r.REGRA === TTD478);
	const regras = doTtd.filter((r) => r.OPERACAO === operacao && r.VIGENCIA_INICIO <= data && (!r.VIGENCIA_FIM || r.VIGENCIA_FIM >= data));
	const cfops = new Set(regras.map((r) => texto(r.CFOP)));
	const grupos = new Map();
	for (const g of analiticos.filter((x) => cfops.has(x.cfop) && r2(x.icms) > 0)) {
		const chave = `${g.cfop}|${r2(g.aliq).toFixed(2)}`;
		if (!grupos.has(chave)) grupos.set(chave, { cfop: g.cfop, aliq: r2(g.aliq), bc: 0, icms: 0 });
		grupos.get(chave).bc += r2(g.bc);
		grupos.get(chave).icms += r2(g.icms);
	}
	if (!grupos.size) return nada;
	const ident = `nota ${nota.NUMERO_NF}`;
	if (codSit !== '00') {
		avisos.push({ reg: 'C197', chave: ident, mensagem: 'nota do TTD 478 extemporânea ou complementar: o crédito presumido não foi calculado, lance nos ajustes da apuração' });
		return nada;
	}
	if (operacao === 'DEVOLUCAO') {
		const referidas = nota.referenciadas || [];
		if (!referidas.length) avisos.push({ reg: 'C197', chave: ident, mensagem: 'devolução sem a nota de venda referenciada: o crédito presumido do TTD 478 foi estornado, confira se a venda teve o crédito' });
		else if (!referidas.some((r) => r.CFOPS && doTtd.some((x) => x.OPERACAO === 'VENDA' && r.CFOPS.has(texto(x.CFOP))))) {
			avisos.push({ reg: 'C197', chave: ident, mensagem: 'devolução de venda que não é do TTD 478 (sem CFOP 6.108): o crédito presumido não foi estornado' });
			return nada;
		}
	}
	const porItem = calculados.some((v) => !cfops.has(v.cfop));
	const linhas = { CREDITO: [], SUBAPURACAO: [], DEVOLUCAO: [] };
	const itens = new Set();
	for (const g of grupos.values()) {
		const daAliquota = regras.filter((r) => texto(r.CFOP) === g.cfop && r2(r.ALIQUOTA) === g.aliq);
		if (!daAliquota.length) {
			avisos.push({ reg: 'C197', chave: ident, mensagem: `alíquota de ${pct(g.aliq)}% sem regra do TTD 478: o crédito presumido não foi calculado` });
			continue;
		}
		const doGrupo = calculados.filter((v) => v.cfop === g.cfop && r2(v.aliq) === g.aliq && r2(v.icms) > 0);
		for (const v of doGrupo) itens.add(v.item);
		for (const p of ratear(porItem ? doGrupo : [{}], g.bc, g.icms, n(daAliquota[0].CARGA_EFETIVA))) {
			for (const r of daAliquota) {
				const valor = { CREDITO_PRESUMIDO: p.credito, ICMS_NOTA: p.icms, ICMS_EFETIVO: r2(p.icms - p.credito) }[r.VALOR];
				if (!valor) continue;
				const aj = { REG: 'C197', COD_AJ: texto(r.CODIGO), DESCR_COMPL_AJ: texto(r.COMPLEMENTO), COD_ITEM: p.item ? codItem(p.item) : '',
					VL_BC_ICMS: p.base, ALIQ_ICMS: g.aliq, VL_ICMS: valor, VL_OUTROS: 0 };
				if (codVer >= '021') aj.IND_BENEFICIO = (dados.beneficios || new Map()).get(aj.COD_AJ) || '0';
				linhas[operacao === 'DEVOLUCAO' ? 'DEVOLUCAO' : aj.COD_AJ[3] === '0' ? 'CREDITO' : 'SUBAPURACAO'].push(aj);
			}
		}
	}
	const registros = [];
	for (const [k, ajustes] of Object.entries(linhas)) {
		if (!ajustes.length) continue;
		const [codigo, descricao] = OBSERVACOES[k];
		ref.observacao(codigo, descricao);
		registros.push({ REG: 'C195', COD_OBS: codigo, TXT_COMPL: k === 'CREDITO' ? 'TTD 478' : '' }, ...ajustes);
	}
	return { registros, itens, devolucao: operacao === 'DEVOLUCAO' && registros.length > 0 };
}

/** Avisos do arquivo inteiro: o estorno do crédito das entradas é obrigatório e o sistema não calcula. */
function conferir(ctx, dados, registrosC) {
	if (!ttd478Ativo(ctx, dados)) return [];
	if (!(dados.regrasUf || []).some((r) => r.REGRA === TTD478)) return [{ reg: 'C197', chave: '', mensagem: 'TTD 478 marcado e sem regras de Santa Catarina no banco para o período: aplique o scripts_banco/script_sped_regra_uf.sql' }];
	const credito = registrosC.filter((r) => r.REG === 'C197' && r.COD_AJ === 'SC10000066').reduce((s, r) => s + n(r.VL_ICMS), 0);
	const estornado = registrosC.some((r) => r.REG === 'C197' && r.COD_AJ === 'SC50000005')
		|| ((ctx.opcoes || {}).ajustesApuracao || []).some((a) => texto(a.codigo).toUpperCase() === 'SC010029' && n(a.valor) > 0);
	if (!(r2(credito) > 0) || estornado) return [];
	return [{ reg: 'E111', chave: '', mensagem: `há R$ ${r2(credito).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} de crédito presumido do TTD 478 e nenhum estorno do crédito das entradas: informe o SC010029 (proporcional) em "Ajustes da apuração do ICMS"` }];
}

module.exports = { ler, cfopsDasNotas, ajustesDaNota, conferir, ttd478Ativo, DESCRICAO_SUBAPURACAO, TTD478 };
