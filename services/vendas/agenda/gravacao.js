const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const consulta = require('./consulta');
const regras = require('./regras');

/*
 * Gravação do compromisso (btnGravarClick/GravarRegistroChamada do cadastro de compromisso do desktop), numa transação:
 * o compromisso do responsável (o "pai", com LIG_ID_AGENDA apontando para ele mesmo, como o desktop grava) e uma cópia
 * para cada envolvido (LIG_ID_AGENDA = pai), para aparecer na agenda de cada um.
 *
 * Diferenças do desktop (erros corrigidos):
 * - Na alteração, os envolvidos incluídos ganham a cópia e os removidos perdem a sua (o desktop só atualizava os que
 *   já existiam; quem era incluído depois nunca via o compromisso e quem era removido continuava vendo).
 * - O responsável não muda sozinho: o desktop trocava o responsável pelo primeiro colaborador mostrado na agenda.
 * - Data de aviso nova ainda por vir volta a avisar (visualizado = 'N'); o desktop não avisava de novo um
 *   compromisso remarcado.
 * Mantido: data_lembrete = início menos a antecedência (0 sem lembrete). É ela que o aviso do desktop (u_login) lê,
 * e options = 4 marca o lembrete.
 */

/** Confere o que o compromisso aponta (responsável, envolvidos, lead e "relativo a") antes de gravar. */
async function conferirReferencias(d, tr) {
	const resp = await consulta.nomeColaborador(d.responsavel, tr);
	if (!resp) throw new ErroBaixa(422, `Responsável ${d.responsavel} não encontrado.`);
	if (d.envolvidos.length) {
		const achados = await b.consultar(`SELECT CODIGO c FROM ${b.PUB()}.cad_vend WHERE CODIGO IN (:l)`, { l: d.envolvidos }, tr);
		const faltam = d.envolvidos.filter((c) => !achados.some((a) => Number(a.c) === c));
		if (faltam.length) throw new ErroBaixa(422, `Envolvido(s) não encontrado(s): ${faltam.join(', ')}.`);
	}
	if (d.lead && !(await consulta.nomeLead(d.lead, tr))) throw new ErroBaixa(422, `Lead ${d.lead} não encontrado.`);
	if (d.relativo && !(await consulta.nomeRelativo(d.relativo, d.relativoId, tr))) {
		throw new ErroBaixa(422, `${d.relativo.charAt(0)}${d.relativo.slice(1).toLowerCase()} ${d.relativoId} não encontrado(a).`);
	}
	return resp;
}

/** Colunas comuns ao pai e às cópias dos envolvidos. */
function campos(d) {
	return {
		assunto: d.assunto, local: d.local, descricao: d.descricao,
		dataInicio: d.inicio.data, horaInicio: d.inicio.hora, dataFim: d.fim.data, horaFim: d.fim.hora,
		inicio: d.inicio.completo, fim: d.fim.completo,
		lead: d.lead || null, relativo: d.relativo, relativoId: d.relativoId,
		cor: d.cor, opcoes: d.lembrete ? regras.OPCAO_LEMBRETE : 0,
		dataLembrete: regras.dataLembrete(d.inicio, d.minutosLembrete), tempoLembrete: regras.tempoLembrete(d.minutosLembrete),
		textoLembrete: d.textoLembrete,
	};
}

const COLUNAS_INSERIR = `(LIG_ID_COLABORADOR, LIG_ID_LEAD, LIG_ID_RELATIVO, RELATIVO, ASSUNTO, LOCAL, DESCRICAO, DATA_INICIO, DATA_TERMINO,
	HORA_INICIO, HORA_TERMINO, DATA_CADASTRO, cor_label, options, data_lembrete, tempo_antes_lembrete, lembrete_colaborador,
	lig_id_agenda, inicio_compromisso, fim_compromisso, visualizado)
	VALUES (:colaborador, :lead, :relativoId, :relativo, :assunto, :local, :descricao, :dataInicio, :dataFim,
	:horaInicio, :horaFim, :hoje, :cor, :opcoes, :dataLembrete, :tempoLembrete, :textoLembrete,
	:pai, :inicio, :fim, 'N')`;

const ATUALIZAR = `LIG_ID_LEAD = :lead, LIG_ID_RELATIVO = :relativoId, RELATIVO = :relativo, ASSUNTO = :assunto, LOCAL = :local,
	DESCRICAO = :descricao, DATA_INICIO = :dataInicio, DATA_TERMINO = :dataFim, HORA_INICIO = :horaInicio, HORA_TERMINO = :horaFim,
	DATA_ALTERACAO = :hoje, cor_label = :cor, options = :opcoes, tempo_antes_lembrete = :tempoLembrete, lembrete_colaborador = :textoLembrete,
	inicio_compromisso = :inicio, fim_compromisso = :fim,
	visualizado = IF(:dataLembrete > NOW() AND data_lembrete <> :dataLembrete, 'N', visualizado), data_lembrete = :dataLembrete`;

async function inserirLinha(c, colaborador, pai, tr) {
	return b.inserir(`INSERT INTO ${b.PRI()}.agenda ${COLUNAS_INSERIR}`, { ...c, colaborador, pai, hoje: b.agora().data }, tr);
}

/** Novo compromisso. Devolve { id, compromisso }. */
async function incluir(dados, { transaction = null } = {}) {
	const d = regras.normalizarCompromisso(dados);
	return b.emTransacao(transaction, async (tr) => {
		await conferirReferencias(d, tr);
		const c = campos(d);
		const id = await inserirLinha(c, d.responsavel, null, tr);
		await b.executar(`UPDATE ${b.PRI()}.agenda SET lig_id_agenda = :id WHERE ID_AGENDA = :id`, { id }, tr);
		for (const colaborador of d.envolvidos) await inserirLinha(c, colaborador, id, tr);
		return { id, dados: d };
	});
}

/** Grupo travado para alterar/excluir, com a conferência de quem pode mexer. */
async function grupoParaMexer(id, usuario, tr) {
	const antes = await consulta.detalhe(id, usuario, tr);
	const linhas = await consulta.linhasDoGrupo(antes.id, tr, true);
	if (!linhas.some((l) => Number(l.id) === antes.id)) throw new ErroBaixa(409, 'O compromisso mudou enquanto você editava. Atualize a agenda.');
	return { antes, linhas };
}

/** Altera o compromisso (pelo código de qualquer linha do grupo). Devolve { id, antes, dados, incluidos, removidos }. */
async function alterar(id, dados, usuario, { transaction = null } = {}) {
	const d = regras.normalizarCompromisso(dados);
	return b.emTransacao(transaction, async (tr) => {
		const { antes } = await grupoParaMexer(id, usuario, tr);
		await conferirReferencias(d, tr);
		const c = campos(d);
		const hoje = b.agora().data;
		const pai = antes.id;
		await b.executar(`UPDATE ${b.PRI()}.agenda SET LIG_ID_COLABORADOR = :responsavel, lig_id_agenda = :pai, ${ATUALIZAR} WHERE ID_AGENDA = :pai`,
			{ ...c, responsavel: d.responsavel, pai, hoje }, tr);
		const dif = regras.diferencaEnvolvidos(antes.envolvidos.map((e) => e.codigo), d.envolvidos);
		if (dif.manter.length) {
			await b.executar(`UPDATE ${b.PRI()}.agenda SET ${ATUALIZAR} WHERE lig_id_agenda = :pai AND ID_AGENDA <> :pai AND LIG_ID_COLABORADOR IN (:manter)`,
				{ ...c, pai, hoje, manter: dif.manter }, tr);
		}
		if (dif.remover.length) {
			await b.executar(`DELETE FROM ${b.PRI()}.agenda WHERE lig_id_agenda = :pai AND ID_AGENDA <> :pai AND LIG_ID_COLABORADOR IN (:remover)`,
				{ pai, remover: dif.remover }, tr);
		}
		for (const colaborador of dif.incluir) await inserirLinha(c, colaborador, pai, tr);
		return { id: pai, antes, dados: d, incluidos: dif.incluir, removidos: dif.remover };
	});
}

/**
 * Exclui o compromisso e as cópias dos envolvidos (578.04; o desktop tinha a permissão mas não a exclusão). O pai
 * aponta para ele mesmo (FK_AGENDA_PAI): a ligação é desfeita antes de apagar.
 */
async function excluir(id, usuario, { transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { antes, linhas } = await grupoParaMexer(id, usuario, tr);
		const pai = antes.id;
		await b.executar(`DELETE FROM ${b.PRI()}.agenda WHERE lig_id_agenda = :pai AND ID_AGENDA <> :pai`, { pai }, tr);
		await b.executar(`UPDATE ${b.PRI()}.agenda SET lig_id_agenda = NULL WHERE ID_AGENDA = :pai`, { pai }, tr);
		const apagados = await b.executar(`DELETE FROM ${b.PRI()}.agenda WHERE ID_AGENDA = :pai`, { pai }, tr);
		if (!apagados) throw new ErroBaixa(409, 'O compromisso não foi excluído (talvez outra pessoa já tenha excluído). Atualize a agenda.');
		return { antes, linhas: linhas.length };
	});
}

module.exports = { incluir, alterar, excluir, campos };
