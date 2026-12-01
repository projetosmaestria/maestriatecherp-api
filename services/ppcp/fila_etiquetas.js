const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Fila de impressão de etiquetas da célula com impressora tipo API (tabela producao.fila_impressao_etiqueta,
 * scripts_banco/script_fila_etiquetas.sql). A API grava o pedido na fila e o agente de impressão do cliente
 * (agente-impressao) busca as pendentes do SERVIÇO, imprime e confirma. Entrega com confirmação:
 *   P pendente -> E entregue ao agente -> I impresso (confirmado) ou X erro.
 * Entregue e sem confirmação por MINUTOS_SEM_CONFIRMAR volta a pendente, até MAX_TENTATIVAS entregas (depois vira X).
 *
 *   enfileirar({ servico, celulaId, usuarioId, linguagem, etiqueta, copias, comandos })   -> id
 *   reservar(servico, max)    reserva as pendentes do serviço (E) e devolve a lista com os comandos
 *   confirmar(servico, itens) [{ id, ok, erro }] -> { confirmadas, ignoradas }
 */

const SERVICO_VALIDO = /^[A-Za-z0-9._-]{1,50}$/;
const MINUTOS_SEM_CONFIRMAR = 5;
const MAX_TENTATIVAS = 5;
const MAX_LOTE = 50;
const DIAS_HISTORICO = 30;

const consultar = (sql, replacements = {}) => dbProducao.query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => dbProducao.query(sql, { replacements });

const limpeza = bancoEmpresa.porEmpresa(() => ({ ultima: 0 }));

/** Nome do serviço normalizado ou null se inválido. */
function nomeDoServico(valor) {
	const nome = String(valor === undefined || valor === null ? '' : valor).trim();
	return SERVICO_VALIDO.test(nome) ? nome : null;
}

async function existeTabela() {
	try {
		await consultar('SELECT 1 FROM fila_impressao_etiqueta LIMIT 1');
		return true;
	} catch (erro) {
		if (erro && erro.original && erro.original.code === 'ER_NO_SUCH_TABLE') return false;
		throw erro;
	}
}

async function enfileirar({ servico, celulaId, usuarioId, linguagem, etiqueta, copias, comandos }) {
	const [id] = await dbProducao.query(
		`INSERT INTO fila_impressao_etiqueta (SERVICO, CELULA_ID, USUARIO_ID, LINGUAGEM, COD_BARRAS, PRODUTO, PRODUCAO, CLIENTE, OPERACAO, COPIAS, COMANDOS, STATUS, DATA_CRIACAO)
		 VALUES (:servico, :celula, :usuario, :linguagem, :cod, :produto, :producao, :cliente, :operacao, :copias, :comandos, 'P', NOW())`,
		{
			type: QueryTypes.INSERT,
			replacements: {
				servico, celula: Number(celulaId) || 0, usuario: Number(usuarioId) || 0, linguagem,
				cod: etiqueta.cod_barras, produto: etiqueta.produto || '', producao: etiqueta.producao || '', cliente: etiqueta.cliente || '',
				operacao: etiqueta.operacao || '', copias, comandos,
			},
		}
	);
	return id;
}

/** Entregas sem confirmação voltam para a fila; as que estouraram as tentativas viram erro. */
async function devolverSemConfirmacao(servico) {
	await executar(
		`UPDATE fila_impressao_etiqueta SET STATUS = 'X', ERRO = 'O agente recebeu a etiqueta mas não confirmou a impressão.'
		 WHERE SERVICO = :servico AND STATUS = 'E' AND DATA_ENTREGA < NOW() - INTERVAL ${MINUTOS_SEM_CONFIRMAR} MINUTE AND TENTATIVAS >= ${MAX_TENTATIVAS}`,
		{ servico }
	);
	await executar(
		`UPDATE fila_impressao_etiqueta SET STATUS = 'P', LOTE = NULL
		 WHERE SERVICO = :servico AND STATUS = 'E' AND DATA_ENTREGA < NOW() - INTERVAL ${MINUTOS_SEM_CONFIRMAR} MINUTE AND TENTATIVAS < ${MAX_TENTATIVAS}`,
		{ servico }
	);
}

/** Apaga do histórico o que já terminou (impresso ou erro) há mais de DIAS_HISTORICO dias; no máximo uma vez por hora por empresa. */
async function limparHistorico() {
	const estado = limpeza();
	if (Date.now() - estado.ultima < 3600000) return;
	estado.ultima = Date.now();
	await executar(`DELETE FROM fila_impressao_etiqueta WHERE STATUS IN ('I', 'X') AND DATA_CRIACAO < NOW() - INTERVAL ${DIAS_HISTORICO} DAY LIMIT 5000`);
}

async function reservar(servico, max) {
	const limite = Math.min(Math.max(parseInt(max, 10) || MAX_LOTE, 1), MAX_LOTE);
	await devolverSemConfirmacao(servico);
	await limparHistorico().catch((erro) => console.error('[Fila de etiquetas] Falha ao limpar o histórico:', erro && erro.message));

	// MySQL 5.6 não tem SKIP LOCKED: o UPDATE ... ORDER BY ... LIMIT marca as linhas com o lote e só então elas são lidas
	const lote = crypto.randomUUID();
	await executar(
		`UPDATE fila_impressao_etiqueta SET STATUS = 'E', LOTE = :lote, DATA_ENTREGA = NOW(), TENTATIVAS = TENTATIVAS + 1
		 WHERE SERVICO = :servico AND STATUS = 'P' ORDER BY ID LIMIT ${limite}`,
		{ lote, servico }
	);
	const linhas = await consultar(
		`SELECT ID id, LINGUAGEM linguagem, COD_BARRAS cod_barras, PRODUTO produto, PRODUCAO producao, CLIENTE cliente, OPERACAO operacao,
			COPIAS copias, COMANDOS comandos, DATE_FORMAT(DATA_CRIACAO, '%Y-%m-%d %H:%i:%s') criada_em
		 FROM fila_impressao_etiqueta WHERE LOTE = :lote ORDER BY ID`,
		{ lote }
	);
	return { lote, etiquetas: linhas.map((l) => ({ ...l, id: Number(l.id), copias: Number(l.copias), comandos_base64: Buffer.from(l.comandos).toString('base64'), comandos: undefined })) };
}

async function confirmar(servico, itens) {
	let confirmadas = 0;
	let ignoradas = 0;
	for (const item of itens) {
		const id = Number(item && item.id);
		if (!Number.isInteger(id) || id <= 0) { ignoradas++; continue; }
		const ok = item.ok === true || item.ok === 'true' || item.ok === 1;
		const erro = ok ? null : String(item.erro || 'Falha ao imprimir.').slice(0, 500);
		const [, resultado] = await dbProducao.query(
			`UPDATE fila_impressao_etiqueta SET STATUS = :status, DATA_CONFIRMACAO = NOW(), ERRO = :erro
			 WHERE ID = :id AND SERVICO = :servico AND STATUS = 'E'`,
			{ replacements: { status: ok ? 'I' : 'X', erro, id, servico } }
		);
		const afetadas = resultado && (resultado.affectedRows !== undefined ? resultado.affectedRows : resultado);
		if (Number(afetadas) > 0) confirmadas++; else ignoradas++;
	}
	return { confirmadas, ignoradas };
}

module.exports = { SERVICO_VALIDO, MAX_LOTE, nomeDoServico, existeTabela, enfileirar, reservar, confirmar };
