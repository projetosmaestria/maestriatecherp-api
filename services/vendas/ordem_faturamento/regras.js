const helper = require('../../../utils/helper.util');

/*
 * Regras puras da Ordem de Faturamento (SAX desktop: VENDAS/OrdensFatur.pas e CadOrdemFaturPed.pas; permissão 330),
 * sem banco: situações, tipos de seleção, leitura do formulário e conferência dos campos.
 *   - empresa, transação, série e plano financeiro obrigatórios (btnGravarClick);
 *   - ao menos um pedido/contrato (ou uma parcela, na ordem de recebimentos);
 *   - desconto da ordem entre 0 e o total do pedido sem descontos (GridCellValidate);
 *   - série de NFS-e pede o item da lista de serviços; série modelo 21/22 pede o tipo de utilização
 *     (conferidos com a série lida do banco em `validarComSerie`);
 *   - vencimento dos contratos em MM/AAAA (o desktop grava VENC_CONTR assim e o faturamento recusa data inválida).
 */

const SITUACOES = { A: 'Em aberto', F: 'Faturada', C: 'Cancelada' };

/* Tipos de seleção do cadastro (rgTipo do desktop, na mesma ordem). `recebimentos` seleciona parcelas recebidas. */
const TIPOS_SELECAO = {
	todos: 'Todos',
	orcamentos: 'Orçamentos',
	os: 'O.S.',
	contratos: 'Contratos',
	lote: 'Lote',
	recebimentos: 'Recebimentos',
	pedidos: 'Pedidos',
};

const TIPOS_UTILIZACAO = {
	TE: 'Telefonia',
	CO: 'Comunicação de dados',
	TV: 'TV por Assinatura',
	PI: 'Provimento de acesso à Internet',
	MU: 'Multimídia',
	OU: 'Outros',
};

const DESTINATARIOS = { CLIENTE: 'Cliente', RESPONSAVEL: 'Responsável financeiro' };

/* Situações do pedido (cad_orca.SITUACAO) mostradas na seleção, com as cores do desktop (GridGetCellColor). */
const SITUACOES_PEDIDO = {
	AI: 'Em aberto', AP: 'Em aberto (parcial)', FP: 'Faturado parcialmente', FI: 'Faturado', BM: 'Baixado manualmente',
};

const LIMITE_PEDIDOS = 5000;

class ErroOrdem extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const n = (v) => Number(v) || 0;
const inteiro = (v) => Math.trunc(n(v));
const r2 = (v) => Math.round(n(v) * 100) / 100;
const codigoReal = (v) => inteiro(helper.verificarDecodificarPk(v));
const sn = (v) => (v === true || String(v ?? '').trim().toUpperCase() === 'S' ? 'S' : 'N');

/** "2026-12" / "12/2026" -> "12/2026" ('' quando inválido). */
function competencia(v) {
	const t = String(v ?? '').trim();
	let m = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(t);
	if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[2]}/${m[1]}` : '';
	m = /^(\d{1,2})\/(\d{4})$/.exec(t);
	if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${String(m[1]).padStart(2, '0')}/${m[2]}`;
	return '';
}

/** Primeiro e último dia do mês da competência "MM/AAAA" ({ inicio, fim } em AAAA-MM-DD). */
function mesDaCompetencia(comp) {
	const m = /^(\d{2})\/(\d{4})$/.exec(comp || '');
	if (!m) return null;
	const ano = Number(m[2]);
	const mes = Number(m[1]);
	const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
	return { inicio: `${m[2]}-${m[1]}-01`, fim: `${m[2]}-${m[1]}-${String(ultimo).padStart(2, '0')}` };
}

/** Competência do mês seguinte a `hoje` (padrão do desktop para o vencimento dos contratos). */
function proximaCompetencia(hoje = new Date()) {
	const d = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
	return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

const transacaoDe = (corpo, chave) => {
	const t = corpo && corpo[chave];
	return t && typeof t === 'object'
		? { transacao: inteiro(t.transacao), serie: inteiro(t.serie), plano: codigoReal(t.plano) }
		: { transacao: 0, serie: 0, plano: 0 };
};

/**
 * Lê o formulário:
 * { empresa, transacao, serie, plano, tipo, venc_contrato, lote, agrupar, item_servico, utilizar_nbs, item_servico_nbs,
 *   tributacao_municipio, tipo_utilizacao, nao_faturar_frete, considerar_frete_recebimento, destinatario,
 *   garantia/cortesia/assinatura: { transacao, serie, plano }, pedidos: [{ codigo, desconto }], parcelas: [id] }
 */
function normalizar(corpo = {}) {
	const tipo = TIPOS_SELECAO[corpo.tipo] ? corpo.tipo : 'todos';
	const recebimentos = tipo === 'recebimentos';
	const naoFaturarFrete = sn(corpo.nao_faturar_frete);
	const utilizacao = String(corpo.tipo_utilizacao ?? '').trim().toUpperCase();
	return {
		empresa: inteiro(corpo.empresa),
		transacao: inteiro(corpo.transacao),
		serie: inteiro(corpo.serie),
		plano: codigoReal(corpo.plano),
		tipo,
		recebimentos,
		venc_contrato: competencia(corpo.venc_contrato),
		lote: inteiro(corpo.lote),
		agrupar: sn(corpo.agrupar),
		item_servico: inteiro(corpo.item_servico),
		utilizar_nbs: sn(corpo.utilizar_nbs),
		item_servico_nbs: inteiro(corpo.item_servico_nbs),
		tributacao_municipio: inteiro(corpo.tributacao_municipio),
		tipo_utilizacao: TIPOS_UTILIZACAO[utilizacao] ? utilizacao : '',
		nao_faturar_frete: naoFaturarFrete,
		// Como o desktop: "considerar frete no recebimento" só vale com "não faturar frete" marcado
		considerar_frete_recebimento: naoFaturarFrete === 'S' ? sn(corpo.considerar_frete_recebimento) : 'S',
		destinatario: recebimentos && String(corpo.destinatario).toUpperCase() === 'RESPONSAVEL' ? 'RESPONSAVEL' : 'CLIENTE',
		garantia: transacaoDe(corpo, 'garantia'),
		cortesia: transacaoDe(corpo, 'cortesia'),
		assinatura: transacaoDe(corpo, 'assinatura'),
		pedidos: recebimentos ? [] : unicos((Array.isArray(corpo.pedidos) ? corpo.pedidos : [])
			.map((p) => ({ codigo: inteiro(p && p.codigo), desconto: r2(p && p.desconto) }))
			.filter((p) => p.codigo > 0), (p) => p.codigo),
		parcelas: recebimentos ? [...new Set((Array.isArray(corpo.parcelas) ? corpo.parcelas : []).map(inteiro).filter((p) => p > 0))] : [],
	};
}

function unicos(lista, chave) {
	const vistos = new Set();
	return lista.filter((x) => (vistos.has(chave(x)) ? false : vistos.add(chave(x))));
}

/** Problemas que não dependem do banco (lista vazia = ok). */
function validar(d) {
	const erros = [];
	if (!d.empresa) erros.push('Informe a empresa.');
	if (!d.transacao) erros.push('Informe a transação.');
	if (!d.serie) erros.push('Informe a série.');
	if (!d.plano) erros.push('Informe o plano de contas.');
	if (!d.venc_contrato) erros.push('Informe o vencimento dos contratos (mês/ano).');
	const quantidade = d.recebimentos ? d.parcelas.length : d.pedidos.length;
	if (!quantidade) erros.push(d.recebimentos ? 'Selecione ao menos um recebimento.' : 'Selecione ao menos um contrato/pedido.');
	if (quantidade > LIMITE_PEDIDOS) erros.push(`No máximo ${LIMITE_PEDIDOS.toLocaleString('pt-BR')} contratos/pedidos por ordem.`);
	if (d.pedidos.some((p) => p.desconto < 0)) erros.push('O desconto da ordem não pode ser negativo.');
	return erros;
}

/** Tipo de nota da série: NFS-e (modelo/mod. Sintegra 99 de origem própria) pede o item de serviço; modelo 21/22, o tipo de utilização. */
function tipoDaSerie(serie) {
	if (!serie) return '';
	const modelo = String(serie.modelo ?? '').trim();
	const sintegra = String(serie.mod_sintegra ?? '').trim();
	if ((modelo === '99' || sintegra === '99') && String(serie.origem ?? '').trim().toUpperCase() === 'P') return 'servico';
	if (modelo === '21' || modelo === '22') return 'comunicacao';
	return '';
}

/**
 * Conferência que depende do tipo da série escolhida (`tipoDaSerie` da série lida do banco: 'servico', 'comunicacao'
 * ou ''). Ajusta `d` como a tela do desktop e devolve os erros.
 */
function validarComSerie(d, tipo) {
	const erros = [];
	if (tipo === 'servico') {
		if (!d.item_servico) erros.push('Informe o item da lista de serviços (a série é de nota de serviço).');
	} else {
		// O desktop zera o item e esconde o NBS quando a série não é de serviço
		d.item_servico = 0;
		d.utilizar_nbs = 'N';
		d.item_servico_nbs = 0;
		d.tributacao_municipio = 0;
	}
	if (tipo === 'comunicacao') {
		if (!d.tipo_utilizacao) erros.push('Informe o tipo de utilização dos serviços (série modelo 21/22).');
	} else if (!d.tipo_utilizacao) {
		d.tipo_utilizacao = 'OU';
	}
	return erros;
}

/** Desconto da ordem dentro do total do pedido sem descontos (como a grade do desktop: acima volta ao valor anterior). */
function descontoValido(desconto, totalSemDesconto) {
	const d = r2(desconto);
	if (d < 0) return 0;
	return d > r2(totalSemDesconto) ? null : d;
}

/** Valor a faturar do pedido como a grade: total sem descontos - desconto da ordem. */
const valorAFaturar = (totalSemDesconto, desconto) => r2(n(totalSemDesconto) - n(desconto));

module.exports = {
	SITUACOES, TIPOS_SELECAO, TIPOS_UTILIZACAO, DESTINATARIOS, SITUACOES_PEDIDO, LIMITE_PEDIDOS, ErroOrdem,
	codigoReal, competencia, mesDaCompetencia, proximaCompetencia, normalizar, validar, tipoDaSerie, validarComSerie,
	descontoValido, valorAFaturar, r2,
};
