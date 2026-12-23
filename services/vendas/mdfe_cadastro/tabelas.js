/*
 * Domínios do cadastro de MDF-e (SAX desktop: VENDAS/form_cadastro/u_cadastroMDFE.pas, TFRM_CadastroMDFE), com os
 * códigos que o desktop grava em cad_mdfe e que a transmissão (VENDAS/NFe.pas) lê. As chaves são os valores gravados.
 */

// Lista ordenada (chaves como '10' viram índice num objeto e mudariam de lugar): { nomes, ordem }
const lista = (pares) => ({ nomes: Object.fromEntries(pares), ordem: pares.map(([v]) => v) });
const nomesDe = (d) => (d && d.nomes ? d.nomes : d);

// Permissão (033 - Faturamento - Consultas): o desktop não confere permissão no cadastro; ele abre pelo menu e pelo
// Gerenciador de MDF-e, que exige a 033.01. O SAX Web exige a 033.01 para incluir e alterar.
const PERMISSAO = { codigo: '033.01', funcao: 'Consultar (033.01)' };

// tipo_emitente (combo cbTipoEmitente): 1 só CT-e; 2 e 3 só NF-e (a transmissão manda infCTe só para o 1)
const EMITENTES = {
	1: 'Prestador de serviço de transporte (só CT-e)',
	2: 'Transportador de carga própria (só NF-e)',
	3: 'Prestador de serviço que emitirá CT-e globalizado (NF-e)',
};
const DOCUMENTO_DO_EMITENTE = { 1: 'CTE', 2: 'NFE', 3: 'NFE' };
// tipo_transportador (cbTipoTransportador)
const TRANSPORTADORES = { 1: 'ETC - Empresa de transporte', 2: 'TAC - Transportador autônomo (próprio)', 3: 'CTC - Cooperativa de transporte' };
// unidade_carga (cbUnidadeCarga)
const UNIDADES_CARGA = { 1: 'Container', 2: 'ULD', 3: 'Pallet', 4: 'Outros' };
// tipo_transporte = modal do MDF-e (cbTipoTransporte; a transmissão usa StrToModal)
const MODAIS = { 1: 'Rodoviário', 2: 'Aéreo', 3: 'Aquaviário', 4: 'Ferroviário' };
// info_rodo_tipo_carroceria / reboque_tipo_carroceria
const CARROCERIAS = { '00': 'Não aplicável', '01': 'Aberta', '02': 'Fechada/baú', '03': 'Granelera', '04': 'Porta container', '05': 'Sider' };
// info_rodo_tipo_rodado
const RODADOS = { '01': 'Truck', '02': 'Toco', '03': 'Cavalo mecânico', '04': 'Van', '05': 'Utilitário', '06': 'Outros' };
// *_tipo_proprietario (0 TAC agregado, 1 TAC independente, 2 outros: é o que a transmissão compara)
const PROPRIETARIOS = { 0: 'TAC agregado', 1: 'TAC independente', 2: 'Outros' };
// QUANTIDADE_EIXOS_VEICULO (categoria do veículo no vale-pedágio; ACBr TcategCombVeicArrayStrings)
const EIXOS = lista([
	['NENHUM', 'Nenhum'], ['02', 'Veículo comercial 2 eixos'], ['04', 'Veículo comercial 3 eixos'], ['06', 'Veículo comercial 4 eixos'],
	['07', 'Veículo comercial 5 eixos'], ['08', 'Veículo comercial 6 eixos'], ['10', 'Veículo comercial 7 eixos'], ['11', 'Veículo comercial 8 eixos'],
	['12', 'Veículo comercial 9 eixos'], ['13', 'Veículo comercial 10 eixos'], ['14', 'Veículo comercial acima de 10 eixos'],
]);
// TIPO_CARGA_PRODUTO_PREDOMINANTE (cmbTipoCarga)
const TIPOS_CARGA = lista([
	['01', 'Granel sólido'], ['02', 'Granel líquido'], ['03', 'Frigorificada'], ['04', 'Conteinerizada'], ['05', 'Carga geral'], ['06', 'Neogranel'],
	['07', 'Perigosa (granel sólido)'], ['08', 'Perigosa (granel líquido)'], ['09', 'Perigosa (carga frigorificada)'], ['10', 'Perigosa (conteinerizada)'],
	['11', 'Perigosa (carga geral)'], ['12', 'Granel pressurizada'],
]);
// Carga fracionada só com estes tipos de carga (como o desktop)
const TIPOS_CARGA_FRACIONADA = ['01', '12'];
// total_unidade (cbTotalUn)
const UNIDADES_PESO = { '00': 'M3', '01': 'Kg', '02': 'Ton', '03': 'Un', '04': 'LT', '05': 'MMBTU', '06': 'Outros' };
// responsavel_seguro (cbRespSeguro)
const RESPONSAVEIS_SEGURO = { 1: 'Emitente', 2: 'Tomador do serviço' };

// Pagamento do frete (mdfe_pagamento e filhas, só do SAX Web): as chaves são os valores dos enumerados do banco
const FORMAS_PAGAMENTO = { A_VISTA: 'À vista', A_PRAZO: 'A prazo' };
const RECEBIMENTOS_PAGAMENTO = { CONTA_BANCARIA: 'Conta bancária', PIX: 'PIX', INSTITUICAO_PAGAMENTO: 'Instituição de pagamento eletrônico do frete' };
const COMPONENTES_PAGAMENTO = { FRETE: 'Frete', VALE_PEDAGIO: 'Vale-pedágio', IMPOSTOS: 'Impostos', DESPESAS: 'Despesas', OUTROS: 'Outros' };
const ANTECIPACOES_PAGAMENTO = { NAO_PERMITE: 'Não permite', PERMITE: 'Permite', PERMITE_COM_CONFIRMACAO: 'Permite com confirmação' };

// Só MDF-e não transmitido ou rejeitado, sem protocolo, pode ser alterado (o desktop só deixava o não transmitido)
const EDITAVEIS = ['N', 'R'];
// series.NUM_AUTO: 3 = número informado pelo usuário (não mexe no último número); 2 = sugerido e editável; os demais, automático
const NUMERACAO = { MANUAL: '3', SUGERIDA: '2' };

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

// Limites das colunas de cad_mdfe e das filhas
const TAMANHOS = {
	rntrc: 8, codigo_porto: 16, placa: 8, renavam: 11, proprietario_nome: 100, documento: 20, ie: 20, rntrc_proprietario: 20, rntrc_reboque: 8,
	pedagio_responsavel: 100, lacre: 60, observacoes: 300, dados: 300, contratante_nome: 100, contratante_documento: 18, produto: 50, ncm: 11,
	condutor_nome: 100, ciot_responsavel: 100, ciot_numero: 12, apolice: 50, averbacao: 50, chave_pix: 60,
};
const LIMITES = { documentos: 2000, condutores: 10, ciots: 50, seguros: 20, trajeto: 25, municipios_descarga: 100, dados: 5, pagamentos: 50, pagamento_componentes: 50 };

/** Lista { valor, texto } para os selects da tela. */
const opcoes = (d) => (d && d.ordem ? d.ordem.map((v) => ({ valor: v, texto: d.nomes[v] })) : Object.entries(d).map(([valor, texto]) => ({ valor: String(valor), texto })));

/** Lista { valor, nome } do pagamento do frete. */
const opcoesPagamento = (d) => Object.entries(d).map(([valor, nome]) => ({ valor, nome }));

module.exports = {
	FORMAS_PAGAMENTO, RECEBIMENTOS_PAGAMENTO, COMPONENTES_PAGAMENTO, ANTECIPACOES_PAGAMENTO, opcoesPagamento,
	PERMISSAO, EMITENTES, DOCUMENTO_DO_EMITENTE, TRANSPORTADORES, UNIDADES_CARGA, MODAIS, CARROCERIAS, RODADOS, PROPRIETARIOS, EIXOS,
	TIPOS_CARGA, TIPOS_CARGA_FRACIONADA, UNIDADES_PESO, RESPONSAVEIS_SEGURO, EDITAVEIS, NUMERACAO, UFS, TAMANHOS, LIMITES, opcoes, nomesDe,
};
