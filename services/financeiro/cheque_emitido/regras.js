const b = require('../baixa/banco');

/*
 * Regras de Financeiro > Pagamentos > Cheques emitidos (SAX desktop: FINANCEIRO/ChequesEmitidos.pas e as telas que
 * ele abre). Situações de che_emit, alíneas de devolução e o que cada situação permite fazer. Funções puras: a mesma
 * conferência vale para a API (que recusa) e para a tela (que mostra o motivo antes de tentar).
 */

const SITUACOES = {
	A: 'Aberto', B: 'Baixado', C: 'Cancelado', D: 'Descontado', R: 'Devolvido', S: 'Substituído por pag./créd.',
};

/** Alíneas de devolução (lista do desktop). */
const ALINEAS = [
	[11, 'Cheque sem fundo (1ª apresentação)'], [12, 'Cheque sem fundo (2ª apresentação)'], [13, 'Conta encerrada'],
	[14, 'Prática espúria'], [21, 'Contra ordem escrita do emitente'], [22, 'Divergência ou insuficiência de assinatura'],
	[23, 'Cheque emitido por entidade ou órgão público federal em desacordo com o Art. 74 do Decreto-lei 200/67'],
	[24, 'Bloqueio judicial ou determinação do Banco Central do Brasil'], [25, 'Cancelamento do talonário pelo banco sacado'],
	[26, 'Inoperância temporária de transporte'], [27, 'Feriado municipal não previsto'], [28, 'Cheque sustado com boletim de ocorrência'],
	[29, 'Cheque bloqueado na agência'], [30, 'Furto ou roubo de malote'], [31, 'Erro formal'],
	[32, 'Ausência ou irregularidade do carimbo de compensação'], [33, 'Divergência de endosso'],
	[34, 'Cheque apresentado por estabelecimento bancário que não o indicado no cruzamento em preto, sem endosso-mandato'],
	[35, 'Cheque fraudado, emitido sem prévio controle ou responsabilidade do estabelecimento bancário (cheque universal), ou com adulteração da praça sacada'],
	[41, 'Cheque apresentado no banco que não o sacado'], [42, 'Cheque não compensável na sessão em que foi apresentado'],
	[43, 'Cheque não passível de reapresentação (devolvido pelos motivos 12, 13, 14, 21, 22, 23 e 24)'], [44, 'Cheque prescrito'],
	[45, 'Cheque emitido por entidade obrigada a movimentar recursos do Tesouro Nacional'], [46, 'Documento não compensável'],
].map(([codigo, descricao]) => ({ codigo, descricao }));
const ALINEA = new Map(ALINEAS.map((a) => [a.codigo, a.descricao]));

/** Alíneas que encerram o cheque: na devolução, o pagamento (ou crédito) substituto é obrigatório (DevolucaoChequesEmit). */
const ALINEAS_DEFINITIVAS = [12, 13, 14, 21, 22, 23, 24];
/** Alíneas que não permitem reapresentar (ChequesEmitidos.ppReapresentacaoChequeClick). */
const ALINEAS_SEM_REAPRESENTACAO = [12, 13, 14, 24, 25, 26, 28, 30, 43];

const textoAlinea = (codigo) => (Number(codigo) > 0 ? `${String(codigo).padStart(2, '0')} - ${ALINEA.get(Number(codigo)) || 'Alínea não cadastrada'}` : '');

/** Erro de regra do cheque emitido (mesma forma do erro da baixa, para o controller responder igual). */
const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

const emBranco = (c) => c.situacao === 'A' && !(Number(c.valor) > 0) && !(Number(c.chave_mvto) > 0);
const descontado = (c) => Number(c.conta_desconto) > 0;
const usado = (c) => c.usado_ct_pagar === 'S';

/*
 * O que a situação do cheque permite. `c`: cheque como o serviço lê (situacao, valor, chave_mvto, conta_desconto,
 * usado_ct_pagar, alinea, origem 'P'/'R'/'' de contas_cheques, mvto_compartilhado: outros cheques no mesmo lançamento).
 * Cada ação: { pode, motivo }. As mensagens são as do desktop, e as regras novas do SAX Web têm o motivo explicado.
 */
function acoes(c) {
	const sim = { pode: true, motivo: '' };
	const nao = (motivo) => ({ pode: false, motivo });
	const compartilhado = c.mvto_compartilhado > 0
		? nao(`O lançamento de conta deste cheque é o mesmo de outro(s) ${c.mvto_compartilhado} cheque(s) (cadastro antigo com número repetido). Acerte pelo MaestriaTech desktop para não tirar o débito dos outros.`)
		: null;

	const alterar = (() => {
		if (c.situacao === 'B') return nao('Não é possível alterar um cheque baixado.');
		if (emBranco(c)) return nao('Esta folha está em branco: use Novo para preencher o cheque.');
		return sim;
	})();
	const excluir = (() => {
		if (c.situacao === 'B') return nao('Não é possível excluir um cheque baixado.');
		if (usado(c)) return nao('Não é possível excluir um cheque utilizado na baixa de uma conta.');
		if (c.situacao === 'D') return nao('Não é possível excluir um cheque descontado.');
		if (c.origem) return nao('Não é possível excluir um cheque cadastrado a partir da baixa de pagamentos ou recebimentos.');
		if (['R', 'S'].includes(c.situacao)) return nao('Não é possível excluir um cheque devolvido ou substituído: o estorno, a tarifa, o pagamento ou o crédito gerados na devolução ficariam sem o cheque.');
		return compartilhado || sim;
	})();
	const cancelar = (() => {
		if (descontado(c)) return nao('Não é possível cancelar um cheque descontado.');
		if (c.situacao === 'C') return nao('Cheque já cancelado.');
		if (c.situacao !== 'A') return nao('Só é possível cancelar cheques com a situação Aberto.');
		if (usado(c)) return nao('Não é possível cancelar um cheque utilizado na baixa de contas.');
		return (Number(c.valor) > 0 && compartilhado) || sim;
	})();
	const descontar = (() => {
		if (descontado(c)) return nao('Este cheque já foi descontado.');
		if (usado(c)) return nao('Este cheque já foi usado na baixa de uma ou mais contas.');
		if (c.situacao !== 'A') return nao('Só é possível descontar cheques com a situação Aberto.');
		if (Number(c.valor) > 0) return nao('Só é possível descontar uma folha em branco (cheque sem valor).');
		return sim;
	})();
	const devolver = (() => {
		if (descontado(c)) return nao('Não é possível devolver um cheque descontado.');
		if (c.situacao === 'C') return nao('Não é possível devolver um cheque cancelado.');
		if (c.situacao === 'R') return nao('Este cheque já foi devolvido.');
		if (c.situacao === 'S') return nao('Não é possível devolver um cheque substituído por pagamento.');
		if (!(Number(c.valor) > 0)) return nao('Esta folha está em branco: só é possível devolver um cheque com valor.');
		return sim;
	})();
	const reapresentar = (() => {
		if (descontado(c)) return nao('Não é possível reapresentar um cheque descontado.');
		if (c.situacao !== 'R') return nao('Só é possível reapresentar cheques devolvidos.');
		if (ALINEAS_SEM_REAPRESENTACAO.includes(Number(c.alinea))) return nao('Este cheque tem uma alínea que não permite reapresentação.');
		return sim;
	})();
	return { alterar, excluir, cancelar, descontar, devolver, reapresentar, destino: sim, imprimir: nao('A impressão de cheques usa a impressora matricial configurada na conta: faça pelo MaestriaTech desktop.') };
}

/**
 * Campos que a alteração aceita: cheque em aberto com valor muda folha (número/conta), vencimento, histórico, plano
 * financeiro e centro de custo (fornecedor e valor ficam como estão, como no desktop); nas outras situações, só o
 * histórico; com o lançamento dividido com outro cheque, a folha e o plano ficam como estão.
 */
function camposAlteraveis(c) {
	if (c.situacao !== 'A') return ['historico'];
	if (c.mvto_compartilhado > 0) return ['historico', 'vencimento'];
	return ['historico', 'vencimento', 'folha', 'plano', 'centro'];
}

/**
 * Opções da devolução pela origem do cheque (FormShow do DevolucaoChequesEmit): cheque de pagamento ('P') só gera
 * pagamento substituto; de recebimento ('R', troco ao cliente) só crédito ao cliente; cheque avulso, os dois.
 * Com alínea definitiva, o substituto da origem é obrigatório.
 */
function opcoesDevolucao(c, alinea) {
	const definitiva = ALINEAS_DEFINITIVAS.includes(Number(alinea));
	return {
		pagamento: c.origem !== 'R',
		credito: c.origem !== 'P',
		pagamento_obrigatorio: definitiva && c.origem === 'P',
		credito_obrigatorio: definitiva && c.origem === 'R',
	};
}

module.exports = {
	SITUACOES, ALINEAS, ALINEA, ALINEAS_DEFINITIVAS, ALINEAS_SEM_REAPRESENTACAO, textoAlinea, erro, emBranco, acoes, camposAlteraveis,
	opcoesDevolucao,
};
