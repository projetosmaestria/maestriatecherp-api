const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil e Escrita > Relatórios gerenciais > Apuração do ICMS e Apuração do NCM (SAX desktop:
 * CONTABIL/ApuracaoICMS.pas e CONTABIL/ApuracaoNCM.pas). Só leitura.
 *
 * Notas consideradas nas duas (como o desktop): da empresa, não canceladas, de série que gera livro fiscal
 * (series.GERAR = 'S'), pela data de saída/entrada.
 *
 * Apuração do ICMS (competência = um mês), por CFOP, lida só do espelho fiscal (cad_nf_espelho e os itens, tributos e
 * serviços _espelho; decisão 15 da migração do SPED Fiscal, 12/12/2026). Notas do faturamento do período que ainda não
 * estão no espelho geram o aviso "período não sincronizado" (a apuração não as busca do faturamento):
 *   - complemento e conhecimento de frete (transação do tipo L ou H): os valores do cabeçalho da nota no CFOP da nota
 *     (valor contábil = total da nota, base e ICMS da nota, outras = total − base);
 *   - demais notas: os itens (mvto_produtos TIPO F) somados por CFOP do item: valor contábil = total dos itens, base e
 *     imposto de mvto_tributos, isentas ou não tributadas = itens com CST terminado em 30, 40 ou 41 (só com a empresa no
 *     regime normal; total − desconto + frete + seguro + outras despesas), outras = total − (base + isentas);
 *   - serviços da nota: total dos serviços − desconto, como "Outras", no CFOP do primeiro serviço;
 *   - item sem linha em mvto_tributos (gravado sem os impostos por item): a base e o ICMS do cabeçalho da nota que
 *     faltam nos itens são rateados entre esses itens pelo total de cada um (o desktop contava zero; decisão 5 de
 *     11/12/2026). A resposta diz quantas notas tiveram o rateio;
 *   - entradas = CFOP 1, 2 e 3; saídas = 5, 6 e 7 (pelo primeiro dígito do CFOP, não pela ordem de chegada como o
 *     desktop); subtotais por grupo (1.000, 2.000...), totais e saldo (créditos das entradas − débitos das saídas).
 *   O desktop guardava no máximo 10 CFOPs por nota; aqui não há limite.
 *
 * Apuração do NCM (período livre), por NCM do produto + CFOP do item: quantidade, total, descontos e total com
 * desconto (valor unitário × quantidade − desconto). Entrada, Saída ou Ambos (em Ambos as saídas somam e as entradas
 * subtraem, como o desktop). Só itens de nota (TIPO F; o desktop não filtrava o tipo, decisão 7).
 */

class ErroApuracao extends Error {
	constructor(tipo, mensagem, erros = []) {
		super(mensagem);
		this.tipo = tipo;
		this.erros = erros.length ? erros : [mensagem];
	}
}

const TIPOS_NCM = { A: 'Entradas e saídas', E: 'Entradas', S: 'Saídas' };
const GRUPOS = {
	1: 'Entradas do estado',
	2: 'Entradas de outros estados',
	3: 'Entradas do exterior',
	5: 'Saídas para o estado',
	6: 'Saídas para outros estados',
	7: 'Saídas para o exterior',
};
const ORDENS_NCM = { ncm: 'ncm', cfop: 'cfop', quantidade: 'qtde', total: 'totliq' };
const MAX_PAGINA = 500;

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? parseInt(v, 10) : NaN);
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const soDigitos = (v) => texto(v).replace(/\D/g, '');
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

function lerData(v) {
	const t = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T12:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : null;
}

function ultimoDia(competencia) {
	const [ano, mes] = competencia.split('-').map(Number);
	return new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
}

/** Empresa (liberada ao usuário) com os dados do cabeçalho do livro; acrescenta os problemas na lista. */
async function lerEmpresa(req, valor, problemas) {
	const filial = inteiro(valor);
	if (!(filial > 0)) {
		problemas.push('Escolha a empresa.');
		return null;
	}
	const [e] = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome, TRIM(e.RAZAO_SOCIAL) razao_social,
		TRIM(e.CNPJ) cnpj, TRIM(e.INSCRICAO) inscricao, e.REGIME_TRIBUT regime FROM empresas e WHERE e.FILIAL = :filial`, { filial });
	if (!e) {
		problemas.push(`A empresa ${filial} não existe.`);
		return null;
	}
	if (!(await filiais.liberada(req, filial))) {
		problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
		return null;
	}
	return {
		filial: Number(e.filial),
		nome: e.nome ? String(e.nome).trim() : '',
		razao_social: e.razao_social || '',
		cnpj: e.cnpj || '',
		inscricao: e.inscricao || '',
		regime: e.regime || '',
	};
}

/** Sufixo das tabelas do espelho fiscal (Apuração do ICMS). */
const ESPELHO = '_espelho';

/** Notas que entram nas duas apurações (apelidos N, S e T); JOIN_EXTRA entra antes do WHERE; TABELA: cad_nf ou o espelho. */
const notasSql = (joinExtra = '', tabela = 'cad_nf') => `FROM ${tabela} N
	JOIN series S ON S.CODIGO = N.SERIE
	LEFT JOIN transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
	${joinExtra}
	WHERE N.FILIAL = :filial AND N.CANCELADA = 'N' AND S.GERAR = 'S'
	AND N.DATA_SAIDA_ENTRADA >= :inicio AND N.DATA_SAIDA_ENTRADA <= :fim`;

/* ------------------------------------------------------------------------------------------------------------------ */
/* Apuração do ICMS                                                                                                   */
/* ------------------------------------------------------------------------------------------------------------------ */

async function lerFiltrosIcms(req, q) {
	const problemas = [];
	const empresa = await lerEmpresa(req, q.filial, problemas);
	const competencia = texto(q.competencia).slice(0, 7);
	if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) problemas.push('Informe a competência (mês e ano).');
	else if (competencia > hoje().slice(0, 7)) problemas.push('A competência não pode ser posterior ao mês atual.');
	const livro = inteiro(q.livro);
	if (texto(q.livro) !== '' && !(livro >= 0 && livro <= 999999)) problemas.push('O número do livro deve ser um número de 0 a 999999.');
	if (problemas.length) throw new ErroApuracao('invalido', problemas.join(' '), problemas);
	return {
		empresa,
		filial: empresa.filial,
		competencia,
		inicio: `${competencia}-01`,
		fim: ultimoDia(competencia),
		livro: Number.isNaN(livro) ? 0 : livro,
	};
}

/**
 * Valores de cada nota por CFOP (lista de { nota, cfop, valor, base, imposto, isento, outras, rateio }), com as regras
 * do desktop e o rateio do cabeçalho nos itens sem mvto_tributos.
 */
async function lancamentosIcms(f) {
	const repl = { filial: f.filial, inicio: f.inicio, fim: f.fim };
	const notas = await consultar(`SELECT N.CODIGO nota, TRIM(N.CFOP) cfop, N.TOTAL_NF total_nf, N.BASE_ICMS base, N.VALOR_ICMS icms,
			N.TOTAL_SERVICOS servicos, N.DESC_SERV desc_servicos, T.TIPO tipo, TRIM(MS.CFOP) cfop_servico
		${notasSql(`LEFT JOIN mvto_servicos${ESPELHO} MS ON MS.CHAVE_MVTO = N.CODIGO AND MS.ITEM = 1`, `cad_nf${ESPELHO}`)}`, repl);

	const normal = f.empresa.regime === 'N' ? 1 : 0;
	const itens = await consultar(`SELECT MP.CHAVE_MVTO nota, TRIM(MP.CFOP) cfop, SUM(MP.TOTAL) total,
			SUM(COALESCE(TB.BASE_ICMS, 0)) base, SUM(COALESCE(TB.VALOR_ICMS, 0)) icms,
			SUM(TB.CHAVE_MVTO IS NULL) sem_tributos, SUM(IF(TB.CHAVE_MVTO IS NULL, MP.TOTAL, 0)) total_sem_tributos,
			SUM(IF(:normal = 1 AND MP.CST REGEXP '[0-9]' AND RIGHT(TRIM(MP.CST), 2) IN ('30', '40', '41'),
				MP.TOTAL - MP.VALOR_DESCONTO + MP.FRETE + MP.SEGURO + MP.OUTRAS_DESP, 0)) isento
		${notasSql(`JOIN mvto_produtos${ESPELHO} MP ON MP.CHAVE_MVTO = N.CODIGO AND MP.TIPO = 'F'
	LEFT JOIN mvto_tributos${ESPELHO} TB ON TB.CHAVE_MVTO = MP.CHAVE_MVTO AND TB.ITEM = MP.ITEM`, `cad_nf${ESPELHO}`)}
		AND (T.TIPO IS NULL OR T.TIPO NOT IN ('L', 'H'))
		GROUP BY MP.CHAVE_MVTO, TRIM(MP.CFOP)`, { ...repl, normal });

	const porNota = new Map();
	for (const i of itens) {
		const nota = Number(i.nota);
		if (!porNota.has(nota)) porNota.set(nota, []);
		porNota.get(nota).push({
			cfop: i.cfop || '', total: n(i.total), base: n(i.base), imposto: n(i.icms), isento: n(i.isento),
			semTributos: n(i.sem_tributos), totalSemTributos: n(i.total_sem_tributos),
		});
	}

	const lancamentos = [];
	for (const nf of notas) {
		const nota = Number(nf.nota);
		if (nf.tipo === 'L' || nf.tipo === 'H') {
			const valor = n(nf.total_nf);
			const base = n(nf.base);
			lancamentos.push({ nota, cfop: nf.cfop || '', valor, base, imposto: n(nf.icms), isento: 0, outras: Math.max(valor - base, 0), rateio: false });
			continue;
		}
		const grupos = porNota.get(nota) || [];
		// Rateio só quando há item sem impostos e o cabeçalho tem base ou ICMS que os itens não explicam
		const faltaBase = Math.max(n(nf.base) - grupos.reduce((s, g) => s + g.base, 0), 0);
		const faltaIcms = Math.max(n(nf.icms) - grupos.reduce((s, g) => s + g.imposto, 0), 0);
		const comRateio = grupos.some((g) => g.semTributos > 0) && (faltaBase > 0.004 || faltaIcms > 0.004);
		if (comRateio) {
			const peso = grupos.reduce((s, g) => s + g.totalSemTributos, 0);
			for (const g of grupos) {
				const parte = peso > 0 ? g.totalSemTributos / peso : 0;
				g.base += faltaBase * parte;
				g.imposto += faltaIcms * parte;
			}
		}
		for (const g of grupos) {
			lancamentos.push({
				nota, cfop: g.cfop, valor: g.total, base: g.base, imposto: g.imposto, isento: g.isento,
				outras: Math.max(g.total - (g.base + g.isento), 0), rateio: comRateio && g.semTributos > 0,
			});
		}
		if (n(nf.servicos) > 0) {
			const valor = n(nf.servicos) - n(nf.desc_servicos);
			lancamentos.push({ nota, cfop: nf.cfop_servico || '', valor, base: 0, imposto: 0, isento: 0, outras: valor, rateio: false });
		}
	}
	return lancamentos;
}

/**
 * Notas do faturamento do período (mesmas regras da apuração) que ainda não estão no espelho fiscal, com o aviso
 * para a tela e o relatório ("período não sincronizado" quando o espelho não tem nenhuma nota do período).
 */
async function conferirEspelho(f) {
	const repl = { filial: f.filial, inicio: f.inicio, fim: f.fim };
	const [[fora], [dentro]] = await Promise.all([
		consultar(`SELECT COUNT(*) n ${notasSql()} AND NOT EXISTS (SELECT 1 FROM cad_nf${ESPELHO} E WHERE E.CODIGO = N.CODIGO)`, repl),
		consultar(`SELECT COUNT(*) n ${notasSql('', `cad_nf${ESPELHO}`)}`, repl),
	]);
	const pendentes = Number(fora && fora.n) || 0;
	const noEspelho = Number(dentro && dentro.n) || 0;
	let mensagem = '';
	if (pendentes) {
		mensagem = noEspelho
			? `${pendentes === 1 ? 'Uma nota do faturamento' : `${pendentes} notas do faturamento`} desta competência ainda não ${pendentes === 1 ? 'está' : 'estão'} no espelho fiscal: sincronize em Espelho fiscal para a apuração ficar completa.`
			: 'Período não sincronizado: as notas desta competência ainda não estão no espelho fiscal. Sincronize em Espelho fiscal para apurar o ICMS.';
	}
	return { pendentes, no_espelho: noEspelho, mensagem };
}

/** Grupo do CFOP pelo primeiro dígito: 1, 2, 3 (entradas), 5, 6, 7 (saídas) ou 0 (não identificado). */
function grupoCfop(cfop) {
	const d = Number(soDigitos(cfop).charAt(0));
	return GRUPOS[d] ? d : 0;
}

/** Descrição do CFOP em regras_cfop pelo sentido e pelos três últimos dígitos (Cad.DescrCFOP do desktop). */
async function descricoesCfop(lista) {
	const chaves = new Map();
	for (const cfop of lista) {
		const partes = texto(cfop).split('/').map((p) => soDigitos(p)).filter((p) => p.length >= 4);
		chaves.set(cfop, partes.map((p) => ({ entSai: ['1', '2', '3'].includes(p.charAt(0)) ? 'E' : 'S', codigo: p.slice(-3) })));
	}
	const codigos = [...new Set([...chaves.values()].flat().map((c) => c.codigo))];
	const descricoes = new Map();
	if (codigos.length) {
		const linhas = await consultar(`SELECT ENT_SAI ent_sai, CFOP cfop, TRIM(DESCRICAO) descricao FROM ${bancoEmpresa.banco('publico')}.regras_cfop
			WHERE CFOP IN (:codigos) ORDER BY CODIGO`, { codigos });
		for (const l of linhas) {
			const chave = `${l.ent_sai}${l.cfop}`;
			// Várias regras do mesmo CFOP: vale a descrição da primeira (menor código)
			if (l.descricao && !descricoes.has(chave)) descricoes.set(chave, l.descricao);
		}
	}
	const resultado = {};
	for (const [cfop, partes] of chaves) {
		resultado[cfop] = partes.map((p) => descricoes.get(`${p.entSai}${p.codigo}`) || '').filter(Boolean).join(' / ');
	}
	return resultado;
}

const CAMPOS_VALOR = ['valor', 'base', 'imposto', 'isento', 'outras'];
const somaVazia = () => ({ valor: 0, base: 0, imposto: 0, isento: 0, outras: 0 });
function somar(destino, origem) {
	for (const c of CAMPOS_VALOR) destino[c] += origem[c];
	return destino;
}
const arredondar = (s) => ({ valor: r2(s.valor), base: r2(s.base), imposto: r2(s.imposto), isento: r2(s.isento), outras: r2(s.outras) });

/**
 * GET /contabil_apuracao_icms — registro de apuração do ICMS da competência: linhas por CFOP (entradas, saídas e as de
 * CFOP não identificado), subtotais por grupo, totais, créditos, débitos e saldo.
 */
async function consultarIcms(req, q = {}) {
	const f = await lerFiltrosIcms(req, q);
	const [lancamentos, espelho] = await Promise.all([lancamentosIcms(f), conferirEspelho(f)]);

	const porCfop = new Map();
	const notasRateadas = new Set();
	for (const l of lancamentos) {
		if (!porCfop.has(l.cfop)) porCfop.set(l.cfop, { ...somaVazia(), notas: new Set() });
		const linha = porCfop.get(l.cfop);
		somar(linha, l);
		linha.notas.add(l.nota);
		if (l.rateio) notasRateadas.add(l.nota);
	}
	const descricoes = await descricoesCfop([...porCfop.keys()]);
	const linhas = [...porCfop.entries()]
		.map(([cfop, s]) => ({ cfop, descricao: descricoes[cfop] || '', grupo: grupoCfop(cfop), notas: s.notas.size, ...arredondar(s) }))
		.sort((a, b) => a.grupo - b.grupo || Number(soDigitos(a.cfop) || 0) - Number(soDigitos(b.cfop) || 0) || a.cfop.localeCompare(b.cfop));

	const subtotais = {};
	for (const g of Object.keys(GRUPOS)) subtotais[g] = { grupo: Number(g), descricao: GRUPOS[g], ...somaVazia() };
	for (const l of linhas) if (l.grupo) somar(subtotais[l.grupo], l);
	for (const g of Object.keys(subtotais)) Object.assign(subtotais[g], arredondar(subtotais[g]));
	const total = (grupos) => arredondar(grupos.reduce((s, g) => somar(s, subtotais[g]), somaVazia()));
	const totalEntradas = total([1, 2, 3]);
	const totalSaidas = total([5, 6, 7]);
	const saldo = r2(totalEntradas.imposto - totalSaidas.imposto);

	return {
		empresa: f.empresa,
		competencia: f.competencia,
		competencia_texto: `${f.competencia.slice(5, 7)}/${f.competencia.slice(0, 4)}`,
		periodo: { inicio: f.inicio, fim: f.fim },
		livro: f.livro,
		entradas: linhas.filter((l) => [1, 2, 3].includes(l.grupo)),
		saidas: linhas.filter((l) => [5, 6, 7].includes(l.grupo)),
		outros: linhas.filter((l) => !l.grupo),
		subtotais,
		total_entradas: totalEntradas,
		total_saidas: totalSaidas,
		creditos: totalEntradas.imposto,
		debitos: totalSaidas.imposto,
		saldo,
		saldo_texto: saldo >= 0 ? 'Saldo credor' : 'Saldo devedor (a recolher)',
		notas: new Set(lancamentos.map((l) => l.nota)).size,
		notas_rateadas: notasRateadas.size,
		origem: 'Espelho fiscal',
		espelho,
	};
}

/** Número, série, datas e cliente/fornecedor das notas (para as janelas de notas). */
async function dadosDasNotas(codigos, tabela = 'cad_nf') {
	if (!codigos.length) return new Map();
	const pub = bancoEmpresa.banco('publico');
	const linhas = await consultar(`SELECT N.CODIGO nota, N.NUMERO_NF numero, N.SERIE serie, ${competenciaFiltros.dataSql('N.DATA_SAIDA_ENTRADA')} data,
			${competenciaFiltros.dataSql('N.DATA_EMISSAO')} emissao, N.CLI_FOR cli_for, N.CODIGO_CLI_FOR pessoa_codigo,
			TRIM(IF(N.CLI_FOR = 'C', C.NOME, COALESCE(NULLIF(TRIM(F.NOME_FANTASIA), ''), F.RAZAO_SOCIAL))) pessoa,
			T.ENT_SAI ent_sai, TRIM(T.NOME) transacao
		FROM ${tabela} N
		LEFT JOIN transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
		LEFT JOIN ${pub}.cad_clie C ON N.CLI_FOR = 'C' AND C.CODIGO = N.CODIGO_CLI_FOR
		LEFT JOIN ${pub}.cad_forn F ON N.CLI_FOR <> 'C' AND F.CODIGO = N.CODIGO_CLI_FOR
		WHERE N.CODIGO IN (:codigos)`, { codigos });
	return new Map(linhas.map((l) => [Number(l.nota), {
		nota: Number(l.nota), numero: l.numero === null ? '' : String(l.numero), serie: l.serie === null ? '' : String(l.serie),
		data: l.data, emissao: l.emissao, cli_for: l.cli_for || '', pessoa_codigo: Number(l.pessoa_codigo) || 0,
		pessoa: l.pessoa || '', ent_sai: l.ent_sai || '', transacao: l.transacao || '',
	}]));
}

function paginar(q) {
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), MAX_PAGINA);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	return { limite, offset };
}

const porDataENumero = (a, b) => String(a.data || '').localeCompare(String(b.data || '')) || Number(a.numero || 0) - Number(b.numero || 0);

/** GET /contabil_apuracao_icms/notas — notas de um CFOP da apuração, com os valores de cada uma (paginadas). */
async function notasIcms(req, q = {}) {
	const f = await lerFiltrosIcms(req, q);
	const alvo = texto(q.cfop);
	if (!alvo && q.cfop === undefined) throw new ErroApuracao('invalido', 'Informe o CFOP.');
	const porNota = new Map();
	for (const l of await lancamentosIcms(f)) {
		if (l.cfop !== alvo) continue;
		if (!porNota.has(l.nota)) porNota.set(l.nota, { ...somaVazia(), rateio: false });
		const s = porNota.get(l.nota);
		somar(s, l);
		s.rateio = s.rateio || l.rateio;
	}
	const { limite, offset } = paginar(q);
	const dados = await dadosDasNotas([...porNota.keys()], `cad_nf${ESPELHO}`);
	const todas = [...porNota.entries()]
		.map(([nota, s]) => ({ ...(dados.get(nota) || { nota }), ...arredondar(s), rateio: s.rateio }))
		.sort(porDataENumero);
	return { total: todas.length, cfop: alvo, data: todas.slice(offset, offset + limite) };
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Apuração do NCM                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------------ */

async function lerFiltrosNcm(req, q) {
	const problemas = [];
	const empresa = await lerEmpresa(req, q.filial, problemas);
	const inicio = lerData(q.inicio);
	const fim = lerData(q.fim);
	if (!inicio) problemas.push('Informe a data inicial do período.');
	if (!fim) problemas.push('Informe a data final do período.');
	if (inicio && fim && inicio > fim) problemas.push('A data inicial não pode ser posterior à data final.');
	const tipo = TIPOS_NCM[texto(q.tipo).toUpperCase()] ? texto(q.tipo).toUpperCase() : 'A';
	if (problemas.length) throw new ErroApuracao('invalido', problemas.join(' '), problemas);
	return { empresa, filial: empresa.filial, inicio, fim, tipo, texto: texto(q.texto).slice(0, 100) };
}

const NCM_SQL = "COALESCE(NULLIF(TRIM(CF.NCM), ''), '0')";

/** Partes da consulta por NCM + CFOP (itens de nota com produto), com o sinal de "Entradas e saídas". */
function consultaNcm(f) {
	const pub = bancoEmpresa.banco('publico');
	const sinal = f.tipo === 'A' ? "IF(T.ENT_SAI = 'S', 1, -1)" : '1';
	const repl = { filial: f.filial, inicio: f.inicio, fim: f.fim };
	let extra = 'AND MP.PRODUTO > 0';
	if (f.tipo !== 'A') {
		extra += ' AND T.ENT_SAI = :ent_sai';
		repl.ent_sai = f.tipo;
	}
	return {
		sinal,
		repl,
		from: `${notasSql(`JOIN mvto_produtos MP ON MP.CHAVE_MVTO = N.CODIGO AND MP.TIPO = 'F'
	LEFT JOIN ${pub}.cad_prod P ON P.CODIGO = MP.PRODUTO
	LEFT JOIN ${pub}.class_fiscal CF ON CF.CODIGO = P.CLASS_FISCAL`)} ${extra}`,
	};
}

/** Linhas da apuração por NCM + CFOP, com a busca por NCM, CFOP ou descrição do NCM. */
async function linhasNcm(f) {
	const c = consultaNcm(f);
	const linhas = await consultar(`SELECT ${NCM_SQL} ncm, TRIM(MP.CFOP) cfop, MIN(NULLIF(TRIM(CF.DESCRICAO), '')) descricao,
			SUM(${c.sinal} * MP.QUANTIDADE) qtde,
			SUM(${c.sinal} * MP.TOTAL) total,
			SUM(${c.sinal} * MP.VALOR_DESCONTO) descontos,
			SUM(${c.sinal} * (MP.VALOR_UNITARIO * MP.QUANTIDADE - MP.VALOR_DESCONTO)) totliq,
			COUNT(DISTINCT N.CODIGO) notas, COUNT(DISTINCT MP.PRODUTO) produtos
		${c.from}
		GROUP BY ${NCM_SQL}, TRIM(MP.CFOP)
		ORDER BY ncm, cfop`, c.repl);
	const busca = f.texto.toLowerCase();
	const buscaDigitos = soDigitos(f.texto);
	return linhas
		.map((l) => ({
			ncm: l.ncm, cfop: l.cfop || '', descricao: l.descricao || '',
			qtde: n(l.qtde), total: r2(l.total), descontos: r2(l.descontos), totliq: r2(l.totliq),
			notas: Number(l.notas) || 0, produtos: Number(l.produtos) || 0,
		}))
		.filter((l) => !busca
			|| l.descricao.toLowerCase().includes(busca)
			|| (buscaDigitos !== '' && (soDigitos(l.ncm).startsWith(buscaDigitos) || soDigitos(l.cfop).startsWith(buscaDigitos))));
}

function ordenarNcm(linhas, ordemQ) {
	let ordem = [];
	try {
		ordem = typeof ordemQ === 'string' && ordemQ.trim().startsWith('[') ? JSON.parse(ordemQ) : [{ campo: ordemQ || 'ncm', ordem: 'asc' }];
	} catch (e) {
		ordem = [];
	}
	const [o] = Array.isArray(ordem) ? ordem : [];
	const campo = ORDENS_NCM[o && o.campo] || 'ncm';
	const dir = o && String(o.ordem).toLowerCase() === 'desc' ? -1 : 1;
	const cmp = (a, b) => (typeof a === 'number' ? a - b : String(a).localeCompare(String(b), 'pt-BR', { numeric: true }));
	return [...linhas].sort((a, b) => dir * cmp(a[campo], b[campo]) || cmp(a.ncm, b.ncm) || cmp(a.cfop, b.cfop));
}

/** GET /contabil_apuracao_ncm — linhas por NCM + CFOP com os totais (todas as linhas: a grid ordena e pagina na tela). */
async function consultarNcm(req, q = {}) {
	const f = await lerFiltrosNcm(req, q);
	const linhas = ordenarNcm(await linhasNcm(f), q.ordem);
	const totais = linhas.reduce((s, l) => ({
		qtde: s.qtde + l.qtde, total: s.total + l.total, descontos: s.descontos + l.descontos, totliq: s.totliq + l.totliq,
	}), { qtde: 0, total: 0, descontos: 0, totliq: 0 });
	return {
		empresa: f.empresa,
		periodo: { inicio: f.inicio, fim: f.fim },
		periodo_texto: `${dataBr(f.inicio)} até ${dataBr(f.fim)}`,
		tipo: f.tipo,
		tipo_nome: TIPOS_NCM[f.tipo],
		total: linhas.length,
		ncms: new Set(linhas.map((l) => l.ncm)).size,
		totais: { qtde: totais.qtde, total: r2(totais.total), descontos: r2(totais.descontos), totliq: r2(totais.totliq) },
		data: linhas,
	};
}

/** GET /contabil_apuracao_ncm/notas — notas de um NCM + CFOP da apuração, com a quantidade e os valores (paginadas). */
async function notasNcm(req, q = {}) {
	const f = await lerFiltrosNcm(req, q);
	const ncm = texto(q.ncm);
	if (!ncm) throw new ErroApuracao('invalido', 'Informe o NCM.');
	const c = consultaNcm(f);
	const repl = { ...c.repl, ncm, cfop: texto(q.cfop) };
	const linhas = await consultar(`SELECT N.CODIGO nota, SUM(${c.sinal} * MP.QUANTIDADE) qtde, SUM(${c.sinal} * MP.TOTAL) total,
			SUM(${c.sinal} * MP.VALOR_DESCONTO) descontos, SUM(${c.sinal} * (MP.VALOR_UNITARIO * MP.QUANTIDADE - MP.VALOR_DESCONTO)) totliq
		${c.from} AND ${NCM_SQL} = :ncm AND TRIM(MP.CFOP) = :cfop
		GROUP BY N.CODIGO`, repl);
	const { limite, offset } = paginar(q);
	const dados = await dadosDasNotas(linhas.map((l) => Number(l.nota)));
	const todas = linhas
		.map((l) => ({ ...(dados.get(Number(l.nota)) || { nota: Number(l.nota) }), qtde: n(l.qtde), total: r2(l.total), descontos: r2(l.descontos), totliq: r2(l.totliq) }))
		.sort(porDataENumero);
	return { total: todas.length, ncm, cfop: repl.cfop, data: todas.slice(offset, offset + limite) };
}

/** GET .../opcoes — empresas liberadas ao usuário, os tipos do NCM e os valores iniciais dos filtros. */
async function opcoes(req) {
	const cond = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome
		FROM empresas e WHERE e.FILIAL > 0 ${cond} ORDER BY e.FILIAL`, {});
	const h = hoje();
	const [ano, mes] = h.split('-').map(Number);
	const anterior = mes === 1 ? `${ano - 1}-12` : `${ano}-${String(mes - 1).padStart(2, '0')}`;
	return {
		empresas: empresas.map((e) => {
			const nome = e.nome ? String(e.nome).trim() : '';
			return { valor: Number(e.filial), texto: `${e.filial}${nome ? ` - ${nome}` : ''}` };
		}),
		filial_inicial: empresas.length ? Number(empresas[0].filial) : 0,
		tipos_ncm: Object.entries(TIPOS_NCM).map(([valor, t]) => ({ valor, texto: t })),
		hoje: h,
		competencia_inicial: anterior,
		inicio_inicial: `${h.slice(0, 7)}-01`,
		fim_inicial: ultimoDia(h.slice(0, 7)),
	};
}

module.exports = {
	ErroApuracao, GRUPOS, TIPOS_NCM,
	lerFiltrosIcms, lancamentosIcms, conferirEspelho, consultarIcms, notasIcms, descricoesCfop, grupoCfop,
	lerFiltrosNcm, consultarNcm, notasNcm, opcoes,
	lerData, dadosDasNotas,
};
