/*
 * Regras puras da Solicitação de viagem (CadSolicitacaoViagem.pas do desktop), sem banco: leitura do corpo da
 * requisição, validação, total das despesas (o "Valor despesas", que vira o valor do adiantamento) e os textos do
 * pagamento gerado na aprovação. Ver docs/solicitacao_viagem/01_levantamento.md.
 */

const STATUS = { AGUARDANDO: 'Aguardando', APROVADA: 'Aprovada', REJEITADA: 'Rejeitada' };
const LIMITES = { destino: 200, observacao: 4000, motivo: 4000, itens: 100, quantidade: 9999, valor: 99999999.99 };

const VAZIA = '0000-00-00';
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const sn = (v) => (v === true || String(v).toUpperCase() === 'S' ? 'S' : 'N');

/** 'AAAA-MM-DD' válida ou ''. */
function data(v) {
	const t = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const d = new Date(`${t}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t && t > '1900-01-01' ? t : '';
}

/** 'HH:MM' válida (aceita 'H:MM' e 'HHMM'), '' quando vazia ou inválida. */
function hora(v) {
	const t = texto(v).replace(/\s/g, '');
	const m = /^(\d{1,2}):?(\d{2})$/.exec(t);
	if (!m) return '';
	const [h, mi] = [Number(m[1]), Number(m[2])];
	return h < 24 && mi < 60 ? `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}` : '';
}

const br = (d) => (data(d) ? d.slice(0, 10).split('-').reverse().join('/') : '');
const textoStatus = (s) => STATUS[s] || STATUS.AGUARDANDO;

/** Item de despesa como chega (despesa, quantidade, valor_unitario), com o total da linha. */
function item(i = {}) {
	const quantidade = Math.trunc(n(i.quantidade));
	const valor = r2(i.valor_unitario ?? i.valor);
	return { despesa: Math.trunc(n(i.despesa)), quantidade, valor_unitario: valor, valor_total: r2(quantidade * valor) };
}

/** Soma das despesas (VALOR_ADIANTAMENTO do desktop). */
const total = (itens) => r2((itens || []).reduce((s, i) => s + n(i.valor_total), 0));

/** Corpo da requisição normalizado. */
function normalizar(c = {}) {
	const itens = Array.isArray(c.itens) ? c.itens.map(item) : [];
	const solicitaVeiculo = sn(c.solicita_veiculo);
	return {
		empresa: Math.trunc(n(c.empresa)),
		colaborador: Math.trunc(n(c.colaborador)),
		destino: texto(c.destino),
		data_saida: data(c.data_saida),
		hora_saida: hora(c.hora_saida),
		data_retorno: data(c.data_retorno),
		hora_retorno: hora(c.hora_retorno),
		solicita_adiantamento: sn(c.solicita_adiantamento),
		solicita_veiculo: solicitaVeiculo,
		veiculo: solicitaVeiculo === 'S' ? Math.trunc(n(c.veiculo)) : 0,
		plano: Math.trunc(n(c.plano)),
		centro: Math.trunc(n(c.centro)),
		observacao: String(c.observacao ?? '').trim(),
		itens,
		valor_total: total(itens),
		// Para mensagens: o que veio escrito nos campos (data/hora inválida vira '' acima)
		_bruto: { data_saida: texto(c.data_saida), data_retorno: texto(c.data_retorno), hora_saida: texto(c.hora_saida), hora_retorno: texto(c.hora_retorno) },
	};
}

/**
 * Problemas do formulário (lista vazia = ok). Os cadastros (empresa, colaborador, despesas, veículo) e o total maior que
 * zero são conferidos no banco (sem 201.01 o valor unitário vem do cadastro da despesa).
 */
function validar(d) {
	const erros = [];
	if (!d.empresa) erros.push('Escolha a empresa.');
	if (!d.colaborador) erros.push('Escolha o solicitante.');
	if (!d.destino) erros.push('Informe o destino.');
	else if (d.destino.length > LIMITES.destino) erros.push(`O destino passa de ${LIMITES.destino} caracteres.`);
	if (!d.data_saida) erros.push(d._bruto.data_saida ? 'A data de saída é inválida.' : 'Informe a data de saída.');
	if (!d.data_retorno) erros.push(d._bruto.data_retorno ? 'A data de retorno é inválida.' : 'Informe a data de retorno.');
	if (d._bruto.hora_saida && !d.hora_saida) erros.push('A hora de saída é inválida (use HH:MM).');
	if (d._bruto.hora_retorno && !d.hora_retorno) erros.push('A hora de retorno é inválida (use HH:MM).');
	if (d.data_saida && d.data_retorno) {
		if (d.data_retorno < d.data_saida) erros.push('A data de retorno é antes da data de saída.');
		else if (d.data_retorno === d.data_saida && d.hora_saida && d.hora_retorno && d.hora_retorno < d.hora_saida) erros.push('A hora de retorno é antes da hora de saída.');
	}
	if (d.observacao.length > LIMITES.observacao) erros.push(`As observações passam de ${LIMITES.observacao} caracteres.`);

	if (!d.itens.length) erros.push('Informe ao menos uma despesa.');
	if (d.itens.length > LIMITES.itens) erros.push(`No máximo ${LIMITES.itens} despesas por solicitação.`);
	const vistas = new Set();
	d.itens.forEach((i, k) => {
		const qual = `Despesa da linha ${k + 1}`;
		if (!i.despesa) erros.push(`${qual}: escolha a despesa.`);
		else if (vistas.has(i.despesa)) erros.push(`A despesa ${i.despesa} está repetida: junte as quantidades numa linha só.`);
		vistas.add(i.despesa);
		if (i.quantidade < 1 || i.quantidade > LIMITES.quantidade) erros.push(`${qual}: a quantidade vai de 1 a ${LIMITES.quantidade}.`);
		if (i.valor_unitario < 0 || i.valor_unitario > LIMITES.valor) erros.push(`${qual}: valor unitário inválido.`);
	});
	return erros;
}

/** Dados da aprovação { tipo_pagamento, conta, plano, centro }. */
function normalizarAprovacao(c = {}) {
	return { tipo_pagamento: Math.trunc(n(c.tipo_pagamento)), conta: Math.trunc(n(c.conta)), plano: Math.trunc(n(c.plano)), centro: Math.trunc(n(c.centro)) };
}

/** Com adiantamento, o pagamento precisa de tipo de pagamento, conta e plano financeiro. */
function validarAprovacao(a, { adiantamento }) {
	if (!adiantamento) return [];
	const erros = [];
	if (!a.tipo_pagamento) erros.push('Escolha o tipo de pagamento do adiantamento.');
	if (!a.conta) erros.push('Escolha a conta de onde sai o adiantamento.');
	if (!a.plano) erros.push('Escolha o plano financeiro do adiantamento.');
	return erros;
}

/** Documento e histórico do pagamento do adiantamento (os do desktop). */
const documentoAdiantamento = (codigo) => `Desp.Viagem: ${codigo}`;
const historicoAdiantamento = (codigo, destino) => `Adiantamento de Viagem N.º ${codigo} - Destino : ${texto(destino)}`;

/** CPF/CNPJ só com os dígitos; '' quando vazio ou zerado. */
function documento(v) {
	const d = String(v ?? '').replace(/\D/g, '');
	return d && !/^0+$/.test(d) && (d.length === 11 || d.length === 14) ? d : '';
}

module.exports = {
	STATUS, LIMITES, VAZIA, r2, data, hora, br, textoStatus, item, total, normalizar, validar,
	normalizarAprovacao, validarAprovacao, documentoAdiantamento, historicoAdiantamento, documento,
};
