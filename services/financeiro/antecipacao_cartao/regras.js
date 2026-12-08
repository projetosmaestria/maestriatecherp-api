/*
 * Regras puras da antecipação de cartões recebidos (SAX desktop: FINANCEIRO/AntecipaCartoes.pas e CadAntecipaCartao.pas),
 * sem banco: normalizam o pedido da tela, calculam os valores da antecipação e montam o histórico e os pagamentos
 * gerados ao efetuar.
 *
 * Valores (os mesmos campos do desktop):
 *   bruto              soma do valor bruto dos recebíveis escolhidos ("Cartões (R$)", TOTAL_GERAL)
 *   liquido            bruto menos a taxa de cada recebível (VALOR_BRUTO × JUROS%) ("Total líquido (R$)")
 *   recebido           valor que o banco creditou ("Valor de entr. (R$)")
 *   taxas_cartao       bruto − líquido ("Juros (R$)", VALOR_JUROS)
 *   juros_antecipacao  líquido − recebido ("Juros de antecipação (R$)", VALOR_DESMEMBRAMENTO)
 *   total_juros        bruto − recebido ("Tarifa/juros totais (R$)", TOTAL_JUROS)
 */

const LIMITES = { observacao: 500, recebiveis: 2000, valor: 99999999.99 };
const SITUACOES = { A: 'Em aberto', B: 'Efetuada' };

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const codigo = (v) => (/^\d{1,10}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : 0);
const texto = (v) => String(v ?? '').replace(/\0/g, '').replace(/\r\n?/g, '\n').trim();
const sim = (v) => v === true || ['S', 's', '1', 'true'].includes(String(v ?? ''));
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

/** Data AAAA-MM-DD existente (aceita DD/MM/AAAA); vazio quando inválida. */
function dataIso(v) {
	const s = String(v ?? '').trim();
	const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
	const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s.slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso <= '1900-01-01') return '';
	const d = new Date(`${iso}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : '';
}

/** Valor em reais: número ou texto "1.234,56" / "1234.56"; NaN quando não é número. */
function valorEmReais(v) {
	if (typeof v === 'number') return r2(v);
	const s = String(v ?? '').trim().replace(/^R\$\s*/, '');
	if (!s) return 0;
	const normal = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
	return /^-?\d+(\.\d+)?$/.test(normal) ? r2(normal) : NaN;
}

/**
 * Confere o pedido da tela na ordem das mensagens do desktop (SpeedButton3Click). Devolve { dados, problemas }:
 * dados = { conta, cartao, data_antecipacao, recebiveis, recebido, plano_dinheiro, centro, empresa, fornecedor,
 * tipo_pagamento, plano_tarifa, desmembrar, desmembramento: { empresa, fornecedor, tipo_pagamento, plano }, observacao }.
 */
function normalizar(body = {}) {
	const problemas = [];
	const d = body.desmembramento || {};
	const lista = Array.isArray(body.recebiveis) ? body.recebiveis : [];
	const dados = {
		conta: codigo(body.conta),
		cartao: codigo(body.cartao),
		data_antecipacao: dataIso(body.data_antecipacao),
		recebiveis: [...new Set(lista.map(codigo).filter(Boolean))],
		recebido: valorEmReais(body.recebido),
		plano_dinheiro: codigo(body.plano_dinheiro),
		centro: codigo(body.centro),
		empresa: codigo(body.empresa),
		fornecedor: codigo(body.fornecedor),
		tipo_pagamento: codigo(body.tipo_pagamento),
		plano_tarifa: codigo(body.plano_tarifa),
		desmembrar: sim(body.desmembrar),
		desmembramento: { empresa: codigo(d.empresa), fornecedor: codigo(d.fornecedor), tipo_pagamento: codigo(d.tipo_pagamento), plano: codigo(d.plano) },
		observacao: texto(body.observacao),
	};
	if (!dados.recebiveis.length) problemas.push('Selecione ao menos um recebível de cartão.');
	else if (dados.recebiveis.length > LIMITES.recebiveis) problemas.push(`Selecione até ${LIMITES.recebiveis} recebíveis por antecipação.`);
	if (!dados.conta) problemas.push('Informe a conta da antecipação.');
	if (Number.isNaN(dados.recebido) || !(dados.recebido > 0)) problemas.push('Informe o valor recebido na antecipação (maior que zero).');
	if (!dados.data_antecipacao) problemas.push('Informe uma data da antecipação válida.');
	if (!dados.empresa) problemas.push('Informe a empresa do pagamento das tarifas/juros.');
	if (!dados.fornecedor) problemas.push('Informe o fornecedor do pagamento das tarifas/juros.');
	if (!dados.tipo_pagamento) problemas.push('Informe o tipo de pagamento das tarifas/juros.');
	if (!dados.cartao) problemas.push('Informe o cartão da antecipação.');
	if (!dados.plano_dinheiro) problemas.push('Informe o plano financeiro do dinheiro.');
	if (!dados.plano_tarifa) problemas.push('Informe o plano financeiro das tarifas/juros.');
	if (dados.desmembrar) {
		const dm = dados.desmembramento;
		if (!dm.empresa) problemas.push('Informe a empresa do pagamento dos juros de antecipação.');
		if (!dm.fornecedor) problemas.push('Informe o fornecedor do pagamento dos juros de antecipação.');
		if (!dm.tipo_pagamento) problemas.push('Informe o tipo de pagamento dos juros de antecipação.');
		if (!dm.plano) problemas.push('Informe o plano financeiro dos juros de antecipação.');
	}
	if (dados.observacao.length > LIMITES.observacao) problemas.push(`O histórico pode ter até ${LIMITES.observacao} caracteres (tem ${dados.observacao.length}).`);
	if (Number.isNaN(dados.recebido)) dados.recebido = 0;
	return { dados, problemas };
}

/** Líquido de um recebível: bruto menos a taxa do cartão (o desktop mostra com 3 casas e soma sem arredondar). */
const liquidoDe = (r) => (Number(r.bruto) || 0) - ((Number(r.bruto) || 0) * (Number(r.taxa) || 0)) / 100;

/** Valores da antecipação a partir dos recebíveis escolhidos ({ bruto, taxa }) e do valor recebido. */
function calcular(recebiveis, recebido) {
	const bruto = r2(recebiveis.reduce((s, r) => s + (Number(r.bruto) || 0), 0));
	const liquido = r2(recebiveis.reduce((s, r) => s + liquidoDe(r), 0));
	const v = r2(recebido);
	return {
		quantidade: recebiveis.length, bruto, liquido, recebido: v,
		taxas_cartao: r2(bruto - liquido), juros_antecipacao: r2(liquido - v), total_juros: r2(bruto - v),
	};
}

/** Problemas dos valores: recebido acima do bruto; com os juros desmembrados, acima do líquido (juros negativos). */
function conferirValores(calc, desmembrar) {
	const problemas = [];
	if (calc.recebido > calc.bruto) {
		problemas.push(`O valor recebido (R$ ${moeda(calc.recebido)}) não pode passar do valor bruto dos recebíveis (R$ ${moeda(calc.bruto)}).`);
	} else if (desmembrar && calc.recebido > calc.liquido) {
		problemas.push(`Com os juros desmembrados, o valor recebido (R$ ${moeda(calc.recebido)}) não pode passar do valor líquido dos recebíveis (R$ ${moeda(calc.liquido)}).`);
	}
	return problemas;
}

const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Descrição do cartão como no combo do desktop: "0001/VISA-CRÉDITO-ADM". */
function descricaoCartao(c) {
	if (!c) return '';
	const tipo = c.tipo === 'D' ? 'DÉBITO' : 'CRÉDITO';
	const fin = c.tipo === 'D' ? '' : c.financiamento === 'L' ? '-LOJA' : '-ADM';
	return `${String(c.cartao).padStart(4, '0')}/${c.nome}-${tipo}${fin}`;
}

// Prefixo que o desktop põe no histórico ao incluir; separado do texto digitado para não repetir ao alterar
const PREFIXO = /^\s*Antecipa[çc][ãa]o do cart[ãa]o:?\s.*?\scom data final:?\s*\d{2}\/\d{2}\/\d{4}\.\s*/i;

/** Histórico gravado: "Antecipação do cartão: <cartão> com data final: dd/mm/aaaa. <observação>" (como o desktop). */
function historico({ cartao, dataFinal, observacao }) {
	return `Antecipação do cartão: ${cartao} com data final: ${dataBr(dataFinal)}.${observacao ? ` ${observacao}` : ''}`;
}

/** O texto digitado pelo usuário, sem o prefixo automático (também nos registros gravados pelo desktop). */
const observacaoDe = (hist) => texto(String(hist ?? '').replace(PREFIXO, ''));

/**
 * Pagamentos gerados ao efetuar (btnEfetuarClick): com os juros desmembrados e valor de desmembramento > 0, um
 * pagamento dos juros de antecipação (VALOR_DESMEMBRAMENTO) e outro das taxas do cartão (VALOR_JUROS); senão, um só
 * com o total de tarifas/juros (TOTAL_JUROS). Pagamento de valor zero não é gerado.
 */
function pagamentos(a) {
	const lista = [];
	const desmembrado = a.desmembrar && r2(a.valor_desmembramento) > 0;
	if (desmembrado) {
		lista.push({ qual: 'desmembramento', valor: r2(a.valor_desmembramento), filial: a.desmembramento.empresa, fornecedor: a.desmembramento.fornecedor,
			tipoPagamento: a.desmembramento.tipo_pagamento, plano: a.desmembramento.plano });
	}
	const juros = desmembrado ? r2(a.valor_juros) : r2(a.total_juros);
	if (juros > 0) lista.push({ qual: 'tarifa', valor: juros, filial: a.empresa, fornecedor: a.fornecedor, tipoPagamento: a.tipo_pagamento, plano: a.plano_tarifa });
	return lista;
}

module.exports = {
	LIMITES, SITUACOES, r2, codigo, dataIso, dataBr, moeda, valorEmReais, normalizar, liquidoDe, calcular, conferirValores,
	descricaoCartao, historico, observacaoDe, pagamentos,
};
