const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const competencias = require('./competencia');
const balancete = require('./balancete');

/*
 * Contábil > Competências > Encerrar (SAX desktop: CONTABIL/forms_cadastro/u_ApuracaoResultados.pas, aberta por
 * forms_consulta/u_ConsultaCompetencia.pas): prévia e encerramento. Levantamento e decisões em
 * docs/contabil/balanco_dre_encerramento/01_levantamento.md.
 *
 * O que faz, tudo numa transação:
 *   1. zera cada conta de resultado (tipo R) contra a conta de apuração e leva o resultado para a conta de lucro ou
 *      prejuízo, num lote de encerramento (lançamentos tipo E);
 *   2. regrava os saldos do período (contabil_saldos): patrimoniais com o saldo acumulado; contas de resultado com o
 *      movimento do mês antes do zeramento, como o desktop;
 *   3. encerra competências, lotes e lançamentos do período e abre a competência seguinte, na mesma empresa.
 *
 * Mensal ou anual pela estrutura contábil da empresa (balancete.tipoCompetencia); no anual entram os meses do ano que
 * ainda não foram encerrados e o lote sai em 31/12.
 *
 * Correções em relação ao desktop: o saldo anual acumula mês a mês; só a empresa do encerramento é somada; período sem
 * competência não grava lote 0/0; erro desfaz tudo; a competência seguinte leva a empresa; a ordem dos meses é exigida;
 * o saldo da conta inativa é levado adiante; período sem resultado também encerra (sem lote).
 */

const LIMITE_EXEMPLOS = 20;
const LINHAS_POR_INSERT = 500;
const VALOR_MAXIMO_ANTIGO = 9999999999; // centavos que cabem em decimal(10,2)
const { ErroCompetencia, mesAno } = competencias;

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const periodo = (ano, mes) => ano * 100 + mes;
const textoPeriodo = (aaaamm) => mesAno(aaaamm % 100, Math.floor(aaaamm / 100));
const ultimoDia = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
const dinheiro = (c) => reais(c).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const listar = (itens) => (itens.length > LIMITE_EXEMPLOS ? `${itens.slice(0, LIMITE_EXEMPLOS).join(', ')} e mais ${itens.length - LIMITE_EXEMPLOS}` : itens.join(', '));

/** Competências e períodos com lote da empresa: [{ periodo, codigo, situacao, lotes }], em ordem. */
async function periodosDaEmpresa(filial, transaction) {
	const linhas = await consultar(`SELECT x.periodo, MAX(x.codigo) codigo, MAX(x.encerrada) encerrada, SUM(x.lotes) lotes FROM (
		SELECT EXERCICIO * 100 + COMPETENCIA periodo, CODIGO codigo, IF(STATUS = 'E', 1, 0) encerrada, 0 lotes FROM contabil_competencia WHERE FILIAL = :filial
		UNION ALL
		SELECT EXERCICIO * 100 + COMPETENCIA, 0, 0, COUNT(*) FROM contabil_lote WHERE FILIAL = :filial GROUP BY EXERCICIO, COMPETENCIA
	) x GROUP BY x.periodo ORDER BY x.periodo`, { filial }, transaction);
	return linhas.map((l) => ({ periodo: Number(l.periodo), codigo: Number(l.codigo) || 0, encerrada: Number(l.encerrada) === 1, lotes: Number(l.lotes) || 0 }))
		.filter((l) => l.periodo >= 190001 && l.periodo % 100 >= 1 && l.periodo % 100 <= 12);
}

/** Meses do encerramento e o que impede a ordem. Sem banco. */
function definirPeriodo({ exercicio, mes, tipo, periodos }) {
	const anual = tipo === 'A';
	const encerrados = periodos.filter((p) => p.encerrada).map((p) => p.periodo);
	const ultimo = encerrados.length ? Math.max(...encerrados) : 0;
	const fim = periodo(exercicio, anual ? 12 : mes);
	const meses = [];
	for (let m = anual ? 1 : mes; m <= (anual ? 12 : mes); m += 1) if (periodo(exercicio, m) > ultimo) meses.push(m);
	const problemas = [];
	if (ultimo >= fim) {
		problemas.push(`Já existe competência encerrada depois deste período (${textoPeriodo(ultimo)}). Estorne o encerramento dela antes.`);
		return { anual, meses: [], fim, ultimo, problemas };
	}
	const inicio = periodo(exercicio, meses[0]);
	const abertos = periodos.filter((p) => !p.encerrada && p.periodo > ultimo && p.periodo < inicio).map((p) => p.periodo);
	if (abertos.length) {
		problemas.push(`Encerre antes, em ordem: ${listar(abertos.map(textoPeriodo))}. Competência sem nenhum lote pode ser excluída.`);
	}
	return { anual, meses, fim, ultimo, problemas };
}

async function planoCompleto(transaction) {
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod_contabil, TRIM(NOME) nome, ANA_SIN ana_sin, TIPO_CONTA tipo,
		DEB_CRE natureza, ATIVA ativa FROM plano_contabil WHERE CODIGO > 0 ORDER BY COD_CONTABIL, CODIGO`, {}, transaction);
	return linhas.map((l) => ({
		codigo: Number(l.codigo), cod_contabil: l.cod_contabil || '', nome: l.nome || '', sintetica: l.ana_sin === 'S',
		tipo: l.tipo || '', natureza: balancete.natureza(l), ativa: l.ativa !== 'N',
	}));
}

/** Contas e históricos do encerramento (Empresas > Parâmetros da empresa > Contábil: encerramento). */
async function configuracao(filial, transaction) {
	const [c] = await consultar(`SELECT ID_CONTA_RESULTADO_EXERCICIO apuracao, ID_CONTA_LUCRO_PREJUIZO_EXERCICIO resultado,
		ID_HISTO_RESULTADO_EXERCICIO hist_apuracao, ID_HISTO_LUCRO_PREJUIZO_EXERCICIO hist_resultado
		FROM contabil_parametros WHERE FILIAL = :filial ORDER BY ID LIMIT 1`, { filial }, transaction);
	const n = (k) => Number(c && c[k]) || 0;
	return { apuracao: n('apuracao'), resultado: n('resultado'), hist_apuracao: n('hist_apuracao'), hist_resultado: n('hist_resultado') };
}

const ONDE = 'Parâmetros e Configurações > Empresas > Parâmetros da empresa > Regras das telas > Contábil: encerramento';

/** Problemas nas contas do encerramento. Sem banco. */
function conferirContas(config, contas) {
	const problemas = [];
	const conferir = (codigo, nome) => {
		if (!codigo) { problemas.push(`Informe a ${nome} em ${ONDE}.`); return null; }
		const c = contas.get(codigo);
		if (!c) problemas.push(`A ${nome} (${codigo}) não existe no plano contábil. Escolha outra em ${ONDE}.`);
		else if (c.sintetica) problemas.push(`A ${nome} (${c.cod_contabil} ${c.nome}) é sintética: escolha uma analítica em ${ONDE}.`);
		else if (!c.ativa) problemas.push(`A ${nome} (${c.cod_contabil} ${c.nome}) está inativa: escolha outra em ${ONDE}.`);
		else return c;
		return null;
	};
	conferir(config.apuracao, 'conta de apuração do resultado');
	const resultado = conferir(config.resultado, 'conta de lucro ou prejuízo do exercício');
	if (resultado && resultado.tipo === 'R') problemas.push(`A conta de lucro ou prejuízo do exercício (${resultado.cod_contabil} ${resultado.nome}) é de resultado: ela precisa ser do patrimônio líquido.`);
	if (config.apuracao && config.apuracao === config.resultado) problemas.push('A conta de apuração e a de lucro ou prejuízo precisam ser diferentes.');
	return problemas;
}

/** Lançamentos do período sem conta, com conta que não existe no plano ou em conta sintética. */
async function conferirLancamentos(filial, exercicio, meses, transaction) {
	const linhas = await consultar(`SELECT m.ID_MVTO id, lo.ID_LOTE lote FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		LEFT JOIN plano_contabil pd ON pd.CODIGO = m.LIG_ID_DEBITO AND m.LIG_ID_DEBITO > 0
		LEFT JOIN plano_contabil pc ON pc.CODIGO = m.LIG_ID_CREDITO AND m.LIG_ID_CREDITO > 0
		WHERE lo.FILIAL = :filial AND lo.EXERCICIO = :exercicio AND lo.COMPETENCIA IN (:meses) AND m.VALOR <> 0
			AND (pd.CODIGO IS NULL OR pc.CODIGO IS NULL OR pd.ANA_SIN = 'S' OR pc.ANA_SIN = 'S')
		ORDER BY lo.ID_LOTE, m.ID_MVTO LIMIT 500`, { filial, exercicio, meses }, transaction);
	if (!linhas.length) return [];
	const lotes = [...new Set(linhas.map((l) => Number(l.lote)))];
	return [`${linhas.length >= 500 ? '500 ou mais' : linhas.length} lançamento(s) sem conta a débito ou a crédito, com conta que não existe no plano ou em conta sintética: débito e crédito não fecham. Corrija em Lotes contábeis: ${listar(lotes)}.`];
}

/** Movimento por conta e mês do exercício (até o mês final): [{ conta, mes, encerramento, debitos, creditos }]. */
async function movimentoDoExercicio(filial, exercicio, mesFinal, transaction) {
	const parte = (coluna, debito, credito) => `SELECT ${coluna} conta, lo.COMPETENCIA mes, IF(COALESCE(m.TIPO_LANCAMENTO, 'D') IN ('A', 'E'), 1, 0) encerramento,
		${debito} debito, ${credito} credito FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE lo.FILIAL = :filial AND lo.EXERCICIO = :exercicio AND lo.COMPETENCIA BETWEEN 1 AND :mesFinal AND ${coluna} > 0`;
	const linhas = await consultar(`SELECT x.conta, x.mes, x.encerramento, SUM(x.debito) debitos, SUM(x.credito) creditos FROM (
		${parte('m.LIG_ID_DEBITO', 'm.VALOR', '0')} UNION ALL ${parte('m.LIG_ID_CREDITO', '0', 'm.VALOR')}
	) x GROUP BY x.conta, x.mes, x.encerramento`, { filial, exercicio, mesFinal }, transaction);
	return linhas.map((l) => ({ conta: Number(l.conta), mes: Number(l.mes), encerramento: Number(l.encerramento) === 1, debitos: centavos(l.debitos), creditos: centavos(l.creditos) }));
}

/**
 * Resultado a zerar. Sem banco; centavos com o crédito positivo.
 *   contas: contas de resultado com saldo no exercício (inclui o que meses já encerrados deixaram sem zerar);
 *   lancamentos: o zeramento de cada conta e, por último, a transferência do resultado.
 */
function apurar({ plano, movimento, meses, config }) {
	const resultado = new Map(plano.filter((c) => c.tipo === 'R' && !c.sintetica).map((c) => [c.codigo, c]));
	const primeiro = Math.min(...meses);
	const saldos = new Map();
	let anterior = 0;
	for (const m of movimento) {
		if (!resultado.has(m.conta)) continue;
		const s = saldos.get(m.conta) || { debitos: 0, creditos: 0, saldo: 0 };
		const valor = m.creditos - m.debitos;
		s.saldo += valor;
		if (m.mes >= primeiro) { s.debitos += m.debitos; s.creditos += m.creditos; } else anterior += valor;
		saldos.set(m.conta, s);
	}
	const contas = [];
	const lancamentos = [];
	let total = 0;
	for (const [codigo, c] of resultado) {
		const s = saldos.get(codigo);
		if (!s) continue;
		total += s.saldo;
		if (codigo === config.apuracao || (s.saldo === 0 && !s.debitos && !s.creditos)) continue;
		contas.push({ ...c, ...s });
		if (s.saldo > 0) lancamentos.push({ debito: codigo, credito: config.apuracao, valor: s.saldo, tipo: 'zeramento' });
		if (s.saldo < 0) lancamentos.push({ debito: config.apuracao, credito: codigo, valor: -s.saldo, tipo: 'zeramento' });
	}
	if (total > 0) lancamentos.push({ debito: config.apuracao, credito: config.resultado, valor: total, tipo: 'resultado' });
	if (total < 0) lancamentos.push({ debito: config.resultado, credito: config.apuracao, valor: -total, tipo: 'resultado' });
	const soma = (f) => contas.reduce((t, c) => t + f(c), 0);
	return {
		contas, lancamentos, total, anterior,
		credores: soma((c) => Math.max(c.saldo, 0)),
		devedores: soma((c) => Math.max(-c.saldo, 0)),
	};
}

/**
 * Saldos a gravar, por mês. Sem banco. Patrimoniais: saldo anterior + movimento, acumulado de um mês para o outro (o
 * lote do encerramento entra no último mês). Resultado: movimento do mês, sem apuração nem encerramento.
 */
function calcularSaldos({ plano, anteriores, movimento, lancamentos, meses }) {
	const ultimo = Math.max(...meses);
	const analiticas = plano.filter((c) => !c.sintetica);
	const porConta = new Map(analiticas.map((c) => [c.codigo, { conta: c, mes: new Map() }]));
	const somar = (codigo, mes, valor) => {
		const p = porConta.get(codigo);
		if (p) p.mes.set(mes, (p.mes.get(mes) || 0) + valor);
	};
	for (const m of movimento) {
		const p = porConta.get(m.conta);
		if (!p || !meses.includes(m.mes) || (p.conta.tipo === 'R' && m.encerramento)) continue;
		somar(m.conta, m.mes, m.creditos - m.debitos);
	}
	for (const l of lancamentos) {
		for (const [codigo, valor] of [[l.debito, -l.valor], [l.credito, l.valor]]) {
			const p = porConta.get(codigo);
			if (p && p.conta.tipo !== 'R') somar(codigo, ultimo, valor);
		}
	}
	const acumulado = new Map(analiticas.map((c) => [c.codigo, c.tipo === 'R' ? 0 : anteriores.get(c.codigo) || 0]));
	const sinteticas = plano.filter((c) => c.sintetica)
		.map((s) => ({ conta: s, filhas: analiticas.filter((a) => (a.tipo === 'R') === (s.tipo === 'R') && balancete.abaixoDe(a.cod_contabil, s.cod_contabil)) }));
	const linhas = [];
	for (const mes of [...meses].sort((a, b) => a - b)) {
		const doMes = new Map();
		for (const { conta, mes: valores } of porConta.values()) {
			const movimentoMes = valores.get(mes) || 0;
			const saldo = conta.tipo === 'R' ? movimentoMes : acumulado.get(conta.codigo) + movimentoMes;
			if (conta.tipo !== 'R') acumulado.set(conta.codigo, saldo);
			doMes.set(conta.codigo, saldo);
			linhas.push({ mes, conta: conta.codigo, saldo, natureza: conta.natureza });
		}
		for (const { conta, filhas } of sinteticas) {
			linhas.push({ mes, conta: conta.codigo, saldo: filhas.reduce((t, f) => t + doMes.get(f.codigo), 0), natureza: conta.natureza });
		}
	}
	return linhas;
}

/** Tudo o que a prévia mostra e o encerramento grava, lido com ou sem transação. */
async function preparar(req, id, transaction) {
	const comp = await competencias.lerOuFalhar(req, competencias.codigoReal(id));
	if (!comp.filial) throw new ErroCompetencia('invalido', 'A competência está sem empresa: edite e escolha a empresa antes de encerrar.');
	if (comp.situacao === 'E') throw new ErroCompetencia('encerrada', `A competência ${comp.competencia} já está encerrada.`);
	const { filial, exercicio, mes } = comp;
	const tipo = await balancete.tipoCompetencia(filial);
	const periodos = await periodosDaEmpresa(filial, transaction);
	const p = definirPeriodo({ exercicio, mes, tipo, periodos });
	if (!p.meses.length) throw new ErroCompetencia('em_uso', p.problemas.join(' '), { erros: p.problemas });
	const mesFinal = Math.max(...p.meses);
	const plano = await planoCompleto(transaction);
	const config = await configuracao(filial, transaction);
	const movimento = await movimentoDoExercicio(filial, exercicio, mesFinal, transaction);
	const contas = new Map(plano.map((c) => [c.codigo, c]));
	const problemas = [...p.problemas, ...conferirContas(config, contas), ...(await conferirLancamentos(filial, exercicio, p.meses, transaction))];
	const [{ lotes, lancamentos }] = await consultar(`SELECT COUNT(DISTINCT lo.ID_LOTE) lotes, COUNT(m.ID_MVTO) lancamentos FROM contabil_lote lo
		LEFT JOIN contabil_lote_mvto m ON m.LIG_ID_LOTE = lo.ID_LOTE
		WHERE lo.FILIAL = :filial AND lo.EXERCICIO = :exercicio AND lo.COMPETENCIA IN (:meses)`, { filial, exercicio, meses: p.meses }, transaction);
	const apuracao = apurar({ plano, movimento, meses: p.meses, config });
	return {
		comp, tipo, ...p, mesFinal, plano, contas, config, movimento, periodos, problemas, apuracao,
		lotes: Number(lotes) || 0, lancamentos: Number(lancamentos) || 0,
		ordem: p.problemas.length > 0, data: ultimoDia(exercicio, mesFinal),
		periodo_texto: p.anual ? `exercício de ${exercicio}` : comp.competencia,
	};
}

/** O que foi conferido na prévia; se mudar até a confirmação, o encerramento pede para conferir de novo. */
const conferencia = (d) => [d.fim, d.meses.length, d.lotes, d.lancamentos, d.apuracao.total, d.apuracao.credores, d.config.apuracao, d.config.resultado].join('.');

/** GET /competencia/:id/encerramento — a prévia; nada é gravado. */
async function previa(req, id) {
	const d = await preparar(req, id);
	const avisos = [];
	if (!d.lancamentos) avisos.push('Não há lançamentos no período.');
	if (d.apuracao.anterior && !d.ordem) avisos.push(`Meses já encerrados deste exercício deixaram ${dinheiro(Math.abs(d.apuracao.anterior))} de resultado sem zerar: o valor entra neste encerramento.`);
	if (d.fim >= Number(hoje().slice(0, 7).replace('-', ''))) avisos.push(`O período ${textoPeriodo(d.fim)} ainda não terminou: depois de encerrado, ele não recebe lançamentos.`);
	const conta = (codigo) => {
		const c = d.contas.get(codigo);
		return c ? { codigo, cod_contabil: c.cod_contabil, nome: c.nome } : null;
	};
	return {
		codigo: d.comp.codigo, filial: d.comp.filial, empresa_nome: d.comp.empresa_nome, exercicio: d.comp.exercicio,
		tipo: d.tipo, tipo_texto: d.anual ? 'Anual' : 'Mensal', periodo_texto: d.periodo_texto,
		meses: d.meses.map((m) => mesAno(m, d.comp.exercicio)), data_lancamento: d.data, lotes: d.lotes, lancamentos: d.lancamentos,
		conta_apuracao: conta(d.config.apuracao), conta_resultado: conta(d.config.resultado),
		contas: d.apuracao.contas.map((c) => {
			const s = balancete.comNatureza(c.saldo, c.natureza);
			return { codigo: c.codigo, cod_contabil: c.cod_contabil, nome: c.nome, debitos: reais(c.debitos), creditos: reais(c.creditos), saldo: s.valor, saldo_dc: s.dc };
		}),
		total_credor: reais(d.apuracao.credores), total_devedor: reais(d.apuracao.devedores), resultado: reais(d.apuracao.total),
		resultado_texto: d.apuracao.total > 0 ? 'Lucro' : d.apuracao.total < 0 ? 'Prejuízo' : 'Sem resultado',
		problemas: d.problemas, avisos, pode_encerrar: !d.problemas.length, conferencia: conferencia(d),
	};
}

/** Trava a empresa: competências e lotes (o lançamento novo espera pela trava do lote). Fora da ordem não há leitura antes. */
async function travar(filial, transaction) {
	await consultar('SELECT CODIGO FROM contabil_competencia WHERE FILIAL = :filial FOR UPDATE', { filial }, transaction);
	await consultar('SELECT COUNT(*) qtd FROM contabil_lote WHERE FILIAL = :filial FOR UPDATE', { filial }, transaction);
}

/** Banco sem o script dos campos de valor (decimal(10,2)): barra o que não cabe, em vez de gravar cortado. */
async function conferirLimite(maior, transaction) {
	if (maior <= VALOR_MAXIMO_ANTIGO) return;
	const curtas = await consultar(`SELECT TABLE_NAME tabela FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND NUMERIC_PRECISION < 15
		AND ((TABLE_NAME = 'contabil_saldos' AND COLUMN_NAME = 'SALDO') OR (TABLE_NAME = 'contabil_lote' AND COLUMN_NAME = 'TOTAL_LOTE')
			OR (TABLE_NAME = 'contabil_lote_mvto' AND COLUMN_NAME = 'VALOR'))`, {}, transaction);
	if (curtas.length) {
		const msg = `Há valores acima de ${dinheiro(VALOR_MAXIMO_ANTIGO)}, que ainda não cabem no banco desta empresa. Peça ao suporte para aplicar a atualização do banco (encerramento contábil).`;
		throw new ErroCompetencia('invalido', msg, { erros: [msg] });
	}
}

async function inserirEmBlocos(cabecalho, linhas, transaction) {
	for (let i = 0; i < linhas.length; i += LINHAS_POR_INSERT) {
		await executar(`${cabecalho} VALUES :linhas`, { linhas: linhas.slice(i, i + LINHAS_POR_INSERT) }, transaction);
	}
}

async function competenciaDoMes(d, mes, situacao, transaction) {
	const existente = d.periodos.find((p) => p.periodo === mes && p.codigo > 0);
	if (existente) return existente.codigo;
	const [id] = await principal.query(`INSERT INTO contabil_competencia (FILIAL, EXERCICIO, COMPETENCIA, STATUS, DATA_CADASTRO)
		VALUES (:filial, :exercicio, :mes, :situacao, :hoje)`, {
		replacements: { filial: d.comp.filial, exercicio: Math.floor(mes / 100), mes: mes % 100, situacao, hoje: hoje() }, type: QueryTypes.INSERT, transaction,
	});
	return Number(id) || 0;
}

async function gravarLote(d, competencia, transaction) {
	const { lancamentos } = d.apuracao;
	if (!lancamentos.length) return 0;
	const { filial, exercicio } = d.comp;
	const historico = d.anual ? `Zeramento das contas de resultado do exercício ${exercicio}` : `Zeramento das contas de resultado ${d.comp.competencia}`;
	const [id] = await principal.query(`INSERT INTO contabil_lote (FILIAL, EXERCICIO, COMPETENCIA, DATA_LANCAMENTO, DATA_CADASTRO, DATA_ALTERACAO,
		LIG_ID_COMPETENCIA, TOTAL_LOTE, STATUS, LIG_ID_HISTORICO, HISTORICO, CONTA_DEBITO, CONTA_CREDITO, MODULO, LIG_ID_CHAVE, LIG_ID_CODBAIXA, BAIXA_MULTIPLA)
		VALUES (:filial, :exercicio, :mes, :data, :hoje, :hoje, :competencia, :total, 'E', :hist, :historico, 0, 0, 'M', 0, 0, 'N')`, {
		replacements: {
			filial, exercicio, mes: d.mesFinal, data: d.data, hoje: hoje(), competencia, historico, hist: d.config.hist_apuracao,
			total: reais(lancamentos.reduce((t, l) => t + l.valor, 0)),
		},
		type: QueryTypes.INSERT, transaction,
	});
	const lote = Number(id) || 0;
	const textoResultado = `Resultado do período ${d.anual ? exercicio : d.comp.competencia}`;
	await inserirEmBlocos(`INSERT INTO contabil_lote_mvto (LIG_ID_LOTE, EXERCICIO, COMPETENCIA, DEB_CRE, LIG_ID_DEBITO, VALOR, HISTORICO, STATUS,
		LIG_ID_CREDITO, CHAVE_MVTO, DOCUMENTO, COD_BAIXA, TIPO_LANCAMENTO, LIG_ID_HISTORICO, LOTE_EXPORTACAO, LIG_ID_SERVICO, LIG_ID_ORDEM)`,
	lancamentos.map((l) => [lote, exercicio, d.mesFinal, 'D', l.debito, reais(l.valor), l.tipo === 'resultado' ? textoResultado : historico, 'E',
		l.credito, 0, '', 0, 'E', l.tipo === 'resultado' ? d.config.hist_resultado : d.config.hist_apuracao, 0, 0, 0]), transaction);
	return lote;
}

/**
 * POST /competencia/:id/encerrar { conferencia } — encerra o período. `conferencia` é a da prévia que o usuário viu.
 * Devolve { antes, depois, lote, meses, resultado, proxima } para o log e a mensagem.
 */
async function encerrar(req, id, corpo = {}) {
	const codigo = competencias.codigoReal(id);
	const antes = await competencias.lerOuFalhar(req, codigo);
	if (!corpo || !corpo.conferencia) throw new ErroCompetencia('invalido', 'Confira a prévia do encerramento antes de confirmar.');
	const feito = await principal.transaction(async (transaction) => {
		await travar(antes.filial, transaction);
		const d = await preparar(req, id, transaction);
		if (d.problemas.length) throw new ErroCompetencia('invalido', d.problemas.join(' '), { erros: d.problemas });
		if (String(corpo.conferencia) !== conferencia(d)) {
			throw new ErroCompetencia('em_uso', 'Os lançamentos ou os parâmetros mudaram depois da prévia. Nada foi gravado: confira a prévia de novo.');
		}
		const { filial, exercicio } = d.comp;
		const p = { filial, exercicio, meses: d.meses };
		const { saldos: anteriores } = await balancete.saldosAnteriores(filial, periodo(exercicio, Math.min(...d.meses)), transaction);
		const saldos = calcularSaldos({ plano: d.plano, anteriores, movimento: d.movimento, lancamentos: d.apuracao.lancamentos, meses: d.meses });
		const totalLote = d.apuracao.lancamentos.reduce((t, l) => t + l.valor, 0);
		await conferirLimite(saldos.reduce((m, s) => Math.max(m, Math.abs(s.saldo)), totalLote), transaction);

		let competenciaFinal = 0;
		for (const mes of d.meses) competenciaFinal = await competenciaDoMes(d, periodo(exercicio, mes), 'A', transaction);
		const lote = await gravarLote(d, competenciaFinal, transaction);
		await executar('DELETE FROM contabil_saldos WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND COMPETENCIA IN (:meses)', p, transaction);
		await inserirEmBlocos('INSERT INTO contabil_saldos (FILIAL, LIG_ID_CONTA, EXERCICIO, COMPETENCIA, SALDO, DEBCRE, STATUS)',
			saldos.map((s) => {
				const { valor, dc } = balancete.comNatureza(s.saldo, s.natureza);
				return [filial, s.conta, exercicio, s.mes, valor, dc, 'E'];
			}), transaction);
		await executar(`UPDATE contabil_lote_mvto m JOIN contabil_lote b ON b.ID_LOTE = m.LIG_ID_LOTE SET m.STATUS = 'E'
			WHERE b.FILIAL = :filial AND b.EXERCICIO = :exercicio AND b.COMPETENCIA IN (:meses)`, p, transaction);
		await executar("UPDATE contabil_lote SET STATUS = 'E' WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND COMPETENCIA IN (:meses)", p, transaction);
		await executar(`UPDATE contabil_competencia SET STATUS = 'E', DATA_APURACAO_RESULTADO = :hoje, DATA_ENCERRAMENTO = :hoje
			WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND COMPETENCIA IN (:meses)`, { ...p, hoje: hoje() }, transaction);
		const proxima = d.fim % 100 === 12 ? d.fim + 89 : d.fim + 1;
		await competenciaDoMes(d, proxima, 'A', transaction);
		return { lote, meses: d.meses.map((m) => mesAno(m, exercicio)), resultado: reais(d.apuracao.total), proxima: textoPeriodo(proxima), periodo_texto: d.periodo_texto };
	});
	return { antes, depois: await competencias.lerOuFalhar(req, codigo), ...feito };
}

module.exports = { previa, encerrar, definirPeriodo, conferirContas, apurar, calcularSaldos };
