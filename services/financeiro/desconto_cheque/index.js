/*
 * Financeiro > Movimento de cheques > Descontos de cheques (SAX desktop: FINANCEIRO/DescCheques.pas e
 * CadDescCheques.pas, permissão 128) e, na tela de cheques recebidos, Cancelar desconto / efetuar devolução e Estornar
 * cancelamento de desconto (CancelarDescCheque.pas e CHEQUES.pas, permissão 103.08).
 *   calculo.js       dias, juros, prazo médio e totais (sem banco)
 *   catalogo.js      expressões SQL, filtro avançado e colunas da grid
 *   consulta.js      listagem, desconto com os cheques, cheques disponíveis e relatório
 *   gravacao.js      novo, alterar e excluir
 *   efetivacao.js    efetuar e estornar
 *   cancelamento.js  cancelar o desconto de um cheque (com a devolução) e estornar o cancelamento
 * Cada operação numa transação; efetuar e estornar dentro da trava do código da baixa (pagamentos gerados já pagos).
 */
const b = require('../baixa/banco');
const calculo = require('./calculo');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const efetivacao = require('./efetivacao');
const cancelamento = require('./cancelamento');

const reler = (t, codigo, acesso) => consulta.ler(codigo, acesso, { t });

/**
 * Deadlock ou espera de trava esgotada no MySQL (dois usuários gravando os mesmos cheques ao mesmo tempo): a transação
 * já foi desfeita; responde 409 para a tela pedir que grave de novo.
 */
const CODIGOS_CONCORRENCIA = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);
const ehConcorrencia = (e) => !!e && [e, e.parent, e.original].some((x) => x && (CODIGOS_CONCORRENCIA.has(x.code) || [1213, 1205].includes(Number(x.errno))));
const semDeadlock = (rotina) => async (...args) => {
	try {
		return await rotina(...args);
	} catch (e) {
		if (ehConcorrencia(e)) throw new b.ErroBaixa(409, 'Outro usuário gravou estes cheques ao mesmo tempo: nada foi gravado. Atualize a tela e tente de novo.');
		throw e;
	}
};

/** Novo desconto; com `efetuar`, efetua na mesma transação. Devolve { depois, efeitos }. */
async function novo(corpo, acesso, { efetuar = false } = {}) {
	const rotina = () => b.emTransacao(null, async (t) => {
		const { codigo, efeitos } = await gravacao.incluir(t, corpo, acesso);
		if (efetuar) Object.assign(efeitos, await efetivacao.efetuar(t, await gravacao.exigirDesconto(t, codigo, acesso), acesso));
		return { depois: await reler(t, codigo, acesso), efeitos };
	});
	return efetuar ? b.comTravaCodBaixa(rotina) : rotina();
}

/** Alterar o desconto aberto; com `efetuar`, efetua na mesma transação. Devolve { antes, depois, efeitos }. */
async function alterar(codigo, corpo, acesso, { efetuar = false } = {}) {
	const rotina = () => b.emTransacao(null, async (t) => {
		const { antes, efeitos } = await gravacao.alterar(t, codigo, corpo, acesso);
		if (efetuar) Object.assign(efeitos, await efetivacao.efetuar(t, await gravacao.exigirDesconto(t, antes.codigo, acesso), acesso));
		return { antes, depois: await reler(t, antes.codigo, acesso), efeitos };
	});
	return efetuar ? b.comTravaCodBaixa(rotina) : rotina();
}

const efetuar = (codigo, acesso) => b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
	const d = await gravacao.exigirDesconto(t, codigo, acesso);
	const efeitos = await efetivacao.efetuar(t, d, acesso);
	return { antes: d, depois: await reler(t, d.codigo, acesso), efeitos };
}));

const estornar = (codigo, acesso) => b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
	const d = await gravacao.exigirDesconto(t, codigo, acesso);
	const efeitos = await efetivacao.estornar(t, d);
	return { antes: d, depois: await reler(t, d.codigo, acesso), efeitos };
}));

const excluir = (codigos, acesso) => b.emTransacao(null, (t) => gravacao.excluir(t, codigos, acesso));

module.exports = {
	calculo, catalogo,
	listar: consulta.listar, ler: consulta.ler, chequesDisponiveis: consulta.chequesDisponiveis, relatorio: consulta.relatorio,
	novo: semDeadlock(novo), alterar: semDeadlock(alterar), efetuar: semDeadlock(efetuar), estornar: semDeadlock(estornar), excluir: semDeadlock(excluir),
	previaCancelamento: cancelamento.previaCancelamento, cancelar: semDeadlock(cancelamento.cancelar),
	estornarCancelamento: semDeadlock(cancelamento.estornarCancelamento), ehConcorrencia,
};
