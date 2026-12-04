const juros = require('./baixa/juros');

/*
 * Acréscimos (juros + multa até hoje) dos títulos das listagens de Pagamentos e Recebimentos, para o totalizador
 * "Total selecionado com acréscimos", como a barra de status das consultas do desktop (PAGAR.pas e RECEBER.pas):
 * valor + juros + multa pelas regras do tipo de pagamento/recebimento (tip_rece), contados até a data de hoje.
 * Título já baixado não tem acréscimo. Só leitura.
 */

function hoje() {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const pago = (t) => {
	const data = String(t.data_pagamento || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(data) && data > '1900-01-01';
};

/**
 * Acréscimo de cada título: Map(índice da lista → valor). campoTipo = 'tipo_pagamento' ou 'tipo_recebimento'.
 * Falha na leitura das regras não derruba a listagem: os acréscimos ficam zerados.
 */
async function calcular(titulos, campoTipo) {
	const lista = titulos || [];
	const regras = await juros.regras(null, lista.map((t) => t[campoTipo])).catch(() => new Map());
	const dia = hoje();
	return lista.map((t) => {
		if (pago(t)) return 0;
		const c = juros.calcular({ valor: t.valor, vencimento: t.vencimento }, regras.get(Number(t[campoTipo])), dia);
		return Math.round((c.juros + c.multa) * 100) / 100;
	});
}

module.exports = { calcular };
