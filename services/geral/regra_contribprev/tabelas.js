/*
 * Tabelas de domínio das Regras de contribuição previdenciária sobre a receita bruta (SAX desktop:
 * VENDAS/CadRegraContribPrev.pas/.dfm e RegrasContribPrev.pas). Os códigos são os gravados em
 * publico.regras_contribprev; "*" é "(indiferente)". ENUMs iguais nos 116 bancos que têm a tabela.
 */

const { ATIVIDADES, SIM_NAO } = require('../regra_iss_tabelas');
const { TIPOS_PRODUTO } = require('../regra_icms/tabelas');

// Inclui o conhecimento de transporte (H), que só existe nesta regra
const TRANSACOES = { '*': '(Indiferente)', C: 'Compra', O: 'Outra', P: 'Permuta', T: 'Transferência', V: 'Venda', D: 'Devolução', H: 'Conhecimento de transporte' };
const PAISES = { '*': '(Indiferente)', BR: 'Brasil', EX: 'Exterior' };
const REGIMES = { '*': '(Indiferente)', S: 'Simples Nacional', SE: 'Simples Nacional (excesso de sublimite)', N: 'Normal' };
const PESSOAS = { '*': '(Indiferente)', F: 'Física', J: 'Jurídica' };

const APLICACOES_PRODUTO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	C: 'Condicional: produtos que atendem às condições (prioridade 2)',
	G: 'Geral: todos os produtos (prioridade 3)',
	N: 'Não se aplica a produtos',
};
// SUBAPLIC_PROD: a ordem do ENUM (C, G, Z, P) é a do combo do desktop; Z = padronizados
const LISTAS_PRODUTO = { P: 'Produtos', C: 'Classificações fiscais', G: 'Grupos de produtos', Z: 'Padronizados' };
const APLICACOES_SERVICO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	G: 'Geral: todos os serviços (prioridade 2)',
	N: 'Não se aplica a serviços',
};
const LISTAS_SERVICO = { S: 'Serviços', G: 'Grupos de serviços' };
// O cálculo só aceita CNAE geral ou específico: "N" (não aplicável) faz a regra nunca valer
const APLICACOES_CNAE = { G: 'Geral: qualquer atividade (CNAE)', E: 'Específica: só as atividades (CNAE) da lista' };

module.exports = {
	TRANSACOES, PAISES, REGIMES, PESSOAS, ATIVIDADES, SIM_NAO, TIPOS_PRODUTO, APLICACOES_PRODUTO, LISTAS_PRODUTO, APLICACOES_SERVICO,
	LISTAS_SERVICO, APLICACOES_CNAE,
};
