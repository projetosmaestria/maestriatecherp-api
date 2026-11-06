/*
 * Tabelas de domínio das Regras de ISS (SAX desktop: VENDAS/CadRegraISSQN.dfm e RegrasISSQN.pas).
 * Os códigos são os gravados em publico.regras_issqn; "*" é "(indiferente)".
 */

const TRANSACOES = { '*': '(Indiferente)', C: 'Compra', O: 'Outra', P: 'Permuta', T: 'Transferência', V: 'Venda', D: 'Devolução' };
const REGIMES = { S: 'Simples Nacional', SE: 'Simples Nacional (excesso de sublimite)', N: 'Normal' };
const ATIVIDADES = {
	'*': '(Indiferente)', D: 'Distribuidora', I: 'Indústria', O: 'O.N.G.', M: 'Órgão público municipal', E: 'Órgão público estadual',
	F: 'Órgão público federal', P: 'Prestadora de serviços', R: 'Revendedora', U: '(Outra)',
};
const SIM_NAO = { '*': '(Indiferente)', N: 'Não', S: 'Sim' };
const UFS = ['*', 'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'EX', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const APLICACOES = { G: 'Geral: todos os serviços (prioridade 2)', E: 'Específica: serviços, grupos ou filiais (prioridade 1)' };
const TIPOS_ITEM = { S: 'Serviços', G: 'Grupos de serviços', F: 'Filiais' };
const APLICACOES_CIDADE = { GERAL: 'Geral: todas as cidades (prioridade 2)', ESPECIFICA: 'Específica: cidades da lista (prioridade 1)' };
const RESPONSAVEIS = { P: 'Prestador', T: 'Tomador' };
const SITUACOES_LONDRINA = {
	TT: 'Tributada no tomador', TP: 'Tributada no prestador', TF: 'Tributado fixo', IS: 'Isenta/imune', NT: 'Outro município', SI: 'Exportação', CA: 'Cancelada',
};

// Condições que, iguais, fazem duas regras disputarem o mesmo serviço (a duplicidade também olha itens e cidades)
const CONDICOES = ['tipo_trans', 'uf_emit', 'regime_emit', 'sufr_emit', 'ativ_emit', 'uf_dest', 'consum_final', 'contrib', 'sufr_dest', 'ativ_dest', 'aplic_serv', 'subaplic_serv', 'aplicacao_cidade'];

/** Expressão CASE do SQL para traduzir um código (as chaves e os textos são fixos, nada vem da tela). */
const casos = (coluna, mapa, senao = "''") => `(CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t.replace(/'/g, "''")}'`).join(' ')} ELSE ${senao} END)`;
/** Lista { valor, texto } para selects e filtros. */
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

module.exports = {
	TRANSACOES, REGIMES, ATIVIDADES, SIM_NAO, UFS, APLICACOES, TIPOS_ITEM, APLICACOES_CIDADE, RESPONSAVEIS, SITUACOES_LONDRINA, CONDICOES,
	casos, opcoes,
};
