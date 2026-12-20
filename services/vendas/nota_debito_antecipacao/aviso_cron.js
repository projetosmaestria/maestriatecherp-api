const cron = require('node-cron');
const bancoEmpresa = require('../../../utils/banco_empresa');
const b = require('../../financeiro/baixa/banco');
const parametros = require('./parametros');

/*
 * Aviso diário (sino) das notas de débito de antecipação com o prazo acabando (chamado 52508).
 *
 * Todo dia às 7h30 (horário de Brasília), em cada empresa do banco (bancoEmpresa.paraCadaEmpresa), junta por empresa
 * (filial) as pendências com o prazo para amanhã, hoje ou vencido que ainda não foram avisadas hoje
 * (AVISO_ENVIADO_EM vazio ou de antes de hoje) e avisa quem pode emitir a nota (1053.02) com a empresa liberada
 * (supervisor também). Vencidas continuam sendo lembradas uma vez por dia até serem emitidas, dispensadas ou canceladas.
 * Com demo/sem-cron.js (SAX_SEM_CRON) não roda sozinha; executar()/avisarEmpresa() podem ser chamadas nos testes.
 */

const PERMISSAO = '1053.02';
const TELA = 'sales/nota_debito_antecipacao';
let tarefa = null;
let rodando = false;

const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

/** Quem recebe o aviso da empresa: ativo, não bloqueado, supervisor ou com a permissão e a empresa liberada. */
async function destinatarios(filial) {
	const linhas = await b.consultar(`SELECT DISTINCT v.CODIGO AS usuario FROM ${b.PUB()}.cad_vend v
		WHERE IFNULL(v.ATIVO, 'S') = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'
		  AND (v.SUPERVISOR = 'S' OR (EXISTS (SELECT 1 FROM ${b.PRI()}.permissoes p WHERE p.VENDEDOR = v.CODIGO AND p.OPCOES = :perm)
		    AND EXISTS (SELECT 1 FROM ${b.PRI()}.usuario_filial f WHERE f.LIG_ID_USUARIO = v.CODIGO AND f.LIG_ID_FILIAL = :filial)))`, { perm: PERMISSAO, filial: Number(filial) });
	return linhas.map((l) => Number(l.usuario));
}

/** Uma empresa do banco (no contexto dela). Devolve { avisadas } (pendências avisadas). */
async function avisarEmpresa({ criar = null } = {}) {
	if (!(await parametros.instalado())) return { avisadas: 0 };
	const notificacao = criar ? { criar } : require('../../../utils/notificacao');
	const linhas = await b.consultar(`SELECT nd.ID, nd.FILIAL, nd.ORCAMENTO_ID, (nd.VALOR - nd.VALOR_DISPENSADO) AS VALOR, DATE_FORMAT(nd.PRAZO_EMISSAO, '%Y-%m-%d') AS PRAZO,
		COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO)) AS CLIENTE_NOME, nd.PRAZO_EMISSAO < CURDATE() AS VENCIDA
		FROM ${b.PRI()}.nota_debito_antecipacao nd LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = nd.CLIENTE
		WHERE nd.SITUACAO = 'PENDENTE' AND nd.PRAZO_EMISSAO <= DATE_ADD(CURDATE(), INTERVAL 1 DAY)
		  AND (nd.AVISO_ENVIADO_EM IS NULL OR nd.AVISO_ENVIADO_EM < CURDATE())
		ORDER BY nd.FILIAL, nd.PRAZO_EMISSAO, nd.ID LIMIT 2000`);
	const porFilial = new Map();
	for (const l of linhas) {
		if (!porFilial.has(Number(l.FILIAL))) porFilial.set(Number(l.FILIAL), []);
		porFilial.get(Number(l.FILIAL)).push(l);
	}
	let avisadas = 0;
	for (const [filial, lista] of porFilial) {
		const vencidas = lista.filter((l) => Number(l.VENCIDA) === 1).length;
		const texto = lista.slice(0, 15).map((l) => `- Pedido ${l.ORCAMENTO_ID} de ${l.CLIENTE_NOME || 'cliente'}: R$ ${b.moeda(l.VALOR)}, emitir até ${dataBr(l.PRAZO)}${Number(l.VENCIDA) === 1 ? ' (vencido)' : ''}`).join('\n');
		for (const u of await destinatarios(filial)) {
			try {
				await notificacao.criar(u, {
					tipo: 'NOTA_DEBITO_PRAZO',
					titulo: `Notas de débito de antecipações: ${lista.length} pendente(s)${vencidas ? `, ${vencidas} vencida(s)` : ''} (empresa ${filial})`.slice(0, 150),
					mensagem: `Recebimentos antecipados da empresa ${filial} sem a nota de débito, com o prazo acabando (Vendas > Notas de débito de antecipações):\n${texto}${lista.length > 15 ? `\n... e mais ${lista.length - 15}` : ''}`,
					link: `${TELA}?empresa=${filial}&prazo=${vencidas ? 'vencido' : 'vencendo'}`, registroTabela: 'nota_debito_antecipacao', registroId: String(lista[0].ID),
				});
			} catch (erro) {
				console.error('[Notas de débito] aviso de prazo:', erro.message);
			}
		}
		await b.executar(`UPDATE ${b.PRI()}.nota_debito_antecipacao SET AVISO_ENVIADO_EM = NOW() WHERE ID IN (:ids)`, { ids: lista.map((l) => l.ID) });
		avisadas += lista.length;
	}
	return { avisadas };
}

async function executar() {
	if (rodando) return [];
	rodando = true;
	try {
		const r = await bancoEmpresa.paraCadaEmpresa(() => avisarEmpresa().catch((e) => {
			if (/doesn't exist|Unknown column/.test(e.message)) return null;
			return Promise.reject(e);
		}));
		const avisadas = r.filter(Boolean).reduce((s, x) => s + x.avisadas, 0);
		if (avisadas) console.log(`[Notas de débito] ${avisadas} pendência(s) com prazo avisadas.`);
		return r;
	} catch (erro) {
		console.error('[Notas de débito] Erro nos avisos de prazo:', erro.message || erro);
		return [];
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('30 7 * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	console.log('[Notas de débito] Avisos de prazo das antecipações todo dia às 7h30 registrados.');
	return tarefa;
}

module.exports = { iniciarCron, executar, avisarEmpresa, destinatarios, PERMISSAO, TELA };
