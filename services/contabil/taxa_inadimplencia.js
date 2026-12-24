const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const parametrosCliente = require('../../utils/parametros_cliente');
const { prefixo } = require('../../utils/banco_empresa');
const balancete = require('./balancete');
const lotes = require('./lote');

/*
 * Contábil > Taxa de inadimplência (SAX desktop: CONTABIL/u_relTaxaInadimplencia.pas, feito para o ALAC). Levantamento e
 * decisões em docs/contabil/taxa_inadimplencia/01_levantamento.md.
 *
 * Uma linha por mês do período, com as empresas escolhidas (só as liberadas ao usuário):
 *   faturamento do mês   lançamentos contábeis a débito nas contas do faturamento da empresa (parâmetro da empresa
 *                        inadimplencia_contas_faturamento; sintética soma as analíticas abaixo dela), pela competência
 *                        do lote, sem os lotes de apuração e encerramento (TIPO_LANCAMENTO A e E); uma coluna por empresa;
 *   faturamento 12 meses os 12 meses que terminam no mês (o desktop usava os 12 anteriores, sem o mês);
 *   vencido 12 meses     títulos a receber das empresas com competência na mesma janela, vencidos e sem pagamento no
 *                        fim do mês (posição histórica: título pago depois do fim do mês conta como vencido naquele
 *                        mês; o desktop olhava a situação de hoje, VALOR_PAGO = 0);
 *   taxa                 vencido 12 meses ÷ faturamento 12 meses × 100;
 *   vencido total        todos os títulos vencidos e sem pagamento no fim do mês, de qualquer competência;
 *   vencido ÷ média      vencido total ÷ (faturamento 12 meses ÷ 12) × 100 (a "Média" do desktop).
 * Vencido = vencimento até o último dia do mês e antes de hoje. Títulos agrupados em outro (AGRUP_DESTINO) ficam de
 * fora, como em Recebimentos. Mês com competência não encerrada em alguma das empresas sai provisório. Nada é gravado.
 */

const MAX_MESES = 36;
const MAX_TITULOS = 2000;
const COLUNA_CONTAS = 'inadimplencia_contas_faturamento';
const { ErroLote } = lotes;

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const fin = () => `${prefixo() || 'homologacao'}_financeiro`;
const pub = () => `${prefixo() || 'homologacao'}_publico`;
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const pct = (parte, todo) => (todo > 0 ? Math.round((parte / todo) * 10000) / 100 : null);

// ---------------------------------------------------------------------------------------------------------------------
// Períodos (aaaamm)

/** 'AAAA-MM' ou aaaamm → aaaamm (0 quando inválido). */
function periodoDe(valor) {
	const t = String(valor ?? '').trim();
	const m = /^(\d{4})-?(\d{2})$/.exec(t);
	if (!m) return 0;
	const ano = Number(m[1]);
	const mes = Number(m[2]);
	return ano > 1900 && ano < 2100 && mes >= 1 && mes <= 12 ? ano * 100 + mes : 0;
}
const somarMeses = (p, n) => {
	const total = Math.floor(p / 100) * 12 + (p % 100) - 1 + n;
	return Math.floor(total / 12) * 100 + (total % 12) + 1;
};
const mesesEntre = (a, b) => (Math.floor(b / 100) * 12 + (b % 100)) - (Math.floor(a / 100) * 12 + (a % 100));
/** Lista de aaaamm de `inicio` a `fim`. */
function listaPeriodos(inicio, fim) {
	const lista = [];
	for (let p = inicio; p <= fim; p = somarMeses(p, 1)) lista.push(p);
	return lista;
}
const textoPeriodo = (p) => `${String(p % 100).padStart(2, '0')}/${Math.floor(p / 100)}`;
const isoPeriodo = (p) => `${Math.floor(p / 100)}-${String(p % 100).padStart(2, '0')}`;
/** Último dia do mês aaaamm (AAAA-MM-DD). */
function fimDoMes(p) {
	const ano = Math.floor(p / 100);
	const mes = p % 100;
	const dia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
	return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}
/** Dia anterior (AAAA-MM-DD). */
function diaAnterior(iso) {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() - 1);
	return d.toISOString().slice(0, 10);
}
/** Limite do vencimento no mês: o último dia dele, mas só até ontem (o que vence hoje ainda não está vencido). */
const limiteVencimento = (p, hoje) => {
	const fim = fimDoMes(p);
	const ontem = diaAnterior(hoje);
	return fim < ontem ? fim : ontem;
};

// ---------------------------------------------------------------------------------------------------------------------
// Contas do faturamento (parâmetro da empresa)

/** Códigos de "13, 45" (sem repetir, só positivos). */
const codigosDe = (texto) => [...new Set(String(texto ?? '').split(/[\s,;]+/).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];

/** Map filial → [códigos] com o parâmetro das empresas; `existe` false quando a coluna ainda não foi criada. */
async function contasDasEmpresas(listaFiliais) {
	const [coluna] = await parametrosCliente.colunasExistentes('empresa_parametros', [COLUNA_CONTAS]).catch(() => []);
	const mapa = new Map(listaFiliais.map((f) => [f, []]));
	if (!coluna) return { existe: false, mapa };
	if (listaFiliais.length) {
		const linhas = await consultar(`SELECT empresa_id f, ${COLUNA_CONTAS} contas FROM empresa_parametros WHERE empresa_id IN (:filiais)`, { filiais: listaFiliais });
		for (const l of linhas) mapa.set(Number(l.f), codigosDe(l.contas));
	}
	return { existe: true, mapa };
}

/**
 * Analíticas cobertas por cada conta configurada: a própria (analítica) ou as analíticas abaixo da sintética.
 * Devolve { analiticas: Map(filial → Set), contas: Map(filial → [{ conta, cod_contabil, nome, existe }]) }.
 */
function expandirContas(mapa, plano) {
	const lista = [...plano.values()];
	const analiticas = new Map();
	const contas = new Map();
	for (const [filial, codigos] of mapa) {
		const set = new Set();
		const descr = [];
		for (const codigo of codigos) {
			const c = plano.get(codigo);
			if (!c) { descr.push({ conta: codigo, cod_contabil: '', nome: `Conta ${codigo} (não existe no plano)`, existe: false }); continue; }
			descr.push({ conta: codigo, cod_contabil: c.cod_contabil, nome: c.nome, sintetica: c.ana_sin === 'S', existe: true });
			if (c.ana_sin !== 'S') set.add(codigo);
			else for (const a of lista) if (a.ana_sin !== 'S' && a.cod_contabil && balancete.abaixoDe(a.cod_contabil, c.cod_contabil)) set.add(a.codigo);
		}
		analiticas.set(filial, set);
		contas.set(filial, descr);
	}
	return { analiticas, contas };
}

// ---------------------------------------------------------------------------------------------------------------------
// Filtros

/** Mês atual (aaaamm) pelo dia de hoje (AAAA-MM-DD). */
const periodoDeHoje = (hoje) => Number(hoje.slice(0, 4)) * 100 + Number(hoje.slice(5, 7));

/** Lê e confere os filtros; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q, hoje = balancete.hoje()) {
	const problemas = [];
	const atual = periodoDeHoje(hoje);
	const texto = Array.isArray(q.filiais) ? q.filiais.join(',') : String(q.filiais ?? q.filial ?? '');
	const pedidas = [...new Set(texto.split(',').map((x) => inteiro(x)).filter((n) => n > 0))];
	if (!pedidas.length) problemas.push('Escolha ao menos uma empresa.');
	const naoLiberadas = [];
	for (const f of pedidas) if (!(await filiais.liberada(req, f))) naoLiberadas.push(f);
	if (naoLiberadas.length) problemas.push(`${naoLiberadas.length > 1 ? 'As empresas' : 'A empresa'} ${naoLiberadas.join(', ')} não ${naoLiberadas.length > 1 ? 'estão liberadas' : 'está liberada'} para você (Colaboradores > Liberação de filial).`);
	const fim = q.fim ? periodoDe(q.fim) : atual;
	const inicio = q.inicio ? periodoDe(q.inicio) : somarMeses(fim || atual, -11);
	if (!inicio) problemas.push('Informe o mês inicial (mm/aaaa).');
	if (!fim) problemas.push('Informe o mês final (mm/aaaa).');
	if (inicio && fim) {
		if (inicio > fim) problemas.push('O mês inicial precisa ser anterior ou igual ao mês final.');
		else if (mesesEntre(inicio, fim) + 1 > MAX_MESES) problemas.push(`Escolha no máximo ${MAX_MESES} meses.`);
		if (fim > atual) problemas.push('O mês final não pode ser depois do mês atual.');
	}
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return { filiais: pedidas.sort((a, b) => a - b), inicio, fim, hoje };
}

// ---------------------------------------------------------------------------------------------------------------------
// Leituras

/** Débitos nas analíticas por empresa e competência do lote (aaaamm), sem A/E: Map(filial → Map(aaaamm → centavos)). */
async function faturamentoPorMes(analiticas, de, ate) {
	const todas = [...new Set([...analiticas.values()].flatMap((s) => [...s]))];
	const mapa = new Map([...analiticas.keys()].map((f) => [f, new Map()]));
	if (!todas.length) return mapa;
	const linhas = await consultar(`SELECT lo.FILIAL f, (lo.EXERCICIO * 100 + lo.COMPETENCIA) p, m.LIG_ID_DEBITO conta, SUM(m.VALOR) v
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.ID_MVTO <> 0 AND lo.FILIAL IN (:filiais) AND (lo.EXERCICIO * 100 + lo.COMPETENCIA) BETWEEN :de AND :ate
		AND COALESCE(m.TIPO_LANCAMENTO, 'D') NOT IN ('A', 'E') AND m.LIG_ID_DEBITO IN (:contas)
		GROUP BY lo.FILIAL, lo.EXERCICIO, lo.COMPETENCIA, m.LIG_ID_DEBITO`, { filiais: [...analiticas.keys()], de, ate, contas: todas });
	for (const l of linhas) {
		const f = Number(l.f);
		if (!analiticas.has(f) || !analiticas.get(f).has(Number(l.conta))) continue;
		const porMes = mapa.get(f);
		porMes.set(Number(l.p), (porMes.get(Number(l.p)) || 0) + centavos(l.v));
	}
	return mapa;
}

/** Competências encerradas (aaaamm) por empresa no intervalo: Map(filial → Set). */
async function encerradas(listaFiliais, de, ate) {
	const linhas = await consultar(`SELECT FILIAL f, (EXERCICIO * 100 + COMPETENCIA) p FROM contabil_competencia
		WHERE STATUS = 'E' AND FILIAL IN (:filiais) AND (EXERCICIO * 100 + COMPETENCIA) BETWEEN :de AND :ate`, { filiais: listaFiliais, de, ate });
	const mapa = new Map(listaFiliais.map((f) => [f, new Set()]));
	for (const l of linhas) if (mapa.has(Number(l.f))) mapa.get(Number(l.f)).add(Number(l.p));
	return mapa;
}

// Competência do título (MM/AAAA) como aaaamm; sem ela, o mês do vencimento
const COMPETENCIA_TITULO = `(CASE WHEN cr.COMPETENCIA REGEXP '^[0-9]{2}/[0-9]{4}$'
	THEN CAST(CONCAT(SUBSTRING(cr.COMPETENCIA, 4, 4), SUBSTRING(cr.COMPETENCIA, 1, 2)) AS UNSIGNED)
	ELSE CAST(DATE_FORMAT(cr.VENCIMENTO, '%Y%m') AS UNSIGNED) END)`;

/** Condição dos títulos vencidos e sem pagamento no fim do mês (replacements: filiais, limite, fim_mes). */
const VENCIDO_NO_MES = `cr.FILIAL IN (:filiais) AND IFNULL(cr.AGRUP_DESTINO, 0) = 0
	AND cr.VENCIMENTO > '1900-01-01' AND cr.VENCIMENTO <= :limite
	AND (cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01' OR cr.DATA_PGTO > :fim_mes)`;

/** Vencido nos 12 meses e vencido total de um mês, em centavos. */
async function vencidosDoMes(listaFiliais, p, hoje) {
	const [l] = await consultar(`SELECT
		IFNULL(SUM(IF(${COMPETENCIA_TITULO} BETWEEN :de AND :p, cr.VALOR, 0)), 0) v12,
		IFNULL(SUM(cr.VALOR), 0) vt, COUNT(*) qtd
		FROM ${fin()}.ct_receb cr WHERE ${VENCIDO_NO_MES}`,
	{ filiais: listaFiliais, limite: limiteVencimento(p, hoje), fim_mes: fimDoMes(p), de: somarMeses(p, -11), p });
	return { v12: centavos(l && l.v12), vt: centavos(l && l.vt), qtd: Number(l && l.qtd) || 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Montagem (sem banco)

/**
 * Linhas da taxa a partir dos dados lidos:
 *   periodos: [aaaamm]; filiais: [filial]; faturamento: Map(filial → Map(aaaamm → centavos)) desde 11 meses antes do
 *   início; vencidos: Map(aaaamm → { v12, vt, qtd }); fechadas: Map(filial → Set(aaaamm)).
 */
function montar({ periodos, filiais: lista, faturamento, vencidos, fechadas }) {
	const doMes = (f, p) => (faturamento.get(f) && faturamento.get(f).get(p)) || 0;
	const totalDoMes = (p) => lista.reduce((a, f) => a + doMes(f, p), 0);
	const linhas = periodos.map((p) => {
		let fat12 = 0;
		for (let i = 0; i < 12; i += 1) fat12 += totalDoMes(somarMeses(p, -i));
		const v = vencidos.get(p) || { v12: 0, vt: 0, qtd: 0 };
		const fechadaEmTodas = lista.every((f) => fechadas.get(f) && fechadas.get(f).has(p));
		return {
			periodo: isoPeriodo(p),
			rotulo: textoPeriodo(p),
			faturamento_empresas: Object.fromEntries(lista.map((f) => [f, reais(doMes(f, p))])),
			faturamento: reais(totalDoMes(p)),
			faturamento_12m: reais(fat12),
			vencido_12m: reais(v.v12),
			taxa: pct(v.v12, fat12),
			vencido_total: reais(v.vt),
			indice: pct(v.vt, fat12 / 12),
			titulos_vencidos: v.qtd,
			provisorio: !fechadaEmTodas,
		};
	});
	const comTaxa = linhas.filter((l) => l.taxa !== null);
	const ultima = linhas[linhas.length - 1] || null;
	return {
		linhas,
		resumo: {
			faturamento_periodo: reais(linhas.reduce((a, l) => a + centavos(l.faturamento), 0)),
			taxa_ultima: ultima ? ultima.taxa : null,
			taxa_media: comTaxa.length ? Math.round((comTaxa.reduce((a, l) => a + l.taxa, 0) / comTaxa.length) * 100) / 100 : null,
			taxa_maior: comTaxa.length ? comTaxa.reduce((m, l) => (l.taxa > m.taxa ? l : m)) : null,
			vencido_total_ultimo: ultima ? ultima.vencido_total : 0,
			indice_ultimo: ultima ? ultima.indice : null,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// Consultas

/** Nomes das empresas (FILIAL → nome fantasia). */
async function nomesDasEmpresas(listaFiliais) {
	if (!listaFiliais.length) return new Map();
	const linhas = await consultar('SELECT FILIAL f, TRIM(NOME_FANTASIA) n, TRIM(RAZAO_SOCIAL) r FROM empresas WHERE FILIAL IN (:filiais)', { filiais: listaFiliais });
	return new Map(linhas.map((l) => [Number(l.f), l.n || l.r || `Empresa ${l.f}`]));
}

/** GET /contabil_taxa_inadimplencia — a taxa mês a mês (filiais, inicio, fim). */
async function consultarTaxa(req, q) {
	const f = await lerFiltros(req, q);
	const periodos = listaPeriodos(f.inicio, f.fim);
	const desde = somarMeses(f.inicio, -11);
	const [config, plano, nomes, fechadas] = await Promise.all([
		contasDasEmpresas(f.filiais),
		balancete.planoDoBalancete({ todas: true }).then((l) => new Map(l.map((c) => [c.codigo, c]))),
		nomesDasEmpresas(f.filiais),
		encerradas(f.filiais, f.inicio, f.fim),
	]);
	const { analiticas, contas } = expandirContas(config.mapa, plano);
	const faturamento = await faturamentoPorMes(analiticas, desde, f.fim);
	const vencidos = new Map();
	for (const p of periodos) vencidos.set(p, await vencidosDoMes(f.filiais, p, f.hoje));
	const avisos = [];
	if (!config.existe) avisos.push('O parâmetro "Contas do faturamento" ainda não existe nesta base (peça ao suporte para aplicar o script do banco): o faturamento sai zerado.');
	else {
		const sem = f.filiais.filter((x) => !(contas.get(x) || []).some((c) => c.existe));
		if (sem.length) avisos.push(`Sem contas do faturamento configuradas (Empresas > Parâmetros da empresa > Regras das telas > Contábil: taxa de inadimplência): ${sem.map((x) => `${x} - ${nomes.get(x) || ''}`.trim()).join('; ')}. O faturamento dessas empresas sai zerado.`);
		const inexistentes = f.filiais.flatMap((x) => (contas.get(x) || []).filter((c) => !c.existe).map((c) => `${c.conta} (empresa ${x})`));
		if (inexistentes.length) avisos.push(`Contas configuradas que não existem no plano contábil: ${inexistentes.join(', ')}.`);
	}
	const montado = montar({ periodos, filiais: f.filiais, faturamento, vencidos, fechadas });
	return {
		filtros: { filiais: f.filiais, inicio: isoPeriodo(f.inicio), fim: isoPeriodo(f.fim) },
		periodo_texto: `${textoPeriodo(f.inicio)} a ${textoPeriodo(f.fim)}`,
		empresas: f.filiais.map((x) => ({ filial: x, nome: nomes.get(x) || `Empresa ${x}`, contas: contas.get(x) || [] })),
		provisorio: montado.linhas.some((l) => l.provisorio),
		avisos,
		hoje: f.hoje,
		...montado,
	};
}

/**
 * Títulos a receber de uma condição (alias cr; replacements com `limite` e `fim_mes`), do vencimento mais antigo, até
 * 2.000, com as regras de visibilidade de Recebimentos (`condicaoAcesso`); `ocultos` conta os que elas não deixam ver.
 * Usada também por services/contabil/condominio_publicidade.js.
 */
async function listarTitulos({ condicao, repl, condicaoAcesso = '' }) {
	const [todos, visiveis] = await Promise.all([
		consultar(`SELECT COUNT(*) qtd, IFNULL(SUM(cr.VALOR), 0) valor FROM ${fin()}.ct_receb cr WHERE ${condicao}`, repl),
		consultar(`SELECT COUNT(*) qtd, IFNULL(SUM(cr.VALOR), 0) valor FROM ${fin()}.ct_receb cr WHERE ${condicao}${condicaoAcesso}`, repl),
	]);
	const linhas = await consultar(`SELECT cr.CODIGO codigo, cr.FILIAL filial, TRIM(cr.DOCUMENTO) documento, cr.PARCELA parcela, cr.CLIENTE cliente,
		IFNULL(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente_nome, cr.COMPETENCIA competencia, cr.VENCIMENTO vencimento, cr.VALOR valor,
		IF(cr.DATA_PGTO > '1900-01-01', cr.DATA_PGTO, NULL) pago_em, DATEDIFF(:limite, cr.VENCIMENTO) + IF(:limite < :fim_mes, 1, 0) dias
		FROM ${fin()}.ct_receb cr LEFT JOIN ${pub()}.cad_clie c ON c.CODIGO = cr.CLIENTE
		WHERE ${condicao}${condicaoAcesso}
		ORDER BY cr.VENCIMENTO, cr.CODIGO LIMIT :max`, { ...repl, max: MAX_TITULOS });
	const data = (d) => (d ? (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10)) : null);
	const total = todos[0] || {};
	const vis = visiveis[0] || {};
	return {
		total: Number(vis.qtd) || 0,
		valor: Number(vis.valor) || 0,
		ocultos: Math.max((Number(total.qtd) || 0) - (Number(vis.qtd) || 0), 0),
		limite: MAX_TITULOS,
		data: linhas.map((l) => ({
			codigo: Number(l.codigo),
			filial: Number(l.filial),
			documento: l.documento || '',
			parcela: l.parcela || '',
			cliente: Number(l.cliente) || 0,
			cliente_nome: l.cliente_nome || '',
			competencia: l.competencia || '',
			vencimento: data(l.vencimento),
			valor: Number(l.valor) || 0,
			pago_em: data(l.pago_em),
			dias_atraso: Math.max(Number(l.dias) || 0, 0),
		})),
	};
}

/**
 * GET /contabil_taxa_inadimplencia/titulos — os títulos do vencido de um mês (filiais, periodo, tipo = '12m' ou 'total'),
 * com as regras de visibilidade de Recebimentos (`condicaoAcesso`). Até 2.000, do vencimento mais antigo.
 */
async function titulos(req, q, condicaoAcesso = '') {
	const f = await lerFiltros(req, { filiais: q.filiais, inicio: q.periodo, fim: q.periodo });
	const p = f.fim;
	const tipo = q.tipo === '12m' ? '12m' : 'total';
	const repl = { filiais: f.filiais, limite: limiteVencimento(p, f.hoje), fim_mes: fimDoMes(p), de: somarMeses(p, -11), p };
	const competencia = tipo === '12m' ? ` AND ${COMPETENCIA_TITULO} BETWEEN :de AND :p` : '';
	const lista = await listarTitulos({ condicao: `${VENCIDO_NO_MES}${competencia}`, repl, condicaoAcesso });
	return {
		periodo: isoPeriodo(p),
		rotulo: textoPeriodo(p),
		tipo,
		tipo_texto: tipo === '12m' ? 'Vencido nos 12 meses' : 'Vencido total',
		data_posicao: fimDoMes(p) < f.hoje ? fimDoMes(p) : f.hoje,
		...lista,
	};
}

/** GET /contabil_taxa_inadimplencia/opcoes — empresas liberadas, as escolhidas no início, o período padrão e as contas. */
async function opcoes(req) {
	const base = await lotes.opcoes(req);
	const hoje = balancete.hoje();
	const fim = periodoDeHoje(hoje);
	const lista = base.empresas.map((e) => Number(e.valor));
	const config = await contasDasEmpresas(lista);
	const comContas = lista.filter((f) => config.mapa.get(f).length);
	return {
		empresas: base.empresas.map((e) => ({ ...e, contas: (config.mapa.get(Number(e.valor)) || []).join(', ') })),
		filiais_iniciais: comContas.length ? comContas : (base.filial_inicial ? [base.filial_inicial] : lista.slice(0, 1)),
		parametro_existe: config.existe,
		inicio: isoPeriodo(somarMeses(fim, -11)),
		fim: isoPeriodo(fim),
		max_meses: MAX_MESES,
		hoje,
	};
}

module.exports = {
	MAX_MESES, MAX_TITULOS, ErroLote, periodoDe, somarMeses, listaPeriodos, fimDoMes, limiteVencimento, codigosDe, expandirContas,
	lerFiltros, montar, consultarTaxa, titulos, opcoes, listarTitulos, nomesDasEmpresas, isoPeriodo, textoPeriodo, COMPETENCIA_TITULO, VENCIDO_NO_MES,
};
