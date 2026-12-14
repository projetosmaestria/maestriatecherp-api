/*
 * Regras puras da importação DOCCOB (sem banco), tiradas do desktop (uFrmImportacaoArquivoDoccob.pas, btnGravarClick e
 * GravarContasAPagar): documento e histórico do título, colunas do ct_pagar e a conferência dos dados do pagamento.
 */

class ErroDoccob extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => {
	const n = parseInt(v, 10);
	return Number.isInteger(n) && n > 0 ? n : 0;
};
const pad2 = (v) => String(v).padStart(2, '0');

/** "1.234,56", como o FormatFloat('###,##0.00') do desktop. */
const moeda = (v) => r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Data AAAA-MM-DD válida (ou null). */
function dataIso(v) {
	const t = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t ? t : null;
}

/** Competência MM/AAAA válida (ou null). */
function competenciaValida(v) {
	const m = String(v || '').trim().match(/^(\d{2})\/(\d{4})$/);
	return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 && Number(m[2]) >= 2000 ? `${m[1]}/${m[2]}` : null;
}

/** Competência MM/AAAA da data AAAA-MM-DD. */
const competencia = (iso) => `${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}`;

/** Hoje (AAAA-MM-DD) no horário do servidor. */
function hoje(agora = new Date()) {
	return `${agora.getFullYear()}-${pad2(agora.getMonth() + 1)}-${pad2(agora.getDate())}`;
}

/** Documento do título como o desktop: "COB" + número do documento de cobrança sem zeros à esquerda. */
const documentoTitulo = (numero) => `COB${String(numero || '').trim()}`.slice(0, 30);

/**
 * Histórico do título como o desktop: "Arquivo <nome>" e, na linha seguinte, cada conhecimento do documento
 * "(Cte: 1234/ Valor: 87,41)" separado por vírgula. O desktop gravava o caminho inteiro do arquivo no computador; a web
 * grava o nome do arquivo.
 */
function historico(nomeArquivo, conhecimentos) {
	const itens = conhecimentos.map((c) => `(Cte: ${c.numero}/ Valor: ${moeda(c.valor_frete)})`);
	return `Arquivo ${nomeArquivo}\r\n${itens.join(', ')}`;
}

/** Soma dos fretes dos conhecimentos do documento. */
const totalFretes = (documento) => r2(documento.conhecimentos.reduce((s, c) => s + (Number(c.valor_frete) || 0), 0));

/**
 * Vencimento do título: o escolhido na tela para o documento ou, sem ele, o do arquivo (o desktop sugeria o do
 * arquivo e deixava mudar).
 */
function vencimentoDoDocumento(documento, vencimentos = {}) {
	return dataIso(vencimentos[documento.numero]) || documento.vencimento;
}

/**
 * Situação do documento na importação: 'importar', 'excluido' (ação E no arquivo: a transportadora cancelou a
 * cobrança), 'sem_valor', 'repetido' (o mesmo número já apareceu antes no arquivo) ou 'existente' (já há título com o
 * documento e a importação não foi confirmada).
 */
function situacao(documento, { repetido = false, existente = null, confirmarExistentes = false } = {}) {
	if (repetido) return 'repetido';
	if (documento.acao === 'E') return 'excluido';
	if (!(Number(documento.valor) > 0)) return 'sem_valor';
	if (existente && !confirmarExistentes) return 'existente';
	return 'importar';
}

const SITUACOES = {
	importar: 'Será lançado',
	existente: 'Documento já lançado',
	excluido: 'Excluído pela transportadora',
	sem_valor: 'Sem valor',
	repetido: 'Repetido no arquivo',
};

/**
 * Confere os dados do pagamento (quadro "Dados do Pagamento" do desktop). `ctx` traz o que já foi lido do banco:
 * { empresaLiberada, fornecedor, plano, tipoPagamento, centro }. Devolve a lista de problemas (vazia = ok).
 */
function conferirDados(dados, ctx) {
	const erros = [];
	if (!dados.empresa) erros.push('Escolha a empresa.');
	else if (!ctx.empresaLiberada) erros.push(`A empresa ${dados.empresa} não está ativa ou não está liberada para você.`);
	if (!dados.fornecedor) erros.push('Escolha a transportadora (fornecedor).');
	else if (!ctx.fornecedor) erros.push('A transportadora (fornecedor) não foi encontrada ou está inativa.');
	if (!dados.plano) erros.push('Escolha o plano financeiro.');
	else if (!ctx.plano) erros.push('O plano financeiro não foi encontrado, não é analítico ou está inativo.');
	if (!dados.tipo_pagamento) erros.push('Escolha o tipo de pagamento.');
	else if (!ctx.tipoPagamento) erros.push('O tipo de pagamento não foi encontrado ou está inativo.');
	if (dados.centro_custo && !ctx.centro) erros.push('O centro de custo não foi encontrado ou está inativo.');
	if (!dados.data_lancamento) erros.push('Informe a data de lançamento.');
	if (!dados.competencia) erros.push('Informe a competência no formato MM/AAAA.');
	return erros;
}

/**
 * Colunas do ct_pagar como GravarContasAPagar do desktop: uma parcela, plano financeiro em CENTRO_CUSTO, sem série,
 * comprador = usuário que importa. Diferente do desktop: o centro de custo escolhido vai em DEPART (o desktop gravava 0).
 */
function colunasTitulo({ documento, dados, vencimento, nomeArquivo, usuarioId }) {
	return {
		FILIAL: dados.empresa,
		DOCUMENTO: documentoTitulo(documento.numero),
		FORNECEDOR: dados.fornecedor,
		COMPRADOR: Number(usuarioId) || 0,
		VALOR: r2(documento.valor).toFixed(2),
		VENCIMENTO: vencimento,
		HISTORICO: historico(nomeArquivo, documento.conhecimentos),
		CENTRO_CUSTO: dados.plano,
		DEPART: dados.centro_custo || 0,
		PARCELA: 1,
		SERIE: 0,
		VALOR_PAGO: '0.00',
		PARCIAL: 'N',
		PERC_MULTA: '0.00',
		PERC_JUROS: '0.00',
		DATA_LANCAMENTO: dados.data_lancamento,
		DESCONTO: '0.00',
		JUROS: '0.00',
		CHAVE_MVTO: 0,
		ACEITE: ' ',
		TIPO_PAGAMENTO: dados.tipo_pagamento,
		COMPETENCIA: dados.competencia,
		IMPRESSO: 'N',
		AGRUP_ORIGEM: 0,
		AGRUP_DESTINO: 0,
		ID_INTERNA: 0,
	};
}

module.exports = {
	ErroDoccob, r2, inteiro, moeda, dataIso, competenciaValida, competencia, hoje, documentoTitulo, historico, totalFretes,
	vencimentoDoDocumento, situacao, SITUACOES, conferirDados, colunasTitulo,
};
