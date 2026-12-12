const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const balancete = require('./balancete');
const base = require('./previsto_realizado');

const { ErroLote } = base;

/*
 * Contábil > Previsão e realização trimestral (SAX desktop: CONTABIL/u_TrimestralPrevistoRealizadoContabil.pas, a
 * planilha do botão Excel): só leitura. Levantamento e decisões em docs/contabil/previsto_realizado/02_trimestral.md.
 *
 * Até 3 meses do mesmo exercício a partir do mês inicial (novembro mostra 2, dezembro 1, como o desktop) e o acumulado
 * do ano (janeiro até o último mês mostrado). Mesmas regras da previsão e realização (previsto_realizado.js): contas de
 * resultado ligadas ao cenário pelo código reduzido, sintéticas somando as analíticas, realizado calculado na hora sem
 * os lançamentos de apuração e encerramento (A/E), valores pela natureza e diferença positiva = favorável. Nada é
 * gravado (o desktop gravava previsao_realizado_diferenca e regravava contabil_saldos — e o acumulado dele somava só
 * os meses que o usuário já tinha apurado).
 */

const CONTAS = {
	todas: 'Todas as contas',
	totalizadoras: 'Totalizadoras (sintéticas)',
	operacionais: 'Operacionais (analíticas)',
};
const MESES_POR_VEZ = 3;

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const sn = (v, padrao = 'N') => (['S', 'N'].includes(String(v || '').toUpperCase()) ? String(v).toUpperCase() : padrao);

/** Meses mostrados: do inicial até 3, sem passar de dezembro. */
function mesesDoPeriodo(mesInicial) {
	const meses = [];
	for (let m = mesInicial; m <= 12 && meses.length < MESES_POR_VEZ; m += 1) meses.push(m);
	return meses;
}

/** Lê e confere os filtros; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	const problemas = [];
	const filial = inteiro(q.filial) > 0 ? inteiro(q.filial) : 0;
	let empresa = null;
	if (!filial) problemas.push('Escolha a empresa.');
	else {
		empresa = await balancete.empresaDoFiltro(filial);
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	const exercicio = inteiro(q.exercicio);
	if (!(exercicio > 1900 && exercicio < 2100)) problemas.push('Informe o exercício (ano com 4 dígitos).');
	const mesInicial = inteiro(q.mes_inicial);
	if (!(mesInicial >= 1 && mesInicial <= 12)) problemas.push('Informe o mês inicial (1 a 12).');
	const empresaOk = empresa && !problemas.some((p) => p.includes('empresa'));

	let cenario = null;
	const codigoCenario = inteiro(q.cenario);
	if (!(codigoCenario > 0)) problemas.push('Escolha o cenário.');
	else if (empresaOk) {
		const r = await base.cenarioDaEmpresa(codigoCenario, filial);
		if (r.erro) problemas.push(r.erro);
		else cenario = r.cenario;
	}
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return {
		filial, empresa, exercicio, mesInicial, cenario,
		meses: mesesDoPeriodo(mesInicial),
		contas: CONTAS[q.contas] ? q.contas : 'todas',
		zeradas: sn(q.zeradas),
		todos: sn(q.todos),
	};
}

/** Previsão do cenário de janeiro até o mês: Map(mês → Map(conta → centavos)); conta repetida: vale a de menor ID. */
async function previsaoAte(cenario, ate) {
	const colunas = base.COLUNAS_MES.slice(0, ate).map((m, i) => `VALOR_${m} m${i + 1}`).join(', ');
	const linhas = await consultar(`SELECT ID_CONTA conta, ${colunas} FROM cenario_previsao WHERE CENARIO = :cenario ORDER BY ID`, { cenario });
	const meses = new Map();
	for (let m = 1; m <= ate; m += 1) meses.set(m, new Map());
	const vistas = new Set();
	for (const l of linhas) {
		const conta = Number(l.conta);
		if (!conta || vistas.has(conta)) continue;
		vistas.add(conta);
		for (let m = 1; m <= ate; m += 1) meses.get(m).set(conta, centavos(l[`m${m}`]));
	}
	return meses;
}

/** Movimento de janeiro até o mês, sem apuração e encerramento: Map(mês → Map(conta → { d, c })) em centavos. */
async function realizadoAte(filial, exercicio, ate) {
	const parte = (coluna, debito, credito) => `SELECT lo.COMPETENCIA mes, ${coluna} conta, ${debito} debito, ${credito} credito
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.ID_MVTO <> 0 AND lo.FILIAL = :filial AND lo.EXERCICIO = :exercicio AND lo.COMPETENCIA BETWEEN 1 AND :ate
		AND COALESCE(m.TIPO_LANCAMENTO, 'D') NOT IN ('A', 'E') AND ${coluna} > 0`;
	const linhas = await consultar(`SELECT x.mes, x.conta, SUM(x.debito) debitos, SUM(x.credito) creditos FROM (
		${parte('m.LIG_ID_DEBITO', 'm.VALOR', '0')}
		UNION ALL
		${parte('m.LIG_ID_CREDITO', '0', 'm.VALOR')}
	) x GROUP BY x.mes, x.conta`, { filial, exercicio, ate });
	const meses = new Map();
	for (let m = 1; m <= ate; m += 1) meses.set(m, new Map());
	for (const l of linhas) {
		const mapa = meses.get(Number(l.mes));
		if (mapa) mapa.set(Number(l.conta), { d: centavos(l.debitos), c: centavos(l.creditos) });
	}
	return meses;
}

/** Soma Map(conta → centavos) de vários meses. */
function somar(mapas) {
	const total = new Map();
	for (const mapa of mapas) for (const [conta, v] of mapa) total.set(conta, (total.get(conta) || 0) + v);
	return total;
}

const comparativo = (rd, p, r) => {
	const d = base.diferenca(rd, p, r);
	return { previsto: reais(p), realizado: reais(r), diferenca: reais(d), favoravel: d > 0 ? true : d < 0 ? false : null };
};

/**
 * Monta as linhas e os totais a partir dos dados lidos (sem banco).
 *   plano: contas do plano contábil; financeiro: Map do plano financeiro; previsao: Map(mês → Map(conta → centavos));
 *   movimento: Map(mês → Map(conta → { d, c })); f: filtros (meses, contas, zeradas, todos).
 */
function montar({ plano, financeiro, previsao, movimento, f }) {
	const contas = base.contasDeResultado(plano, financeiro);
	const todos = f.todos === 'S';
	const ultimo = f.meses[f.meses.length - 1];
	const prev = new Map();
	const real = new Map();
	for (let m = 1; m <= ultimo; m += 1) {
		prev.set(m, base.previstos(contas, financeiro, previsao.get(m) || new Map(), todos));
		real.set(m, base.realizados(contas, movimento.get(m) || new Map()));
	}
	const anoMeses = [...Array(ultimo).keys()].map((i) => i + 1);
	const prevAno = somar(anoMeses.map((m) => prev.get(m)));
	const realAno = somar(anoMeses.map((m) => real.get(m)));

	const linhas = [];
	for (const c of [...contas].sort(balancete.comparar)) {
		const sintetica = c.ana_sin === 'S';
		if (f.contas === 'totalizadoras' && !sintetica) continue;
		if (f.contas === 'operacionais' && sintetica) continue;
		const meses = f.meses.map((m) => comparativo(c.rd, prev.get(m).get(c.codigo) || 0, real.get(m).get(c.codigo) || 0));
		const pa = prevAno.get(c.codigo) || 0;
		const ra = realAno.get(c.codigo) || 0;
		const comValor = pa !== 0 || ra !== 0 || meses.some((x) => x.previsto !== 0 || x.realizado !== 0);
		if (!c.ativa && !comValor) continue;
		if (f.zeradas !== 'S' && !comValor) continue;
		linhas.push({
			conta: c.codigo,
			cod_contabil: c.cod_contabil,
			nome: c.nome,
			sintetica,
			nivel: balancete.profundidade(c.cod_contabil),
			receita_despesa: c.rd,
			ativa: c.ativa,
			sem_previsao: !sintetica && pa === 0 && ra !== 0,
			meses,
			ano: { ...comparativo(c.rd, pa, ra), percentual: base.percentual(pa, ra) },
		});
	}

	// Totais das analíticas: receitas, despesas e resultado (receitas − despesas), em cada mês e no ano
	const analiticas = contas.filter((c) => c.ana_sin !== 'S');
	const soma = (rd, mapa) => analiticas.filter((c) => c.rd === rd).reduce((t, c) => t + (mapa.get(c.codigo) || 0), 0);
	const total = (p, r) => {
		const pr = soma('R', p);
		const rr = soma('R', r);
		const pd = soma('D', p);
		const rd = soma('D', r);
		const res = { previsto: pr - pd, realizado: rr - rd };
		return {
			receitas: { previsto: reais(pr), realizado: reais(rr), diferenca: reais(rr - pr) },
			despesas: { previsto: reais(pd), realizado: reais(rd), diferenca: reais(pd - rd) },
			resultado: { previsto: reais(res.previsto), realizado: reais(res.realizado), diferenca: reais(res.realizado - res.previsto), percentual: base.percentual(res.previsto, res.realizado) },
		};
	};
	return {
		linhas,
		totais: { meses: f.meses.map((m) => total(prev.get(m), real.get(m))), ano: total(prevAno, realAno) },
		contas_sem_previsao: analiticas.filter((c) => !(prevAno.get(c.codigo) || 0) && (realAno.get(c.codigo) || 0) !== 0).length,
	};
}

/**
 * GET /contabil_previsto_realizado/trimestral — o relatório com os filtros (filial, exercicio, mes_inicial, cenario,
 * contas, zeradas, todos).
 */
async function consultarTrimestre(req, q) {
	const f = await lerFiltros(req, q);
	const ultimo = f.meses[f.meses.length - 1];
	const [plano, financeiro, previsao, movimento, situacoes] = await Promise.all([
		balancete.planoDoBalancete({ todas: true }),
		base.planoFinanceiro(),
		previsaoAte(f.cenario.codigo, ultimo),
		realizadoAte(f.filial, f.exercicio, ultimo),
		balancete.situacoesDoExercicio(f.filial, f.exercicio),
	]);
	const { linhas, totais, contas_sem_previsao } = montar({ plano, financeiro, previsao, movimento, f });
	const meses = f.meses.map((m) => {
		const situacao = situacoes.get(m) || null;
		return {
			mes: m,
			nome: base.NOMES_MESES[m - 1],
			rotulo: base.competenciaTexto(f.exercicio, m),
			situacao,
			situacao_texto: balancete.textoSituacao(situacao),
			provisorio: situacao !== 'E',
		};
	});
	const nomeUltimo = base.NOMES_MESES[ultimo - 1].toLowerCase();
	return {
		empresa: f.empresa,
		exercicio: f.exercicio,
		mes_inicial: f.mesInicial,
		meses,
		periodo_texto: meses.length > 1
			? `${meses[0].nome} a ${nomeUltimo} de ${f.exercicio}`
			: `${meses[0].nome} de ${f.exercicio}`,
		acumulado_texto: ultimo > 1 ? `Janeiro a ${nomeUltimo} de ${f.exercicio}` : `Janeiro de ${f.exercicio}`,
		provisorio: meses.some((m) => m.provisorio),
		cenario: f.cenario,
		cenario_texto: `${f.cenario.codigo} - ${f.cenario.nome}`,
		filtros: { contas: f.contas, contas_texto: CONTAS[f.contas], zeradas: f.zeradas, todos: f.todos },
		total: linhas.length,
		totais,
		contas_sem_previsao,
		data: linhas,
	};
}

/** GET /contabil_previsto_realizado/trimestral/opcoes — empresas, empresa inicial e o trimestre da competência inicial. */
async function opcoes(req) {
	const o = await base.opcoes(req);
	const [ano, mes] = String(o.competencia_inicial || o.hoje || '').slice(0, 7).split('-').map(Number);
	const inicio = mes >= 1 && mes <= 12 ? Math.floor((mes - 1) / 3) * 3 + 1 : 1;
	return {
		empresas: o.empresas,
		filial_inicial: o.filial_inicial,
		exercicio_inicial: ano || Number(String(o.hoje).slice(0, 4)),
		mes_inicial: inicio,
		hoje: o.hoje,
		contas: Object.entries(CONTAS).map(([valor, texto]) => ({ valor, texto })),
	};
}

module.exports = { CONTAS, mesesDoPeriodo, lerFiltros, montar, realizadoAte, consultar: consultarTrimestre, opcoes, ErroLote };
