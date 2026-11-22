/*
 * Códigos de ocorrência de entrega (tabela PROCEDA do OCOREN) e o efeito padrão de cada um no SAX Web.
 *
 * Descrições 00-99 iguais às do desktop (uEnumOcorrenciaOcorren.pas, l. 246-345): o texto "NN - Descrição" é o que o
 * desktop grava em historico_codigo_rastreamento.TIPO_ACAO/DESCRICAO e o que os relatórios do desktop leem, por isso
 * não pode mudar. 100-105 e 201-213 só existem no OCOREN 5.0 (manual Intelipost/PROCEDA 5.0).
 *
 * Efeito (configurável por código na tabela ocorrencia_entrega_codigo; aqui só o padrão de quem não configurou):
 *   ENTREGUE  preenche codigo_rastreamento.DATA_ENTREGA (só se vazia, como o desktop)
 *   COLETA    preenche codigo_rastreamento.DATA_COLETA (só se vazia — decisão 7; o desktop sobrescrevia)
 *   PROBLEMA  só informa (histórico) e aparece como problema nos filtros/avisos
 *   INFORMA   só informa (histórico)
 * Padrões aprovados em 22/11/2026 (docs/ocoren/decisoes.md): entregue 01, 02, 31 e 91 (como o desktop), 24 e 105;
 * coleta 00 e 67; devolução/recusa só informa (PROBLEMA, sem movimento). Os códigos de problema avisam o vendedor do
 * pedido por padrão (etapa 2); os demais não avisam ninguém até serem configurados.
 */

const DESCRICOES = {
	'00': 'Processo de Transporte já Iniciado',
	'01': 'Entrega Realizada Normalmente',
	'02': 'Entrega Fora da Data Programada',
	'03': 'Recusa por Falta de Pedido de Compra',
	'04': 'Recusa por Pedido de Compra Cancelado',
	'05': 'Falta de Espaço Físico no Depósito do Cliente Destino',
	'06': 'Endereço do Cliente Destino não Localizado',
	'07': 'Devolução não Autorizada pelo Cliente',
	'08': 'Preço Mercadoria em Desacordo com o Pedido Compra',
	'09': 'Mercadoria em Desacordo com o Pedido Compra',
	'10': 'Cliente Destino somente Recebe Mercadoria com Frete Pago',
	'11': 'Recusa por Deficiência Embalagem Mercadoria',
	'12': 'Redespacho não Indicado',
	'13': 'Transportadora não Atende a Cidade do Cliente Destino',
	'14': 'Mercadoria Sinistrada',
	'15': 'Embalagem Sinistrada',
	'16': 'Pedido de Compras em Duplicidade',
	'17': 'Mercadoria fora da Embalagem de Atacadista',
	'18': 'Mercadorias Trocadas',
	'19': 'Reentrega Solicitada pelo Cliente',
	'20': 'Entrega Prejudicada por Horário/Falta de Tempo Hábil',
	'21': 'Estabelecimento Fechado',
	'22': 'Reentrega sem Cobrança do Cliente',
	'23': 'Extravio de Mercadoria em Trânsito',
	'24': 'Mercadoria Reentregue ao Cliente Destino',
	'25': 'Mercadoria Devolvida ao Cliente de Origem',
	'26': 'Nota Fiscal Retida pela Fiscalização',
	'27': 'Roubo de Carga',
	'28': 'Mercadoria Retida até Segunda Ordem',
	'29': 'Cliente Retira Mercadoria na Transportadora',
	'30': 'Problema com a Documentação (Nota Fiscal e/ou CTRC)',
	'31': 'Entrega com Indenização Efetuada',
	'32': 'Falta com Solicitação de Reposição',
	'33': 'Falta com Busca/Reconferência',
	'34': 'Cliente Fechado para Balanço',
	'35': 'Quantidade de Produto em Desacordo (Nota Fiscal e/ou Pedido)',
	'36': 'Extravio de documentos pela cia. Aérea=Cód. Transp. Aéreo',
	'37': 'Extravio de carga pela cia. Aérea  Cód. Transp. Aéreo',
	'38': 'Avaria de carga pela cia. Aérea  Cód. Transp. Aéreo',
	'39': 'Corte de carga na pista  Cód. Transp. Aéreo',
	'40': 'Aeroporto fechado na origem=Cód. Transp. Aéreo',
	'41': 'Pedido de Compra Incompleto',
	'42': 'Nota Fiscal com Produtos de Setores Diferentes',
	'43': 'Feriado Local/Nacional',
	'44': 'Excesso de Veículos',
	'45': 'Cliente Destino Encerrou Atividades',
	'46': 'Responsável de Recebimento Ausente',
	'47': 'Cliente Destino em Greve',
	'48': 'Aeroporto fechado no destino=Cód. Transp. Aéreo',
	'49': 'Vôo cancelado=Cód. Transp. Aéreo',
	'50': 'Greve nacional (Greve Geral)',
	'51': 'Mercadoria Vencida (Data de Validade Expirada)',
	'52': 'Mercadoria Redespachada (Entregue para Redespacho)',
	'53': 'Mercadoria não foi Embarcada, Permanecendo na Origem',
	'54': 'Mercadoria Embarcada sem Conhecimento/Conhecimento não Embarcado',
	'55': 'Endereço de Transportadora de Redespacho não Localizado/Informado',
	'56': 'Cliente não Aceita Mercadoria com Pagamento de Reembolso',
	'57': 'Transportadora não Atende a Cidade da Transportadora de Redespacho',
	'58': 'Quebra do Veiculo de Entrega',
	'59': 'Cliente sem Verba para Pagar o Frete',
	'60': 'Endereço de Entrega Errado',
	'61': 'Cliente sem Verba para Reembolso',
	'62': 'Recusa da Carga por Valor de Frete Errado',
	'63': 'Identificação do Cliente não Informada/Enviada/Insuficiente',
	'64': 'Cliente não Identificado/Cadastrado',
	'65': 'Entrar em Contato com o Comprador',
	'66': 'Troca não Disponível',
	'67': 'Fins Estatísticos',
	'68': 'Data de Entrega Diferente do Pedido',
	'69': 'Substituição Tributária',
	'70': 'Sistema Fora do Ar',
	'71': 'Cliente Destino não Recebe Pedido Parcial',
	'72': 'Cliente Destino só Recebe Pedido Parcial',
	'73': 'Redespacho somente com Frete Pago',
	'74': 'Funcionário não autorizado a Receber Mercadorias',
	'75': 'Mercadoria Embarcada para Rota Indevida',
	'76': 'Estrada/Entrada de Acesso Interditada',
	'77': 'Cliente Destino Mudou de Endereço',
	'78': 'Avaria Total',
	'79': 'Avaria Parcial',
	'80': 'Extravio Total',
	'81': 'Extravio Parcial',
	'82': 'Sobra de Mercadoria sem Nota Fiscal',
	'83': 'Mercadoria em poder da SUFRAMA para Internação',
	'84': 'Mercadoria Retirada para Conferência',
	'85': 'Apreensão Fiscal da Mercadoria',
	'86': 'Excesso de Carga/Peso',
	'87': 'Férias Coletivas',
	'88': 'Recusado, aguardando negociação',
	'89': 'Aguardando refaturamento das mercadorias',
	'90': 'Recusado pelo Redespachante',
	'91': 'Entrega Programada',
	'92': 'Problemas Fiscais',
	'93': 'Aguardando carta de correção',
	'94': 'Recusa por divergência nas condições de pagamento',
	'95': 'Carga aguardando vôo conexão=Cód. Transp. Aéreo',
	'96': 'Carga sem embalagem própria para transp. Aéreo=Cód. Transp. Aéreo',
	'97': 'Carga com dimensão superior ao porão da aeronave=Cód. Transp. Aéreo',
	'98': 'Chegada na cidade ou filial de destino',
	'99': 'Outros tipos de ocorrências não especificados acima',
	// Só no OCOREN 5.0
	100: 'Devolução por não cumprimento do agendamento',
	101: 'Devolução/não entrega a pedido do embarcador',
	102: 'Devolução/não entrega a pedido do destinatário',
	103: 'Devolução/não entrega a pedido transportador de redespacho',
	104: 'Entrega efetuada na Transportadora de Redespacho',
	105: 'Entrega efetuada no cliente pela Transportadora de Redespacho',
	201: 'Data da retirada em Manaus',
	202: 'Placa da carreta responsável pelo transporte',
	203: 'Nome da balsa',
	204: 'Nome do empurrador',
	205: 'Número da frota',
	206: 'Data de chegada em Belém',
	207: 'Data de saída de Belém',
	208: 'Data de chegada na Transportadora',
	209: 'Data de saída da Transportadora',
	210: 'Data de chegada no Porto',
	211: 'Data de saída do Porto',
	212: 'Data de chegada na segunda Transportadora',
	213: 'Data de saída da segunda Transportadora (redespacho)',
};

const EFEITOS = {
	ENTREGUE: 'Marca a entrega',
	COLETA: 'Marca a coleta',
	PROBLEMA: 'Problema (só informa)',
	INFORMA: 'Só informa',
};

// 24 (reentregue ao cliente destino) marca a entrega desde 22/11/2026 (etapa 2); o desktop só marcava 01, 02, 31 e 91
const ENTREGUE = ['01', '02', '24', '31', '91', '105'];
const COLETA = ['00', '67'];
// Recusas, devoluções, avarias, extravios, retenções e endereço/cliente não localizado
const PROBLEMA = [
	'03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '23', '25', '26', '27', '28',
	'30', '32', '33', '35', '36', '37', '38', '41', '42', '45', '51', '53', '54', '55', '56', '57', '59', '60', '61', '62', '63',
	'64', '66', '71', '73', '74', '75', '77', '78', '79', '80', '81', '82', '85', '86', '88', '89', '90', '92', '93', '94', '96',
	'97', '100', '101', '102', '103',
];

const OBSERVACOES = {
	'01': 'Devolução/recusa total',
	'02': 'Devolução/recusa parcial',
	'03': 'Aceite/entrega por acordo',
	'04': 'Devolução/recusa total com NF de devolução emitida pelo destinatário',
	'05': 'Devolução/recusa parcial com NF de devolução emitida pelo destinatário',
};

/** Código normalizado: 2 dígitos até 99 ("01"), 3 dígitos acima ("105"); '' se não for número. */
function normalizar(codigo) {
	const t = String(codigo === null || codigo === undefined ? '' : codigo).trim();
	if (!/^\d{1,3}$/.test(t)) return '';
	const n = Number(t);
	return n < 100 ? String(n).padStart(2, '0') : String(n);
}

function descricao(codigo) {
	const c = normalizar(codigo);
	return DESCRICOES[c] || DESCRICOES[Number(c)] || (c ? `Código ${c}` : '');
}

/** "01 - Entrega Realizada Normalmente": texto que o desktop grava no histórico (TIPO_ACAO e DESCRICAO). */
function textoDesktop(codigo) {
	const c = normalizar(codigo);
	return c ? `${c} - ${descricao(c)}` : '';
}

/** Padrão de "avisar o vendedor": ligado nos códigos de problema (recusa, avaria, extravio...). */
function avisarVendedorPadrao(codigo) {
	return efeitoPadrao(codigo) === 'PROBLEMA' ? 'S' : 'N';
}

function efeitoPadrao(codigo) {
	const c = normalizar(codigo);
	if (ENTREGUE.includes(c)) return 'ENTREGUE';
	if (COLETA.includes(c)) return 'COLETA';
	if (PROBLEMA.includes(c)) return 'PROBLEMA';
	return 'INFORMA';
}

/** Todos os códigos conhecidos com o padrão (o configurador mescla com as linhas gravadas). */
function padroes() {
	return Object.keys(DESCRICOES).map((k) => normalizar(k)).sort((a, b) => Number(a) - Number(b)).map((codigo) => ({
		codigo, descricao: descricao(codigo), efeito: efeitoPadrao(codigo), avisar_vendedor: avisarVendedorPadrao(codigo), avisar_usuarios: [], avisar_grupos: [], padrao: true,
	}));
}

module.exports = { DESCRICOES, EFEITOS, OBSERVACOES, normalizar, descricao, textoDesktop, efeitoPadrao, avisarVendedorPadrao, padroes };
