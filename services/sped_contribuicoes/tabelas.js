/*
 * SPED PIS/COFINS: códigos das tabelas da Receita usados nos lançamentos digitados e na apuração (blocos F, M e 1). O banco
 * guarda o valor legível; o código do arquivo é dado aqui.
 */

const BENS = { EDIFICACAO_PROPRIA: '01', EDIFICACAO_DE_TERCEIROS: '02', INSTALACAO: '03', MAQUINA: '04', EQUIPAMENTO: '05', VEICULO: '06', OUTRO: '99' };
const UTILIZACOES = { PRODUCAO: '1', PRESTACAO_DE_SERVICO: '2', LOCACAO: '3', OUTRA: '9' };
const PARCELAS = { 1: '1', 12: '2', 24: '3', 48: '4', 6: '5' }; // as demais: 9
const RETENCOES = { ORGAO_FEDERAL: '01', ADMINISTRACAO_PUBLICA_FEDERAL: '02', EMPRESA_PRIVADA: '03', FABRICANTE_DE_VEICULOS: '05', OUTRA: '99' };
const DEDUCOES = { MEDICAMENTOS: '01', BEBIDAS_FRIAS: '02', SUBSTITUTO_ZFM: '03', SUBSTITUICAO_SEM_FATO_GERADOR: '04', OUTRA: '99' };

/** Tabela 4.3.8: motivo do ajuste de crédito ou de contribuição. */
const AJUSTES = { '01': 'Ação judicial', '02': 'Processo administrativo', '03': 'Legislação tributária', '04': 'Específico do RTT', '05': 'Outras situações', '06': 'Estorno' };
const AJUSTE_ESTORNO = '06';
/** Tabela 4.3.18: devolução de venda tributada em período anterior. */
const AJUSTE_BASE_DEVOLUCAO = '02';

/** Tabela 4.3.6: grupo (1 tributada, 2 não tributada, 3 exportação) + origem do crédito. */
const CODIGO_CREDITO = /^[123](0[1-9]|99)$/;
/** Tabela 4.3.5, os códigos que o SAX Web apura. */
const CONTRIBUICOES = { '01': 'NC', '02': 'NC', 31: 'CUM', 32: 'NC', 51: 'CUM', 52: 'CUM' };
/** Códigos de crédito que aceitam ressarcimento e compensação (Guia, 1100, campos 10, 11, 14 e 15). */
const RESSARCIVEIS = new Set(['201', '202', '203', '204', '208', '301', '302', '303', '304', '307', '308']);
const COMPENSAVEIS = new Set(['301', '302', '303', '304', '308']);

/** Código da receita (DARF e DCTF) do M205/M605. */
const CODIGO_DARF = { PIS: { NC: '691201', CUM: '810902' }, COFINS: { NC: '585601', CUM: '217201' } };

/** Naturezas do crédito que não vêm do C170: 09 e 11 no F120, 10 no F130. */
const CST_SEM_TRIBUTACAO = new Set(['04', '06', '07', '08', '09']);

/** Tabela 4.3.7: natureza da base de cálculo do crédito. */
const NATUREZAS_CREDITO = {
	'01': 'Bens para revenda', '02': 'Bens usados como insumo', '03': 'Serviços usados como insumo', '04': 'Energia elétrica e térmica', '05': 'Aluguel de prédios', '06': 'Aluguel de máquinas e equipamentos',
	'07': 'Armazenagem e frete na venda', '08': 'Arrendamento mercantil', '09': 'Imobilizado: depreciação', 10: 'Imobilizado: aquisição', 11: 'Edificações e benfeitorias: amortização', 12: 'Devolução de vendas',
	13: 'Outras operações com crédito', 14: 'Transporte de cargas: subcontratação', 15: 'Imobiliária: custo incorrido', 16: 'Imobiliária: custo orçado', 17: 'Limpeza e manutenção: vale e uniforme', 18: 'Estoque de abertura',
};
/** Tabela 4.3.6: origem do crédito (o primeiro algarismo do código é o grupo da receita). */
const GRUPOS_CREDITO = { 1: 'receita tributada', 2: 'receita não tributada', 3: 'exportação' };
const ORIGENS_CREDITO = { '01': 'Alíquota básica', '02': 'Alíquotas diferenciadas', '03': 'Alíquota por unidade', '04': 'Estoque de abertura', '05': 'Embalagens para revenda', '06': 'Presumido da agroindústria', '07': 'Outros presumidos', '08': 'Importação', '09': 'Imobiliária', 99: 'Outros' };
/** Tabela 4.3.5: contribuição apurada. */
const NOMES_CONTRIBUICAO = {
	'01': 'Não cumulativa, alíquota básica', '02': 'Não cumulativa, alíquotas diferenciadas', '03': 'Não cumulativa, alíquota por unidade', 31: 'Substituição tributária', 32: 'Substituição tributária, vendas à Zona Franca de Manaus',
	51: 'Cumulativa, alíquota básica', 52: 'Cumulativa, alíquotas diferenciadas', 53: 'Cumulativa, alíquota por unidade',
};
const nomeCredito = (codigo) => { const c = String(codigo || ''); return ORIGENS_CREDITO[c.slice(1)] ? `${ORIGENS_CREDITO[c.slice(1)]} (${GRUPOS_CREDITO[c[0]]})` : ''; };
/** D101, IND_NAT_FRT. */
const NATUREZAS_FRETE = { 0: 'Venda, por conta da empresa', 1: 'Venda, por conta do comprador', 2: 'Compra com direito a crédito', 3: 'Compra sem direito a crédito', 4: 'Entre estabelecimentos, produto acabado', 5: 'Entre estabelecimentos, produto em elaboração', 9: 'Outros' };
/** 0000, IND_ATIV. */
const ATIVIDADES = { 0: 'Indústria', 1: 'Prestação de serviços', 2: 'Comércio', 3: 'Financeira ou de crédito imobiliário', 4: 'Imobiliária', 9: 'Outras' };

module.exports = { NATUREZAS_CREDITO, GRUPOS_CREDITO, ORIGENS_CREDITO, NOMES_CONTRIBUICAO, nomeCredito, NATUREZAS_FRETE, ATIVIDADES, BENS, UTILIZACOES, PARCELAS, RETENCOES, DEDUCOES, AJUSTES, AJUSTE_ESTORNO, AJUSTE_BASE_DEVOLUCAO, CODIGO_CREDITO, CONTRIBUICOES, RESSARCIVEIS, COMPENSAVEIS, CODIGO_DARF, CST_SEM_TRIBUTACAO };
