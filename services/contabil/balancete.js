const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const lotes = require('./lote');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil > Balancete (SAX desktop: CONTABIL/forms_relatorio/u_relBalanceteContabil.pas e o relatório
 * relatorioBalanceteContabil.fr3): só leitura. Levantamento e decisões em docs/contabil/balancete/01_levantamento.md.
 *
 * Mensal: cada conta do plano com saldo anterior, débitos e créditos da competência e saldo atual (valor e D/C).
 * Anual: o saldo de cada conta no fim de cada mês do exercício e o total (saldo do último mês).
 *
 * Regras (o desktop com as correções aprovadas em 11/12/2026):
 *   - uma empresa por vez, só as liberadas ao usuário;
 *   - o desktop apagava e regravava contabil_saldos ao visualizar um mês em aberto e criava a competência que não
 *     existia; aqui nada é gravado: o saldo anterior é o saldo gravado na última competência ENCERRADA da empresa
 *     antes do período mais os lançamentos depois dela até antes do período (a mesma regra do Relatório razão);
 *   - contas de resultado (tipo R) partem do zero, como no relatório do desktop; com "acumular resultado" (o "Ignorar
 *     lançamentos da apuração" do desktop) levam o saldo como as demais;
 *   - todos os lotes da competência entram (abertos e encerrados);
 *   - só as contas marcadas para o balancete no plano contábil (REL_BALANCETE = 'T'), com nome; conta inativa só
 *     aparece se tiver valor;
 *   - sintética = soma das analíticas cujo código contábil começa com o dela, seguido de separador ("1.1" soma
 *     "1.1.01", não "1.10.01");
 *   - anual: o desktop zerava o saldo anterior e só mostrava os meses encerrados; aqui cada mês é o saldo acumulado
 *     até o fim do mês (meses em aberto calculados e marcados) e o total é o saldo do último mês;
 *   - o saldo é tratado com o crédito positivo (crédito soma, débito subtrai); zero mostra a natureza da conta.
 */

const MODOS = { mensal: 'Mensal', anual: 'Anual' };
const NIVEIS = { analitico: 'Analítico (todas as contas)', sintetico: 'Sintético (só as contas sintéticas)' };
const TIPOS_CONTA = {
	todas: { texto: 'Todas', tipos: null },
	A: { texto: 'Ativo', tipos: ['A'] },
	P: { texto: 'Passivo', tipos: ['P'] },
	L: { texto: 'Patrimônio líquido', tipos: ['L'] },
	patrimoniais: { texto: 'Patrimoniais (ativo, passivo e patrimônio líquido)', tipos: ['A', 'P', 'L'] },
	R: { texto: 'Resultado', tipos: ['R'] },
	C: { texto: 'Compensação', tipos: ['C'] },
};
const MESES = competenciaFiltros.MESES;
const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, ...(transaction ? { transaction } : {}) });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const mesAno = (aaaamm) => `${String(aaaamm % 100).padStart(2, '0')}/${Math.floor(aaaamm / 100)}`;
const sn = (v, padrao = 'N') => (['S', 'N'].includes(String(v || '').toUpperCase()) ? String(v).toUpperCase() : padrao);
const { ErroLote } = lotes;

/** Saldo com o crédito positivo → { valor, dc }; zero fica com a natureza da conta. */
function comNatureza(saldoCentavos, natureza) {
	if (saldoCentavos > 0) return { valor: reais(saldoCentavos), dc: 'C' };
	if (saldoCentavos < 0) return { valor: reais(-saldoCentavos), dc: 'D' };
	return { valor: 0, dc: natureza === 'C' ? 'C' : 'D' };
}

/** Natureza da conta: a do plano; sem ela, passivo e patrimônio líquido credores, as demais devedoras. */
function natureza(c) {
	if (c.natureza === 'C' || c.natureza === 'D') return c.natureza;
	return ['P', 'L'].includes(c.tipo) ? 'C' : 'D';
}

/** Nível da conta pelo código contábil (quantidade de separadores), para o recuo na tela e no relatório. */
function profundidade(codigo) {
	return (String(codigo || '').match(/[^0-9A-Za-z]+/g) || []).length;
}

/** A conta `filha` fica abaixo da sintética `mae`: o código começa com o dela, seguido de um separador. */
function abaixoDe(filha, mae) {
	if (!mae || filha.length <= mae.length || !filha.startsWith(mae)) return false;
	return /[^0-9A-Za-z]/.test(filha.charAt(mae.length)) || /[^0-9A-Za-z]$/.test(mae);
}

async function empresaDoFiltro(filial) {
	const [e] = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome FROM empresas e WHERE e.FILIAL = :filial`, { filial });
	return e ? { filial: Number(e.filial), nome: e.nome ? String(e.nome).trim() : '' } : null;
}

/** Lê e confere os filtros; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	const problemas = [];
	const filial = inteiro(q.filial) > 0 ? inteiro(q.filial) : 0;
	let empresa = null;
	if (!filial) problemas.push('Escolha a empresa.');
	else {
		empresa = await empresaDoFiltro(filial);
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	const modo = MODOS[q.modo] ? q.modo : 'mensal';
	const exercicio = inteiro(q.exercicio);
	if (!(exercicio > 1900 && exercicio < 2100)) problemas.push('Informe o exercício (ano com 4 dígitos).');
	const mes = inteiro(q.mes);
	if (modo === 'mensal' && !(mes >= 1 && mes <= 12)) problemas.push('Informe o mês da competência (1 a 12).');
	if (q.tipo_conta !== undefined && q.tipo_conta !== '' && !TIPOS_CONTA[q.tipo_conta]) problemas.push('Tipo de conta inválido.');
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return {
		filial, empresa, modo, exercicio, mes: modo === 'mensal' ? mes : 0,
		nivel: NIVEIS[q.nivel] ? q.nivel : 'analitico',
		tipoConta: TIPOS_CONTA[q.tipo_conta] ? q.tipo_conta : 'todas',
		zeradas: sn(q.zeradas),
		resultado: sn(q.resultado),
	};
}

/** Tipo de competência da estrutura contábil da empresa (sem ela, a geral de FILIAL 0; sem nenhuma, mensal). */
async function tipoCompetencia(filial) {
	const [e] = await consultar('SELECT TIPO_COMPETENCIA tipo FROM contabil_estrutura WHERE FILIAL IN (:filial, 0) ORDER BY (FILIAL = :filial) DESC, ID LIMIT 1', { filial });
	return e && e.tipo === 'A' ? 'A' : 'M';
}

/** Situação das competências do exercício: Map(mes → 'A' | 'E'); mês sem competência não aparece. */
async function situacoesDoExercicio(filial, exercicio) {
	const linhas = await consultar('SELECT COMPETENCIA mes, STATUS status FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio', { filial, exercicio });
	return new Map(linhas.map((l) => [Number(l.mes), l.status === 'E' ? 'E' : 'A']));
}

/**
 * Contas do plano contábil com nome: só as marcadas para o balancete ou, com `todas` (o resumo do balancete), todas.
 */
async function planoDoBalancete({ todas = false } = {}) {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, TRIM(NOME) nome, ANA_SIN ana_sin, TIPO_CONTA tipo,
		DEB_CRE natureza, ATIVA ativa FROM plano_contabil
		WHERE CODIGO > 0 ${todas ? '' : "AND REL_BALANCETE = 'T'"} AND NOME IS NOT NULL AND TRIM(NOME) <> ''`, {});
	const vistos = new Set();
	const plano = [];
	for (const l of linhas) {
		const codigo = Number(l.codigo);
		if (vistos.has(codigo)) continue;
		vistos.add(codigo);
		plano.push({
			codigo, cod_contabil: l.cod_contabil || '', nome: l.nome || '', ana_sin: l.ana_sin === 'S' ? 'S' : 'A',
			tipo: l.tipo || '', natureza: natureza(l), ativa: l.ativa !== 'N',
		});
	}
	return plano;
}

const DE_LANCAMENTOS = 'FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE WHERE m.ID_MVTO <> 0 AND lo.FILIAL = :filial';

/** Débitos e créditos por conta e mês do exercício (meses de mesInicial a mesFinal), em todos os lotes. */
async function movimentoDosMeses(filial, exercicio, mesInicial, mesFinal) {
	const parte = (coluna, debito, credito) => `SELECT ${coluna} conta, lo.COMPETENCIA mes, ${debito} debito, ${credito} credito
		${DE_LANCAMENTOS} AND lo.EXERCICIO = :exercicio AND lo.COMPETENCIA BETWEEN :mi AND :mf AND ${coluna} > 0`;
	return consultar(`SELECT x.conta, x.mes, SUM(x.debito) debitos, SUM(x.credito) creditos FROM (
		${parte('m.LIG_ID_DEBITO', 'm.VALOR', '0')}
		UNION ALL
		${parte('m.LIG_ID_CREDITO', '0', 'm.VALOR')}
	) x GROUP BY x.conta, x.mes`, { filial, exercicio, mi: mesInicial, mf: mesFinal });
}

/**
 * Saldo anterior ao período (aaaamm) por conta, em centavos com o crédito positivo: saldo gravado na última competência
 * encerrada da empresa antes do período + lançamentos depois dela até antes do período. Devolve { saldos: Map(conta →
 * centavos), base } com a base em aaaamm (0 sem competência encerrada). As contas de resultado são zeradas em montar(),
 * a não ser com "acumular resultado".
 */
async function saldosAnteriores(filial, periodo, transaction) {
	const [b] = await consultar(`SELECT MAX(EXERCICIO * 100 + COMPETENCIA) base FROM contabil_competencia
		WHERE STATUS = 'E' AND FILIAL = :filial AND (EXERCICIO * 100 + COMPETENCIA) < :periodo`, { filial, periodo }, transaction);
	const base = Number(b && b.base) || 0;
	const saldos = new Map();
	if (base > 0) {
		const gravados = await consultar(`SELECT LIG_ID_CONTA conta, IF(DEBCRE = 'C', SALDO, -SALDO) saldo FROM contabil_saldos
			WHERE FILIAL = :filial AND EXERCICIO = :ano AND COMPETENCIA = :mes`, { filial, ano: Math.floor(base / 100), mes: base % 100 }, transaction);
		for (const g of gravados) saldos.set(Number(g.conta), centavos(g.saldo));
	}
	const comp = '(lo.EXERCICIO * 100 + lo.COMPETENCIA)';
	const parte = (coluna, sinal) => `SELECT ${coluna} conta, ${sinal}m.VALOR valor ${DE_LANCAMENTOS}
		AND ${comp} > :base AND ${comp} < :periodo AND ${coluna} > 0`;
	const movimento = await consultar(`SELECT x.conta, SUM(x.valor) saldo FROM (
		${parte('m.LIG_ID_DEBITO', '-')}
		UNION ALL
		${parte('m.LIG_ID_CREDITO', '')}
	) x GROUP BY x.conta`, { filial, base, periodo }, transaction);
	for (const m of movimento) {
		const conta = Number(m.conta);
		saldos.set(conta, (saldos.get(conta) || 0) + centavos(m.saldo));
	}
	return { saldos, base };
}

// Ordem do desktop (ORDER BY COD_CONTABIL): código contábil comparado como texto
function comparar(a, b) {
	const x = a.cod_contabil.toUpperCase();
	const y = b.cod_contabil.toUpperCase();
	if (x !== y) return x < y ? -1 : 1;
	return a.codigo - b.codigo;
}

/**
 * Monta o balancete a partir dos dados lidos (sem banco):
 *   plano: contas do balancete; anteriores: Map(conta → centavos); movimento: linhas { conta, mes, debitos, creditos };
 *   meses: os meses do período (mensal: [mes]; anual: 1..último); f: filtros lidos.
 * Devolve { linhas, totais }.
 */
function montar({ plano, anteriores, movimento, meses, f }) {
	const acumularResultado = f.resultado === 'S';
	const porConta = new Map(); // conta analítica → { anterior, meses: Map(mes → { d, c }) }
	const analiticas = plano.filter((c) => c.ana_sin !== 'S');
	for (const c of analiticas) {
		const anterior = anteriores.get(c.codigo) || 0;
		porConta.set(c.codigo, { anterior: c.tipo === 'R' && !acumularResultado ? 0 : anterior, meses: new Map() });
	}
	// Movimento de contas fora do balancete (sintéticas, desmarcadas, sem nome ou fora do plano) só entra no aviso
	let foraDebitos = 0;
	let foraCreditos = 0;
	const contasFora = new Set();
	for (const m of movimento) {
		const conta = Number(m.conta);
		const d = centavos(m.debitos);
		const c = centavos(m.creditos);
		if (!porConta.has(conta)) {
			foraDebitos += d;
			foraCreditos += c;
			if (d || c) contasFora.add(conta);
			continue;
		}
		const v = porConta.get(conta).meses;
		const mes = Number(m.mes);
		const atual = v.get(mes) || { d: 0, c: 0 };
		v.set(mes, { d: atual.d + d, c: atual.c + c });
	}

	// Valores de cada analítica: anterior, débitos e créditos do período e o saldo no fim de cada mês
	const calcular = (codigo) => {
		const v = porConta.get(codigo);
		let saldo = v.anterior;
		let debitos = 0;
		let creditos = 0;
		const fimDoMes = [];
		for (const mes of meses) {
			const mv = v.meses.get(mes) || { d: 0, c: 0 };
			debitos += mv.d;
			creditos += mv.c;
			saldo += mv.c - mv.d;
			fimDoMes.push(saldo);
		}
		return { anterior: v.anterior, debitos, creditos, atual: saldo, fimDoMes, movimentou: debitos !== 0 || creditos !== 0 };
	};
	const valores = new Map(analiticas.map((c) => [c.codigo, calcular(c.codigo)]));
	const somar = (lista) => lista.reduce((t, v) => ({
		anterior: t.anterior + v.anterior,
		debitos: t.debitos + v.debitos,
		creditos: t.creditos + v.creditos,
		atual: t.atual + v.atual,
		fimDoMes: t.fimDoMes.map((s, i) => s + v.fimDoMes[i]),
		movimentou: t.movimentou || v.movimentou,
	}), { anterior: 0, debitos: 0, creditos: 0, atual: 0, fimDoMes: meses.map(() => 0), movimentou: false });
	for (const s of plano.filter((c) => c.ana_sin === 'S')) {
		valores.set(s.codigo, somar(analiticas.filter((a) => abaixoDe(a.cod_contabil, s.cod_contabil)).map((a) => valores.get(a.codigo))));
	}

	const tipos = TIPOS_CONTA[f.tipoConta].tipos;
	const noTipo = (c) => !tipos || tipos.includes(c.tipo);
	const temValor = (v) => v.anterior !== 0 || v.debitos !== 0 || v.creditos !== 0 || v.atual !== 0 || v.fimDoMes.some((s) => s !== 0);
	const linhas = [];
	for (const c of [...plano].sort(comparar)) {
		if (!noTipo(c)) continue;
		if (f.nivel === 'sintetico' && c.ana_sin !== 'S') continue;
		const v = valores.get(c.codigo);
		const comValor = temValor(v);
		if (!c.ativa && !comValor) continue;
		if (f.zeradas !== 'S' && !comValor) continue;
		const anterior = comNatureza(v.anterior, c.natureza);
		const atual = comNatureza(v.atual, c.natureza);
		linhas.push({
			conta: c.codigo,
			cod_contabil: c.cod_contabil,
			nome: c.nome,
			sintetica: c.ana_sin === 'S',
			nivel: profundidade(c.cod_contabil),
			tipo: c.tipo,
			natureza: c.natureza,
			ativa: c.ativa,
			movimentou: v.movimentou,
			saldo_anterior: anterior.valor,
			saldo_anterior_dc: anterior.dc,
			saldo_anterior_sinal: reais(v.anterior),
			debitos: reais(v.debitos),
			creditos: reais(v.creditos),
			saldo_atual: atual.valor,
			saldo_atual_dc: atual.dc,
			saldo_atual_sinal: reais(v.atual),
			meses: v.fimDoMes.map(reais),
		});
	}

	// Totais das analíticas do tipo escolhido (com todas as contas, débitos e créditos precisam fechar)
	const doTipo = analiticas.filter(noTipo).map((c) => valores.get(c.codigo));
	const debitos = doTipo.reduce((t, v) => t + v.debitos, 0);
	const creditos = doTipo.reduce((t, v) => t + v.creditos, 0);
	return {
		linhas,
		totais: {
			debitos: reais(debitos),
			creditos: reais(creditos),
			diferenca: reais(creditos - debitos),
			confere: f.tipoConta === 'todas' ? debitos === creditos : null,
			fora: f.tipoConta === 'todas' && contasFora.size
				? { contas: [...contasFora].sort((a, b) => a - b), debitos: reais(foraDebitos), creditos: reais(foraCreditos) }
				: null,
		},
	};
}

/** Último mês do exercício que entra no anual: o mês atual no ano corrente, nenhum no futuro, dezembro nos anteriores. */
function ultimoMesDoAnual(exercicio, dia = hoje()) {
	const ano = Number(dia.slice(0, 4));
	if (exercicio < ano) return 12;
	if (exercicio > ano) return 0;
	return Number(dia.slice(5, 7));
}

function textoSituacao(s) {
	if (s === 'E') return 'Encerrada';
	if (s === 'A') return 'Em aberto';
	return 'Não cadastrada';
}

function textoBase(base) {
	if (!base) return 'Saldo anterior: todos os lançamentos antes do período (não há competência encerrada antes dele).';
	return `Saldo anterior: saldo gravado no encerramento de ${mesAno(base)} + lançamentos depois dele até o início do período.`;
}

/**
 * GET /contabil_balancete — o balancete com os filtros (filial, modo, exercicio, mes, nivel, tipo_conta, zeradas,
 * resultado): cabeçalho, contas e totais.
 */
async function consultarBalancete(req, q) {
	const f = await lerFiltros(req, q);
	const mensal = f.modo === 'mensal';
	const ultimo = mensal ? f.mes : ultimoMesDoAnual(f.exercicio);
	const meses = mensal ? [f.mes] : Array.from({ length: ultimo }, (_, i) => i + 1);
	const periodo = f.exercicio * 100 + (mensal ? f.mes : 1);
	const [plano, anteriores, movimento, situacoes, tipo] = await Promise.all([
		planoDoBalancete(),
		saldosAnteriores(f.filial, periodo),
		meses.length ? movimentoDosMeses(f.filial, f.exercicio, meses[0], meses[meses.length - 1]) : Promise.resolve([]),
		situacoesDoExercicio(f.filial, f.exercicio),
		tipoCompetencia(f.filial),
	]);
	const { linhas, totais } = montar({ plano, anteriores: anteriores.saldos, movimento, meses, f });
	const competencia = mensal ? `${String(f.mes).padStart(2, '0')}/${f.exercicio}` : String(f.exercicio);
	return {
		empresa: f.empresa,
		modo: f.modo,
		exercicio: f.exercicio,
		mes: f.mes,
		competencia,
		periodo_texto: mensal ? `Competência ${competencia} (${MESES[f.mes - 1].toLowerCase()})` : `Exercício ${f.exercicio}`,
		situacao: mensal ? situacoes.get(f.mes) || null : null,
		situacao_texto: mensal ? textoSituacao(situacoes.get(f.mes)) : null,
		tipo_competencia: tipo,
		tipo_competencia_texto: tipo === 'A' ? 'Encerramento anual da empresa' : 'Encerramento mensal da empresa',
		base: anteriores.base ? mesAno(anteriores.base) : null,
		base_texto: textoBase(anteriores.base),
		meses: Array.from({ length: 12 }, (_, i) => ({
			mes: i + 1,
			rotulo: `${MESES_CURTOS[i]}/${f.exercicio}`,
			situacao: situacoes.get(i + 1) || null,
			situacao_texto: textoSituacao(situacoes.get(i + 1)),
			calculado: i < ultimo,
		})),
		ultimo_mes: ultimo,
		filtros: {
			nivel: f.nivel, nivel_texto: NIVEIS[f.nivel], tipo_conta: f.tipoConta, tipo_conta_texto: TIPOS_CONTA[f.tipoConta].texto,
			zeradas: f.zeradas, resultado: f.resultado,
		},
		total: linhas.length,
		totais,
		data: linhas,
	};
}

/** GET /contabil_balancete/opcoes — empresas liberadas, empresa e competência iniciais e as listas dos filtros. */
async function opcoes(req) {
	const base = await lotes.opcoes(req);
	const dia = hoje();
	const empresas = base.empresas || [];
	const inicial = base.filial_inicial || (empresas.length ? empresas[0].valor : 0);
	let competencia = dia.slice(0, 7);
	if (inicial > 0) {
		// Como o razão: a competência seguinte à última encerrada no ano, ou o mês atual
		const [ultima] = await consultar(`SELECT MAX(EXERCICIO * 100 + COMPETENCIA) c FROM contabil_competencia
			WHERE FILIAL = :filial AND STATUS = 'E' AND EXERCICIO = :ano`, { filial: inicial, ano: Number(dia.slice(0, 4)) });
		const c = Number(ultima && ultima.c) || 0;
		if (c > 0) {
			const seguinte = c % 100 === 12 ? (Math.floor(c / 100) + 1) * 100 + 1 : c + 1;
			competencia = `${Math.floor(seguinte / 100)}-${String(seguinte % 100).padStart(2, '0')}`;
		}
	}
	return {
		empresas,
		filial_inicial: inicial,
		competencia_inicial: competencia,
		hoje: dia,
		modos: Object.entries(MODOS).map(([valor, t]) => ({ valor, texto: t })),
		niveis: Object.entries(NIVEIS).map(([valor, t]) => ({ valor, texto: t })),
		tipos_conta: Object.entries(TIPOS_CONTA).map(([valor, t]) => ({ valor, texto: t.texto })),
		meses: MESES,
	};
}

module.exports = {
	MODOS, NIVEIS, TIPOS_CONTA, MESES_CURTOS, comNatureza, natureza, profundidade, abaixoDe, lerFiltros, montar, ultimoMesDoAnual,
	consultarBalancete, opcoes, tipoCompetencia,
	// Usados pelo resumo do balancete (services/contabil/resumo_balancete.js)
	planoDoBalancete, movimentoDosMeses, saldosAnteriores, situacoesDoExercicio, comparar, textoSituacao, empresaDoFiltro, hoje, mesAno,
};
