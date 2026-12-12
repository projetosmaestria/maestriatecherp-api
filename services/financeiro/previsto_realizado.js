const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiaisUsuario = require('../../utils/filiais_usuario');
const contasAcesso = require('./contas_acesso');
const dre = require('./dre');
const consultaCenario = require('./cenario/consulta');
const { compararCodigo } = require('./dashboard_caixa');

/*
 * Financeiro > Previsto x realizado (SAX desktop: TFRM_RelPrevistoRealizado, TFRM_RelComparaCenario e
 * TFRM_RelPrevistoRealizadoCentroCusto, com o cálculo em u_dm_previsao.pas). Só leitura: nada é gravado (o desktop
 * regravava a tabela de trabalho previsao_realizado_diferenca a cada emissão).
 *
 * Três visões, todas com a mesma regra:
 *   - cenario:  um cenário, mês a mês (permissão 169.02);
 *   - comparar: 2 a 12 cenários do mesmo ano lado a lado (170.01);
 *   - centros:  1 a 8 centros de custo de uma empresa no ano, cada um com o cenário dele (169.02).
 *
 * Previsto: o valor do mês no cenário (cenario_previsao), positivo do lado da conta. Contas sintéticas: soma das
 * analíticas abaixo delas (receita soma, despesa subtrai), como a tela de Cenários.
 *
 * Realizado (decisões aprovadas em 12/12/2026):
 *   - competência: o mesmo motor do DRE Gerencial e do Dashboard competência (services/financeiro/dre.js: títulos a
 *     receber e a pagar pela competência, rateio pela linha do rateio, cartão corporativo pela data da compra), com a
 *     situação todos / pagos / em aberto;
 *   - caixa: lançamentos conciliados das contas movimento pela data da conciliação, com o rateio do lançamento
 *     repartido entre os planos (a mesma regra do Dashboard caixa; sem as contas caixa e transição; só as contas
 *     liberadas ao colaborador).
 *   Os filtros do realizado são os do cenário: empresa (cenário de todas as empresas = as liberadas ao usuário),
 *   centro de custo, projeto e atividade. Na visão por centro, o centro de cada coluna.
 *
 * Diferença: receita = realizado − previsto; despesa = previsto − realizado (positivo = favorável). % atingido =
 * realizado / previsto.
 */

class ErroPrevisto extends Error {
	constructor(mensagem, status = 422) {
		super(mensagem);
		this.status = status;
	}
}

const VISOES = { cenario: 'Por cenário', comparar: 'Comparar cenários', centros: 'Por centro de custo' };
const REGIMES = { competencia: 'Competência', caixa: 'Caixa (conciliado)' };
const SITUACOES = { todos: 'Todos os títulos', pagos: 'Só os pagos/recebidos', abertos: 'Só os em aberto' };
const TIPOS_CONTA = { A: 'Ativo', P: 'Passivo', R: 'Resultado' };
const MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const NOMES_MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MAX_CENARIOS = 12;
const MAX_CENTROS = 8;

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : 0);
const listaDeInteiros = (v) => [...new Set(String(v ?? '').split(',').map(inteiro).filter((x) => x > 0))];
const consultar = (sql, replacements = {}) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });

// ---------------------------------------------------------------------------------------------------------------
// Filtros

/**
 * Filtros da requisição. `somenteResultado` = parâmetro EXIBIR_CONTASRESULTADOCENARIO (tipo de conta fixo em
 * Resultado, como no desktop).
 */
function lerFiltros(q = {}, { somenteResultado = false } = {}) {
	const visao = VISOES[q.visao] ? q.visao : 'cenario';
	const regime = REGIMES[q.regime] ? q.regime : 'competencia';
	const situacao = regime === 'competencia' && SITUACOES[q.situacao] ? q.situacao : 'todos';
	let de = inteiro(q.de) || 1;
	let ate = inteiro(q.ate) || 12;
	if (de < 1 || de > 12 || ate < 1 || ate > 12) throw new ErroPrevisto('Escolha os meses do período entre janeiro e dezembro.');
	if (de > ate) [de, ate] = [ate, de];
	let tipoConta = TIPOS_CONTA[q.tipo_conta] ? q.tipo_conta : '';
	if (somenteResultado) tipoConta = 'R';
	const f = {
		visao, regime, situacao, de, ate, tipoConta,
		meses: Array.from({ length: ate - de + 1 }, (_, i) => de + i),
		todosItens: q.todos_itens === 'S',
		zeradas: q.zeradas === 'S',
		contaVertical: inteiro(q.conta_vertical),
		cenario: inteiro(q.cenario),
		cenarios: listaDeInteiros(q.cenarios),
		ano: inteiro(q.ano),
		filial: q.filial === undefined || q.filial === '' ? 0 : inteiro(q.filial),
		centros: listaDeInteiros(q.centros),
	};
	if (visao === 'cenario' && !f.cenario) throw new ErroPrevisto('Escolha o cenário.');
	if (visao === 'comparar') {
		if (f.cenarios.length < 2) throw new ErroPrevisto('Escolha pelo menos dois cenários para comparar.');
		if (f.cenarios.length > MAX_CENARIOS) throw new ErroPrevisto(`Compare até ${MAX_CENARIOS} cenários por vez.`);
	}
	if (visao === 'centros') {
		if (f.ano < 1990 || f.ano > 2100) throw new ErroPrevisto('Escolha o ano.');
		if (!f.centros.length) throw new ErroPrevisto('Escolha pelo menos um centro de custo.');
		if (f.centros.length > MAX_CENTROS) throw new ErroPrevisto(`Escolha até ${MAX_CENTROS} centros de custo por vez.`);
	}
	return f;
}

// ---------------------------------------------------------------------------------------------------------------
// Colunas (cenários ou centros) e os filtros do realizado de cada uma

/** Empresas do realizado de um cenário: a dele (já visível ao usuário) ou, de todas as empresas, as liberadas (null = todas). */
async function empresasDoCenario(req, filial) {
	if (n(filial) > 0) return [n(filial)];
	return filiaisUsuario.permitidas(req);
}

function colunaDoCenario(c, extra = {}) {
	return {
		chave: `c${c.codigo}`,
		titulo: c.nome,
		cenario: {
			codigo: c.codigo, nome: c.nome, ano: c.ano, filial: c.filial, empresa: c.empresa || 'Todas as empresas',
			centro: c.centro, centro_texto: c.centro_texto, projeto: c.projeto, projeto_texto: c.projeto_texto,
			atividade: c.atividade, atividade_texto: c.atividade_texto, teto_gastos: c.teto_gastos,
		},
		...extra,
	};
}

async function colunas(req, f, acesso) {
	if (f.visao === 'cenario' || f.visao === 'comparar') {
		const codigos = f.visao === 'cenario' ? [f.cenario] : f.cenarios;
		const lista = [];
		for (const codigo of codigos) {
			const c = await consultaCenario.cabecalho(codigo, acesso);
			if (!c) throw new ErroPrevisto(`Cenário ${codigo} não encontrado ou de uma empresa não liberada para você.`, 404);
			lista.push(c);
		}
		const anos = [...new Set(lista.map((c) => c.ano))];
		if (anos.length > 1) throw new ErroPrevisto('Compare cenários do mesmo ano: o realizado é o do ano dos cenários.');
		const resultado = [];
		for (const c of lista) {
			resultado.push(colunaDoCenario(c, {
				realizado: {
					filiais: await empresasDoCenario(req, c.filial),
					centros: c.centro ? [c.centro] : [], projetos: c.projeto ? [c.projeto] : [], atividades: c.atividade ? [c.atividade] : [],
				},
			}));
		}
		return { ano: anos[0], colunas: resultado };
	}

	// Por centro de custo: o cenário de cada centro no ano e na empresa (o mais recente, se houver mais de um)
	if (f.filial > 0 && !(await filiaisUsuario.liberada(req, f.filial))) {
		throw new ErroPrevisto(`A empresa ${f.filial} não está liberada para você. Peça a liberação em Cadastros &gt; Colaboradores &gt; Liberação de filial.`, 403);
	}
	const centros = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.centro_custo WHERE CODIGO IN (:centros)`, { centros: f.centros });
	const nomes = new Map(centros.map((c) => [n(c.codigo), c.nome]));
	const candidatos = await consultar(`SELECT CODIGO codigo, LIG_ID_CENTROCUSTO centro FROM ${PRI()}.cenarios
		WHERE ANO = :ano AND FILIAL = :filial AND LIG_ID_CENTROCUSTO IN (:centros) ORDER BY CODIGO DESC`, { ano: f.ano, filial: f.filial, centros: f.centros });
	const filiais = await empresasDoCenario(req, f.filial);
	const resultado = [];
	for (const centro of f.centros) {
		if (!nomes.has(centro)) throw new ErroPrevisto(`Centro de custo ${centro} não encontrado.`);
		const doCentro = candidatos.filter((c) => n(c.centro) === centro);
		const cab = doCentro.length ? await consultaCenario.cabecalho(doCentro[0].codigo, acesso) : null;
		const base = {
			chave: `cc${centro}`,
			titulo: `${centro} - ${nomes.get(centro)}`,
			centro: { codigo: centro, nome: nomes.get(centro) },
			outros_cenarios: Math.max(doCentro.length - 1, 0),
			realizado: { filiais, centros: [centro], projetos: [], atividades: [] },
		};
		resultado.push(cab ? { ...colunaDoCenario(cab, base), chave: base.chave, titulo: base.titulo } : { ...base, cenario: null });
	}
	return { ano: f.ano, colunas: resultado };
}

// ---------------------------------------------------------------------------------------------------------------
// Plano financeiro, previsto e realizado

async function planos() {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod, TRIM(SUBSTRING_INDEX(NOME, '\\r', 1)) nome, TIPO tipo,
			RECEITA_DESPESA rd, TIPO_CONTA tipo_conta, TOTAL_RESULT total_result, ATIVO ativo
		FROM ${PRI()}.plano_financeiro WHERE CODIGO <> 0`);
	return linhas.map((p) => ({
		codigo: n(p.codigo), cod: p.cod || '', nome: p.nome || '', sintetica: p.tipo === 'T',
		rd: ['R', 'D'].includes(p.rd) ? p.rd : '', tipoConta: p.tipo_conta || '', resultado: p.total_result !== 'N', ativa: p.ativo !== 'N',
	})).sort((a, b) => compararCodigo(a.cod, b.cod) || a.codigo - b.codigo);
}

/** Previsto por cenário: Map cenario -> Map conta -> [12 valores]. */
async function previstos(codigos) {
	const mapa = new Map(codigos.map((c) => [c, new Map()]));
	if (!codigos.length) return mapa;
	const linhas = await consultar(`SELECT CENARIO cenario, ID_CONTA conta, ${MESES.map((m) => `VALOR_${m} m_${m}`).join(', ')}
		FROM ${PRI()}.cenario_previsao WHERE CENARIO IN (:codigos) ORDER BY ID`, { codigos });
	for (const l of linhas) {
		const m = mapa.get(n(l.cenario));
		if (!m || m.has(n(l.conta))) continue; // conta repetida em base antiga: vale a primeira
		m.set(n(l.conta), MESES.map((x) => r2(l[`m_${x}`])));
	}
	return mapa;
}

/** Realizado por competência (motor do DRE): Map conta -> [12] com sinal (receita +, despesa −). */
async function realizadoCompetencia(f, ano, filtro, planoIds) {
	const filtros = {
		regime: 'competencia', situacao: f.situacao,
		periodos: f.meses.map((m) => `${ano}-${String(m).padStart(2, '0')}`),
		projetos: filtro.projetos, centrosCusto: filtro.centros, atividades: filtro.atividades,
	};
	const saldos = await dre.somarTitulos(filtros, filtro.filiais, planoIds);
	const mapa = new Map();
	for (const [periodo, porPlano] of saldos) {
		const mes = Number(periodo.slice(5, 7));
		if (Number(periodo.slice(0, 4)) !== ano || mes < 1 || mes > 12) continue;
		for (const [plano, valor] of porPlano) {
			if (!mapa.has(plano)) mapa.set(plano, Array(12).fill(0));
			mapa.get(plano)[mes - 1] += valor;
		}
	}
	return mapa;
}

let rateioExiste = new Map(); // banco -> mv_conta_rateio existe? (não existe em todas as bases)
async function temRateio() {
	const banco = String(FIN());
	if (!rateioExiste.has(banco)) {
		const [l] = await consultar(`SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'mv_conta_rateio'`, { banco });
		rateioExiste.set(banco, n(l && l.n) > 0);
	}
	return rateioExiste.get(banco);
}

/** Condição das contas movimento (apelido c): sem caixa/transição, empresas do filtro e contas liberadas ao colaborador. */
async function condicaoContas(req, filtro) {
	let cond = `c.CODIGO <> 0 AND c.TIPO_CONTA NOT IN ('T', 'C')`;
	if (Array.isArray(filtro.filiais)) cond += filtro.filiais.length ? ` AND c.FILIAL IN (${filtro.filiais.map(Number).join(',')})` : ' AND 1 = 0';
	return cond + (await contasAcesso.condicao(req, 'c.CODIGO'));
}

/** Partes do SQL do caixa: lançamentos sem rateio, linhas do rateio e lançamentos com rateio órfão. */
async function partesCaixa(req, filtro) {
	const rateio = await temRateio();
	const contas = await condicaoContas(req, filtro);
	const comuns = `MV.CODIGO <> 0 AND MV.CONCILIADO = 'S' AND MV.DATA_CONCILIACAO BETWEEN :ini AND :fim AND ${contas}`;
	const doLancamento = (a) => [
		filtro.centros.length ? ` AND IFNULL(${a}.LIG_ID_CENTROCUSTO, 0) IN (:centros)` : '',
		filtro.projetos.length ? ` AND IFNULL(${a}.ID_PROJETO, 0) IN (:projetos)` : '',
		filtro.atividades.length ? ` AND IFNULL(${a}.ID_ATIVIDADE, 0) IN (:atividades)` : '',
	].join('');
	const doRateio = [
		filtro.centros.length ? ' AND ra.CENTROCUSTO_ID IN (:centros)' : '',
		filtro.projetos.length ? ' AND ra.PROJETO_ID IN (:projetos)' : '',
		filtro.atividades.length ? ' AND ra.ATIVIDADE_ID IN (:atividades)' : '',
	].join('');
	return {
		rateio,
		semRateio: `FROM ${FIN()}.mv_conta MV JOIN ${FIN()}.ct_mvto c ON c.CODIGO = MV.CONTA
		  ${rateio ? `LEFT JOIN (SELECT DISTINCT MV_CONTA_ID ID FROM ${FIN()}.mv_conta_rateio) mr ON mr.ID = MV.CODIGO` : ''}
		 WHERE ${comuns}${rateio ? ' AND mr.ID IS NULL' : ''}${doLancamento('MV')} AND MV.CENTRO_CUSTO IN (:planos)`,
		comRateio: `FROM ${FIN()}.mv_conta MV JOIN ${FIN()}.ct_mvto c ON c.CODIGO = MV.CONTA
		  JOIN ${FIN()}.mv_conta_rateio m ON m.MV_CONTA_ID = MV.CODIGO
		  JOIN ${FIN()}.ct_rateio ra ON ra.ID = m.RATEIO_ID
		  JOIN (SELECT m2.MV_CONTA_ID ID, SUM(IFNULL(r2.VALOR, 0)) SOMA, COUNT(*) QTD
		          FROM ${FIN()}.mv_conta_rateio m2 JOIN ${FIN()}.ct_rateio r2 ON r2.ID = m2.RATEIO_ID GROUP BY m2.MV_CONTA_ID) t ON t.ID = MV.CODIGO
		 WHERE ${comuns}${doRateio} AND ra.PLANO_ID IN (:planos)`,
		orfao: `FROM ${FIN()}.mv_conta MV JOIN ${FIN()}.ct_mvto c ON c.CODIGO = MV.CONTA
		 WHERE ${comuns}${doLancamento('MV')} AND MV.CENTRO_CUSTO IN (:planos)
		   AND EXISTS (SELECT 1 FROM ${FIN()}.mv_conta_rateio m WHERE m.MV_CONTA_ID = MV.CODIGO)
		   AND NOT EXISTS (SELECT 1 FROM ${FIN()}.mv_conta_rateio m JOIN ${FIN()}.ct_rateio ra ON ra.ID = m.RATEIO_ID WHERE m.MV_CONTA_ID = MV.CODIGO)`,
	};
}

const PROPORCAO = 'IF(t.SOMA > 0, IFNULL(ra.VALOR, 0) / t.SOMA, 1 / t.QTD)';

function substituicoesCaixa(ano, f, filtro, planoIds) {
	const ultimo = new Date(Date.UTC(ano, f.ate, 0)).getUTCDate();
	return {
		ini: `${ano}-${String(f.de).padStart(2, '0')}-01`,
		fim: `${ano}-${String(f.ate).padStart(2, '0')}-${ultimo}`,
		planos: planoIds.length ? planoIds : [-1],
		centros: filtro.centros.length ? filtro.centros : [-1],
		projetos: filtro.projetos.length ? filtro.projetos : [-1],
		atividades: filtro.atividades.length ? filtro.atividades : [-1],
	};
}

/** Realizado pelo caixa (conciliado): Map conta -> [12] com sinal (crédito +, débito −). */
async function realizadoCaixa(req, f, ano, filtro, planoIds) {
	const p = await partesCaixa(req, filtro);
	const valor = "IF(MV.CREDITO_DEBITO = 'C', 1, -1) * ROUND(MV.VALOR, 2)";
	const mes = 'MONTH(MV.DATA_CONCILIACAO)';
	const sql = [
		`SELECT ${mes} MES, MV.CENTRO_CUSTO PLANO, SUM(${valor}) VALOR ${p.semRateio} GROUP BY MES, PLANO`,
		...(p.rateio ? [
			`SELECT ${mes} MES, ra.PLANO_ID PLANO, SUM(${valor} * ${PROPORCAO}) VALOR ${p.comRateio} GROUP BY MES, PLANO`,
			`SELECT ${mes} MES, MV.CENTRO_CUSTO PLANO, SUM(${valor}) VALOR ${p.orfao} GROUP BY MES, PLANO`,
		] : []),
	].join('\nUNION ALL\n');
	const linhas = await consultar(sql, substituicoesCaixa(ano, f, filtro, planoIds));
	const mapa = new Map();
	for (const l of linhas) {
		const plano = n(l.PLANO);
		const m = n(l.MES);
		if (m < 1 || m > 12) continue;
		if (!mapa.has(plano)) mapa.set(plano, Array(12).fill(0));
		mapa.get(plano)[m - 1] += Number(l.VALOR) || 0;
	}
	return mapa;
}

// ---------------------------------------------------------------------------------------------------------------
// Montagem

/** Valor do lado da conta: despesa positiva quando é gasto, receita positiva quando é entrada. */
const daNatureza = (rd, comSinal) => (rd === 'D' ? -comSinal : comSinal);
const diferenca = (rd, previsto, realizado) => r2(rd === 'D' ? previsto - realizado : realizado - previsto);
const percentual = (previsto, realizado) => (Math.abs(previsto) > 0.004 ? Math.round((realizado / previsto) * 1000) / 10 : null);

/** As analíticas que entram no relatório (tipo de conta e "totaliza no resultado"). */
function analiticasDoFiltro(todos, f) {
	return todos.filter((p) => !p.sintetica && (!f.tipoConta || p.tipoConta === f.tipoConta) && (f.todosItens || p.resultado));
}

/**
 * Linhas do relatório: uma por conta (na ordem do plano), com previsto, realizado e diferença de cada coluna nos meses
 * do período. As sintéticas somam as analíticas do filtro abaixo delas (e o realizado lançado nelas mesmas).
 */
function montar(todos, f, cols, prevPorColuna, realPorColuna) {
	const idx = f.meses.map((m) => m - 1);
	const analiticas = analiticasDoFiltro(todos, f);
	const incluidas = new Set(analiticas.map((p) => p.codigo));

	// Valores com sinal (receita +, despesa −) de cada conta e coluna, nos 12 meses
	const comSinal = new Map(); // conta -> [{ prev[12], real[12] } por coluna]
	const vazio = () => cols.map(() => ({ prev: Array(12).fill(0), real: Array(12).fill(0) }));
	for (const p of todos) {
		const proprio = !p.sintetica && incluidas.has(p.codigo);
		const valores = vazio();
		cols.forEach((c, k) => {
			const prev = proprio ? prevPorColuna[k].get(p.codigo) : null;
			const real = realPorColuna[k].get(p.codigo);
			for (let i = 0; i < 12; i++) {
				if (prev) valores[k].prev[i] = p.rd === 'D' ? -prev[i] : prev[i];
				// Realizado lançado direto na conta: analítica do filtro ou sintética (não acontece pelo desktop, mas soma)
				if (real && (proprio || p.sintetica)) valores[k].real[i] = real[i];
			}
		});
		comSinal.set(p.codigo, valores);
	}

	// Sintéticas: soma das contas abaixo delas
	const sinteticas = todos.filter((p) => p.sintetica && p.cod);
	const somaSintetica = new Map();
	for (const s of sinteticas) {
		const prefixo = `${s.cod}.`;
		const soma = vazio();
		for (const p of todos) {
			if (p === s || !p.cod.startsWith(prefixo)) continue;
			if (!p.sintetica && !incluidas.has(p.codigo)) continue;
			const v = comSinal.get(p.codigo);
			cols.forEach((c, k) => { for (let i = 0; i < 12; i++) { soma[k].prev[i] += v[k].prev[i]; soma[k].real[i] += v[k].real[i]; } });
		}
		const proprio = comSinal.get(s.codigo);
		cols.forEach((c, k) => { for (let i = 0; i < 12; i++) soma[k].real[i] += proprio[k].real[i]; });
		somaSintetica.set(s.codigo, soma);
	}

	const linhas = [];
	for (const p of todos) {
		if (!p.sintetica && !incluidas.has(p.codigo)) continue;
		if (p.sintetica && (f.tipoConta && p.tipoConta && p.tipoConta !== f.tipoConta)) continue;
		const base = p.sintetica ? somaSintetica.get(p.codigo) : comSinal.get(p.codigo);
		if (!base) continue;
		const rd = p.rd || 'R';
		let temValor = false;
		const porColuna = cols.map((c, k) => {
			const previsto = idx.map((i) => r2(daNatureza(rd, base[k].prev[i])));
			const realizado = idx.map((i) => r2(daNatureza(rd, base[k].real[i])));
			if (previsto.some((v) => Math.abs(v) > 0.004) || realizado.some((v) => Math.abs(v) > 0.004)) temValor = true;
			const tp = r2(previsto.reduce((s, v) => s + v, 0));
			const tr = r2(realizado.reduce((s, v) => s + v, 0));
			return {
				previsto, realizado, diferenca: previsto.map((v, i) => diferenca(rd, v, realizado[i])),
				total: { previsto: tp, realizado: tr, diferenca: diferenca(rd, tp, tr), percentual: percentual(tp, tr) },
			};
		});
		if (!temValor && !(f.zeradas && p.ativa)) continue;
		linhas.push({
			conta: p.codigo, cod_contabil: p.cod, nome: p.nome, sintetica: p.sintetica, receita_despesa: p.rd, nivel: p.cod ? p.cod.split('.').length : 1,
			colunas: porColuna,
		});
	}
	// Sintética sem nenhuma conta visível abaixo dela some (a não ser com "contas zeradas")
	const visiveis = linhas.filter((l) => !l.sintetica || f.zeradas || linhas.some((x) => !x.sintetica && x.cod_contabil.startsWith(`${l.cod_contabil}.`)));

	// Totais: receitas, despesas e resultado das analíticas do filtro
	const totais = cols.map((c, k) => {
		const t = { receita: { previsto: Array(idx.length).fill(0), realizado: Array(idx.length).fill(0) }, despesa: { previsto: Array(idx.length).fill(0), realizado: Array(idx.length).fill(0) } };
		for (const p of analiticas) {
			const v = comSinal.get(p.codigo)[k];
			const alvo = p.rd === 'D' ? t.despesa : t.receita;
			idx.forEach((i, j) => { alvo.previsto[j] += daNatureza(p.rd || 'R', v.prev[i]); alvo.realizado[j] += daNatureza(p.rd || 'R', v.real[i]); });
		}
		// Realizado lançado direto numa sintética (ex.: rateio na conta "Receitas"): entra no total, como na árvore
		for (const p of sinteticas) {
			if (f.tipoConta && p.tipoConta && p.tipoConta !== f.tipoConta) continue;
			const v = comSinal.get(p.codigo)[k];
			const alvo = p.rd === 'D' ? t.despesa : t.receita;
			idx.forEach((i, j) => { alvo.realizado[j] += daNatureza(p.rd || 'R', v.real[i]); });
		}
		const fechar = (o, rd) => {
			o.previsto = o.previsto.map(r2);
			o.realizado = o.realizado.map(r2);
			o.diferenca = o.previsto.map((v, j) => diferenca(rd, v, o.realizado[j]));
			const tp = r2(o.previsto.reduce((s, v) => s + v, 0));
			const tr = r2(o.realizado.reduce((s, v) => s + v, 0));
			o.total = { previsto: tp, realizado: tr, diferenca: diferenca(rd, tp, tr), percentual: percentual(tp, tr) };
			return o;
		};
		fechar(t.receita, 'R');
		fechar(t.despesa, 'D');
		const resultado = {
			previsto: t.receita.previsto.map((v, j) => r2(v - t.despesa.previsto[j])),
			realizado: t.receita.realizado.map((v, j) => r2(v - t.despesa.realizado[j])),
		};
		t.resultado = fechar(resultado, 'R');
		return t;
	});

	return { linhas: visiveis, totais };
}

/** Análise vertical (visão por cenário): % do realizado de cada conta sobre o da conta de referência, mês a mês e no período. */
function analiseVertical(linhas, contaRef) {
	const ref = linhas.find((l) => l.conta === contaRef);
	if (!ref) return null;
	const base = ref.colunas[0];
	const pct = (v, b) => (Math.abs(b) > 0.004 ? Math.round((Math.abs(v) / Math.abs(b)) * 1000) / 10 : null);
	for (const l of linhas) {
		const c = l.colunas[0];
		c.vertical = c.realizado.map((v, i) => pct(v, base.realizado[i]));
		c.total.vertical = pct(c.total.realizado, base.total.realizado);
	}
	return { conta: ref.conta, cod_contabil: ref.cod_contabil, nome: ref.nome };
}

/**
 * O relatório: { visao, ano, regime, situacao, meses, colunas, linhas, totais, avisos, vertical }.
 * `acesso` = { usuario, todos, filiais } (o mesmo da tela de Cenários).
 */
async function calcular(req, f, acesso) {
	const { ano, colunas: cols } = await colunas(req, f, acesso);
	const todos = await planos();
	const planoIds = todos.map((p) => p.codigo);
	const prev = await previstos(cols.filter((c) => c.cenario).map((c) => c.cenario.codigo));
	const prevPorColuna = cols.map((c) => (c.cenario ? prev.get(c.cenario.codigo) : new Map()));

	// Mesmo filtro de realizado em várias colunas (cenários com os mesmos vínculos): calcula uma vez
	const cache = new Map();
	const realPorColuna = [];
	for (const c of cols) {
		const chave = JSON.stringify(c.realizado);
		if (!cache.has(chave)) {
			cache.set(chave, f.regime === 'caixa'
				? realizadoCaixa(req, f, ano, c.realizado, planoIds)
				: realizadoCompetencia(f, ano, c.realizado, planoIds));
		}
		realPorColuna.push(await cache.get(chave));
	}

	const { linhas, totais } = montar(todos, f, cols, prevPorColuna, realPorColuna);
	const avisos = [];
	cols.forEach((c) => {
		if (!c.cenario) avisos.push(`${c.titulo}: nenhum cenário de ${ano} para este centro de custo${f.filial ? ' nesta empresa' : ' de todas as empresas'}; aparece só o realizado.`);
		else if (!prev.get(c.cenario.codigo).size) avisos.push(`${c.cenario.nome}: o cenário ainda não tem previsão lançada.`);
		if (c.outros_cenarios) avisos.push(`${c.titulo}: há ${c.outros_cenarios + 1} cenários deste centro em ${ano}; foi usado o mais recente (${c.cenario.nome}).`);
	});
	let vertical = null;
	if (f.visao === 'cenario' && f.contaVertical) {
		vertical = analiseVertical(linhas, f.contaVertical);
		if (!vertical) avisos.push('A conta da análise vertical não aparece no relatório com estes filtros.');
	}

	return {
		visao: f.visao, ano, regime: f.regime, situacao: f.situacao, tipo_conta: f.tipoConta, de: f.de, ate: f.ate,
		meses: f.meses.map((m) => ({ mes: m, nome: NOMES_MESES[m - 1] })),
		colunas: cols.map(({ realizado, ...c }) => c),
		linhas, totais, avisos, vertical,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Detalhe de uma célula: os títulos (competência) ou lançamentos (caixa) que formam o realizado

/** Conta escolhida e as contas abaixo dela que entram no relatório. */
function contasDaCelula(todos, f, conta) {
	const p = todos.find((x) => x.codigo === conta);
	if (!p) throw new ErroPrevisto('Conta do plano financeiro não encontrada.', 404);
	const incluidas = new Set(analiticasDoFiltro(todos, f).map((x) => x.codigo));
	const ids = todos.filter((x) => x.codigo === conta || (p.cod && x.cod.startsWith(`${p.cod}.`) && (x.sintetica || incluidas.has(x.codigo)))).map((x) => x.codigo);
	return { plano: p, ids };
}

async function detalhes(req, f, acesso, { coluna, conta, mes, limit, offset }) {
	const { ano, colunas: cols } = await colunas(req, f, acesso);
	const col = cols.find((c) => c.chave === coluna) || cols[0];
	const todos = await planos();
	const { plano, ids } = contasDaCelula(todos, f, conta);
	const meses = mes ? [mes] : f.meses;
	if (mes && !f.meses.includes(mes)) throw new ErroPrevisto('O mês escolhido está fora do período do relatório.');
	const lim = Math.min(Math.max(inteiro(limit) || 50, 1), 500);
	const off = Math.max(inteiro(offset), 0);
	const nomes = new Map(todos.map((p) => [p.codigo, `${p.cod} - ${p.nome}`]));
	const dataIso = (d) => (d && String(d) > '1900-01-01' ? String(d).slice(0, 10) : '');
	const cabecalho = { conta: { codigo: plano.codigo, cod_contabil: plano.cod, nome: plano.nome, receita_despesa: plano.rd }, coluna: { chave: col.chave, titulo: col.titulo }, meses, ano, regime: f.regime };

	if (f.regime === 'competencia') {
		const filtros = {
			regime: 'competencia', situacao: f.situacao, periodos: meses.map((m) => `${ano}-${String(m).padStart(2, '0')}`),
			projetos: col.realizado.projetos, centrosCusto: col.realizado.centros, atividades: col.realizado.atividades,
		};
		const repl = { ...dre.substituicoes(filtros, col.realizado.filiais, ids), limit: lim, offset: off };
		const uniao = dre.sqlListaTitulos(filtros, col.realizado.filiais, { cartao: await dre.usaCartao(filtros) });
		const [[resumo], data] = await Promise.all([
			consultar(`SELECT COUNT(*) total, IFNULL(SUM(IF(t.origem = 'R', 1, -1) * t.considerado), 0) soma FROM (${uniao}) t`, repl),
			consultar(`SELECT t.* FROM (${uniao}) t ORDER BY t.periodo, t.origem DESC, t.vencimento, t.codigo LIMIT :limit OFFSET :offset`, repl),
		]);
		return {
			...cabecalho, tipo: 'titulos', total: n(resumo.total), soma: r2(daNatureza(plano.rd || 'R', Number(resumo.soma) || 0)),
			data: data.map((t) => ({
				origem: t.origem, codigo: n(t.codigo), documento: t.documento || '', parcela: t.parcela, filial: n(t.filial), pessoa: t.pessoa || '',
				plano: nomes.get(n(t.plano)) || String(t.plano), vencimento: dataIso(t.vencimento), competencia: t.competencia || '',
				data_pagamento: dataIso(t.data_pagamento), valor: r2(t.valor), valor_pago: r2(t.valor_pago),
				considerado: r2((t.origem === 'R' ? 1 : -1) * (Number(t.considerado) || 0)), rateio: n(t.rateio) === 1,
			})),
		};
	}

	// Caixa: lançamentos conciliados (com a parte do rateio do plano, quando houver)
	const ultimo = Math.max(...meses);
	const primeiro = Math.min(...meses);
	const p = await partesCaixa(req, col.realizado);
	const valor = "IF(MV.CREDITO_DEBITO = 'C', 1, -1) * ROUND(MV.VALOR, 2)";
	const campos = (planoExpr, valorExpr, rateio) => `SELECT MV.CODIGO codigo, MV.CONTA conta, TRIM(c.NOME) conta_nome, c.FILIAL filial, MV.DATA_MVTO data,
		MV.DATA_CONCILIACAO data_conciliacao, LEFT(TRIM(MV.HISTORICO), 200) historico, MV.CREDITO_DEBITO cd,
		ROUND(MV.VALOR, 2) valor, ${valorExpr} considerado, ${planoExpr} plano, ${rateio ? 1 : 0} rateio`;
	const uniao = [
		`${campos('MV.CENTRO_CUSTO', valor, false)} ${p.semRateio}`,
		...(p.rateio ? [`${campos('ra.PLANO_ID', `${valor} * ${PROPORCAO}`, true)} ${p.comRateio}`, `${campos('MV.CENTRO_CUSTO', valor, false)} ${p.orfao}`] : []),
	].join('\nUNION ALL\n');
	const repl = { ...substituicoesCaixa(ano, { de: primeiro, ate: ultimo }, col.realizado, ids), limit: lim, offset: off };
	const [[resumo], data] = await Promise.all([
		consultar(`SELECT COUNT(*) total, IFNULL(SUM(t.considerado), 0) soma FROM (${uniao}) t`, repl),
		consultar(`SELECT t.* FROM (${uniao}) t ORDER BY t.data_conciliacao, t.codigo LIMIT :limit OFFSET :offset`, repl),
	]);
	return {
		...cabecalho, tipo: 'lancamentos', total: n(resumo.total), soma: r2(daNatureza(plano.rd || 'R', Number(resumo.soma) || 0)),
		data: data.map((l) => ({
			codigo: n(l.codigo), conta: n(l.conta), conta_nome: l.conta_nome || '', filial: n(l.filial), data: dataIso(l.data),
			data_conciliacao: dataIso(l.data_conciliacao), historico: l.historico || '', credito_debito: l.cd,
			valor: r2(l.valor), considerado: r2(l.considerado), plano: nomes.get(n(l.plano)) || String(l.plano), rateio: n(l.rateio) === 1,
		})),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Opções da tela

async function opcoes(req, acesso) {
	const visiveis = consultaCenario.empresasVisiveis(acesso);
	const [cenarios, centros, empresas] = await Promise.all([
		consultar(`SELECT C.CODIGO codigo, TRIM(C.NOME) nome, C.ANO ano, C.FILIAL filial, C.LIG_ID_CENTROCUSTO centro, C.TETO_GASTOS teto,
				COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), TRIM(E.NOME_REDUZ)) empresa, TRIM(CC.NOME) centro_nome
			FROM ${PRI()}.cenarios C
			LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = C.FILIAL AND C.FILIAL > 0
			LEFT JOIN ${PRI()}.centro_custo CC ON CC.CODIGO = C.LIG_ID_CENTROCUSTO AND C.LIG_ID_CENTROCUSTO > 0
			WHERE C.CODIGO > 0 AND ${visiveis} ORDER BY C.ANO DESC, C.NOME, C.CODIGO DESC LIMIT 2000`),
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.centro_custo WHERE CODIGO > 0 ORDER BY NOME`),
		consultar(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) nome FROM ${PRI()}.empresas
			WHERE IFNULL(ATIVO, 'S') = 'S' ${Array.isArray(acesso.filiais) ? (acesso.filiais.length ? `AND FILIAL IN (${acesso.filiais.map(Number).join(',')})` : 'AND 1 = 0') : ''} ORDER BY FILIAL`),
	]);
	return {
		cenarios: cenarios.map((c) => ({
			codigo: n(c.codigo), nome: c.nome || '', ano: n(c.ano), filial: n(c.filial), empresa: n(c.filial) ? (c.empresa || `Empresa ${c.filial}`) : 'Todas as empresas',
			centro: n(c.centro), centro_nome: c.centro_nome || '', teto_gastos: c.teto === 'S' ? 'S' : 'N',
		})),
		centros: centros.map((c) => ({ codigo: n(c.codigo), nome: c.nome || '' })),
		empresas: empresas.map((e) => ({ filial: n(e.filial), nome: e.nome || `Empresa ${e.filial}` })),
		todas_empresas: !Array.isArray(acesso.filiais),
	};
}

module.exports = {
	ErroPrevisto, VISOES, REGIMES, SITUACOES, TIPOS_CONTA, NOMES_MESES, MAX_CENARIOS, MAX_CENTROS,
	lerFiltros, calcular, detalhes, opcoes, montar, analiseVertical, diferenca, percentual,
	_limparCache: () => { rateioExiste = new Map(); },
};
