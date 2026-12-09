const b = require('../baixa/banco');
const conta = require('../baixa/conta');
const cadastros = require('../transferencia_contas');
const regras = require('./regras');

/*
 * Financeiro > Movimento de contas > Novo lançamento (SAX desktop: FINANCEIRO/CADMOVCONTAS.pas, TCad_MovContas, aberto
 * pelo menu MovtoLancamentos com a permissão 120.02).
 *
 * Lançamento direto numa conta movimento: um crédito (entrada) ou débito (saída) em mv_conta com LANCAMENTO_DIRETO = 'S',
 * competência, plano financeiro, centro de custo e projeto/atividade, e o saldo da conta acertado (Saldo_Conta do
 * desktop, aqui pela rotina única services/financeiro/baixa/conta.js). Com "Conciliado", já nasce conciliado na data.
 *
 * Regras (as do desktop e as acrescentadas, marcadas com *):
 *   - conta liberada ao usuário (conta_vendedor) e das empresas liberadas*, que não seja caixa (C) e esteja ativa*;
 *   - crédito ou débito, valor maior que zero, data e competência válidas;
 *   - data diferente de hoje só com a 120.11 (no desktop o campo fica travado sem ela);
 *   - plano financeiro operacional (TIPO 'O') e ativo*; centro de custo opcional, existente e ativo*;
 *   - projeto/atividade só com o módulo de projetos, e a atividade precisa ser do projeto*;
 *   - histórico em branco vira o nome do plano (edtPlanoExit do desktop);
 *   - conciliado exige a 120.06; sem a 120.12 a data não pode ser de mês anterior ao atual;
 *   - conciliado também acerta o saldo conciliado da conta* (o desktop só acertava o saldo do sistema);
 *   - conta travada (FOR UPDATE) e tudo numa transação*.
 *
 *   opcoes(permissoes)                              data de hoje, limites, permissões da tela e módulo de projetos
 *   buscarContas / lerConta / buscarHistoricos      as mesmas buscas da transferência entre contas
 *   lancar(pedido, { visivel, permissoes, projetos, transacao })   grava e devolve o lançamento com o saldo novo
 */

const ErroLancamento = b.ErroBaixa;

/** Permissões que mudam a tela: { alterarData: 120.11, conciliar: 120.06, mesesAnteriores: 120.12 }. */
const SEM_PERMISSOES = { alterarData: false, conciliar: false, mesesAnteriores: false };

/** Dados para abrir a tela. */
function opcoes({ permissoes = SEM_PERMISSOES, projetos = false } = {}) {
	const hoje = b.agora().data;
	return {
		hoje,
		competencia: regras.competenciaDaData(hoje),
		limites: regras.LIMITES,
		tipos: regras.TIPOS,
		permissoes: {
			alterar_data: !!permissoes.alterarData,
			conciliar: !!permissoes.conciliar,
			meses_anteriores: !!permissoes.mesesAnteriores,
		},
		projetos: !!projetos,
	};
}

/** Permissões exigidas pelo conteúdo do pedido (403 com o código da primeira que falta). */
function conferirPermissoes(d, { permissoes, hoje }) {
	if (d.data !== hoje && !permissoes.alterarData) {
		throw new ErroLancamento(403, 'Você não tem permissão para lançar em data diferente de hoje.', { permissao: '120.11' });
	}
	if (d.conciliar && !permissoes.conciliar) {
		throw new ErroLancamento(403, 'Você não tem permissão para conciliar.', { permissao: '120.06' });
	}
	if (d.conciliar && !permissoes.mesesAnteriores && regras.mesAnterior(d.data, hoje)) {
		const erro = 'A data de conciliação não pode ser de mês anterior ao atual.';
		throw new ErroLancamento(422, erro, { erros: [erro], permissao: '120.12' });
	}
}

async function lerProjeto(t, projeto, atividade) {
	const [p] = await b.consultar(`SELECT ID_PROJETO AS codigo, TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :p`, { p: projeto }, t);
	if (!p) return { problema: `Projeto ${projeto} não encontrado.` };
	if (!atividade) return { projeto: { codigo: Number(p.codigo), nome: p.nome || '' }, atividade: null };
	const [a] = await b.consultar(`SELECT ID_ATIVIDADE AS codigo, TRIM(DESCRICAO) AS nome FROM ${b.PUB()}.projeto_atividades
		WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: atividade, p: projeto }, t);
	if (!a) return { problema: `A atividade ${atividade} não é do projeto ${projeto}.` };
	return { projeto: { codigo: Number(p.codigo), nome: p.nome || '' }, atividade: { codigo: Number(a.codigo), nome: a.nome || '' } };
}

/** Confere no banco (com a conta travada) e devolve { conta, plano, centro, projeto, atividade } ou lança 422 com a lista. */
async function conferirNoBanco(t, d, { visivel, projetos }) {
	const problemas = [];
	const c = await cadastros.lerConta(d.conta, { visivel, transacao: t, travar: true });
	if (!c) problemas.push(`Conta movimento ${d.conta} não encontrada ou não liberada para você.`);
	else if (c.tipo_conta === 'C') problemas.push(`A conta ${c.codigo} - ${c.nome} é do tipo caixa: use os lançamentos do Resumo de caixa.`);
	else if (!c.ativa) problemas.push(`A conta ${c.codigo} - ${c.nome} está inativa.`);

	const plano = await cadastros.lerPlano(d.plano, t);
	if (!plano) problemas.push(`Plano financeiro ${d.plano} não encontrado.`);
	else if (!plano.operacional) problemas.push(`O plano financeiro ${plano.codigo} - ${plano.nome} não é operacional.`);
	else if (!plano.ativo) problemas.push(`O plano financeiro ${plano.codigo} - ${plano.nome} está inativo.`);

	const centro = d.centro ? await cadastros.lerCentro(d.centro, t) : null;
	if (d.centro && !centro) problemas.push(`Centro de custo ${d.centro} não encontrado.`);
	else if (centro && !centro.ativo) problemas.push(`O centro de custo ${centro.codigo} - ${centro.nome} está inativo.`);

	let projeto = null;
	let atividade = null;
	if (d.projeto && !projetos) problemas.push('O módulo de projetos não está ativo: deixe o projeto e a atividade em branco.');
	else if (d.projeto) {
		const r = await lerProjeto(t, d.projeto, d.atividade);
		if (r.problema) problemas.push(r.problema);
		else ({ projeto, atividade } = r);
	}

	if (problemas.length) throw new ErroLancamento(422, problemas.join('<br>'), { erros: problemas });
	return { conta: c, plano, centro, projeto, atividade };
}

/**
 * Grava o lançamento. `visivel(conta)` confere conta e empresa liberadas (contasAcesso.visivel); `permissoes` como em
 * opcoes(); `projetos` diz se o módulo de projetos está ativo; `transacao` opcional (sem ela, abre uma).
 * Devolve { id, tipo, valor, data, competencia, conciliado, historico, conta (com os saldos novos), plano, centro,
 * projeto, atividade, log }.
 */
async function lancar(pedido, { visivel = null, permissoes = SEM_PERMISSOES, projetos = false, transacao = null } = {}) {
	const { dados: d, problemas } = regras.normalizar(pedido);
	if (problemas.length) throw new ErroLancamento(422, problemas.join('<br>'), { erros: problemas });
	conferirPermissoes(d, { permissoes, hoje: b.agora().data });
	return b.emTransacao(transacao, async (t) => {
		const r = await conferirNoBanco(t, d, { visivel, projetos });
		const historico = (d.historico || r.plano.nome).slice(0, regras.LIMITES.historico);
		const extras = { LANCAMENTO_DIRETO: 'S', COMPETENCIA: d.competencia };
		if (r.projeto) extras.ID_PROJETO = r.projeto.codigo;
		if (r.atividade) extras.ID_ATIVIDADE = r.atividade.codigo;
		const id = await conta.lancar(t, {
			conta: r.conta.codigo, tipo: d.tipo, valor: d.valor, historico, plano: r.plano.codigo, centro: r.centro ? r.centro.codigo : 0,
			data: d.data, conciliacao: d.conciliar ? d.data : '', extras,
		});
		const depois = await cadastros.lerConta(r.conta.codigo, { transacao: t });
		return {
			id, tipo: d.tipo, valor: d.valor, data: d.data, competencia: d.competencia, conciliado: d.conciliar, historico,
			conta: depois, plano: r.plano, centro: r.centro, projeto: r.projeto, atividade: r.atividade,
			log: regras.textoLog({ id, tipo: d.tipo, conta: r.conta.codigo, valor: d.valor, data: d.data }),
		};
	});
}

module.exports = {
	ErroLancamento, opcoes, lancar, regras,
	buscarContas: cadastros.buscarContas, lerConta: cadastros.lerConta, buscarHistoricos: cadastros.buscarHistoricos,
	_interno: { conferirPermissoes, conferirNoBanco },
};
