/*
 * Tabelas de domínio do cadastro de séries (SAX desktop: VENDAS/CadSerie.dfm e SeriesFatur.dfm).
 * Usadas pelo service (validação e gravação), pelos filtros/colunas da listagem e devolvidas à tela.
 */

// Modelo do documento fiscal (MOD_SINTEGRA), como na lista do desktop
const MODELOS = {
	'01': 'Nota Fiscal, modelo 1 ou 1A',
	'02': 'Nota Fiscal de Venda a Consumidor, modelo 2',
	'04': 'Nota Fiscal de Produtor, modelo 4',
	'06': 'Nota Fiscal/Conta de Energia Elétrica, modelo 6',
	'07': 'Nota Fiscal de Serviço de Transporte, modelo 7',
	'08': 'Conhecimento de Transporte Rodoviário de Cargas, modelo 8',
	'09': 'Conhecimento de Transporte Aquaviário de Cargas, modelo 9',
	'10': 'Conhecimento Aéreo, modelo 10',
	'11': 'Conhecimento de Transporte Ferroviário de Cargas, modelo 11',
	'13': 'Bilhete de Passagem Rodoviário, modelo 13',
	'14': 'Bilhete de Passagem Aquaviário, modelo 14',
	'15': 'Bilhete de Passagem e Nota de Bagagem, modelo 15',
	'16': 'Bilhete de Passagem Ferroviário, modelo 16',
	'17': 'Despacho de Transporte, modelo 17',
	'18': 'Resumo de Movimento Diário, modelo 18',
	'20': 'Ordem de Coleta de Cargas, modelo 20',
	'21': 'Nota Fiscal de Serviço de Comunicação, modelo 21',
	'22': 'Nota Fiscal de Serviço de Telecomunicações, modelo 22',
	'24': 'Autorização de Carregamento e Transporte, modelo 24',
	'25': 'Manifesto de Carga, modelo 25',
	'33': 'Cupom Fiscal, modelo 2B, 2C ou 2D',
	'55': 'Nota Fiscal Eletrônica (NF-e), modelo 55',
	'57': 'Conhecimento de Transporte Eletrônico (CT-e), modelo 57',
	'58': 'Manifesto de Documentos Fiscais (MDF-e), modelo 58',
	'59': 'Cupom Fiscal Eletrônico (CF-e), modelo 59',
	'62': 'Nota Fiscal Fatura de Serviços de Comunicação Eletrônica (NFCom)',
	'65': 'Nota Fiscal Consumidor Eletrônica (NFC-e), modelo 65',
	'66': 'Nota Fiscal Energia Elétrica Eletrônica (NF3-e), modelo 66',
	'99': 'Nota Fiscal de Serviço Eletrônica (NFS-e), modelo 99',
};

// Modelos em que o campo "Modelo" é digitado (nos demais ele é o próprio código do documento)
const MODELO_EDITAVEL = ['55', '57', '99'];

// Modo de transmissão (EMISSAO_NFE), só para o modelo 55
const TRANSMISSOES = {
	1: 'Normal (sistema do ambiente estadual / municipal)',
	3: 'Contingência SCAN (ambiente nacional)',
	7: 'Contingência SVC-RS (SEFAZ Virtual do RS)',
};

const NUMERACOES = { 0: 'Automática', 1: 'Automática (baseada nos pedidos)', 2: 'Automática e editável', 3: 'Personalizada' };
const REPETICOES = { NAO: 'Não', SIM: 'Sim', GERAR_NOVO: 'Não (gerar novo)' };
const ORIGENS = { P: 'Própria', T: 'Terceiro' };

// Tipo de impressão (TIPO_IMPR); CF e PE mostram a impressora configurada na listagem
const IMPRESSOES = {
	N: '(Não imprimível)',
	PE: 'Personalizada',
	CF: 'Impressora de cupom fiscal',
	CE: 'Impressora NFC-e',
	DN: 'DANFe (Doc. Aux. da N.F. Eletrônica)',
	DS: 'DANFSe (Doc. Aux. da N.F. Serviço Eletrônica)',
	DC: 'DANFCe (Doc. Aux. da N.F. Consumidor Eletrônica)',
	DT: 'DACTE (Doc. Aux. do C.T. Eletrônico)',
	MD: 'DAMDFe (Manifesto Eletrônico)',
};

/**
 * Tipo de impressão e orientação do DANFE que o desktop grava conforme o modelo, a origem e a transmissão
 * (CadSerie.pas, btnGravarClick). Recalculados só na inclusão ou quando modelo/origem/transmissão mudam,
 * para não apagar a impressão definida em "Configurar impressão".
 */
function impressaoPadrao({ modelo, origem, emissao_nfe: emissao }) {
	const propria = origem === 'P';
	if (modelo === '55' && propria) return { tipo_impr: 'DN', form_danfe: Number(emissao) === 1 ? 1 : 2 };
	if (['33', '59'].includes(modelo) && propria) return { tipo_impr: 'CF', form_danfe: 1 };
	if (modelo === '57') return { tipo_impr: 'DT', form_danfe: 1 };
	if (modelo === '58') return { tipo_impr: 'MD', form_danfe: 1 };
	if (modelo === '65') return { tipo_impr: 'DC', form_danfe: 1 };
	if (modelo === '99' && propria) return { tipo_impr: 'DS', form_danfe: 1 };
	return { tipo_impr: 'N', form_danfe: 1 };
}

// Configuração de impressão de uma série nova (valores fixos do desktop na inclusão)
const IMPRESSAO_INICIAL = {
	ORDEM_PROD: 'I', NUM_COPIAS: 1, LOCAL_IMPR: '', FORMATO: 'M', SALTAR_PICOT: 'S',
	LINHAS_VEND: 'S', LINHAS_PROD: 'S', LINHAS_SERV: 'S', LINHAS_PARC: 'S',
	LIN_VEND: 999, LIN_PROD: 999, LIN_SERV: 999, LIN_PARC: 999,
	IMPR_PROD_ZERO: 'S', IMPRESSORA: 0, CONFIGURACAO: '',
	CONTINUO: 'N', IMPR_PERC: 'N', IMPR_LIQ: 'N', IMPR_RESUMO: 'N', IMPR_VEND: 'N', IMPR_RG: 'N', EXPAND_LOGO: 'N', ORDEM_CST: 'N',
	FONTE: 'T', TAM_FONTE: 10, ESPES_BORDA: 2, ITENS_PAG: 0, MARG_SUP: 0.8, MARG_INF: 0.8, MARG_DIR: 0.51, MARG_ESQ: 0.6,
};

/** Lista { valor, texto } para selects e filtros. */
const opcoes = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

module.exports = {
	MODELOS, MODELO_EDITAVEL, TRANSMISSOES, NUMERACOES, REPETICOES, ORIGENS, IMPRESSOES, IMPRESSAO_INICIAL,
	impressaoPadrao, opcoes,
};
