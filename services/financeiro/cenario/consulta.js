const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const cat = require('./catalogo');

/*
 * Leituras dos cenários (u_consultacenario.pas, u_consultaprevisao.pas e u_dm_previsao.pas do desktop): listagem,
 * um cenário com a previsão mensal por conta do plano financeiro e o resumo da prévia.
 *
 * `acesso` = { usuario, todos, filiais }: filiais = empresas liberadas ao usuário (null = todas). O cenário sem
 * empresa (FILIAL = 0, "Todas") aparece para todos.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

const n = (v) => Number(v) || 0;
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);

/** Empresas liberadas ao usuário sobre C.FILIAL (cenário de todas as empresas sempre aparece). */
function empresasVisiveis(acesso, alias = 'C') {
	if (!Array.isArray(acesso.filiais)) return '1 = 1';
	const lista = acesso.filiais.map(Number).filter((x) => Number.isInteger(x));
	return lista.length ? `(${alias}.FILIAL = 0 OR ${alias}.FILIAL IN (${lista.join(',')}))` : `${alias}.FILIAL = 0`;
}

const visivel = (acesso, filial) => !Array.isArray(acesso.filiais) || n(filial) === 0 || acesso.filiais.map(Number).includes(n(filial));

/** Condições da listagem. Texto: cada palavra na descrição, empresa, centro de custo ou projeto; número também no código e no ano. */
function condicoes(q, acesso, permitido = () => true) {
	const where = ['C.CODIGO > 0', empresasVisiveis(acesso)];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`C.NOME LIKE :t${i}`, `E.NOME_FANTASIA LIKE :t${i}`, `E.NOME_REDUZ LIKE :t${i}`, `CC.NOME LIKE :t${i}`, `PJ.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`C.CODIGO = :n${i}`, `C.ANO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (n(q.ano) > 0) { where.push('C.ANO = :ano'); repl.ano = n(q.ano); }
	if (q.filial !== undefined && q.filial !== '' && Number.isInteger(Number(q.filial)) && Number(q.filial) >= 0) { where.push('C.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (n(q.centro) > 0) { where.push('C.LIG_ID_CENTROCUSTO = :centro'); repl.centro = n(q.centro); }
	if (q.teto === 'S' || q.teto === 'N') { where.push('C.TETO_GASTOS = :teto'); repl.teto = q.teto; }
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `C.CODIGO AS codigo, TRIM(C.NOME) AS nome, C.ANO AS ano, C.FILIAL AS filial, ${cat.EMPRESA} AS empresa,
	C.LIG_ID_CENTROCUSTO AS centro, TRIM(CC.NOME) AS centro_nome, C.ID_PROJETO AS projeto, TRIM(PJ.DESCRICAO) AS projeto_nome,
	C.ID_ATIVIDADE AS atividade, TRIM(PA.DESCRICAO) AS atividade_nome, C.TETO_GASTOS AS teto_gastos,
	DATE_FORMAT(${cat.data('C.DATA_GERACAO')}, '%Y-%m-%d') AS data_geracao, TIME_FORMAT(C.HORA_GERACAO, '%H:%i') AS hora_geracao,
	DATE_FORMAT(${cat.data('C.DATA_ALTERACAO')}, '%Y-%m-%d') AS data_alteracao`;

const textoVinculo = (codigo, nome) => (codigo ? `${codigo} - ${nome || '(não existe mais)'}` : '');

function linha(l) {
	return {
		...l, codigo: n(l.codigo), nome: l.nome || '', ano: n(l.ano), filial: n(l.filial), empresa: l.empresa || '',
		centro: n(l.centro), centro_nome: l.centro_nome || '', centro_texto: textoVinculo(n(l.centro), l.centro_nome),
		projeto: n(l.projeto), projeto_nome: l.projeto_nome || '', projeto_texto: textoVinculo(n(l.projeto), l.projeto_nome),
		atividade: n(l.atividade), atividade_nome: l.atividade_nome || '', atividade_texto: textoVinculo(n(l.atividade), l.atividade_nome),
		teto_gastos: l.teto_gastos === 'S' ? 'S' : 'N',
	};
}

/** Ordem pedida pela grid (`[{campo, ordem}]`); padrão: ano mais recente e descrição. */
function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, C.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, C.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'C.ANO DESC, C.NOME ASC, C.CODIGO DESC';
}

/** Listagem: { total, data, resumo: { quantidade, teto } }. */
async function listar(q, acesso, { extras = [], permitido = () => true, limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, acesso, permitido);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total, COALESCE(SUM(C.TETO_GASTOS = 'S'), 0) AS teto ${cat.FROM()} WHERE ${cond.where}`, cond.repl);
	const total = n(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedidoLimite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedidoLimite > 0 ? Math.min(pedidoLimite, limiteMaximo) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return { total, data: linhas.map(linha), resumo: { quantidade: total, teto: n(contagem.teto) } };
}

/** Cabeçalho de um cenário visível ao usuário, ou null. */
async function cabecalho(codigo, acesso, transaction = null) {
	const [l] = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${cat.FROM()} WHERE C.CODIGO = :codigo`, { codigo: n(codigo) }, transaction);
	if (!l || !visivel(acesso, l.filial)) return null;
	return linha(l);
}

const MESES_SQL = (a) => cat.MESES.map((m) => `${a}.VALOR_${m} AS m_${m.toLowerCase()}`).join(', ');
const arred = (v) => Math.round(Number(v || 0) * 100) / 100;

/**
 * Previsão do cenário por conta, na ordem do plano (COD_CONTABIL). Uma linha por conta (as repetidas de bases
 * antigas ficam só na de menor ID). As contas sintéticas (TIPO = 'T') vêm com a soma das analíticas abaixo delas
 * (receita soma, despesa subtrai, só as de TOTAL_RESULT = 'S'), como o desktop grava ao atualizar os saldos.
 * Previsões de conta que não existe mais no plano vêm em `orfas` (só a quantidade).
 */
async function previsao(codigo, transaction = null) {
	const linhas = await b.consultar(`SELECT CP.ID AS id, CP.ID_CONTA AS conta, P.CODIGO AS existe, TRIM(P.COD_CONTABIL) AS cod_contabil,
			TRIM(SUBSTRING_INDEX(P.NOME, '\\r', 1)) AS nome, P.TIPO AS tipo, P.RECEITA_DESPESA AS receita_despesa, P.TIPO_CONTA AS tipo_conta,
			P.TOTAL_RESULT AS total_result, P.ATIVO AS ativo, ${MESES_SQL('CP')}
		FROM ${b.PRI()}.cenario_previsao CP LEFT JOIN ${b.PRI()}.plano_financeiro P ON P.CODIGO = CP.ID_CONTA
		WHERE CP.CENARIO = :codigo ORDER BY P.COD_CONTABIL, CP.ID`, { codigo: n(codigo) }, transaction);
	const vistas = new Set();
	const contas = [];
	let orfas = 0;
	for (const l of linhas) {
		if (!l.existe) { orfas += 1; continue; }
		if (vistas.has(n(l.conta))) continue;
		vistas.add(n(l.conta));
		contas.push({
			id: n(l.id), conta: n(l.conta), cod_contabil: l.cod_contabil || '', nome: l.nome || '', sintetica: l.tipo === 'T',
			receita_despesa: ['R', 'D'].includes(l.receita_despesa) ? l.receita_despesa : '', tipo_conta: l.tipo_conta || '',
			resultado: l.total_result === 'S', ativa: l.ativo !== 'N',
			meses: cat.MESES.map((m) => arred(l[`m_${m.toLowerCase()}`])),
		});
	}
	somarSinteticas(contas);
	return { contas, orfas };
}

/** Soma das analíticas (de resultado) sob cada sintética: receita soma, despesa subtrai (AtualizarSaldoSuperior do desktop). */
function somarSinteticas(contas) {
	const analiticas = contas.filter((c) => !c.sintetica && c.resultado && c.receita_despesa);
	for (const s of contas.filter((c) => c.sintetica)) {
		const prefixo = `${s.cod_contabil}.`;
		const soma = Array(12).fill(0);
		for (const a of analiticas) {
			if (!s.cod_contabil || !a.cod_contabil.startsWith(prefixo)) continue;
			const sinal = a.receita_despesa === 'D' ? -1 : 1;
			a.meses.forEach((v, i) => { soma[i] += sinal * v; });
		}
		s.meses = soma.map(arred);
	}
	return contas;
}

/** Totais por mês das analíticas: receita, despesa e resultado (receita − despesa). */
function totais(contas) {
	const receita = Array(12).fill(0);
	const despesa = Array(12).fill(0);
	for (const c of contas) {
		if (c.sintetica || !c.receita_despesa) continue;
		const alvo = c.receita_despesa === 'R' ? receita : despesa;
		c.meses.forEach((v, i) => { alvo[i] += v; });
	}
	const meses = receita.map((r, i) => ({ mes: i + 1, receita: arred(r), despesa: arred(despesa[i]), resultado: arred(r - despesa[i]) }));
	const soma = (k) => arred(meses.reduce((t, m) => t + m[k], 0));
	return { meses, receita: soma('receita'), despesa: soma('despesa'), resultado: soma('resultado') };
}

/** Cenário com a previsão; `somenteResultado` = parâmetro EXIBIR_CONTASRESULTADOCENARIO (só contas de resultado). */
async function ler(codigo, acesso, { somenteResultado = false } = {}) {
	const cenario = await cabecalho(codigo, acesso);
	if (!cenario) return null;
	const p = await previsao(cenario.codigo);
	const contas = somenteResultado ? p.contas.filter((c) => c.tipo_conta === 'R') : p.contas;
	return { ...cenario, contas, orfas: p.orfas, totais: totais(p.contas), somente_resultado: somenteResultado };
}

/** Resumo da prévia: dados do cenário, totais por mês e as cinco maiores despesas e receitas previstas no ano. */
async function resumo(codigo, acesso) {
	const cenario = await cabecalho(codigo, acesso);
	if (!cenario) return null;
	const { contas } = await previsao(cenario.codigo);
	const anuais = contas.filter((c) => !c.sintetica && c.receita_despesa)
		.map((c) => ({ conta: c.conta, cod_contabil: c.cod_contabil, nome: c.nome, receita_despesa: c.receita_despesa, total: arred(c.meses.reduce((t, v) => t + v, 0)) }))
		.filter((c) => c.total !== 0);
	const maiores = (tipo) => anuais.filter((c) => c.receita_despesa === tipo).sort((x, y) => y.total - x.total).slice(0, 5);
	return {
		...cenario, totais: totais(contas), contas: contas.length,
		preenchidas: contas.filter((c) => !c.sintetica && c.meses.some((v) => v !== 0)).length,
		maiores_despesas: maiores('D'), maiores_receitas: maiores('R'),
	};
}

module.exports = { LIMITE_EXPORTACAO, empresasVisiveis, visivel, condicoes, listar, cabecalho, previsao, somarSinteticas, totais, ler, resumo };
