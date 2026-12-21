const { QueryTypes } = require('sequelize');

/*
 * Pré-pautas das turmas (Pedagogia > Turmas): as aulas previstas de cada disciplina do curso, distribuídas pelos horários
 * semanais da turma a partir da data de início. Um só serviço para incluir, alterar, recalcular, criar a partir de outra
 * turma e para os feriados que mudam (decisões 2 a 4 de Turmas, 20/12/2026).
 *
 * Base: o SAX desktop (PEDAGOGICO/data_module/u_dm_pauta.pas: RecalcularPrePauta, MovimentarPrePauta, calcularPrePauta,
 * calcularPrePautaSubPacotes, ordenarPauta, existePauta, InserirPrePauta, RemovePrePauta), com as correções aprovadas:
 *   - antes de gerar, apaga só as pré-pautas automáticas (SITUACAO_PAUTA 'False', PRE_PAUTA_MANUAL 'N' e sem chamada em
 *     pauta_aula); as lançadas, as com chamada e as manuais ficam e ocupam o horário (o desktop também as preserva);
 *   - a aula já lançada desconta a carga da disciplina dela (a manual não: é uma aula a mais, como no desktop, que soma
 *     o tempo das manuais à carga);
 *   - dois horários no mesmo dia geram duas aulas (o desktop pulava para o dia seguinte depois do primeiro, no modo com
 *     sub-pacotes);
 *   - a sobra do horário passa para a próxima disciplina com a carga certa e começa na hora em que a anterior terminou
 *     (o desktop reaproveitava a carga da disciplina anterior e repetia a mesma hora);
 *   - feriados: os pedagógicos ativos da empresa da turma (sem turma) e os da própria turma (o desktop contava todos os
 *     ativos de qualquer empresa e de qualquer tipo);
 *   - término = data da última aula (o desktop gravava o dia seguinte);
 *   - limite de 2 anos a partir do início: horário que nunca acontece ou carga que não cabe responde 422 em vez de
 *     ficar em laço;
 *   - disciplina finalizada na turma (pauta.SITUACAO_DISCIPLINA, Pedagogia > Pautas de chamada) não gera mais aulas
 *     previstas (decisão 11 de Pautas, 21/12/2026).
 *
 * Sub-pacotes (turma_horario.LIG_ID_SUBPACOTE, 0 = sem sub-pacote): com horários de dois ou mais sub-pacotes, cada
 * sub-pacote segue a própria fila (as disciplinas dele em curso_disciplina, pela prioridade) só nos horários dele; os
 * horários sem sub-pacote atendem as disciplinas de sub-pacote sem horário próprio e, sem elas, a fila com a disciplina
 * de menor prioridade. Com um sub-pacote (ou nenhum), todas as disciplinas do pacote entram numa fila só (calcularPrePauta).
 */

class ErroPrePauta extends Error {
	constructor(mensagem) {
		super(mensagem);
		this.status = 422;
	}
}

const DIAS = ['DOMINGO', 'SEGUNDA-FEIRA', 'TERCA-FEIRA', 'QUARTA-FEIRA', 'QUINTA-FEIRA', 'SEXTA-FEIRA', 'SABADO'];
const LIMITE_DIAS = 731;

/** "08:30" ou "08:30:00" → minutos desde 00:00. */
function minutos(hora) {
	const [h, m] = String(hora || '0:0').split(':').map((x) => parseInt(x, 10) || 0);
	return h * 60 + m;
}
/** Minutos → "HH:MM:SS". */
function hora(min) {
	return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;
}
const paraData = (texto) => {
	const [a, m, d] = String(texto).slice(0, 10).split('-').map(Number);
	return new Date(Date.UTC(a, m - 1, d));
};
const textoData = (data) => data.toISOString().slice(0, 10);
const somarDias = (data, n) => new Date(data.getTime() + n * 86400000);
/** Dia da semana como o desktop grava (DOMINGO ... SABADO). */
const diaDaSemana = (data) => DIAS[data.getUTCDay()];

/**
 * Plano das aulas, sem banco.
 *   inicio      'AAAA-MM-DD'
 *   horarios    [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '11:00', professor, subpacote }]
 *   disciplinas [{ disciplina, subpacote, prioridade, carga (minutos) }] (ordem de curso_disciplina)
 *   mantidas    [{ data, hora: '08:00', tempo (min), disciplina, manual: bool }] — pautas que ficam
 *   feriados    [{ inicio: 'AAAA-MM-DD', fim: 'AAAA-MM-DD' }]
 * Devolve { aulas: [{ data, hora: 'HH:MM:SS', tempo: 'HH:MM:SS', minutos, professor, disciplina }], termino, avisos }.
 */
function planejar({ inicio, horarios = [], disciplinas = [], mantidas = [], feriados = [], limiteDias = LIMITE_DIAS }) {
	if (!inicio || !/^\d{4}-\d{2}-\d{2}/.test(String(inicio))) throw new ErroPrePauta('Informe a data de início da turma para gerar a pré-pauta');
	const avisos = [];

	const grade = horarios
		.map((h) => ({ dia: String(h.dia || '').toUpperCase(), inicio: minutos(h.inicio), fim: minutos(h.fim), professor: Number(h.professor) || 0, subpacote: Number(h.subpacote) || 0 }))
		.filter((h) => DIAS.includes(h.dia) && h.fim > h.inicio)
		.sort((a, b) => DIAS.indexOf(a.dia) - DIAS.indexOf(b.dia) || a.inicio - b.inicio);

	// Carga que falta de cada disciplina: a aula já lançada (não manual) desconta
	const lista = disciplinas
		.map((d, i) => ({ disciplina: Number(d.disciplina), subpacote: Number(d.subpacote) || 0, prioridade: Number(d.prioridade) || 0, ordem: i, resta: Math.max(Number(d.carga) || 0, 0) }))
		.sort((a, b) => a.prioridade - b.prioridade || a.ordem - b.ordem);
	for (const m of mantidas) {
		if (m.manual) continue;
		const d = lista.find((x) => x.disciplina === Number(m.disciplina) && x.resta > 0);
		if (d) d.resta = Math.max(d.resta - (Number(m.tempo) || 0), 0);
	}
	const pendentes = lista.filter((d) => d.resta > 0);
	const ultimaMantida = mantidas.reduce((maior, m) => (m.data && String(m.data) > maior ? String(m.data).slice(0, 10) : maior), '');

	if (!pendentes.length) return { aulas: [], termino: ultimaMantida || null, avisos };
	if (!grade.length) throw new ErroPrePauta('Cadastre ao menos um horário (dia da semana, início e fim) para gerar a pré-pauta da turma');

	// Filas por sub-pacote
	const subpacotes = [...new Set(grade.map((h) => h.subpacote).filter(Boolean))];
	const filas = new Map();
	const fila = (chave) => {
		if (!filas.has(chave)) filas.set(chave, []);
		return filas.get(chave);
	};
	if (subpacotes.length <= 1) {
		pendentes.forEach((d) => fila('todas').push(d));
	} else {
		const semHorarioGeral = !grade.some((h) => !h.subpacote);
		for (const d of pendentes) {
			if (subpacotes.includes(d.subpacote)) fila(d.subpacote).push(d);
			else if (!semHorarioGeral) fila('geral').push(d);
			else avisos.push(`A disciplina ${d.disciplina} é de um sub-pacote sem horário na turma e ficou fora da pré-pauta`);
		}
	}
	const vazia = (f) => !f || !f.length;
	const filaDoHorario = (h) => {
		if (filas.has('todas')) return filas.get('todas');
		if (h.subpacote) return filas.get(h.subpacote);
		if (!vazia(filas.get('geral'))) return filas.get('geral');
		return [...filas.entries()].filter(([, f]) => f.length && f !== filas.get('geral'))
			.sort(([, a], [, b]) => a[0].prioridade - b[0].prioridade || a[0].ordem - b[0].ordem)
			.map(([, f]) => f)[0];
	};
	const restaAlgo = () => [...filas.values()].some((f) => f.length);

	// Feriados e horários já ocupados (aula lançada ou manual no mesmo dia, sobrepondo o horário)
	const periodos = feriados.map((f) => [String(f.inicio).slice(0, 10), String(f.fim || f.inicio).slice(0, 10)]);
	const ehFeriado = (dia) => periodos.some(([a, b]) => dia >= a && dia <= b);
	const ocupadas = new Map();
	for (const m of mantidas) {
		const dia = String(m.data || '').slice(0, 10);
		const ini = minutos(m.hora);
		if (!ocupadas.has(dia)) ocupadas.set(dia, []);
		ocupadas.get(dia).push([ini, ini + Math.max(Number(m.tempo) || 0, 1)]);
	}
	const ocupado = (dia, h) => (ocupadas.get(dia) || []).some(([a, b]) => a < h.fim && b > h.inicio);

	const aulas = [];
	const comeco = paraData(inicio);
	for (let n = 0; restaAlgo(); n += 1) {
		if (n > limiteDias) {
			throw new ErroPrePauta(`A carga das disciplinas não cabe nos horários da turma em ${Math.round(limiteDias / 365)} anos a partir do início. Confira os horários, os sub-pacotes e os feriados`);
		}
		const data = somarDias(comeco, n);
		const dia = textoData(data);
		if (ehFeriado(dia)) continue;
		for (const h of grade.filter((x) => x.dia === diaDaSemana(data))) {
			if (ocupado(dia, h)) continue;
			let agora = h.inicio;
			while (agora < h.fim) {
				const f = filaDoHorario(h);
				if (vazia(f)) break;
				const d = f[0];
				const tempo = Math.min(h.fim - agora, d.resta);
				aulas.push({ data: dia, hora: hora(agora), tempo: hora(tempo), minutos: tempo, professor: h.professor, disciplina: d.disciplina });
				d.resta -= tempo;
				agora += tempo;
				if (d.resta <= 0) f.shift();
			}
		}
	}
	const ultimaAula = aulas.length ? aulas[aulas.length - 1].data : '';
	return { aulas, termino: (ultimaAula > ultimaMantida ? ultimaAula : ultimaMantida) || null, avisos };
}

/* ---------- banco ---------- */

const consultarCom = (banco, transaction) => (sql, replacements = {}) => banco.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executarCom = (banco, transaction) => (sql, replacements = {}) => banco.query(sql, { replacements, transaction });

// Pauta que fica: lançada, com chamada ou manual
const MANTIDA = (p, PED) => `(${p}.SITUACAO_PAUTA = 'True' OR ${p}.PRE_PAUTA_MANUAL = 'S' OR EXISTS (SELECT 1 FROM ${PED}.pauta_aula pa WHERE pa.LIG_ID_PAUTA = ${p}.ID_PAUTA))`;

/**
 * Lê o que a geração precisa da turma. `empresaSql` é a expressão da empresa da turma (coluna nova ou a da sala).
 */
async function dadosDaTurma(consultar, { PED, turma, empresaSql }) {
	const [t] = await consultar(`SELECT t.ID_TURMA id, t.LIG_ID_CURSO curso, t.LIG_ID_PACOTE pacote,
		NULLIF(DATE_FORMAT(t.DATA_INICIO, '%Y-%m-%d'), '0000-00-00') inicio, ${empresaSql} empresa
		FROM ${PED}.turma t WHERE t.ID_TURMA = :turma`, { turma });
	if (!t) return null;
	const [horarios, disciplinas, mantidas, feriados] = await Promise.all([
		consultar(`SELECT UPPER(h.DIA_SEMANA) dia, TIME_FORMAT(h.HORA_INICIAL, '%H:%i') inicio, TIME_FORMAT(h.HORA_FINAL, '%H:%i') fim,
			h.LIG_ID_PROFESSOR professor, h.LIG_ID_SUBPACOTE subpacote
			FROM ${PED}.turma_horario h WHERE h.LIG_ID_TURMA = :turma ORDER BY h.ID_CONTROLE`, { turma }),
		consultar(`SELECT cd.LIG_ID_DISCIPLINA disciplina, cd.LIG_ID_PACOTESUB subpacote, cd.PRIORIDADE prioridade,
			COALESCE((SELECT ROUND(SUM(TIME_TO_SEC(a.DURACAO)) / 60) FROM ${PED}.aula a WHERE a.LIG_ID_DISCIPLINA = cd.LIG_ID_DISCIPLINA), 0) carga
			FROM ${PED}.curso_disciplina cd
			WHERE cd.LIG_ID_CURSO = :curso AND cd.LIG_ID_PACOTE = :pacote
			  AND NOT EXISTS (SELECT 1 FROM ${PED}.pauta pf WHERE pf.LIG_ID_TURMA = :turma AND pf.LIG_ID_DISCIPLINA = cd.LIG_ID_DISCIPLINA AND pf.SITUACAO_DISCIPLINA = 'True')
			ORDER BY cd.PRIORIDADE, cd.ID_CONTROLE`, { curso: t.curso, pacote: t.pacote, turma }),
		consultar(`SELECT DATE_FORMAT(p.AULA_DATA, '%Y-%m-%d') data, TIME_FORMAT(p.AULA_HORA, '%H:%i') hora,
			ROUND(TIME_TO_SEC(p.AULA_TEMPO) / 60) tempo, p.LIG_ID_DISCIPLINA disciplina, p.PRE_PAUTA_MANUAL = 'S' manual
			FROM ${PED}.pauta p WHERE p.LIG_ID_TURMA = :turma AND p.AULA_DATA IS NOT NULL AND ${MANTIDA('p', PED)}`, { turma }),
		consultar(`SELECT DATE_FORMAT(f.PERIODO_INICIAL, '%Y-%m-%d') inicio, DATE_FORMAT(f.PERIODO_FINAL, '%Y-%m-%d') fim
			FROM ${PED}.feriado f
			WHERE f.SITUACAO = 'True' AND (f.TURMA_ID = :turma
				OR (IFNULL(f.TURMA_ID, 0) = 0 AND f.TIPO_PEDAGOGICO = 'True' AND (:empresa IS NULL OR f.LIG_ID_EMPRESA = :empresa)))`,
		{ turma, empresa: t.empresa === null || t.empresa === undefined ? null : Number(t.empresa) }),
	]);
	return { turma: t, horarios, disciplinas, mantidas: mantidas.map((m) => ({ ...m, manual: Number(m.manual) === 1 })), feriados };
}

/**
 * Gera de novo as pré-pautas automáticas da turma e grava o término. Usa a transação recebida (tudo ou nada com a
 * gravação da turma). Devolve { geradas, apagadas, mantidas, termino, avisos }; ErroPrePauta (422) quando não dá.
 */
async function gerar({ banco, transaction, PED, turma, empresaSql }) {
	const consultar = consultarCom(banco, transaction);
	const executar = executarCom(banco, transaction);
	const dados = await dadosDaTurma(consultar, { PED, turma, empresaSql });
	if (!dados) throw new ErroPrePauta('Turma não encontrada');

	const plano = planejar({ inicio: dados.turma.inicio, horarios: dados.horarios, disciplinas: dados.disciplinas, mantidas: dados.mantidas, feriados: dados.feriados });

	const [, apagadas] = await executar(`DELETE p FROM ${PED}.pauta p
		WHERE p.LIG_ID_TURMA = :turma AND NOT ${MANTIDA('p', PED)}`, { turma });
	for (let i = 0; i < plano.aulas.length; i += 200) {
		const lote = plano.aulas.slice(i, i + 200);
		const repl = { turma };
		const valores = lote.map((a, j) => {
			Object.assign(repl, { [`p${j}`]: a.professor, [`d${j}`]: a.disciplina, [`dt${j}`]: a.data, [`t${j}`]: a.tempo, [`h${j}`]: a.hora });
			return `(:p${j}, :turma, :d${j}, :dt${j}, :t${j}, CURTIME(), CURDATE(), :h${j}, 'N')`;
		});
		await executar(`INSERT INTO ${PED}.pauta (LIG_ID_PROFESSOR, LIG_ID_TURMA, LIG_ID_DISCIPLINA, AULA_DATA, AULA_TEMPO, HORA_CADASTRO, DATA_CADASTRO, AULA_HORA, PRE_PAUTA_MANUAL)
			VALUES ${valores.join(', ')}`, repl);
	}
	await executar(`UPDATE ${PED}.turma SET DATA_TERMINO = :termino WHERE ID_TURMA = :turma`, { turma, termino: plano.termino });
	return {
		geradas: plano.aulas.length,
		apagadas: typeof apagadas === 'number' ? apagadas : (apagadas && apagadas.affectedRows) || 0,
		mantidas: dados.mantidas.length,
		termino: plano.termino,
		avisos: plano.avisos,
	};
}

/**
 * Recalcula as turmas afetadas por feriados que mudaram (Financeiro > Feriados): [{ filial, turma, inicio, fim,
 * pedagogico }]. Feriado da turma recalcula a turma; feriado pedagógico da empresa recalcula as turmas da empresa
 * (liberadas ao usuário) com aula no período (início até o fim do feriado e término depois do início). Cada turma na sua
 * transação; a que não dá para recalcular (ex.: sem horário) vira aviso. Devolve { turmas: [{ codigo, descricao,
 * termino_antes, termino, geradas }], avisos }.
 */
async function recalcularAfetadas(feriados, req) {
	const principal = require('../../databases/sq_principal');
	const bancoEmpresa = require('../../utils/banco_empresa');
	const filiais = require('../../utils/filiais_usuario');
	const def = require('../../controllers/pedagogia/cadastros').DEFINICOES.turmas;
	const PED = bancoEmpresa.banco('pedagogico');
	const consultar = consultarCom(principal);
	const relevantes = feriados.filter((f) => f && (f.pedagogico || f.turma) && f.inicio && f.fim);
	if (!relevantes.length) return { turmas: [], avisos: [] };
	try {
		await def.preparar({ consultar, PED });
	} catch (e) {
		return { turmas: [], avisos: [] }; // base sem turmas
	}
	const empresa = def.EMPRESA(PED);
	const restricao = req ? await filiais.condicao(req, empresa) : '';
	const codigos = new Set();
	for (const f of relevantes) {
		const linhas = f.turma
			? await consultar(`SELECT t.ID_TURMA id FROM ${PED}.turma t WHERE t.ID_TURMA = :turma`, { turma: f.turma })
			: await consultar(`SELECT t.ID_TURMA id FROM ${PED}.turma t
				WHERE ${empresa} = :filial AND t.DATA_INICIO <= :fim
				  AND (t.DATA_TERMINO IS NULL OR t.DATA_TERMINO = '0000-00-00' OR t.DATA_TERMINO >= :inicio) ${restricao}`, { filial: f.filial, inicio: f.inicio, fim: f.fim });
		linhas.forEach((l) => codigos.add(Number(l.id)));
	}
	const turmas = [];
	const avisos = [];
	for (const codigo of codigos) {
		const [t] = await consultar(`SELECT DESCRICAO descricao, DATE_FORMAT(NULLIF(DATA_TERMINO, '0000-00-00'), '%Y-%m-%d') termino FROM ${PED}.turma WHERE ID_TURMA = :codigo`, { codigo });
		if (!t) continue;
		try {
			const r = await principal.transaction((transaction) => gerar({ banco: principal, transaction, PED, turma: codigo, empresaSql: empresa }));
			turmas.push({ codigo, descricao: t.descricao, termino_antes: t.termino, termino: r.termino, geradas: r.geradas });
		} catch (erro) {
			if (!(erro instanceof ErroPrePauta)) throw erro;
			avisos.push(`Turma ${t.descricao}: ${erro.message}`);
		}
	}
	return { turmas, avisos };
}

module.exports = { planejar, gerar, recalcularAfetadas, dadosDaTurma, ErroPrePauta, DIAS, minutos, hora, MANTIDA };
