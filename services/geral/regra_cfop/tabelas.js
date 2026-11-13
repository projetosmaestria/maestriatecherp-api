/*
 * Tabelas de domínio das Regras de CFOP (SAX desktop: VENDAS/CadRegraCFOP.pas/.dfm e RegrasCFOP.pas). Os códigos são
 * os gravados em publico.regras_cfop; "*" é "(indiferente)". ENUMs iguais em todos os bancos (116 conferidos).
 */

const { ATIVIDADES, SIM_NAO } = require('../regra_iss_tabelas');
const { TIPOS_PRODUTO } = require('../regra_icms/tabelas');

const ENT_SAI = { E: 'Entrada', S: 'Saída' };
// Domínio da operação pelo emitente e pelo destinatário (services/fiscal/tributacao/regras/cfop.js: dominio)
const DOMINIOS = { '*': '(Indiferente)', E: 'Estadual', I: 'Interestadual', N: 'Internacional' };
// 1º dígito do CFOP pelo sentido e pelo domínio: entrada 1/2/3, saída 5/6/7
const PRIMEIRO_DIGITO = { E: { E: '1', I: '2', N: '3' }, S: { E: '5', I: '6', N: '7' } };

const APLICACOES_PRODUTO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	C: 'Condicional: produtos que atendem às condições (prioridade 2)',
	G: 'Geral: todos os produtos (prioridade 3)',
	N: 'Não se aplica a produtos',
};
const LISTAS_PRODUTO = { P: 'Produtos', C: 'Classificações fiscais', G: 'Grupos de produtos' };
const APLICACOES_SERVICO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	G: 'Geral: todos os serviços (prioridade 2)',
	N: 'Não se aplica a serviços',
};
const LISTAS_SERVICO = { S: 'Serviços', G: 'Grupos de serviços' };

/** Expressão CASE do SQL para traduzir um código (as chaves e os textos são fixos, nada vem da tela). */
const casos = (coluna, mapa, senao = "''") => `(CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t.replace(/'/g, "''")}'`).join(' ')} ELSE ${senao} END)`;

module.exports = {
	ENT_SAI, DOMINIOS, PRIMEIRO_DIGITO, ATIVIDADES, SIM_NAO, TIPOS_PRODUTO, APLICACOES_PRODUTO, LISTAS_PRODUTO, APLICACOES_SERVICO, LISTAS_SERVICO, casos,
};
