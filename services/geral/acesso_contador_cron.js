const cron = require('node-cron');
const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const acesso = require('./acesso_contador');

/*
 * Acesso do contador: aviso no sino dos supervisores quando faltam até 15 dias para o prazo acabar (todo dia às 7h10,
 * horário de Brasília, em cada empresa). Um aviso por contador e prazo: o registro da notificação leva os dois
 * ("<código>:<data>"), então renovar o prazo libera um aviso novo. Base sem as colunas: nada a fazer.
 */

let tarefa = null;
let rodando = false;

async function avisarEmpresa({ hoje = acesso.hoje() } = {}) {
	const publico = require('../../databases/sq_publico');
	const notificacao = require('../../utils/notificacao');
	const consultar = (sql, replacements = {}) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
	const contadores = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, DATE_FORMAT(ACESSO_VALIDO_ATE, '%Y-%m-%d') ate FROM cad_vend
		WHERE TIPO_ACESSO = 'CONTADOR' AND ATIVO = 'S' AND ACESSO = 'S' AND BLOQUEADO <> 'S'
		  AND ACESSO_VALIDO_ATE BETWEEN :hoje AND DATE_ADD(:hoje, INTERVAL ${acesso.DIAS_AVISO} DAY)`, { hoje });
	if (!contadores.length) return { avisos: 0 };
	const supervisores = await consultar("SELECT CODIGO codigo FROM cad_vend WHERE SUPERVISOR = 'S' AND TIPO_ACESSO <> 'CONTADOR' AND ATIVO = 'S' AND ACESSO = 'S' AND BLOQUEADO <> 'S'");
	await notificacao.garantirEstrutura();
	let avisos = 0;
	for (const c of contadores) {
		const registro = `${c.codigo}:${c.ate}`;
		const feitos = new Set((await consultar(`SELECT USUARIO_ID usuario FROM ${bancoEmpresa.banco('xlog')}.avisoslog WHERE TIPO = 'ACESSO_CONTADOR' AND REGISTRO_TABELA = 'cad_vend' AND REGISTRO_ID = :registro`, { registro })).map((l) => Number(l.usuario)));
		for (const s of supervisores.filter((x) => !feitos.has(Number(x.codigo)))) {
			await notificacao.criar(Number(s.codigo), {
				tipo: 'ACESSO_CONTADOR', titulo: `Acesso do contador ${c.nome} vence em ${c.ate.split('-').reverse().join('/')}`.slice(0, 150),
				mensagem: 'Depois dessa data ele não entra mais no MaestriaTech. Para renovar: Cadastros > Colaboradores > Mais ações > Acesso do contador.',
				link: 'general/collaborators', registroTabela: 'cad_vend', registroId: registro,
			});
			avisos++;
		}
	}
	return { avisos };
}

async function executar() {
	if (rodando) return;
	rodando = true;
	try {
		await bancoEmpresa.paraCadaEmpresa(() => avisarEmpresa().catch((e) => {
			if (!/doesn't exist|Unknown column/i.test(e.message)) console.error('[Acesso do contador] aviso de prazo:', e.message);
		}));
	} catch (erro) {
		console.error('[Acesso do contador] aviso de prazo:', erro.message || erro);
	} finally {
		rodando = false;
	}
}

function iniciarCron() {
	if (tarefa || process.env.SAX_SEM_CRON) return tarefa;
	tarefa = cron.schedule('10 7 * * *', executar, { scheduled: true, timezone: 'America/Sao_Paulo' });
	return tarefa;
}

module.exports = { iniciarCron, executar, avisarEmpresa };
