/*
 * Tabelas fixas do Acerto de Venda Ambulante (SAX desktop: VENDAS/AcertoVendaAmbulante e CompAcertoVendaAmbulante).
 */

/** Situações do acerto (acerto_venda_ambulante.SITUACAO). O faturamento (F) é feito pela nota fiscal do desktop. */
const SITUACOES = { A: 'Em aberto', I: 'Finalizado', F: 'Faturado' };
const SITUACOES_PADRAO = ['A'];

/** Despesas e créditos (comp_venda_ambulante.SITUACAO): somam ou subtraem do saldo final. */
const SINAIS_DESPESA = { P: { rotulo: 'Positiva', sinal: '+' }, N: { rotulo: 'Negativa', sinal: '-' } };

module.exports = { SITUACOES, SITUACOES_PADRAO, SINAIS_DESPESA };
