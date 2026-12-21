// Parâmetros gerais do Pedagógico no demo (Empresas > Parâmetros da empresa > Regras das telas, assunto "Pedagógico"):
// status de contrato e de turma de uma escola fictícia (pela API de Status), dois relatórios do desktop para o documento
// do cancelamento e os parâmetros da empresa 1 gravados pela API (duas gravações, para o histórico ter uma alteração).
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/pedagogico_parametros.js
const u = require('./util');

// [descrição, cor]
const STATUS = [
	['Aluno matriculado', 0x2e7d32], ['Matrícula paga', 0x1565c0], ['Aluno frequentando', 0x00897b], ['Aluno sem presença', 0xef6c00],
	['Aluno em evasão', 0xc62828], ['Contrato cancelado', 0x6d4c41], ['Turma em formação', 0x5e35b1], ['Turma em andamento', 0x0277bd], ['Turma concluída', 0x455a64],
];
const RELATORIOS = ['Termo de cancelamento de matrícula', 'Declaração de transferência de turma'];

async function gerar(ctx) {
	if (!ctx) await u.prepararApi();
	if (!(await u.existeTabela('pedagogico', 'parametro'))) {
		console.log('Pedagógico: o demo não tem o banco do Pedagógico (rode criar_bancos.sh); parâmetros não gerados');
		return 0;
	}
	const id = {};
	for (const [i, [descricao, cor]] of STATUS.entries()) {
		const [existe] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_status')} WHERE DESCRICAO = ?`, [descricao]);
		id[descricao] = existe ? existe.CODIGO : u.idDe(await u.api('POST', '/status', {
			descricao, cor, ordem: 50 + i, exibir_em_orcamentos: 'False', exibir_em_pedidos: 'False', aprovar_ordem_servico: 'N', site: 'N', visivel_cliente_online: 'N', situacao: 'True', mostrar_financeiro: 'False',
		}));
	}
	for (const descricao of RELATORIOS) {
		const [existe] = await u.sql(`SELECT ID_RELATORIO FROM ${u.T('publico', 'relatorio')} WHERE DESCRICAO = ?`, [descricao]);
		id[descricao] = existe ? existe.ID_RELATORIO : await u.inserir('publico', 'relatorio', [{ NOME_DO_ARQUIVO: `${descricao.toLowerCase().replace(/\s+/g, '_')}.fr3`, DESCRICAO: descricao, DATA_CADASTRO: u.dia(-30) }]);
	}
	await u.api('PUT', '/parametros_sistema/empresa/1', {
		ped_status_matricula: id['Aluno matriculado'], ped_status_pagamento: id['Matrícula paga'], ped_perc_minimo_pagamento: 0,
		ped_status_primeira_presenca: id['Aluno frequentando'], ped_status_sem_presenca: id['Aluno sem presença'],
		ped_status_faltas_seguidas: id['Aluno em evasão'], ped_numero_faltas: 3, ped_status_cancelamento: id['Contrato cancelado'],
		ped_contrato_sem_turma: 'N', ped_status_turma_inicio: id['Turma em formação'], ped_status_turma_pauta_inicial: id['Turma em andamento'],
		ped_status_turma_pauta_final: id['Turma concluída'], ped_documento_cancelamento: id['Termo de cancelamento de matrícula'],
	});
	// Alteração depois do cadastro: mais faltas seguidas antes da evasão
	await u.api('PUT', '/parametros_sistema/empresa/1', { ped_numero_faltas: 4 });
	if (ctx && ctx.contagem) ctx.contagem['Parâmetros do Pedagógico'] = 1;
	else console.log('Parâmetros do Pedagógico: empresa 1 configurada');
	return 1;
}

module.exports = { gerar };

if (require.main === module) {
	(async () => {
		try { await gerar(null); } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
