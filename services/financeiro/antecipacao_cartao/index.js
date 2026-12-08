const consulta = require('./consulta');
const gravacao = require('./gravacao');
const efetivacao = require('./efetivacao');
const regras = require('./regras');

/*
 * Financeiro > Cartões recebidos > Antecipação (SAX desktop: FINANCEIRO/CadAntecipaCartao.pas e AntecipaCartoes.pas,
 * menu "Antecipar Cartões", permissões 157.xx).
 *
 * Antecipação: o banco/adquirente adianta o valor de recebíveis de cartão (cartao_mvtos) de uma conta e cartão,
 * cobrando juros. Em aberto ('A') ela só reserva os recebíveis; ao efetuar ('B') lança o crédito do valor bruto na
 * conta, os pagamentos das tarifas/juros já baixados e marca os recebíveis como conciliados.
 *
 *   consulta.js    listagem, leitura, recebíveis disponíveis e opções da tela
 *   gravacao.js    incluir, alterar e excluir (só em aberto)
 *   efetivacao.js  efetuar e estornar
 *   regras.js      regras puras (validação, cálculos, histórico e pagamentos)
 *
 * `acesso` = { contas, empresas }: condições SQL das contas (alias ct) e empresas (alias E) liberadas ao usuário.
 */

module.exports = {
	ErroAntecipacao: gravacao.ErroAntecipacao,
	LIMITE_EXPORTACAO: consulta.LIMITE_EXPORTACAO,
	opcoes: consulta.opcoes,
	listar: consulta.listar,
	ler: consulta.ler,
	recebiveis: consulta.recebiveis,
	salvar: gravacao.salvar,
	excluir: gravacao.excluir,
	efetuar: efetivacao.efetuar,
	estornar: efetivacao.estornar,
	regras,
};
