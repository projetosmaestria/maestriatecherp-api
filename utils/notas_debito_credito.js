/*
 * NF-e de débito (finNFe 6, tpNFDebito) e de crédito (finNFe 5, tpNFCredito) da Reforma Tributária (NT 2025.002; chamado
 * 52439). O tipo fica na transação: transacoes.TIPO_NOTA_DEBITO ou transacoes.TIPO_NOTA_CREDITO (NULL = nota comum), com os
 * mesmos valores e códigos do SAX desktop (_Shared/enumerados/uEnumTipoNotaDebitoCredito.pas). Módulo puro, sem banco.
 *
 * Só a nota de débito de multa e juros cobra do destinatário (pagamento e cobrança); as demais saem com tPag 90 (NFe.pas).
 */

const TIPOS_NOTA_DEBITO = {
	TRANSFERENCIA_CREDITO_COOPERATIVA: { codigo: '01', descricao: 'Débito 01 - Transferência de créditos para cooperativas' },
	ANULACAO_CREDITO_SAIDAS_IMUNES: { codigo: '02', descricao: 'Débito 02 - Anulação de crédito por saídas imunes/isentas' },
	DEBITOS_NAO_PROCESSADOS: { codigo: '03', descricao: 'Débito 03 - Débitos de notas não processadas na apuração' },
	MULTA_JUROS: { codigo: '04', descricao: 'Débito 04 - Multa e juros', cobra: true },
	TRANSFERENCIA_CREDITO_SUCESSAO: { codigo: '05', descricao: 'Débito 05 - Transferência de crédito na sucessão' },
	PAGAMENTO_ANTECIPADO: { codigo: '06', descricao: 'Débito 06 - Pagamento antecipado' },
	PERDA_ESTOQUE: { codigo: '07', descricao: 'Débito 07 - Perda em estoque' },
	DESENQUADRAMENTO_SIMPLES: { codigo: '08', descricao: 'Débito 08 - Desenquadramento do Simples Nacional' },
	RETORNO_RECUSA_PARCIAL: { codigo: '09', descricao: 'Débito 09 - Retorno por recusa parcial' },
};
const TIPOS_NOTA_CREDITO = {
	MULTA_JUROS: { codigo: '01', descricao: 'Crédito 01 - Multa e juros' },
	CREDITO_PRESUMIDO_IBS_ZFM: { codigo: '02', descricao: 'Crédito 02 - Crédito presumido de IBS na ZFM' },
	RETORNO: { codigo: '03', descricao: 'Crédito 03 - Retorno' },
	REDUCAO_VALORES: { codigo: '04', descricao: 'Crédito 04 - Redução de valores' },
	TRANSFERENCIA_CREDITO_SUCESSAO: { codigo: '05', descricao: 'Crédito 05 - Transferência de crédito na sucessão' },
	RETORNO_RECUSA_PARCIAL: { codigo: '06', descricao: 'Crédito 06 - Retorno por recusa parcial na entrega' },
};

const valor = (v) => String(v ?? '').trim().toUpperCase();
const tem = (mapa, v) => Object.prototype.hasOwnProperty.call(mapa, v);

/**
 * Tipo da nota a partir das colunas TIPO_NOTA_DEBITO e TIPO_NOTA_CREDITO (o débito tem preferência, como o desktop).
 * null = nota comum; { especie: 'DEBITO'|'CREDITO', tipo, finalidade: '6'|'5', codigo, descricao, cobra }. Valor que não está
 * na lista devolve { especie, tipo, desconhecido: true }: quem emite precisa recusar, nunca tratar como nota comum.
 */
function tipoDaNota(linha) {
	const debito = valor(linha && linha.TIPO_NOTA_DEBITO);
	const tipo = debito || valor(linha && linha.TIPO_NOTA_CREDITO);
	if (!tipo) return null;
	const especie = debito ? 'DEBITO' : 'CREDITO';
	const mapa = debito ? TIPOS_NOTA_DEBITO : TIPOS_NOTA_CREDITO;
	if (!tem(mapa, tipo)) return { especie, tipo, desconhecido: true };
	const { codigo, descricao, cobra } = mapa[tipo];
	return { especie, tipo, finalidade: debito ? '6' : '5', codigo, descricao, cobra: !!cobra };
}

/** { valor: descrição } de um dos mapas (listas de opções, filtros e colunas da grid). */
const descricoes = (mapa) => Object.fromEntries(Object.entries(mapa).map(([v, t]) => [v, t.descricao]));

module.exports = { TIPOS_NOTA_DEBITO, TIPOS_NOTA_CREDITO, tipoDaNota, descricoes };
