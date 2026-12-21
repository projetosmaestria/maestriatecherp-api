const { QueryTypes } = require('sequelize');
const statusPedido = require('../vendas/status_pedido');

/*
 * Chamada das pautas (Pedagogia > Pautas de chamada). Regras do desktop (PEDAGOGICO/data_module/u_dm_pauta.pas:
 * ConsultaAlunoTurma, InserirListaChamada, MovimentarStatusContrato; _Shared/objetos/u_class_parametro.pas:
 * MovimentarStatusContrato, AtualizaStatusContrato) com as decisões de 21/12/2026:
 *   - alunos da chamada: contrato na turma na data da aula (entrou até a data e, se saiu da turma, saiu depois dela),
 *     status do contrato que "mostra na pauta" (cad_status.MOSTRAR_PAUTA) e disciplina não finalizada para o contrato
 *     (contrato_disciplina; sem a linha vale como pendente — o desktop exigia a linha);
 *   - faltas e status do contrato (regra nova, decisão 7): falta justificada não conta (nem como falta nem como
 *     presença) e a reposição com presença vale como presença; faltas consecutivas e evasão (EVASAO = 'S' com as
 *     faltas seguidas >= NUM_FALTAS_CONTRATO_05; limite 0 ou vazio desliga) refeitas em todas as chamadas do contrato;
 *     status do contrato pelos parâmetros da empresa da turma: só faltas → LIG_STATUS_CONTRATO_04; faltas seguidas no
 *     limite → _05; última aula com presença → _03; status 0 no parâmetro não muda nada. Mudança de status grava o
 *     histórico do contrato (cad_orca_status) — nas bases do desktop pelo gatilho TRI_GERENCIA_STATUS_UPDATE, com o
 *     usuário acertado pela API — e o Log de status (services/vendas/status_pedido.js, rotina única da troca);
 *   - FREQUENTE da aula = alunos da chamada cujo status conta frequência (cad_status.FREQUENCIA_ALUNO_TURMA); EVASAO =
 *     FREQUENTE menos o da aula lançada anterior da turma pela data (na primeira, o da última aula lançada da turma de
 *     origem; sem turma de origem, 0) — o desktop usava a linha anterior pelo código, inclusive pré-pautas;
 *   - status da turma pelos parâmetros da empresa da turma: todas as disciplinas finalizadas → LIG_ID_STATUS_TURMA03;
 *     senão _02 ("em andamento"), sem tirar a turma do status de finalizada (o desktop lia o parâmetro sem a empresa e
 *     voltava a turma para "em andamento" a cada gravação).
 * Tudo roda na transação recebida.
 */

const consultarCom = (banco, transaction) => (sql, replacements = {}) => banco.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executarCom = (banco, transaction) => (sql, replacements = {}) => banco.query(sql, { replacements, transaction });

/**
 * Regra das faltas (sem banco). chamadas em ordem de data: [{ presenca: 'True'|'False', justificada: 'True'|'False',
 * reposicao_presente: bool }]. Devolve { linhas: [{ consecutivas, evasao }], presencas, faltas, consecutivas, ultimo }.
 */
function contarFaltas(chamadas, limite) {
	let seguidas = 0;
	let presencas = 0;
	let faltas = 0;
	let ultimo = null;
	const lim = Number(limite) || 0;
	const linhas = chamadas.map((c) => {
		const presente = c.presenca === 'True' || c.reposicao_presente === true || Number(c.reposicao_presente) === 1;
		if (presente) {
			seguidas = 0;
			presencas += 1;
			ultimo = 'P';
		} else if (c.justificada !== 'True') {
			seguidas += 1;
			faltas += 1;
			ultimo = 'F';
		}
		return { consecutivas: seguidas, evasao: lim > 0 && seguidas >= lim ? 'S' : 'N' };
	});
	return { linhas, presencas, faltas, consecutivas: seguidas, ultimo };
}

/** Status que o contrato deve ter (0 = mantém), pelos parâmetros { s03, s04, s05, limite }. */
function statusPelaRegra(conta, p) {
	if (!p) return 0;
	const lim = Number(p.limite) || 0;
	if (conta.presencas === 0 && conta.faltas > 0) return Number(p.s04) || 0;
	if (lim > 0 && conta.consecutivas >= lim) return Number(p.s05) || 0;
	if (conta.ultimo === 'P') return Number(p.s03) || 0;
	return 0;
}

/** Parâmetros do Pedagógico da empresa (pedagogico.parametro); sem empresa ou sem linha, null. */
async function parametros(consultar, PED, empresa) {
	if (!empresa) return null;
	const [p] = await consultar(`SELECT LIG_STATUS_CONTRATO_03 s03, LIG_STATUS_CONTRATO_04 s04, LIG_STATUS_CONTRATO_05 s05, NUM_FALTAS_CONTRATO_05 limite,
		LIG_ID_STATUS_TURMA01 t01, LIG_ID_STATUS_TURMA02 t02, LIG_ID_STATUS_TURMA03 t03
		FROM ${PED}.parametro WHERE LIG_ID_EMPRESA = :empresa ORDER BY ID_PARAMETRO LIMIT 1`, { empresa }).catch(() => []);
	return p || null;
}

/**
 * Alunos que entram na chamada da aula { turma, disciplina, data }. Devolve [{ contrato, aluno, nome, status,
 * nome_status, cor_status }] em ordem de nome.
 */
async function elegiveis(consultar, { PED, PRI, PUB }, { turma, disciplina, data }) {
	return consultar(`SELECT o.CODIGO contrato, o.CLIENTE aluno, IFNULL(c.NOME, '') nome, o.STATUS status, IFNULL(TRIM(st.DESCRICAO), '') nome_status, IFNULL(st.COR, 0) cor_status
		FROM ${PRI}.cad_orca o
		JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS AND st.MOSTRAR_PAUTA = 'True'
		LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = o.CLIENTE
		LEFT JOIN ${PED}.contrato_disciplina cd ON cd.LIG_ID_CONTRATO = o.CODIGO AND cd.LIG_ID_DISCIPLINA = :disciplina
		WHERE IFNULL(cd.SITUACAO, 'False') <> 'True'
		  AND EXISTS (SELECT 1 FROM ${PED}.contrato_turma ct WHERE ct.LIG_ID_CONTRATO = o.CODIGO AND ct.LIG_ID_TURMA_ORIGEM = :turma
			AND (ct.DATA_CADASTRO IS NULL OR ct.DATA_CADASTRO = '0000-00-00' OR ct.DATA_CADASTRO <= :data)
			AND (ct.SITUACAO = 'True' OR (ct.DATA_TRANSFERENCIA IS NOT NULL AND ct.DATA_TRANSFERENCIA <> '0000-00-00' AND ct.DATA_TRANSFERENCIA > :data)))
		ORDER BY c.NOME, o.CODIGO`, { turma, disciplina, data });
}

/**
 * Refaz faltas consecutivas, evasão e status do contrato (regra nova). `pauta` (opcional) recebe o status final em
 * pauta_aula.LIG_ID_STATUS. Devolve a mudança de status { contrato, aluno, nome, de, para, nome_de, nome_para } ou null.
 */
async function recalcularContrato({ consultar, executar, PED, PRI, PUB, transaction }, { contrato, params, pauta, usuario, origem = '' }) {
	const chamadas = await consultar(`SELECT pa.ID_CONTROLE id, pa.PRESENCA presenca, pa.FALTA_JUSTIFICADA justificada,
		pa.FALTAS_CONSECUTIVAS consecutivas, pa.EVASAO evasao,
		EXISTS (SELECT 1 FROM ${PED}.pauta_aula_reposicao r WHERE r.LIG_ID_PAUTA_AULA = pa.ID_CONTROLE AND r.PRESENCA = 'True') reposicao_presente
		FROM ${PED}.pauta_aula pa JOIN ${PED}.pauta p ON p.ID_PAUTA = pa.LIG_ID_PAUTA AND p.SITUACAO_PAUTA = 'True'
		WHERE pa.LIG_ID_CONTRATO = :contrato ORDER BY p.AULA_DATA, p.AULA_HORA, p.ID_PAUTA`, { contrato });
	const conta = contarFaltas(chamadas, params && params.limite);
	for (const [i, c] of chamadas.entries()) {
		const l = conta.linhas[i];
		if (c.consecutivas === null || c.evasao === null || Number(c.consecutivas) !== l.consecutivas || c.evasao !== l.evasao) {
			await executar(`UPDATE ${PED}.pauta_aula SET FALTAS_CONSECUTIVAS = :consecutivas, EVASAO = :evasao WHERE ID_CONTROLE = :id`, { id: c.id, ...l });
		}
	}
	const [atual] = await consultar(`SELECT o.STATUS status, o.CLIENTE aluno, IFNULL(c.NOME, '') nome, IFNULL(TRIM(st.DESCRICAO), '') nome_status
		FROM ${PRI}.cad_orca o LEFT JOIN ${PUB}.cad_clie c ON c.CODIGO = o.CLIENTE LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
		WHERE o.CODIGO = :contrato`, { contrato });
	if (!atual) return null;
	let mudanca = null;
	const novo = chamadas.length ? statusPelaRegra(conta, params) : 0;
	let final = Number(atual.status) || 0;
	if (novo && novo !== final) {
		const [s] = await consultar(`SELECT CODIGO, IFNULL(TRIM(DESCRICAO), '') nome FROM ${PUB}.cad_status WHERE CODIGO = :s`, { s: novo });
		if (s) {
			// O gatilho TRI_GERENCIA_STATUS_UPDATE do desktop já grava o histórico (com o usuário do contrato): a API acerta o
			// usuário na linha dele e só grava quando a base não tem o gatilho
			const [{ ultimo }] = await consultar(`SELECT IFNULL(MAX(ID_REGISTRO), 0) ultimo FROM ${PRI}.cad_orca_status WHERE LIG_ID_MOVIMENTACAO = :contrato`, { contrato });
			// Rotina única da troca de status (grava também o Log de status do desktop)
			await statusPedido.trocar(transaction, { codigo: contrato, para: novo, apelido: await statusPedido.apelidoDaRequisicao(transaction), origem: origem || 'pauta de chamada do Pedagógico' });
			const [doGatilho] = await consultar(`SELECT MAX(ID_REGISTRO) id FROM ${PRI}.cad_orca_status WHERE LIG_ID_MOVIMENTACAO = :contrato AND ID_REGISTRO > :ultimo`, { contrato, ultimo });
			if (doGatilho && doGatilho.id) {
				await executar(`UPDATE ${PRI}.cad_orca_status SET LIG_ID_USUARIO = :usuario WHERE ID_REGISTRO = :id`, { usuario: Number(usuario) || 0, id: doGatilho.id });
			} else {
				await executar(`INSERT INTO ${PRI}.cad_orca_status (LIG_ID_USUARIO, LIG_ID_MOVIMENTACAO, LIG_ID_STATUS, DATA_CADASTRO, HORA_CADASTRO)
					VALUES (:usuario, :contrato, :novo, CURDATE(), CURTIME())`, { usuario: Number(usuario) || 0, contrato, novo });
			}
			mudanca = { contrato, aluno: atual.aluno, nome: atual.nome, de: final, para: novo, nome_de: atual.nome_status, nome_para: s.nome };
			final = novo;
		}
	}
	if (pauta) await executar(`UPDATE ${PED}.pauta_aula SET LIG_ID_STATUS = :status WHERE LIG_ID_PAUTA = :pauta AND LIG_ID_CONTRATO = :contrato`, { status: final || null, pauta, contrato });
	return mudanca;
}

/** FREQUENTE da aula e EVASAO de todas as aulas lançadas da turma, pela data. */
async function recalcularFrequencia({ consultar, executar, PED, PRI, PUB }, { pauta, turma }) {
	if (pauta) {
		await executar(`UPDATE ${PED}.pauta p SET p.FREQUENTE = (SELECT COUNT(*) FROM ${PED}.pauta_aula pa
			JOIN ${PRI}.cad_orca o ON o.CODIGO = pa.LIG_ID_CONTRATO JOIN ${PUB}.cad_status st ON st.CODIGO = o.STATUS
			WHERE pa.LIG_ID_PAUTA = p.ID_PAUTA AND st.FREQUENCIA_ALUNO_TURMA = 'True') WHERE p.ID_PAUTA = :pauta`, { pauta });
	}
	const [origem] = await consultar(`SELECT po.FREQUENTE frequente FROM ${PED}.turma t JOIN ${PED}.pauta po ON po.LIG_ID_TURMA = t.TURMA_ORIGEM_ID AND po.SITUACAO_PAUTA = 'True'
		WHERE t.ID_TURMA = :turma ORDER BY po.AULA_DATA DESC, po.AULA_HORA DESC, po.ID_PAUTA DESC LIMIT 1`, { turma });
	const aulas = await consultar(`SELECT ID_PAUTA id, FREQUENTE frequente, EVASAO evasao FROM ${PED}.pauta
		WHERE LIG_ID_TURMA = :turma AND SITUACAO_PAUTA = 'True' ORDER BY AULA_DATA, AULA_HORA, ID_PAUTA`, { turma });
	// Primeira aula: compara com a última da turma de origem; sem origem, não há evasão (0)
	let anterior = origem ? Number(origem.frequente) || 0 : null;
	for (const a of aulas) {
		const evasao = anterior === null ? 0 : (Number(a.frequente) || 0) - anterior;
		if (evasao !== Number(a.evasao)) await executar(`UPDATE ${PED}.pauta SET EVASAO = :evasao WHERE ID_PAUTA = :id`, { id: a.id, evasao });
		anterior = Number(a.frequente) || 0;
	}
}

/** Status da turma depois de lançar ou finalizar. Devolve { de, para } quando muda; null se não. */
async function atualizarStatusTurma({ consultar, executar, PED }, { turma, params }) {
	if (!params) return null;
	const [t] = await consultar(`SELECT LIG_ID_STATUS status FROM ${PED}.turma WHERE ID_TURMA = :turma`, { turma });
	if (!t) return null;
	const [{ pendentes, total }] = await consultar(`SELECT SUM(SITUACAO_DISCIPLINA <> 'True') pendentes, COUNT(*) total FROM ${PED}.pauta WHERE LIG_ID_TURMA = :turma`, { turma });
	const atual = Number(t.status) || 0;
	const t02 = Number(params.t02) || 0;
	const t03 = Number(params.t03) || 0;
	let novo = 0;
	if (Number(total) > 0 && Number(pendentes) === 0 && t03) novo = t03;
	else if (t02 && atual !== t03) novo = t02;
	if (!novo || novo === atual) return null;
	await executar(`UPDATE ${PED}.turma SET LIG_ID_STATUS = :novo WHERE ID_TURMA = :turma`, { novo, turma });
	return { de: atual, para: novo };
}

/**
 * Texto simples de um RTF (o diário de classe do desktop é gravado em RTF). Texto que não é RTF volta como está.
 */
function rtfParaTexto(rtf) {
	const s = String(rtf || '');
	if (!/^\s*\{\\rtf/.test(s)) return s;
	let saida = '';
	let i = 0;
	const pilha = [];
	let ignorar = false;
	const destinos = /^(fonttbl|colortbl|stylesheet|info|pict|object|header|footer|generator|listtable|listoverridetable|rsidtbl|themedata|datastore|latentstyles|xmlnstbl|mmathPr)$/;
	while (i < s.length) {
		const ch = s[i];
		if (ch === '{') {
			pilha.push(ignorar);
			i += 1;
		} else if (ch === '}') {
			ignorar = pilha.pop() || false;
			i += 1;
		} else if (ch === '\\') {
			const prox = s[i + 1];
			if (prox === '\\' || prox === '{' || prox === '}') {
				if (!ignorar) saida += prox;
				i += 2;
			} else if (prox === "'") {
				const hex = s.substr(i + 2, 2);
				if (!ignorar) saida += Buffer.from([parseInt(hex, 16) || 32]).toString('latin1');
				i += 4;
			} else if (prox === '*') {
				ignorar = true;
				i += 2;
			} else {
				const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(s.slice(i));
				if (!m) { i += 2; continue; }
				const palavra = m[1];
				if (destinos.test(palavra)) ignorar = true;
				else if (!ignorar) {
					if (palavra === 'par' || palavra === 'line') saida += '\n';
					else if (palavra === 'tab') saida += '\t';
					else if (palavra === 'u' && m[2]) saida += String.fromCharCode(Number(m[2]) < 0 ? Number(m[2]) + 65536 : Number(m[2]));
				}
				i += m[0].length;
				// \uN é seguido de um caractere substituto (ex.: ?)
				if (palavra === 'u' && s[i] && s[i] !== '\\' && s[i] !== '{' && s[i] !== '}') i += 1;
			}
		} else {
			if (!ignorar && ch !== '\r' && ch !== '\n') saida += ch;
			i += 1;
		}
	}
	return saida.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = {
	consultarCom, executarCom, contarFaltas, statusPelaRegra, parametros, elegiveis, recalcularContrato,
	recalcularFrequencia, atualizarStatusTurma, rtfParaTexto,
};
