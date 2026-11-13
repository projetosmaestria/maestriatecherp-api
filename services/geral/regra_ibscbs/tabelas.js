/*
 * Tabelas de domínio das Regras de IBS e CBS (SAX desktop: _Shared/forms_cadastro/uFrmCadastroRegraIBSCBS.dfm e
 * _Shared/entidade/uRegraIBSCBS.pas). Os códigos são os gravados em principal.regra_ibscbs; "*" é "(indiferente)".
 */

const { TRANSACOES, ATIVIDADES, SIM_NAO, UFS: UFS_COM_INDIFERENTE } = require('../regra_iss_tabelas');

const DOCUMENTOS = { NFE: 'NF-e / NFC-e (produtos e serviços)', CTE: 'CT-e (transporte)' };
const UFS = UFS_COM_INDIFERENTE.filter((uf) => uf !== '*');
// O regime do emitente não tem "indiferente" (ENUM S/SE/N; cbmRegimeEmit); o do destinatário tem
const REGIMES_EMITENTE = { S: 'Simples Nacional', SE: 'Simples Nacional (excesso de sublimite)', N: 'Normal' };
const REGIMES_DESTINATARIO = { '*': '(Indiferente)', ...REGIMES_EMITENTE };

const APLICACOES_PRODUTO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	C: 'Condicional: produtos que atendem às condições (prioridade 2)',
	G: 'Geral: todos os produtos (prioridade 3)',
	N: 'Não aplicável: a regra não vale para produtos',
};
// TIPO do item = SUBAPLICACAO_PRODUTO (o cálculo filtra o tipo). O código gravado de cada lista: produto e classificação
// pelo CODIGO, grupo pelo CODIGO de cad_pgru e CEST pelo número do CEST (o desktop grava o número, não o código)
const LISTAS_PRODUTO = { P: 'Produtos', C: 'Classificações fiscais', G: 'Grupos de produtos', N: 'CEST' };
const APLICACOES_SERVICO = {
	C: 'Específica: só os serviços, itens da lista de serviços ou NBS da lista (prioridade 1)',
	G: 'Geral: todos os serviços (prioridade 2)',
	N: 'Não aplicável: a regra não vale para serviços',
};
const TIPOS_SERVICO = { S: 'Serviço', I: 'Item da lista de serviços (LC 116)', B: 'NBS' };
const APLICACOES_LOCAL = { E: 'Específica: só as cidades da lista (prioridade 1)', G: 'Geral: todas as cidades (prioridade 2)' };
const APLICACOES_TRANSACAO = { E: 'Específica: só as transações da lista (prioridade 1)', G: 'Geral: todas as transações (prioridade 2)' };
const APLICACOES_ATIVIDADE = { E: 'Específica: clientes com algum CNAE da lista (prioridade 1)', G: 'Geral: qualquer atividade (prioridade 2)' };

// Posição de cada tipo de produto em TIPO_PRODUTO ("S"/"N" por posição), na ordem do desktop (CheckListBoxTpProd)
const TIPOS_PRODUTO = [
	'Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para construção/reforma',
	'Material para escritório', 'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação',
];

// Origem da mercadoria (1º dígito do CST do ICMS). Gravada em ORIGEM_CST como "0;1;" ou "*" (todas)
const ORIGENS = [
	[0, 'Nacional, exceto as indicadas nos códigos 3, 4, 5 e 8'],
	[1, 'Estrangeira - importação direta, exceto a indicada no código 6'],
	[2, 'Estrangeira - adquirida no mercado interno, exceto a indicada no código 7'],
	[3, 'Nacional, com conteúdo de importação superior a 40% e inferior ou igual a 70%'],
	[4, 'Nacional, produzida conforme os processos produtivos básicos'],
	[5, 'Nacional, com conteúdo de importação inferior ou igual a 40%'],
	[6, 'Estrangeira - importação direta, sem similar nacional, da lista da CAMEX'],
	[7, 'Estrangeira - adquirida no mercado interno, sem similar nacional, da lista da CAMEX'],
	[8, 'Nacional, com conteúdo de importação superior a 70%'],
];

// Os três tributos, na ordem da tela do desktop; o prefixo é o das colunas (ALIQUOTA_<sufixo>, REDUCAO_ALIQUOTA_<sufixo>...)
const TRIBUTOS = [
	{ chave: 'ibs_estadual', rotulo: 'IBS estadual', doTributo: 'do IBS estadual', sufixo: 'IBS_ESTADUAL' },
	{ chave: 'ibs_municipal', rotulo: 'IBS municipal', doTributo: 'do IBS municipal', sufixo: 'IBS_MUNICIPAL' },
	{ chave: 'cbs', rotulo: 'CBS', doTributo: 'da CBS', sufixo: 'CBS' },
];
// Alíquotas da regra nova (TRegraIBSCBS.Create: as de teste de 2026)
const ALIQUOTAS_PADRAO = { ibs_estadual: 0.1, ibs_municipal: 0, cbs: 0.9 };
// Exigência de redução, diferimento e devolução de cada CST (situacao_tributaria_ibscbs)
const EXIGENCIAS = { OBRIGATORIO: 'Obrigatório', OPCIONAL: 'Opcional', NAO_PERMITIDO: 'Não permitido' };
// Tributação regular: o XML (NFe.pas) só manda o grupo gTribRegular quando a classificação a exige
const TRIBUTACAO_REGULAR_EXIGIDA = 'OBRIGATORIO';

/** Expressão CASE do SQL para traduzir um código (as chaves e os textos são fixos, nada vem da tela). */
const casos = (coluna, mapa, senao = "''") => `(CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t.replace(/'/g, "''")}'`).join(' ')} ELSE ${senao} END)`;

module.exports = {
	DOCUMENTOS, TRANSACOES, ATIVIDADES, SIM_NAO, UFS, REGIMES_EMITENTE, REGIMES_DESTINATARIO, APLICACOES_PRODUTO, LISTAS_PRODUTO,
	APLICACOES_SERVICO, TIPOS_SERVICO, APLICACOES_LOCAL, APLICACOES_TRANSACAO, APLICACOES_ATIVIDADE, TIPOS_PRODUTO, ORIGENS, TRIBUTOS,
	ALIQUOTAS_PADRAO, EXIGENCIAS, TRIBUTACAO_REGULAR_EXIGIDA, casos,
};
