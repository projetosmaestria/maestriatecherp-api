const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const balancete = require('./balancete');
const { ErroLote } = require('./lote');

/*
 * Contábil > Previsão e realização (SAX desktop: CONTABIL/u_relPrevistoRealizadoContabil.pas e o relatório frxReportPREV
 * do mesmo form): só leitura. Levantamento e decisões em docs/contabil/previsto_realizado/01_levantamento.md.
 *
 * Para a competência (exercício + mês) de uma empresa, cada conta de resultado com o previsto no cenário, o realizado
 * no mês, a diferença e o % realizado; opcionalmente uma coluna com a previsão de outro mês/cenário e o quadro do
 * rateio. Regras (o desktop com as correções aprovadas em 12/12/2026):
 *   - contas: as de resultado do plano contábil (TIPO_CONTA = 'R'), menos as que o plano financeiro (mesmo código
 *     reduzido, como no desktop) marca para não totalizar no resultado (TOTAL_RESULT = 'N'); aparecem as que têm
 *     previsto ou realizado (todas com "contas zeradas"), mesmo sem previsão no cenário (o desktop só mostrava as que
 *     tinham previsão);
 *   - receita ou despesa: a do plano financeiro (RECEITA_DESPESA); sem ela, pela natureza da conta contábil
 *     (credora = receita);
 *   - previsto da analítica: o valor do mês no cenário (cenario_previsao); da sintética: a soma das analíticas do plano
 *     financeiro abaixo dela (receita soma, despesa subtrai), só as que totalizam no resultado, a não ser com "todos os
 *     itens da previsão" (PR_SaldoSuperiorPrevisto do desktop);
 *   - realizado: o movimento contábil do mês (todos os lotes), sem os lançamentos de apuração e de encerramento
 *     (TIPO_LANCAMENTO A e E); sintética = soma das analíticas abaixo dela; nada é gravado (o desktop regravava
 *     contabil_saldos ao emitir com a competência aberta); competência não encerrada = valores provisórios;
 *   - valores pela natureza: positivo do lado da conta (despesa = débito, receita = crédito), negativo invertido;
 *   - diferença (regra do desktop de 13/03/2026): despesa = previsto − realizado; receita = realizado − previsto;
 *     positivo = favorável; % realizado = realizado / previsto;
 *   - saldo final: resultado (receitas − despesas) previsto e realizado e a diferença com sinal (realizado − previsto;
 *     o desktop mostrava só o valor absoluto);
 *   - quadro do rateio (com a coluna de outro mês): "Valor previsto" = resultado previsto na coluna; "Diferença a
 *     compensar" = resultado realizado (regra de 12/08/2025); "Saldo a ser rateado" = valor previsto + diferença quando
 *     os dois estão do mesmo lado (D/C), senão a subtração — os valores em módulo, como no desktop.
 */

const NIVEIS = { analitico: 'Analítico (todas as contas)', sintetico: 'Sintético (só as contas sintéticas)' };
const MESES = balancete.MESES_CURTOS;
const NOMES_MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const COLUNAS_MES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const sn = (v, padrao = 'N') => (['S', 'N'].includes(String(v || '').toUpperCase()) ? String(v).toUpperCase() : padrao);
const competenciaTexto = (ano, mes) => `${String(mes).padStart(2, '0')}/${ano}`;

/** Mês/ano "aaaa-mm" ou "mm/aaaa" → { ano, mes } ou null. */
function lerMesAno(texto) {
	const t = String(texto || '').trim();
	let m = /^(\d{4})-(\d{1,2})$/.exec(t);
	if (m) return validarMes(Number(m[1]), Number(m[2]));
	m = /^(\d{1,2})\/(\d{4})$/.exec(t);
	return m ? validarMes(Number(m[2]), Number(m[1])) : null;
}
const validarMes = (ano, mes) => (ano > 1900 && ano < 2100 && mes >= 1 && mes <= 12 ? { ano, mes } : null);

/** Mês/ano padrão da coluna extra: a competência + 2 meses (PreencheProxMes do desktop). */
function mesDaColunaPadrao(exercicio, mes) {
	const total = exercicio * 12 + (mes - 1) + 2;
	return { ano: Math.floor(total / 12), mes: (total % 12) + 1 };
}

/** Cenários que a empresa pode usar (os dela e os de todas as empresas), do mais recente ao mais antigo. */
async function cenariosDaEmpresa(filial) {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ANO ano, FILIAL filial FROM cenarios
		WHERE CODIGO > 0 AND FILIAL IN (:filial, 0) ORDER BY ANO DESC, CODIGO DESC`, { filial });
	return linhas.map((c) => ({ codigo: Number(c.codigo), nome: c.nome || '', ano: Number(c.ano) || 0, filial: Number(c.filial) || 0 }));
}

/** Cenário padrão do exercício (CarregaCenario do desktop: o último cenário da empresa no ano). */
function cenarioDoAno(cenarios, ano) {
	const doAno = cenarios.filter((c) => c.ano === ano);
	if (!doAno.length) return null;
	return doAno.sort((a, b) => (b.filial > 0) - (a.filial > 0) || b.codigo - a.codigo)[0];
}

async function cenarioDaEmpresa(codigo, filial) {
	const [c] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ANO ano, FILIAL filial FROM cenarios WHERE CODIGO = :codigo`, { codigo });
	if (!c) return { erro: `O cenário ${codigo} não existe.` };
	if (Number(c.filial) > 0 && Number(c.filial) !== filial) return { erro: `O cenário ${codigo} é de outra empresa.` };
	return { cenario: { codigo: Number(c.codigo), nome: c.nome || '', ano: Number(c.ano) || 0, filial: Number(c.filial) || 0 } };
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
	const mes = inteiro(q.mes);
	if (!(mes >= 1 && mes <= 12)) problemas.push('Informe o mês da competência (1 a 12).');
	const empresaOk = empresa && !problemas.some((p) => p.includes('empresa'));

	let cenario = null;
	const codigoCenario = inteiro(q.cenario);
	if (!(codigoCenario > 0)) problemas.push('Escolha o cenário.');
	else if (empresaOk) {
		const r = await cenarioDaEmpresa(codigoCenario, filial);
		if (r.erro) problemas.push(r.erro);
		else cenario = r.cenario;
	}

	const coluna = sn(q.coluna) === 'S';
	let colunaMes = null;
	let colunaCenario = null;
	if (coluna) {
		colunaMes = lerMesAno(q.coluna_mes);
		if (!colunaMes) problemas.push('Informe o mês/ano da coluna do cenário.');
		const codigoExtra = inteiro(q.coluna_cenario);
		if (!(codigoExtra > 0)) problemas.push('Escolha o cenário da coluna extra.');
		else if (empresaOk) {
			const r = await cenarioDaEmpresa(codigoExtra, filial);
			if (r.erro) problemas.push(`Coluna extra: ${r.erro.charAt(0).toLowerCase()}${r.erro.slice(1)}`);
			else colunaCenario = r.cenario;
		}
	}
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return {
		filial, empresa, exercicio, mes, cenario,
		nivel: NIVEIS[q.nivel] ? q.nivel : 'analitico',
		zeradas: sn(q.zeradas),
		todos: sn(q.todos),
		coluna, colunaMes, colunaCenario,
	};
}

/** Plano financeiro por código reduzido: receita/despesa, se totaliza no resultado, estrutura e se é sintética. */
async function planoFinanceiro() {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, TIPO tipo, TIPO_CONTA tipo_conta,
		RECEITA_DESPESA rd, TOTAL_RESULT total_result FROM plano_financeiro WHERE CODIGO > 0 AND PLANO_CONTAS = 'P'`, {});
	const mapa = new Map();
	for (const l of linhas) {
		const codigo = Number(l.codigo);
		if (mapa.has(codigo)) continue;
		mapa.set(codigo, {
			codigo, cod_contabil: l.cod_contabil || '', sintetica: l.tipo === 'T', tipo_conta: l.tipo_conta || '',
			rd: ['R', 'D'].includes(l.rd) ? l.rd : '', resultado: l.total_result !== 'N',
		});
	}
	return mapa;
}

/** Previsão do cenário no mês, por conta do plano financeiro: Map(conta → centavos, como gravado). */
async function previsaoDoMes(cenario, mes) {
	const coluna = `VALOR_${COLUNAS_MES[mes - 1]}`;
	const linhas = await consultar(`SELECT ID_CONTA conta, ${coluna} valor FROM cenario_previsao WHERE CENARIO = :cenario ORDER BY ID`, { cenario });
	const mapa = new Map();
	for (const l of linhas) {
		const conta = Number(l.conta);
		if (!conta || mapa.has(conta)) continue; // conta repetida de bases antigas: vale a de menor ID (como em Cenários)
		mapa.set(conta, centavos(l.valor));
	}
	return mapa;
}

/** Movimento do mês por conta contábil, sem apuração e encerramento: Map(conta → { d, c }) em centavos. */
async function realizadoDoMes(filial, exercicio, mes) {
	const parte = (coluna, debito, credito) => `SELECT ${coluna} conta, ${debito} debito, ${credito} credito
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.ID_MVTO <> 0 AND lo.FILIAL = :filial AND lo.EXERCICIO = :exercicio AND lo.COMPETENCIA = :mes
		AND COALESCE(m.TIPO_LANCAMENTO, 'D') NOT IN ('A', 'E') AND ${coluna} > 0`;
	const linhas = await consultar(`SELECT x.conta, SUM(x.debito) debitos, SUM(x.credito) creditos FROM (
		${parte('m.LIG_ID_DEBITO', 'm.VALOR', '0')}
		UNION ALL
		${parte('m.LIG_ID_CREDITO', '0', 'm.VALOR')}
	) x GROUP BY x.conta`, { filial, exercicio, mes });
	return new Map(linhas.map((l) => [Number(l.conta), { d: centavos(l.debitos), c: centavos(l.creditos) }]));
}

/** Receita ('R') ou despesa ('D') da conta: a do plano financeiro; sem ela, pela natureza contábil. */
function receitaOuDespesa(conta, financeiro) {
	const f = financeiro.get(conta.codigo);
	if (f && f.rd) return f.rd;
	return conta.natureza === 'C' ? 'R' : 'D';
}

/**
 * Previsto de cada conta contábil, em centavos pela natureza (positivo do lado da conta):
 *   analítica = valor do cenário no mês para o mesmo código reduzido;
 *   sintética = analíticas do plano financeiro abaixo dela (receita soma, despesa subtrai), virado para a natureza.
 */
function previstos(contas, financeiro, previsao, todos) {
	const valores = new Map();
	const analiticasFin = [...financeiro.values()].filter((f) => !f.sintetica && previsao.has(f.codigo) && (todos || f.resultado));
	for (const c of contas) {
		if (c.ana_sin !== 'S') {
			valores.set(c.codigo, previsao.get(c.codigo) || 0);
			continue;
		}
		let liquido = 0; // receitas − despesas
		for (const f of analiticasFin) {
			if (!balancete.abaixoDe(f.cod_contabil, c.cod_contabil)) continue;
			const v = previsao.get(f.codigo) || 0;
			liquido += f.rd === 'D' ? -v : v;
		}
		valores.set(c.codigo, c.rd === 'D' ? -liquido : liquido);
	}
	return valores;
}

/** Realizado de cada conta em centavos pela natureza: analítica pelo movimento; sintética soma as analíticas abaixo. */
function realizados(contas, movimento) {
	const liquido = (codigo) => {
		const m = movimento.get(codigo);
		return m ? m.c - m.d : 0; // crédito positivo
	};
	const valores = new Map();
	const analiticas = contas.filter((c) => c.ana_sin !== 'S');
	for (const c of contas) {
		let credor = 0;
		if (c.ana_sin === 'S') {
			for (const a of analiticas) if (balancete.abaixoDe(a.cod_contabil, c.cod_contabil)) credor += liquido(a.codigo);
		} else credor = liquido(c.codigo);
		valores.set(c.codigo, c.rd === 'D' ? -credor : credor);
	}
	return valores;
}

const diferenca = (rd, previsto, realizado) => (rd === 'D' ? previsto - realizado : realizado - previsto);
const percentual = (previsto, realizado) => (previsto ? Math.round((realizado / previsto) * 10000) / 100 : null);

/**
 * Monta as linhas e os totais a partir dos dados lidos (sem banco).
 *   plano: contas do plano contábil (planoDoBalancete); financeiro: Map do plano financeiro; previsao/extra: Map(conta
 *   → centavos) do cenário no mês e da coluna extra (null sem ela); movimento: Map(conta → { d, c }); f: filtros.
 */
/** Contas de resultado do relatório (sem as que o plano financeiro tira do resultado), com receita/despesa em rd. */
function contasDeResultado(plano, financeiro) {
	const contas = plano
		.filter((c) => c.tipo === 'R')
		.filter((c) => {
			const fin = financeiro.get(c.codigo);
			return !fin || fin.resultado;
		})
		.map((c) => ({ ...c }));
	for (const c of contas) c.rd = receitaOuDespesa(c, financeiro);
	return contas;
}

function montar({ plano, financeiro, previsao, extra, movimento, f }) {
	const contas = contasDeResultado(plano, financeiro);
	const todos = f.todos === 'S';
	const prev = previstos(contas, financeiro, previsao, todos);
	const prox = extra ? previstos(contas, financeiro, extra, todos) : null;
	const real = realizados(contas, movimento);

	const linhas = [];
	for (const c of [...contas].sort(balancete.comparar)) {
		if (f.nivel === 'sintetico' && c.ana_sin !== 'S') continue;
		const p = prev.get(c.codigo) || 0;
		const r = real.get(c.codigo) || 0;
		const x = prox ? prox.get(c.codigo) || 0 : 0;
		const comValor = p !== 0 || r !== 0 || x !== 0;
		if (!c.ativa && !comValor) continue;
		if (f.zeradas !== 'S' && !comValor) continue;
		const d = diferenca(c.rd, p, r);
		linhas.push({
			conta: c.codigo,
			cod_contabil: c.cod_contabil,
			nome: c.nome,
			sintetica: c.ana_sin === 'S',
			nivel: balancete.profundidade(c.cod_contabil),
			receita_despesa: c.rd,
			ativa: c.ativa,
			sem_previsao: c.ana_sin !== 'S' && p === 0 && r !== 0,
			previsto: reais(p),
			realizado: reais(r),
			diferenca: reais(d),
			favoravel: d > 0 ? true : d < 0 ? false : null,
			percentual: percentual(p, r),
			coluna: prox ? reais(x) : null,
		});
	}

	// Saldo final: resultado (receitas − despesas) das analíticas de resultado
	const resultado = (mapa) => contas.filter((c) => c.ana_sin !== 'S').reduce((t, c) => {
		const v = mapa.get(c.codigo) || 0;
		return t + (c.rd === 'D' ? -v : v);
	}, 0);
	const soma = (rd, mapa) => contas.filter((c) => c.ana_sin !== 'S' && c.rd === rd).reduce((t, c) => t + (mapa.get(c.codigo) || 0), 0);
	const previstoTotal = resultado(prev);
	const realizadoTotal = resultado(real);
	const totais = {
		receitas: { previsto: reais(soma('R', prev)), realizado: reais(soma('R', real)), coluna: prox ? reais(soma('R', prox)) : null },
		despesas: { previsto: reais(soma('D', prev)), realizado: reais(soma('D', real)), coluna: prox ? reais(soma('D', prox)) : null },
		resultado: {
			previsto: reais(previstoTotal),
			realizado: reais(realizadoTotal),
			diferenca: reais(realizadoTotal - previstoTotal),
			percentual: percentual(previstoTotal, realizadoTotal),
			coluna: prox ? reais(resultado(prox)) : null,
		},
	};
	totais.receitas.diferenca = reais(centavos(totais.receitas.realizado) - centavos(totais.receitas.previsto));
	totais.despesas.diferenca = reais(centavos(totais.despesas.previsto) - centavos(totais.despesas.realizado));

	let rateio = null;
	if (prox) {
		const px = resultado(prox);
		const lado = (v) => (v > 0 ? 'C' : v < 0 ? 'D' : '');
		const mesmoLado = lado(px) === lado(realizadoTotal);
		const saldo = mesmoLado ? Math.abs(px) + Math.abs(realizadoTotal) : Math.abs(px) - Math.abs(realizadoTotal);
		rateio = {
			valor_previsto: reais(Math.abs(px)), valor_previsto_dc: lado(px),
			diferenca_compensar: reais(Math.abs(realizadoTotal)), diferenca_compensar_dc: lado(realizadoTotal),
			saldo_ratear: reais(saldo),
		};
	}
	return {
		linhas,
		totais,
		rateio,
		// Analíticas com realizado e sem valor previsto no mês (sem linha no cenário ou com zero)
		contas_sem_previsao: contas.filter((c) => c.ana_sin !== 'S' && !(prev.get(c.codigo) || 0) && (real.get(c.codigo) || 0) !== 0).length,
	};
}

function textoSituacao(s) {
	return balancete.textoSituacao(s);
}

/**
 * GET /contabil_previsto_realizado — o relatório com os filtros (filial, exercicio, mes, cenario, nivel, zeradas,
 * todos, coluna, coluna_mes, coluna_cenario).
 */
async function consultar_(req, q) {
	const f = await lerFiltros(req, q);
	const [plano, financeiro, previsao, extra, movimento, situacoes] = await Promise.all([
		balancete.planoDoBalancete({ todas: true }),
		planoFinanceiro(),
		previsaoDoMes(f.cenario.codigo, f.mes),
		f.coluna ? previsaoDoMes(f.colunaCenario.codigo, f.colunaMes.mes) : Promise.resolve(null),
		realizadoDoMes(f.filial, f.exercicio, f.mes),
		balancete.situacoesDoExercicio(f.filial, f.exercicio),
	]);
	const { linhas, totais, rateio, contas_sem_previsao } = montar({ plano, financeiro, previsao, extra, movimento, f });
	const situacao = situacoes.get(f.mes) || null;
	const competencia = competenciaTexto(f.exercicio, f.mes);
	return {
		empresa: f.empresa,
		exercicio: f.exercicio,
		mes: f.mes,
		competencia,
		periodo_texto: `Competência ${competencia} (${NOMES_MESES[f.mes - 1].toLowerCase()})`,
		situacao,
		situacao_texto: textoSituacao(situacao),
		provisorio: situacao !== 'E',
		cenario: f.cenario,
		cenario_texto: `${f.cenario.codigo} - ${f.cenario.nome}`,
		coluna: f.coluna ? {
			rotulo: competenciaTexto(f.colunaMes.ano, f.colunaMes.mes),
			ano: f.colunaMes.ano,
			mes: f.colunaMes.mes,
			cenario: f.colunaCenario,
			cenario_texto: `${f.colunaCenario.codigo} - ${f.colunaCenario.nome}`,
		} : null,
		filtros: { nivel: f.nivel, nivel_texto: NIVEIS[f.nivel], zeradas: f.zeradas, todos: f.todos },
		total: linhas.length,
		totais,
		rateio,
		contas_sem_previsao,
		data: linhas,
	};
}

/** GET /contabil_previsto_realizado/cenarios?filial= — cenários da empresa e o padrão de cada exercício. */
async function cenarios(req, q) {
	const filial = inteiro(q.filial);
	if (!(filial > 0)) throw new ErroLote('invalido', 'Escolha a empresa.', { erros: ['Escolha a empresa.'] });
	if (!(await filiais.liberada(req, filial))) {
		const msg = `A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`;
		throw new ErroLote('invalido', msg, { erros: [msg] });
	}
	const lista = await cenariosDaEmpresa(filial);
	const anos = [...new Set(lista.map((c) => c.ano))];
	return {
		data: lista.map((c) => ({ ...c, texto: `${c.codigo} - ${c.nome}${c.ano ? ` (${c.ano})` : ''}${c.filial ? '' : ' · todas as empresas'}` })),
		padrao_por_ano: Object.fromEntries(anos.map((a) => [a, cenarioDoAno(lista, a).codigo])),
	};
}

/** A competência seguinte à última encerrada da empresa no ano, ou o mês atual (como no Balancete). */
async function competenciaInicial(filial, dia) {
	const [ultima] = await consultar(`SELECT MAX(EXERCICIO * 100 + COMPETENCIA) c FROM contabil_competencia
		WHERE FILIAL = :filial AND STATUS = 'E' AND EXERCICIO = :ano`, { filial, ano: Number(dia.slice(0, 4)) });
	const c = Number(ultima && ultima.c) || 0;
	if (!c) return dia.slice(0, 7);
	const seguinte = c % 100 === 12 ? (Math.floor(c / 100) + 1) * 100 + 1 : c + 1;
	return `${Math.floor(seguinte / 100)}-${String(seguinte % 100).padStart(2, '0')}`;
}

/** GET /contabil_previsto_realizado/opcoes — empresas liberadas, empresa e competência iniciais. */
async function opcoes(req) {
	const base = await balancete.opcoes(req);
	let inicial = base.filial_inicial;
	let competencia = base.competencia_inicial;
	// Empresa inicial sem cenário (nem de todas as empresas): a primeira liberada que tenha, para a tela abrir pronta
	const comCenario = new Set((await consultar('SELECT DISTINCT FILIAL filial FROM cenarios WHERE CODIGO > 0', {})).map((c) => Number(c.filial)));
	if (inicial && !comCenario.has(inicial) && !comCenario.has(0)) {
		const outra = (base.empresas || []).find((e) => comCenario.has(Number(e.valor)));
		if (outra) {
			inicial = Number(outra.valor);
			competencia = await competenciaInicial(inicial, base.hoje);
		}
	}
	return {
		empresas: base.empresas,
		filial_inicial: inicial,
		competencia_inicial: competencia,
		hoje: base.hoje,
		niveis: Object.entries(NIVEIS).map(([valor, texto]) => ({ valor, texto })),
	};
}

module.exports = {
	NIVEIS, MESES, NOMES_MESES, COLUNAS_MES, lerMesAno, mesDaColunaPadrao, cenarioDoAno, cenarioDaEmpresa, lerFiltros, montar,
	contasDeResultado, planoFinanceiro, previstos, realizados, diferenca, percentual, competenciaTexto,
	consultar: consultar_, cenarios, opcoes, ErroLote,
};
