const b = require('../dfe/banco');
const { PRI } = require('./estrutura');
const regras = require('./regras');

/*
 * Grava os pagamentos lidos do arquivo da Receita: um registro por raiz, API e número do DARF (cbs_pagamento), com a
 * composição (cbs_pagamento_item, um por sequencial). Uma busca seguinte que muda os valores guarda a versão anterior em
 * cbs_pagamento_historico. Cada item é ligado à nota do SAX pela chave: a venda (debito_cbs_documento) no recolhido por
 * cliente e a compra (credito_ibscbs_documento) no recolhido pela empresa; sem o documento, pela chave da nota (cad_nf).
 * A ligação com o DARF e a situação ficam com ligacao.js.
 */

const r2 = regras.r2;
const CAMPOS_ITEM = ['sequencial', 'periodo', 'vencimento', 'chave', 'principal', 'multa', 'juros', 'total'];

/** Item como fica no histórico (e para comparar com o novo). */
const itemHistorico = (i) => ({
	sequencial: Number(i.sequencial), periodo: i.periodo || null, vencimento: i.vencimento || null, chave: i.chave || null,
	principal: r2(i.principal), multa: r2(i.multa), juros: r2(i.juros), total: r2(i.total),
});
const assinatura = (itens) => JSON.stringify(itens.map(itemHistorico).sort((a, c) => a.sequencial - c.sequencial).map((i) => CAMPOS_ITEM.map((k) => i[k])));

/** Notas do SAX e documentos dos débitos ou créditos de cada chave. Devolve Map chave → { nota, debito, credito, filial }. */
async function notasDasChaves(base, origem, chaves, t) {
	const achadas = new Map();
	if (!chaves.length || origem === 'PAGO_PELA_EMPRESA') return achadas;
	for (let i = 0; i < chaves.length; i += 500) {
		const lista = chaves.slice(i, i + 500);
		if (origem === 'RECOLHIDO_POR_CLIENTE') {
			(await b.consultar(`SELECT ID, NOTA, FILIAL, CHAVE FROM ${PRI}.debito_cbs_documento WHERE CNPJ_BASE = :base AND CHAVE IN (:lista)`, { base, lista }, t))
				.forEach((l) => achadas.set(l.CHAVE, { debito: Number(l.ID), nota: Number(l.NOTA) || null, filial: l.FILIAL === null ? null : Number(l.FILIAL), credito: null }));
		} else {
			(await b.consultar(`SELECT ID, NOTA, FILIAL, CHAVE FROM ${PRI}.credito_ibscbs_documento WHERE CNPJ_BASE = :base AND CHAVE IN (:lista) ORDER BY TIPO = 'AQUISICAO', ID`, { base, lista }, t))
				.forEach((l) => achadas.set(l.CHAVE, { credito: Number(l.ID), nota: Number(l.NOTA) || null, filial: l.FILIAL === null ? null : Number(l.FILIAL), debito: null }));
		}
		const faltam = lista.filter((c) => c.length === 44 && (!achadas.has(c) || !achadas.get(c).nota));
		if (faltam.length) {
			(await b.consultar(`SELECT CODIGO, FILIAL, TRIM(CHAVE_NFE) CHAVE FROM ${PRI}.cad_nf WHERE CHAVE_NFE IN (:faltam) ORDER BY CODIGO`, { faltam }, t)).forEach((l) => {
				const atual = achadas.get(l.CHAVE) || { debito: null, credito: null };
				achadas.set(l.CHAVE, { ...atual, nota: Number(l.CODIGO), filial: atual.filial !== undefined && atual.filial !== null ? atual.filial : Number(l.FILIAL) });
			});
		}
	}
	return achadas;
}

/** Empresa do pagamento: nula no PCONT (é da raiz) e quando as notas são de empresas diferentes. */
function filialDe(origem, itens) {
	if (origem === 'PAGO_PELA_EMPRESA') return null;
	const lista = [...new Set(itens.map((i) => i.filial).filter((f) => f !== null && f !== undefined))];
	return lista.length === 1 && itens.every((i) => i.filial === lista[0]) ? lista[0] : null;
}

async function gravarItens(pagamentoId, itens, t) {
	const seqs = itens.map((i) => i.sequencial);
	await b.executar(`DELETE FROM ${PRI}.cbs_pagamento_item WHERE PAGAMENTO_ID = :id${seqs.length ? ' AND SEQUENCIAL NOT IN (:seqs)' : ''}`, { id: pagamentoId, seqs }, t);
	for (const i of itens) {
		await b.executar(`INSERT INTO ${PRI}.cbs_pagamento_item (PAGAMENTO_ID, SEQUENCIAL, PERIODO, VENCIMENTO, NI_CONTRIBUINTE, NI_FORNECEDOR, CHAVE, PRINCIPAL, MULTA, JUROS, TOTAL,
				NOTA, DEBITO_DOCUMENTO_ID, CREDITO_DOCUMENTO_ID, FILIAL)
			VALUES (:id, :seq, :periodo, :vencimento, :niC, :niF, :chave, :principal, :multa, :juros, :total, :nota, :debito, :credito, :filial)
			ON DUPLICATE KEY UPDATE PERIODO = VALUES(PERIODO), VENCIMENTO = VALUES(VENCIMENTO), NI_CONTRIBUINTE = VALUES(NI_CONTRIBUINTE), NI_FORNECEDOR = VALUES(NI_FORNECEDOR),
				CHAVE = VALUES(CHAVE), PRINCIPAL = VALUES(PRINCIPAL), MULTA = VALUES(MULTA), JUROS = VALUES(JUROS), TOTAL = VALUES(TOTAL), NOTA = VALUES(NOTA),
				DEBITO_DOCUMENTO_ID = VALUES(DEBITO_DOCUMENTO_ID), CREDITO_DOCUMENTO_ID = VALUES(CREDITO_DOCUMENTO_ID), FILIAL = VALUES(FILIAL)`, {
			id: pagamentoId, seq: i.sequencial, periodo: i.periodo, vencimento: i.vencimento, niC: i.niContribuinte, niF: i.niFornecedor, chave: i.chave,
			principal: i.principal, multa: i.multa, juros: i.juros, total: i.total, nota: i.nota, debito: i.debito, credito: i.credito, filial: i.filial,
		}, t);
	}
}

/**
 * Grava os pagamentos de uma busca. Devolve { pagamentos, novos, mudaram, ids }.
 * pagamentos: os de arquivos.lerPagamentos; ambiente: o da credencial na busca.
 */
async function gravar(base, api, ambiente, pagamentos, consultaId) {
	let novos = 0;
	let mudaram = 0;
	const ids = [];
	await b.emTransacao(null, async (t) => {
		const chaves = [...new Set(pagamentos.flatMap((p) => p.itens.map((i) => i.chave)).filter(Boolean))];
		const porOrigem = {};
		for (const origem of [...new Set(pagamentos.map((p) => p.origem))]) {
			porOrigem[origem] = await notasDasChaves(base, origem, chaves.filter((c) => pagamentos.some((p) => p.origem === origem && p.itens.some((i) => i.chave === c))), t);
		}
		for (const p of pagamentos) {
			const itens = p.itens.map((i) => ({ ...i, nota: null, debito: null, credito: null, filial: null, ...((i.chave && porOrigem[p.origem].get(i.chave)) || {}) }));
			const valores = {
				base, api, numero: p.numeroDarf, tipo: p.tipo, origem: p.origem, ambiente, arrecadacao: p.dataArrecadacao, niA: p.niAdquirente, niC: p.niContribuinte,
				principal: p.principal, multa: p.multa, juros: p.juros, total: p.total, filial: filialDe(p.origem, itens), consulta: consultaId,
			};
			const [atual] = await b.consultar(`SELECT ID, TOTAL FROM ${PRI}.cbs_pagamento WHERE CNPJ_BASE = :base AND API = :api AND NUMERO_DARF = :numero FOR UPDATE`, valores, t);
			let id;
			if (atual) {
				id = Number(atual.ID);
				const anteriores = await b.consultar(`SELECT SEQUENCIAL sequencial, DATE_FORMAT(PERIODO, '%Y-%m-%d') periodo, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento, CHAVE chave,
					PRINCIPAL principal, MULTA multa, JUROS juros, TOTAL total FROM ${PRI}.cbs_pagamento_item WHERE PAGAMENTO_ID = :id ORDER BY SEQUENCIAL`, { id }, t);
				if (r2(atual.TOTAL) !== r2(p.total) || assinatura(anteriores) !== assinatura(itens)) {
					await b.executar(`INSERT INTO ${PRI}.cbs_pagamento_historico (PAGAMENTO_ID, CONSULTA_ID, TOTAL, ITENS, GRAVADO_EM) VALUES (:id, :consulta, :total, :itens, NOW())`,
						{ id, consulta: consultaId, total: r2(atual.TOTAL), itens: JSON.stringify(anteriores.map(itemHistorico)) }, t);
					mudaram += 1;
				}
				await b.executar(`UPDATE ${PRI}.cbs_pagamento SET TIPO = :tipo, ORIGEM = :origem, AMBIENTE = :ambiente, DATA_ARRECADACAO = :arrecadacao, NI_ADQUIRENTE = :niA,
					NI_CONTRIBUINTE = :niC, PRINCIPAL = :principal, MULTA = :multa, JUROS = :juros, TOTAL = :total, FILIAL = :filial, CONSULTA_ID = :consulta, ATUALIZADO_EM = NOW()
					WHERE ID = :id`, { ...valores, id }, t);
			} else {
				id = await b.inserir(`INSERT INTO ${PRI}.cbs_pagamento (CNPJ_BASE, API, NUMERO_DARF, TIPO, ORIGEM, AMBIENTE, DATA_ARRECADACAO, NI_ADQUIRENTE, NI_CONTRIBUINTE,
						PRINCIPAL, MULTA, JUROS, TOTAL, FILIAL, SITUACAO, CONSULTA_ID, CRIADO_EM, ATUALIZADO_EM)
					VALUES (:base, :api, :numero, :tipo, :origem, :ambiente, :arrecadacao, :niA, :niC, :principal, :multa, :juros, :total, :filial,
						IF(:origem = 'RECOLHIDO_POR_CLIENTE', 'CLIENTE_CONFERIDO', 'SEM_DARF_NO_SAX'), :consulta, NOW(), NOW())`, valores, t);
				novos += 1;
			}
			await gravarItens(id, itens, t);
			ids.push(Number(id));
		}
	});
	return { pagamentos: pagamentos.length, novos, mudaram, ids };
}

module.exports = { gravar, filialDe, assinatura, itemHistorico };
