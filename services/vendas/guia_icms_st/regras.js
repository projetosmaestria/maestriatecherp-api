const { ErroBaixa } = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras puras das Informações p/Guia Recolhimento ICMS-ST: filtros da lista de notas, os itens da nota com o que pode
 * ser alterado, os totais, a validação da gravação e os textos do título (documento e histórico do desktop).
 *
 * Correções em relação ao desktop:
 *   - só as linhas ainda livres (sem título) são gravadas: o desktop regravava também as já ligadas a um título,
 *     trocando ou zerando o vínculo (título órfão);
 *   - a linha existente é alterada (UPDATE) e mantém a quantidade já utilizada pela recuperação (QTDE_UTILIZADA); o
 *     REPLACE INTO do desktop apagava e recriava a linha, zerando essa quantidade;
 *   - o total da guia nova soma só os itens livres; o desktop somava também os já pagos em outra guia da mesma nota;
 *   - o valor que aparece para alterar é o já gravado na guia (o desktop mostrava o ICMS-ST da nota e, ao gravar de
 *     novo, apagava o valor anterior).
 */

const texto = (v) => String(v ?? '').trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const dataIso = (v) => {
	const s = texto(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && s > '1900-01-01' ? s : '';
};
const exigir = (condicao, mensagem, status = 422) => { if (!condicao) throw new ErroBaixa(status, mensagem); };

/** Competência MM/AAAA válida ('' quando não é). */
function competencia(v) {
	const m = texto(v).match(/^(\d{2})\/(\d{4})$/);
	return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 && Number(m[2]) > 1900 ? `${m[1]}/${m[2]}` : '';
}

const ORDENACOES = { emissao: 'n.DATA_EMISSAO', numero: 'n.NUMERO_NF', fornecedor: 'nome', total: 'n.TOTAL_NF', guia: 'valor_guia' };

/** Filtros da lista de notas de compra: empresa, período de emissão, fornecedor, número, situação da guia, ordem e página. */
function normalizarFiltros(q = {}, hoje = new Date()) {
	const busca = texto(q.texto).slice(0, 60);
	let de = dataIso(q.de);
	const ate = dataIso(q.ate);
	// Sem período (e sem busca por número): os últimos DIAS_PADRAO dias (a lista inteira é pesada nas bases grandes)
	if (!de && !ate && !/^\d+$/.test(busca)) {
		const d = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - t.DIAS_PADRAO);
		de = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}
	exigir(!(de && ate) || de <= ate, 'A data inicial é maior que a final.');
	let ordem = { campo: 'emissao', direcao: 'desc' };
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		if (o && ORDENACOES[o.campo]) ordem = { campo: o.campo, direcao: o.ordem === 'asc' ? 'asc' : 'desc' };
	} catch (e) { /* ordem inválida: a padrão */ }
	const limit = Number(q.limit);
	return {
		empresa: Number(q.empresa) || 0, de, ate, fornecedor: Number(q.fornecedor) || 0,
		texto: busca, situacao: t.SITUACOES[q.situacao] ? q.situacao : 'todas', ordem,
		offset: Math.max(0, Number(q.offset) || 0), limit: limit === -1 ? -1 : Math.min(Math.max(limit || 50, 1), 500),
	};
}

/**
 * Itens da nota (mvto_produtos + mvto_tributos + recuperacao_st + título) para a tela. Cada item diz de onde veio a
 * linha da recuperação, se pode ser alterado (sem linha ou da guia, e sem título existente) e os valores a mostrar:
 * o ICMS-ST da guia (o gravado ou, sem linha, o ICMS-ST da própria nota) e a alíquota (a gravada ou a da nota).
 */
function montarItens(linhas) {
	return linhas.map((l) => {
		const origem = texto(l.gerado_por).toUpperCase();
		const temLinha = Number(l.st_id) > 0;
		const titulo = Number(l.lig_id_pagar) > 0 && Number(l.titulo_codigo) > 0 ? Number(l.titulo_codigo) : 0;
		const editavel = (!origem || origem === 'GUIA') && !titulo;
		return {
			item: Number(l.item), produto: Number(l.produto), descricao: texto(l.descricao), unidade: texto(l.unidade),
			quantidade: Number(l.quantidade) || 0, valor_unitario: Number(l.valor_unitario) || 0, total: r2(l.total),
			fator_qtde: Number(l.fator_qtde) || 0, fator_val: Number(l.fator_val) || 0,
			aliq_icms: Number(l.aliq_icms) || 0, valor_icms: r2(l.valor_icms), aliq_st_nota: Number(l.aliq_subst) || 0, valor_st_nota: r2(l.valor_subst),
			origem: origem || '', origem_nome: t.ORIGENS[origem] || '', tem_linha: temLinha,
			qtde_utilizada: Number(l.qtde_utilizada) || 0,
			valor_guia: temLinha ? r2(l.valor_icms_st) : r2(l.valor_subst),
			aliquota_guia: temLinha ? Number(l.aliq_st_ult_e) || 0 : Number(l.aliq_subst) || 0,
			titulo, documento: titulo ? texto(l.titulo_documento) : '', vinculo_orfao: Number(l.lig_id_pagar) > 0 && !titulo,
			editavel,
		};
	});
}

/** Totais: o que está nos itens livres (a guia nova) e o que já está em guias com título. */
function totais(itens) {
	const livres = r2(itens.filter((i) => i.editavel).reduce((s, i) => s + i.valor_guia, 0));
	const emTitulos = r2(itens.filter((i) => i.titulo).reduce((s, i) => s + i.valor_guia, 0));
	return { guia_nova: livres, em_titulos: emTitulos };
}

/**
 * Confere o pedido de gravação contra os itens da nota. Devolve as linhas a gravar ({ item, produto, valor, aliquota,
 * existe, mudou }) e o total da guia. Só itens livres; valores e alíquotas não negativos (alíquota até 99,99).
 */
function prepararGravacao(itens, pedidos) {
	exigir(Array.isArray(pedidos), 'Informe os itens.');
	const porItem = new Map(itens.map((i) => [`${i.item}|${i.produto}`, i]));
	const linhas = [];
	for (const p of pedidos) {
		const atual = porItem.get(`${Number(p.item)}|${Number(p.produto)}`);
		exigir(atual, `O item ${Number(p.item) || '?'} não é desta nota.`);
		exigir(atual.editavel, `O item ${atual.item} (${atual.descricao}) já está num pagamento gerado ou veio da ${atual.origem_nome.toLowerCase()}: não pode ser alterado aqui.`, 409);
		const valor = numero(p.valor);
		const aliquota = numero(p.aliquota);
		exigir(Number.isFinite(valor) && valor >= 0 && valor < 1e11, `Valor do ICMS-ST inválido no item ${atual.item}.`);
		exigir(Number.isFinite(aliquota) && aliquota >= 0 && aliquota <= 99.99, `Alíquota do ICMS-ST inválida no item ${atual.item} (de 0 a 99,99).`);
		linhas.push({ item: atual.item, produto: atual.produto, valor: r2(valor), aliquota: r2(aliquota), existe: atual.tem_linha, mudou: r2(valor) !== atual.valor_guia || r2(aliquota) !== atual.aliquota_guia, atual });
	}
	// Itens livres não enviados ficam com o valor atual (entram no total e no vínculo com o título)
	const enviados = new Set(linhas.map((l) => `${l.item}|${l.produto}`));
	itens.filter((i) => i.editavel && !enviados.has(`${i.item}|${i.produto}`)).forEach((i) => linhas.push({
		item: i.item, produto: i.produto, valor: i.valor_guia, aliquota: i.aliquota_guia, existe: i.tem_linha, mudou: false, atual: i,
	}));
	const total = r2(linhas.reduce((s, l) => s + l.valor, 0));
	exigir(total > 0, 'Informe o valor do ICMS-ST a recolher em ao menos um item.');
	return { linhas, total };
}

/** Linha nova só quando há o que guardar (valor ou alíquota diferente da nota); a existente é sempre regravada. */
const precisaGravar = (l) => l.existe || l.valor > 0 || l.aliquota !== l.atual.aliq_st_nota;

/** Dados do pagamento (o "Gerar pagamento" do desktop), com as mesmas exigências. */
function normalizarPagamento(p = {}) {
	const d = {
		empresa: Number(p.empresa) || 0, fornecedor: Number(p.fornecedor) || 0, tipo_pagamento: Number(p.tipo_pagamento) || 0,
		plano: Number(p.plano) || 0, centro: Number(p.centro) || 0, lancamento: dataIso(p.lancamento), vencimento: dataIso(p.vencimento),
		competencia: competencia(p.competencia),
	};
	exigir(d.empresa > 0, 'Informe a empresa do pagamento.');
	exigir(d.lancamento, 'Informe a data de lançamento.');
	exigir(d.vencimento, 'Informe a data de vencimento.');
	exigir(d.competencia, 'Informe uma competência válida (MM/AAAA).');
	exigir(d.fornecedor > 0, 'Informe o fornecedor.');
	exigir(d.tipo_pagamento > 0, 'Informe o tipo de pagamento.');
	exigir(d.plano > 0, 'Informe o plano financeiro.');
	return d;
}

const moeda = (v) => r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Documento do título: GENRE + competência, como o desktop. */
const documento = (comp) => `${t.PREFIXO_DOCUMENTO}${comp}`;

/** Histórico do título, como o desktop: guia, competência, valor, nota e os produtos com ICMS-ST. */
function historico({ competencia: comp, total, nota, linhas }) {
	const produtos = linhas.filter((l) => l.valor > 0).map((l) => `${l.produto}/${l.atual.descricao} IcmsSt: ${moeda(l.valor)}`);
	return `${t.HISTORICO} ${comp} Valor ${moeda(total)} Nota Fiscal: ${nota}${produtos.length ? ` Produtos: ${produtos.join(', ')}` : ''}`.trim();
}

/** Texto da nota como o desktop mostra: SÉRIE-000000123 / FORNECEDOR UF: SC. */
const rotuloNota = (n) => `${texto(n.serie)}-${String(Number(n.numero_nf) || 0).padStart(9, '0')} / ${texto(n.nome)}${n.uf ? ` UF: ${texto(n.uf)}` : ''}`;

module.exports = {
	normalizarFiltros, montarItens, totais, prepararGravacao, precisaGravar, normalizarPagamento, documento, historico, rotuloNota,
	competencia, moeda, ORDENACOES,
};
