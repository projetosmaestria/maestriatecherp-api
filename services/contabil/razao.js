const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const lotes = require('./lote');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil > Relatório razão (SAX desktop: CONTABIL/forms_relatorio/u_relRazaoContabil.pas e o relatório
 * relatorioRazaoContabil.fr3, com as correções do commit 3fe4df6d7 do desktop): só leitura.
 *
 * Cada conta (por empresa) com lançamentos no período: saldo anterior, débitos, créditos e saldo final, e o razão da
 * conta (lançamento a lançamento, com a contrapartida, o histórico e o saldo depois de cada um). Regras, como o
 * desktop corrigido:
 *   - período pela competência do LOTE (ano e mês), pelas datas de lançamento do lote ou pelos dois juntos;
 *   - empresa: uma ou todas as liberadas ao usuário (cada conta sai por empresa); com o parâmetro "Exigir a empresa nos
 *     cadastros" a empresa é obrigatória;
 *   - conta: só ela; com "incluir contrapartidas", também as contas que tiveram lançamento com ela no período, cada uma
 *     com todos os seus lançamentos do período (como o desktop);
 *   - saldo anterior: o saldo gravado na última competência ENCERRADA da empresa antes do início do período
 *     (contabil_saldos, gravado pela apuração/encerramento) mais os lançamentos depois dela até antes do período; a
 *     conta de resultado (tipo R) parte do zero, pois é zerada na apuração. Sem competência encerrada, soma todos os
 *     lançamentos anteriores ao período;
 *   - o saldo é tratado com o crédito positivo (crédito soma, débito subtrai) e mostrado em valor com D (devedor) ou C
 *     (credor); saldo zero mostra a natureza da conta;
 *   - lançamentos sem conta (código 0) não entram; conta que não existe nos planos aparece com o código.
 */

const ORDENS = { contabil: 'Código contábil', reduzido: 'Código reduzido', nome: 'Nome da conta' };
const MAX_LANCAMENTOS_CONTA = 20000;
const MAX_EXPORTACAO = 100000;
const MESES = competenciaFiltros.MESES;

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const texto = (v) => String(v ?? '').trim();
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const mesAno = (aaaamm) => `${String(aaaamm % 100).padStart(2, '0')}/${Math.floor(aaaamm / 100)}`;
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const chave = (filial, conta) => `${filial}:${conta}`;
const { ErroLote } = lotes;

/** Competência "AAAA-MM", "MM/AAAA" ou "M/AAAA" em aaaamm; 0 se vazia; NaN se inválida. */
function lerCompetencia(v) {
	const t = texto(v);
	if (!t) return 0;
	let m = t.match(/^(\d{4})-(\d{1,2})$/);
	if (m) m = [m[0], m[2], m[1]];
	else m = t.match(/^(\d{1,2})\s*[/-]\s*(\d{4})$/);
	if (!m) return NaN;
	const mes = Number(m[1]);
	const ano = Number(m[2]);
	return mes >= 1 && mes <= 12 && ano > 1900 && ano < 2100 ? ano * 100 + mes : NaN;
}

/** Saldo com o crédito positivo → { valor, dc }; zero fica com a natureza da conta. */
function comNatureza(saldoCentavos, natureza) {
	if (saldoCentavos > 0) return { valor: reais(saldoCentavos), dc: 'C' };
	if (saldoCentavos < 0) return { valor: reais(-saldoCentavos), dc: 'D' };
	return { valor: 0, dc: natureza === 'C' ? 'C' : 'D' };
}

async function empresaDoFiltro(filial) {
	const [e] = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome FROM empresas e WHERE e.FILIAL = :filial`, { filial });
	return e ? { filial: Number(e.filial), nome: e.nome ? String(e.nome).trim() : '' } : null;
}

/** Conta do plano contábil (ou, sem ela, do plano financeiro); null se não existir em nenhum. */
async function contaDoPlano(codigo) {
	const info = await informacoesDasContas([codigo]);
	return info.get(codigo) && info.get(codigo).existe ? info.get(codigo) : null;
}

/**
 * Lê e confere os filtros (os mesmos da tela, do razão de uma conta e da exportação); lança ErroLote('invalido') com
 * a lista completa dos problemas.
 */
async function lerFiltros(req, q) {
	const problemas = [];
	const filialPedida = inteiro(q.filial);
	const filial = filialPedida > 0 ? filialPedida : 0;
	let empresa = null;
	if (!filial && (await lotes.exigirEmpresa())) {
		problemas.push('Selecione a empresa (o parâmetro "Exigir a empresa nos cadastros" está ligado).');
	}
	if (filial) {
		empresa = await empresaDoFiltro(filial);
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}

	const competencia = lerCompetencia(q.competencia);
	if (Number.isNaN(competencia)) problemas.push('Informe a competência no formato mês/ano (ex.: 03/2026).');
	const temData = texto(q.data_inicial) !== '' || texto(q.data_final) !== '';
	const dataInicial = lotes.lerData(q.data_inicial);
	const dataFinal = lotes.lerData(q.data_final);
	if (temData) {
		if (!dataInicial) problemas.push('Informe a data inicial.');
		if (!dataFinal) problemas.push('Informe a data final.');
		if (dataInicial && dataFinal && dataInicial > dataFinal) problemas.push('A data inicial não pode ser maior que a data final.');
	}
	if (!competencia && !temData && !Number.isNaN(competencia)) problemas.push('Informe a competência ou o período (data inicial e final).');

	const conta = inteiro(q.conta) > 0 ? inteiro(q.conta) : 0;
	let contaInfo = null;
	if (conta) {
		contaInfo = await contaDoPlano(conta);
		if (!contaInfo) problemas.push(`A conta ${conta} não existe no plano de contas.`);
	}
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });

	const porCompetencia = competencia > 0;
	const porData = temData;
	// Início do período (aaaamm) para o saldo anterior: a competência escolhida ou o mês da data inicial
	const periodo = porCompetencia ? competencia : Number(dataInicial.slice(0, 4)) * 100 + Number(dataInicial.slice(5, 7));
	return {
		filial, empresa, competencia, porCompetencia, porData, dataInicial: porData ? dataInicial : null, dataFinal: porData ? dataFinal : null,
		periodo, conta, contaInfo, contrapartidas: conta > 0 && String(q.contrapartidas || '').toUpperCase() === 'S',
		ordem: ORDENS[q.ordem] ? q.ordem : 'contabil', texto: texto(q.texto).slice(0, 100),
	};
}

/** Texto do período, como no cabeçalho do relatório do desktop. */
function textoPeriodo(f) {
	const partes = [];
	if (f.porCompetencia) partes.push(`Competência ${mesAno(f.competencia)}`);
	if (f.porData) partes.push(`${dataBr(f.dataInicial)} a ${dataBr(f.dataFinal)}`);
	return partes.join(', lançamentos de ');
}

/** Condição do período (lote "lo") e os valores. */
function condicaoPeriodo(f) {
	const sql = [];
	const repl = {};
	if (f.porCompetencia) {
		sql.push('lo.EXERCICIO = :per_ano AND lo.COMPETENCIA = :per_mes');
		repl.per_ano = Math.floor(f.competencia / 100);
		repl.per_mes = f.competencia % 100;
	}
	if (f.porData) {
		sql.push('lo.DATA_LANCAMENTO BETWEEN :per_ini AND :per_fim');
		repl.per_ini = f.dataInicial;
		repl.per_fim = f.dataFinal;
	}
	return { sql: sql.join(' AND '), repl };
}

/** Lançamentos antes do início do período (para o saldo anterior), como o desktop corrigido. */
function condicaoAntes(f) {
	const comp = '(lo.EXERCICIO * 100 + lo.COMPETENCIA)';
	if (f.porCompetencia && f.porData) {
		return { sql: `(${comp} < :ant_periodo OR (${comp} = :ant_periodo AND lo.DATA_LANCAMENTO < :ant_ini))`, repl: { ant_periodo: f.periodo, ant_ini: f.dataInicial } };
	}
	if (f.porData) return { sql: 'lo.DATA_LANCAMENTO < :ant_ini', repl: { ant_ini: f.dataInicial } };
	return { sql: `${comp} < :ant_periodo`, repl: { ant_periodo: f.periodo } };
}

/** Empresa do filtro ou as liberadas ao usuário. */
async function condicaoEmpresa(req, f) {
	return `${f.filial ? ' AND lo.FILIAL = :emp_filial' : ''}${await filiais.condicao(req, 'lo.FILIAL')}`;
}

const DE_LANCAMENTOS = 'FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE WHERE m.ID_MVTO <> 0';

/**
 * Débitos, créditos e quantidade de lançamentos do período por empresa e conta. `lado(coluna)` devolve a condição da
 * conta em cada lado (a débito e a crédito).
 */
async function movimentoDoPeriodo(req, f, lado, replExtra = {}) {
	const periodo = condicaoPeriodo(f);
	const empresa = await condicaoEmpresa(req, f);
	const parte = (coluna, debito, credito) => `SELECT lo.FILIAL filial, ${coluna} conta, ${debito} debito, ${credito} credito
		${DE_LANCAMENTOS} AND ${periodo.sql}${empresa} AND ${coluna} > 0${lado(coluna)}`;
	return consultar(`SELECT x.filial, x.conta, SUM(x.debito) debitos, SUM(x.credito) creditos, COUNT(*) quantidade FROM (
		${parte('m.LIG_ID_DEBITO', 'm.VALOR', '0')}
		UNION ALL
		${parte('m.LIG_ID_CREDITO', '0', 'm.VALOR')}
	) x GROUP BY x.filial, x.conta`, { ...periodo.repl, emp_filial: f.filial, ...replExtra });
}

/** Contas (por empresa) do relatório com o movimento do período. */
async function contasDoPeriodo(req, f) {
	if (!f.conta) return movimentoDoPeriodo(req, f, () => '');
	if (!f.contrapartidas) return movimentoDoPeriodo(req, f, (coluna) => ` AND ${coluna} = :conta`, { conta: f.conta });
	// Com as contrapartidas: as contas dos lançamentos que têm a conta pedida, cada uma com todo o seu movimento
	const periodo = condicaoPeriodo(f);
	const empresa = await condicaoEmpresa(req, f);
	const pares = await consultar(`SELECT DISTINCT x.filial, x.conta FROM (
		SELECT lo.FILIAL filial, m.LIG_ID_DEBITO conta ${DE_LANCAMENTOS} AND ${periodo.sql}${empresa} AND (m.LIG_ID_DEBITO = :conta OR m.LIG_ID_CREDITO = :conta)
		UNION
		SELECT lo.FILIAL, m.LIG_ID_CREDITO ${DE_LANCAMENTOS} AND ${periodo.sql}${empresa} AND (m.LIG_ID_DEBITO = :conta OR m.LIG_ID_CREDITO = :conta)
	) x WHERE x.conta > 0`, { ...periodo.repl, emp_filial: f.filial, conta: f.conta });
	if (!pares.length) return [];
	const desejados = new Set(pares.map((p) => chave(Number(p.filial), Number(p.conta))));
	const contas = [...new Set(pares.map((p) => Number(p.conta)))];
	const linhas = await movimentoDoPeriodo(req, f, (coluna) => ` AND ${coluna} IN (:contas)`, { contas });
	return linhas.filter((l) => desejados.has(chave(Number(l.filial), Number(l.conta))));
}

/** Código contábil, nome, tipo e natureza das contas (plano contábil e, sem ele, plano financeiro). */
async function informacoesDasContas(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const [contabeis, financeiras] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, TRIM(NOME) nome, TIPO_CONTA tipo, DEB_CRE natureza, ANA_SIN ana_sin
			FROM plano_contabil WHERE CODIGO IN (:lista)`, { lista }),
		consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, TRIM(NOME) nome, TIPO_CONTA tipo FROM plano_financeiro WHERE CODIGO IN (:lista)', { lista }),
	]);
	const pc = new Map(contabeis.map((c) => [Number(c.codigo), c]));
	const pf = new Map(financeiras.map((c) => [Number(c.codigo), c]));
	for (const codigo of lista) {
		const a = pc.get(codigo) || {};
		const b = pf.get(codigo) || {};
		const tipo = a.tipo || b.tipo || '';
		mapa.set(codigo, {
			codigo,
			cod_contabil: a.cod_contabil || b.cod_contabil || '',
			nome: a.nome || b.nome || '',
			tipo,
			// Natureza: a do plano contábil; sem ela, passivo credor e as demais devedoras
			natureza: a.natureza === 'C' || a.natureza === 'D' ? a.natureza : (tipo === 'P' ? 'C' : 'D'),
			existe: pc.has(codigo) || pf.has(codigo),
		});
	}
	return mapa;
}

/**
 * Saldo anterior (centavos, crédito positivo) de cada par empresa/conta: saldo da última competência encerrada da
 * empresa antes do período (conta de resultado parte do zero) + lançamentos depois dela até antes do período.
 * Devolve Map(chave → { saldo, base }) com a base em aaaamm (0 sem competência encerrada).
 */
async function saldosAnteriores(f, pares, info) {
	const resultado = new Map();
	const porFilial = new Map();
	for (const p of pares) {
		if (!porFilial.has(p.filial)) porFilial.set(p.filial, []);
		porFilial.get(p.filial).push(p.conta);
	}
	if (!porFilial.size) return resultado;
	const lista = [...porFilial.keys()];
	const bases = await consultar(`SELECT FILIAL filial, MAX(EXERCICIO * 100 + COMPETENCIA) base FROM contabil_competencia
		WHERE STATUS = 'E' AND FILIAL IN (:lista) AND (EXERCICIO * 100 + COMPETENCIA) < :periodo GROUP BY FILIAL`, { lista, periodo: f.periodo });
	const basePorFilial = new Map(bases.map((b) => [Number(b.filial), Number(b.base) || 0]));
	const antes = condicaoAntes(f);

	for (const [filial, contas] of porFilial) {
		const base = basePorFilial.get(filial) || 0;
		const saldos = new Map();
		if (base > 0) {
			const gravados = await consultar(`SELECT LIG_ID_CONTA conta, IF(DEBCRE = 'C', SALDO, -SALDO) saldo FROM contabil_saldos
				WHERE FILIAL = :filial AND EXERCICIO = :ano AND COMPETENCIA = :mes AND LIG_ID_CONTA IN (:contas)`,
			{ filial, ano: Math.floor(base / 100), mes: base % 100, contas });
			for (const g of gravados) {
				const conta = Number(g.conta);
				const dados = info.get(conta);
				if (!dados || dados.tipo !== 'R') saldos.set(conta, centavos(g.saldo));
			}
		}
		const parte = (coluna, sinal) => `SELECT ${coluna} conta, ${sinal}m.VALOR valor ${DE_LANCAMENTOS} AND lo.FILIAL = :filial
			AND (lo.EXERCICIO * 100 + lo.COMPETENCIA) > :base AND ${antes.sql} AND ${coluna} IN (:contas)`;
		const movimento = await consultar(`SELECT x.conta, SUM(x.valor) saldo FROM (
			${parte('m.LIG_ID_DEBITO', '-')}
			UNION ALL
			${parte('m.LIG_ID_CREDITO', '')}
		) x GROUP BY x.conta`, { ...antes.repl, filial, base, contas });
		for (const m of movimento) {
			const conta = Number(m.conta);
			saldos.set(conta, (saldos.get(conta) || 0) + centavos(m.saldo));
		}
		for (const conta of contas) resultado.set(chave(filial, conta), { saldo: saldos.get(conta) || 0, base });
	}
	return resultado;
}

async function nomesDasEmpresas(lista) {
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome FROM empresas e WHERE e.FILIAL IN (:lista)`, { lista });
	return new Map(linhas.map((e) => [Number(e.filial), e.nome ? String(e.nome).trim() : '']));
}

// Ordem como o desktop (ORDER BY no banco): código contábil comparado como texto ("03.01" antes de "1.1")
function comparar(ordem) {
	const texto = (a, b) => String(a || '').localeCompare(String(b || ''), 'pt-BR', { sensitivity: 'base' });
	return (a, b) => {
		if (a.filial !== b.filial) return a.filial - b.filial;
		if (ordem === 'reduzido') return a.conta - b.conta;
		if (ordem === 'nome') return texto(a.nome, b.nome) || a.conta - b.conta;
		return texto(a.cod_contabil, b.cod_contabil) || a.conta - b.conta;
	};
}

function confereBusca(busca) {
	const t = semAcento(busca);
	if (!t) return () => true;
	return (c) => String(c.conta) === t || semAcento(c.cod_contabil).includes(t) || semAcento(c.nome).includes(t);
}

/** De onde vem o saldo anterior, para a tela e o relatório (conta de resultado não usa o saldo encerrado). */
function textoBase(base, tipo) {
	if (!base) return 'lançamentos até o início do período';
	if (tipo === 'R') return `conta de resultado: lançamentos depois de ${mesAno(base)} até o início do período`;
	return `saldo de ${mesAno(base)} + lançamentos até o início do período`;
}

/** Linha do resumo de uma conta numa empresa (movimento do período + saldo anterior). */
function montarConta(filial, conta, movimento, dados, anterior, empresaNome) {
	const d = dados || { cod_contabil: '', nome: '', tipo: '', natureza: 'D', existe: false };
	const a = anterior || { saldo: 0, base: 0 };
	const debitos = centavos(movimento.debitos);
	const creditos = centavos(movimento.creditos);
	const final = a.saldo + creditos - debitos;
	const saldoAnterior = comNatureza(a.saldo, d.natureza);
	const saldoFinal = comNatureza(final, d.natureza);
	return {
		chave: chave(filial, conta),
		filial,
		empresa_nome: empresaNome || '',
		conta,
		cod_contabil: d.cod_contabil,
		nome: d.nome || (d.existe ? '' : `Conta ${conta} (não está no plano de contas)`),
		no_plano: d.existe,
		tipo: d.tipo,
		natureza: d.natureza,
		saldo_anterior: saldoAnterior.valor,
		saldo_anterior_dc: saldoAnterior.dc,
		saldo_anterior_sinal: reais(a.saldo),
		base: a.base ? mesAno(a.base) : null,
		base_texto: textoBase(a.base, d.tipo),
		debitos: reais(debitos),
		creditos: reais(creditos),
		saldo_final: saldoFinal.valor,
		saldo_final_dc: saldoFinal.dc,
		saldo_final_sinal: reais(final),
		quantidade: Number(movimento.quantidade) || 0,
	};
}

/**
 * GET /contabil_razao — resumo por conta: uma linha por empresa e conta com saldo anterior, débitos, créditos, saldo
 * final e quantidade de lançamentos, mais os totais.
 */
async function resumo(req, q, filtrosLidos = null) {
	const f = filtrosLidos || (await lerFiltros(req, q));
	const movimento = await contasDoPeriodo(req, f);
	const info = await informacoesDasContas(movimento.map((m) => m.conta));
	const pares = movimento.map((m) => ({ filial: Number(m.filial), conta: Number(m.conta) }));
	const [anteriores, empresas] = await Promise.all([
		saldosAnteriores(f, pares, info),
		nomesDasEmpresas([...new Set(pares.map((p) => p.filial))]),
	]);
	const confere = confereBusca(f.texto);
	const contas = movimento.map((m) => {
		const filial = Number(m.filial);
		const conta = Number(m.conta);
		return montarConta(filial, conta, m, info.get(conta), anteriores.get(chave(filial, conta)), empresas.get(filial));
	}).filter(confere).sort(comparar(f.ordem));

	const soma = (campo) => reais(contas.reduce((t, c) => t + centavos(c[campo]), 0));
	return {
		total: contas.length,
		quantidade: contas.reduce((t, c) => t + c.quantidade, 0),
		debitos: soma('debitos'),
		creditos: soma('creditos'),
		periodo_texto: textoPeriodo(f),
		empresa: f.empresa,
		conta: f.contaInfo ? { codigo: f.contaInfo.codigo, cod_contabil: f.contaInfo.cod_contabil, nome: f.contaInfo.nome } : null,
		ordem_nome: ORDENS[f.ordem],
		data: contas,
	};
}

const SELECT_LANCAMENTO = `m.ID_MVTO numero, lo.FILIAL filial, lo.ID_LOTE lote, m.LIG_ID_DEBITO debito, m.LIG_ID_CREDITO credito, m.VALOR valor,
	TRIM(m.HISTORICO) complemento, TRIM(h.DESCRICAO) historico_padrao, TRIM(lo.HISTORICO) historico_lote,
	${competenciaFiltros.dataSql('lo.DATA_LANCAMENTO')} data_lancamento, lo.EXERCICIO exercicio, lo.COMPETENCIA mes,
	IF(m.STATUS = 'E' OR lo.STATUS = 'E', 'E', 'A') situacao`;

/**
 * Lançamentos do período das contas pedidas (pares empresa/conta), na ordem do desktop (data do lançamento e número),
 * com a contrapartida e o saldo depois de cada um. Devolve Map(chave → lista).
 */
async function lancamentosDasContas(req, f, contas) {
	const porChave = new Map(contas.map((c) => [c.chave, []]));
	if (!contas.length) return porChave;
	const periodo = condicaoPeriodo(f);
	const empresa = await condicaoEmpresa(req, f);
	const codigos = [...new Set(contas.map((c) => c.conta))];
	const filiaisPedidas = [...new Set(contas.map((c) => c.filial))];
	const linhas = await consultar(`SELECT ${SELECT_LANCAMENTO}
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		LEFT JOIN contabil_historico h ON h.ID_HISTORICO = m.LIG_ID_HISTORICO AND m.LIG_ID_HISTORICO > 0
		WHERE m.ID_MVTO <> 0 AND ${periodo.sql}${empresa} AND lo.FILIAL IN (:filiais_pedidas)
		AND (m.LIG_ID_DEBITO IN (:codigos) OR m.LIG_ID_CREDITO IN (:codigos))
		ORDER BY lo.DATA_LANCAMENTO, m.ID_MVTO`, { ...periodo.repl, emp_filial: f.filial, filiais_pedidas: filiaisPedidas, codigos });
	const nomes = await informacoesDasContas(linhas.flatMap((l) => [l.debito, l.credito]));
	const saldo = new Map(contas.map((c) => [c.chave, centavos(c.saldo_anterior_sinal)]));
	const natureza = new Map(contas.map((c) => [c.chave, c.natureza]));
	const contrapartida = (codigo) => {
		const n = nomes.get(Number(codigo)) || {};
		return { codigo: Number(codigo) || 0, cod_contabil: n.cod_contabil || '', nome: n.nome || '' };
	};
	const linha = (l, k, ehDebito) => {
		const valor = centavos(l.valor);
		const atual = saldo.get(k) + (ehDebito ? -valor : valor);
		saldo.set(k, atual);
		const s = comNatureza(atual, natureza.get(k));
		return {
			numero: Number(l.numero),
			lote: Number(l.lote),
			data_lancamento: l.data_lancamento || null,
			competencia: `${String(Number(l.mes) || 0).padStart(2, '0')}/${Number(l.exercicio) || 0}`,
			contrapartida: contrapartida(ehDebito ? l.credito : l.debito),
			historico: l.complemento || l.historico_padrao || l.historico_lote || '',
			historico_lote: l.historico_lote || '',
			debito: ehDebito ? reais(valor) : 0,
			credito: ehDebito ? 0 : reais(valor),
			saldo: s.valor,
			saldo_dc: s.dc,
			situacao: l.situacao,
		};
	};
	for (const l of linhas) {
		const filial = Number(l.filial);
		const kd = chave(filial, Number(l.debito));
		const kc = chave(filial, Number(l.credito));
		if (porChave.has(kd)) porChave.get(kd).push(linha(l, kd, true));
		if (porChave.has(kc) && kc !== kd) porChave.get(kc).push(linha(l, kc, false));
	}
	return porChave;
}

/**
 * GET /contabil_razao/conta/:conta — o razão de uma conta numa empresa (filial_conta, a da linha do resumo), com os
 * mesmos filtros de período. 404 se a conta não tiver lançamentos no período ou a empresa não for liberada.
 */
async function razaoDaConta(req, codigoConta, q) {
	const f = await lerFiltros(req, { ...q, conta: '', contrapartidas: '', texto: '' });
	const conta = inteiro(codigoConta);
	const filial = inteiro(q.filial_conta);
	if (!(conta > 0) || !(filial >= 0) || (f.filial && f.filial !== filial) || !(await filiais.liberada(req, filial))) {
		throw new ErroLote('nao_encontrado', 'Conta não encontrada no período.');
	}
	const soConta = { ...f, filial, conta, contrapartidas: false };
	// Empresa 0 (lotes antigos sem empresa): filtra pela própria conta
	const movimento = await movimentoDoPeriodo(req, { ...soConta, filial: 0 }, (coluna) => ` AND ${coluna} = :conta AND lo.FILIAL = :filial_conta`,
		{ conta, filial_conta: filial });
	if (!movimento.length) throw new ErroLote('nao_encontrado', 'Conta sem lançamentos no período.');
	const info = await informacoesDasContas([conta]);
	const [anteriores, empresas] = await Promise.all([saldosAnteriores(soConta, [{ filial, conta }], info), nomesDasEmpresas([filial])]);
	const resumoConta = montarConta(filial, conta, movimento[0], info.get(conta), anteriores.get(chave(filial, conta)), empresas.get(filial));
	if (resumoConta.quantidade > MAX_LANCAMENTOS_CONTA) {
		throw new ErroLote('invalido', `A conta tem ${resumoConta.quantidade.toLocaleString('pt-BR')} lançamentos no período; a tela mostra até ${MAX_LANCAMENTOS_CONTA.toLocaleString('pt-BR')}. Escolha um período menor ou exporte o razão.`);
	}
	const lancamentos = (await lancamentosDasContas(req, { ...f, filial: 0 }, [resumoConta])).get(resumoConta.chave) || [];
	return { ...resumoConta, periodo_texto: textoPeriodo(f), lancamentos };
}

/**
 * GET /contabil_razao/completo — o razão inteiro (todas as contas do resumo, cada uma com os lançamentos), para a
 * exportação. Até `limite` lançamentos (padrão e máximo 100.000); acima disso responde 422 pedindo menos.
 */
async function completo(req, q) {
	const f = await lerFiltros(req, q);
	const dados = await resumo(req, q, f);
	const limite = Math.min(inteiro(q.limite) > 0 ? inteiro(q.limite) : MAX_EXPORTACAO, MAX_EXPORTACAO);
	if (dados.quantidade > limite) {
		throw new ErroLote('invalido', `O razão com esses filtros tem ${dados.quantidade.toLocaleString('pt-BR')} lançamentos; este formato sai com até ${limite.toLocaleString('pt-BR')} por vez. Escolha uma empresa, uma conta ou um período menor.`);
	}
	const porChave = await lancamentosDasContas(req, f, dados.data);
	return { ...dados, data: dados.data.map((c) => ({ ...c, lancamentos: porChave.get(c.chave) || [] })) };
}

/**
 * GET /contabil_razao/opcoes — empresas liberadas, a empresa e a competência iniciais (como o desktop: com "Exigir a
 * empresa nos cadastros", a do login; a competência é a seguinte à última encerrada no ano, ou o mês atual) e as ordens.
 */
async function opcoes(req) {
	const base = await lotes.opcoes(req);
	const dia = hoje();
	const ano = Number(dia.slice(0, 4));
	let competencia = `${dia.slice(0, 7)}`;
	if (base.filial_inicial > 0) {
		const [ultima] = await consultar(`SELECT MAX(EXERCICIO * 100 + COMPETENCIA) c FROM contabil_competencia
			WHERE FILIAL = :filial AND STATUS = 'E' AND EXERCICIO = :ano`, { filial: base.filial_inicial, ano });
		const c = Number(ultima && ultima.c) || 0;
		if (c > 0) {
			const seguinte = c % 100 === 12 ? (Math.floor(c / 100) + 1) * 100 + 1 : c + 1;
			competencia = `${Math.floor(seguinte / 100)}-${String(seguinte % 100).padStart(2, '0')}`;
		}
	}
	return {
		empresas: base.empresas,
		exigir_empresa: base.exigir_empresa,
		filial_inicial: base.filial_inicial,
		competencia_inicial: competencia,
		hoje: dia,
		ordens: Object.entries(ORDENS).map(([valor, texto]) => ({ valor, texto })),
		meses: MESES,
	};
}

module.exports = {
	ORDENS, MAX_LANCAMENTOS_CONTA, MAX_EXPORTACAO, lerCompetencia, comNatureza, lerFiltros, textoPeriodo, condicaoPeriodo, condicaoAntes,
	resumo, razaoDaConta, completo, opcoes,
};
