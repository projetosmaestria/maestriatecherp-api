/*
 * Tabelas de domínio das Regras de ICMS (SAX desktop: VENDAS/CadRegraICMS.pas/.dfm, VENDAS/URegras.pas
 * IndiceTrataTribut e _Shared/enumerados/uEnumTipoBaseCalculoICMSST.pas). Os códigos são os gravados em
 * publico.regras_icms; "*" é "(indiferente)".
 */

const { TRANSACOES, ATIVIDADES, SIM_NAO, UFS: UFS_COM_INDIFERENTE } = require('../regra_iss_tabelas');

const UFS = UFS_COM_INDIFERENTE.filter((uf) => uf !== '*');
// O regime do emitente não tem "indiferente" (ENUM S/SE/N); o do destinatário tem
const REGIMES_EMITENTE = { S: 'Simples Nacional', SE: 'Simples Nacional (excesso de sublimite)', N: 'Normal' };
const REGIMES_DESTINATARIO = { '*': '(Indiferente)', ...REGIMES_EMITENTE };
// Simples Nacional (com ou sem excesso) usa CSOSN; o regime normal usa CST (cbmRegimeEmitChange)
const usaCsosn = (regime) => regime === 'S' || regime === 'SE';

/*
 * Tratamentos tributários na ordem do desktop, com o que cada um habilita (cmbTrataTribChange):
 *   aliquota, incidencia, recolhido, diferimento, justificativa, desoneracao, mensal (ICMS mensal do Simples),
 *   st (ICMS/ST e presumido), monofasico; `padrao` = valores que o desktop preenche ao escolher o tratamento.
 */
const T = (codigo, rotulo, campos, padrao = {}) => ({ codigo, rotulo, campos, padrao });
const CSTS = [
	T('00', 'Tributada integralmente', ['aliquota', 'recolhido', 'mensal'], { incidencia: 100 }),
	T('10', 'Tributada e com cobrança do ICMS por substituição tributária', ['aliquota', 'recolhido', 'mensal', 'justificativa', 'st'], { incidencia: 100, incidencia_st: 100, incidencia_presumido: 100 }),
	T('20', 'Com redução de base de cálculo', ['incidencia', 'aliquota', 'diferimento', 'mensal', 'recolhido', 'justificativa']),
	T('30', 'Isenta ou não tributada e com cobrança do ICMS por substituição tributária', ['justificativa', 'desoneracao', 'st'], { incidencia_st: 100, incidencia_presumido: 100 }),
	T('40', 'Isenta', ['justificativa', 'desoneracao']),
	T('41', 'Não tributada', ['justificativa', 'desoneracao']),
	T('50', 'Suspensão', ['justificativa']),
	T('51', 'Diferimento', ['incidencia', 'recolhido', 'diferimento', 'desoneracao', 'aliquota', 'mensal', 'justificativa'], { incidencia: 100, diferimento: 100 }),
	T('60', 'ICMS cobrado anteriormente por substituição tributária', ['st'], { incidencia_st: 100 }),
	T('61', 'ICMS monofásico', ['monofasico', 'incidencia', 'recolhido', 'diferimento', 'desoneracao', 'aliquota', 'mensal', 'justificativa'], { incidencia: 100, diferimento: 100 }),
	T('70', 'Com redução de base de cálculo e cobrança do ICMS por substituição tributária', ['aliquota', 'mensal', 'incidencia', 'recolhido', 'st'], { incidencia_st: 100 }),
	T('90', 'Outros', ['aliquota', 'incidencia', 'recolhido', 'diferimento', 'justificativa', 'desoneracao', 'mensal', 'st'], { incidencia: 100 }),
];
const CSOSNS = [
	T('101', 'Tributada com permissão de crédito', ['aliquota', 'mensal', 'justificativa'], { incidencia: 100 }),
	T('102', 'Tributada sem permissão de crédito', ['justificativa']),
	T('103', 'Isenção do ICMS para faixa de receita bruta', ['justificativa']),
	T('201', 'Tributada com permissão de crédito e com ICMS/ST', ['aliquota', 'mensal', 'justificativa', 'st']),
	T('202', 'Tributada sem permissão de crédito e com ICMS/ST', ['justificativa', 'st']),
	T('203', 'Isenção para faixa de receita bruta e com ICMS/ST', ['justificativa', 'st']),
	T('300', 'Imune', ['justificativa']),
	T('400', 'Não tributada', ['justificativa']),
	T('500', 'ICMS cobrado anteriormente por ST ou por antecipação', ['st'], { incidencia_st: 100 }),
	T('900', 'Outros', ['aliquota', 'incidencia', 'recolhido', 'diferimento', 'justificativa', 'desoneracao', 'mensal', 'st'], { incidencia: 100 }),
];
const tratamentos = (regime) => (usaCsosn(regime) ? CSOSNS : CSTS);
const tratamento = (regime, codigo) => tratamentos(regime).find((x) => x.codigo === String(codigo || '').trim()) || null;
const NOME_TRATAMENTO = Object.fromEntries([...CSTS, ...CSOSNS].map((x) => [x.codigo, x.rotulo]));
// Sem a conferência de alíquota e incidência no desktop (btnGravarClick): os que não tributam ou têm ST cobrado antes
const SEM_CONFERENCIA = ['51', '60', '61', '90', '40', '41', '50', '500', '900', '102'];
// O ICMS presumido (para subtração) só com a MVA como acréscimo à base e estes tratamentos (cmbAplicMVAChange)
const COM_PRESUMIDO = ['10', '30', '60', '70', '90', '201', '202', '203', '500', '900'];

const APLICACOES_MVA = { A: 'Acréscimo à base', B: 'A própria base' };
const BASES_ST = { UNICA: 'Base única', DUPLA_1: 'Base dupla 1', DUPLA_2: 'Base dupla 2', DUPLA_3: 'Base dupla 3', DUPLA_4: 'Base dupla 4' };
const BASES_DIFAL = { UNICA: 'Base única', DUPLA: 'Base dupla' };
// Cálculo do ST: pela MVA ou pela carga tributária média (CTM) do CNAE da empresa (regras_ativ)
const CALCULOS_ST = { M: 'Pela M.V.A.', C: 'Pela carga tributária média (C.T.M.) do CNAE' };

const APLICACOES_PRODUTO = {
	E: 'Específica: só os itens da lista (prioridade 1)',
	C: 'Condicional: produtos que atendem às condições (prioridade 2)',
	G: 'Geral: todos os produtos (prioridade 3)',
};
// Lista da específica (SUBAPLIC_PROD). O desktop grava todos os itens com TIPO "P"; o CEST pelo número
const LISTAS_PRODUTO = { P: 'Produtos', C: 'Classificações fiscais', G: 'Grupos de produtos', N: 'CEST' };
const APLICACOES_LOCAL = { E: 'Específica: só as cidades da lista (prioridade 1)', G: 'Geral: todas as cidades (prioridade 2)' };
// No cálculo a específica vem antes (o rótulo do desktop dizia o contrário; vale o SQL)
const APLICACOES_TRANSACAO = { E: 'Específica: só as transações da lista (prioridade 1)', G: 'Geral: todas as transações (prioridade 2)' };
const APLICACOES_ATIVIDADE = { E: 'Específica: clientes com algum CNAE da lista (prioridade 1)', G: 'Geral: qualquer atividade (prioridade 2)' };

const TIPOS_PRODUTO = [
	'Consumível', 'Matéria-prima', 'Material de consumo', 'Material de montagem', 'Material para construção/reforma',
	'Material para escritório', 'Patrimônio', 'Produto acabado', 'Produto para revenda', 'Produto para locação',
];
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

// Marcas que a nota troca por valores nas justificativas e nos dados adicionais (ListBox1 do desktop)
const MARCAS_JUSTIFICATIVA = [
	['»J6[000]', 'Base do ICMS'], ['»O9[000]', 'Valor do diferimento na base do ICMS'], ['»O7[000]', 'Valor da redução na base do ICMS'],
	['»J7[000]', 'Valor do ICMS'], ['»O8[000]', 'Valor do ICMS (sem diferimento)'], ['»Z0[000]', 'Valor do ICMS (sem redução)'],
	['»W1[000]', 'Valor do ICMS (base integral)'], ['»Z1[000]', 'Crédito presumido de ICMS'], ['»Z2[000]', 'Valor do ICMS recolhido'],
	['»S0[000]', 'Valor do diferimento no ICMS'], ['»Y9[000]', 'Valor da redução no ICMS'], ['»Y0[000]', 'Valor do ICMS presumido (subtração)'],
	['»J8[000]', 'Base do ICMS/ST'], ['»J9[000]', 'Valor do ICMS/ST'], ['»L3[000]', 'Valor total dos descontos'],
	['»L5[000]', 'Total do faturamento (com desconto)'], ['»L6[000]', 'Total do faturamento (sem desconto)'], ['»A0[000]', 'P.P.B. do produto'],
];

/** Expressão CASE do SQL para traduzir um código (as chaves e os textos são fixos, nada vem da tela). */
const casos = (coluna, mapa, senao = "''") => `(CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t.replace(/'/g, "''")}'`).join(' ')} ELSE ${senao} END)`;

module.exports = {
	TRANSACOES, ATIVIDADES, SIM_NAO, UFS, REGIMES_EMITENTE, REGIMES_DESTINATARIO, usaCsosn, CSTS, CSOSNS, tratamentos, tratamento, NOME_TRATAMENTO,
	SEM_CONFERENCIA, COM_PRESUMIDO, APLICACOES_MVA, BASES_ST, BASES_DIFAL, CALCULOS_ST, APLICACOES_PRODUTO, LISTAS_PRODUTO, APLICACOES_LOCAL,
	APLICACOES_TRANSACAO, APLICACOES_ATIVIDADE, TIPOS_PRODUTO, ORIGENS, MARCAS_JUSTIFICATIVA, casos,
};
