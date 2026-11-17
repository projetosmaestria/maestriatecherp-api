/*
 * Tabelas de domínio das Regras de Cofins, PIS/Pasep e CSLL (SAX desktop: VENDAS/CadRegraCofins.dfm e RegrasCofins.pas).
 * Os códigos são os gravados em publico.regras_cofins; "*" é "(indiferente)".
 */

const { ATIVIDADES, SIM_NAO, UFS: UFS_COM_INDIFERENTE } = require('../regra_iss_tabelas');

// cmbTipoTransacao (com o conhecimento de transporte, que a regra de ISS não tem)
const TRANSACOES = {
	'*': '(Indiferente)', C: 'Compra', O: 'Outra', P: 'Permuta', T: 'Transferência', V: 'Venda', D: 'Devolução', H: 'Conhecimento de transporte',
};
const LOCAIS = { '*': '(Indiferente)', BR: 'Brasil', EX: 'Exterior' };
const REGIMES = { '*': '(Indiferente)', S: 'Simples Nacional', SE: 'Simples Nacional (excesso de sublimite)', N: 'Normal' };
const PESSOAS = { '*': '(Indiferente)', F: 'Física', J: 'Jurídica' };
const UFS = UFS_COM_INDIFERENTE.filter((uf) => uf !== '*');

// CST do PIS e da Cofins (cmbCstCofins / cmbCstPIS, a mesma lista). Pares [código, descrição] para manter a ordem
const CSTS = [
	['01', 'Operação tributável com alíquota básica'], ['02', 'Operação tributável com alíquota diferenciada'],
	['03', 'Operação tributável com alíquota por unidade de medida de produto'], ['04', 'Operação tributável monofásica - revenda a alíquota zero'],
	['05', 'Operação tributável por substituição tributária'], ['06', 'Operação tributável a alíquota zero'], ['07', 'Operação isenta da contribuição'],
	['08', 'Operação sem incidência da contribuição'], ['09', 'Operação com suspensão da contribuição'], ['49', 'Outras operações de saída'],
	['50', 'Operação com direito a crédito - vinculada exclusivamente a receita tributada no mercado interno'],
	['51', 'Operação com direito a crédito - vinculada exclusivamente a receita não tributada no mercado interno'],
	['52', 'Operação com direito a crédito - vinculada exclusivamente a receita de exportação'],
	['53', 'Operação com direito a crédito - vinculada a receitas tributadas e não tributadas no mercado interno'],
	['54', 'Operação com direito a crédito - vinculada a receitas tributadas no mercado interno e de exportação'],
	['55', 'Operação com direito a crédito - vinculada a receitas não tributadas no mercado interno e de exportação'],
	['56', 'Operação com direito a crédito - vinculada a receitas tributadas e não tributadas no mercado interno e de exportação'],
	['60', 'Crédito presumido - aquisição vinculada exclusivamente a receita tributada no mercado interno'],
	['61', 'Crédito presumido - aquisição vinculada exclusivamente a receita não tributada no mercado interno'],
	['62', 'Crédito presumido - aquisição vinculada exclusivamente a receita de exportação'],
	['63', 'Crédito presumido - aquisição vinculada a receitas tributadas e não tributadas no mercado interno'],
	['64', 'Crédito presumido - aquisição vinculada a receitas tributadas no mercado interno e de exportação'],
	['65', 'Crédito presumido - aquisição vinculada a receitas não tributadas no mercado interno e de exportação'],
	['66', 'Crédito presumido - aquisição vinculada a receitas tributadas e não tributadas no mercado interno e de exportação'],
	['67', 'Crédito presumido - outras operações'], ['70', 'Operação de aquisição sem direito a crédito'], ['71', 'Operação de aquisição com isenção'],
	['72', 'Operação de aquisição com suspensão'], ['73', 'Operação de aquisição a alíquota zero'], ['74', 'Operação de aquisição sem incidência da contribuição'],
	['75', 'Operação de aquisição por substituição tributária'], ['98', 'Outras operações de entrada'], ['99', 'Outras operações'],
];
const NOME_CST = Object.fromEntries(CSTS);

// No cálculo os produtos vêm antes dos serviços: produtos específicos, condicionais e gerais; depois serviços
const APLICACOES_PRODUTO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	C: 'Condicional: produtos que atendem às condições (prioridade 2)',
	G: 'Geral: todos os produtos (prioridade 3)',
	N: 'Não aplicável: a regra não vale para produtos',
};
// SUBAPLIC_PROD é ENUM('C','G','Z','P'), na ordem da lista do desktop (cmbProdEspecifica)
const LISTAS_PRODUTO = {
	P: { rotulo: 'Produtos' },
	C: { rotulo: 'Classificações fiscais' },
	G: { rotulo: 'Grupos de produtos' },
	Z: { rotulo: 'Padronizados' },
};
const APLICACOES_SERVICO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	G: 'Geral: todos os serviços (prioridade 2)',
	N: 'Não aplicável: a regra não vale para serviços',
};
const LISTAS_SERVICO = { S: { rotulo: 'Serviços', busca: 'S' }, G: { rotulo: 'Grupos de serviços', busca: 'GS' } };
// CFOP e transação "não aplicável": no cálculo (RegraCofins) a regra só vale para os padronizados
const APLICACOES_CFOP = {
	G: 'Geral: qualquer CFOP',
	E: 'Específica: só as regras de CFOP da lista',
	N: 'Não aplicável: a regra só vale para os padronizados',
};
const APLICACOES_TRANSACAO = {
	G: 'Geral: qualquer transação',
	E: 'Específica: só as transações da lista',
	N: 'Não aplicável: a regra só vale para os padronizados',
};

// Posição de cada tipo de produto em TIPO_PROD ("S"/"N" por posição), na ordem do desktop
const TIPOS_PRODUTO = [
	'Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para construção/reforma',
	'Material para escritório', 'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação',
];

/** Expressão CASE do SQL para traduzir um código (as chaves e os textos são fixos, nada vem da tela). */
const casos = (coluna, mapa, senao = "''") => `(CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${String(t).replace(/'/g, "''")}'`).join(' ')} ELSE ${senao} END)`;

module.exports = {
	TRANSACOES, LOCAIS, REGIMES, PESSOAS, ATIVIDADES, SIM_NAO, UFS, CSTS, NOME_CST, APLICACOES_PRODUTO, LISTAS_PRODUTO, APLICACOES_SERVICO,
	LISTAS_SERVICO, APLICACOES_CFOP, APLICACOES_TRANSACAO, TIPOS_PRODUTO, casos,
};
