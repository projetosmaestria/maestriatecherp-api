const regras = require('./regras');

/*
 * Motor de comissões sobre o faturamento — cálculo de uma nota (SAX desktop: _Shared/uComissaoUtils.pas,
 * TComissaoUtils.gerarComissao, a cópia "A"). Função pura: recebe a nota já carregada (dados.js) e devolve o que gravar,
 * sem tocar no banco. As correções dos defeitos do desktop estão marcadas com o número do levantamento
 * (docs/comissoes/levantamento_motor.md, seções 5 e 6.3).
 *
 * Entrada `nota` (ver dados.js carregarNota):
 *   cabecalho  codigo, filial, serie, serie_nome, numero, cliente, cli_for, depart, transacao, forma_pagamento, data_emissao,
 *              data_saida, prazo_medio, base_icms, valor_icms, total_produtos, desc_prod, total_servicos, desc_serv, total_nf,
 *              juros_cli, juros_pgto, nf_devolvida
 *   transacao  tipo, referenciar, comissao, considerar_origem, cortesia_prod/garantia_prod/repasse_prod, ..._serv
 *   cliente    { estado, pessoa, consumidor_final, atividade, regiao, subregiao }, empresa { estado }
 *   produtos   [{ item, produto, unitario, quantidade, desconto, status, tabela, preco_tabela, custo_medio, ult_custo,
 *                 grupo, subgrupo, marca, class_fiscal, tipo, fornecedores: [] }]
 *   servicos   [{ item, servico, unitario, quantidade, desconto, status, preco_tabela, custo_medio, ult_custo, grupo }]
 *   vendedores [{ codigo (vend_nf.CODIGO), vendedor, seq, comissionado, tipo, cliente_id }]
 *   parcelas   parcelas válidas da nota (sem agrupamento, lançadas a partir da emissão): [{ codigo, parcela, valor, valor_pago,
 *              parcial, data_pgto, vencimento, tipo_recebimento, cheque: { pendente, substituto_pago } }]
 *   em_aberto  parcelas sem agrupamento ainda não pagas (por faturamento, AP/AC); cheque_pendente (por faturamento, AC)
 *   origem     nota devolvida (devolução que referencia): { codigo, total_nf, parcelas, pagamentos: [{ vend, cod_rec,
 *              vencimento, liberado, base, comissao }], creditos: [{ cliente, valor }] } | null
 * Opções: { parametros, catalogo (regras.preparar), vendedor (filtro; 0 = todos), totalPeriodo(vendedor, codRec) }
 */

const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim().toUpperCase();
const r2 = (v) => Math.round(n(v) * 100) / 100;
const r7 = (v) => Math.round(n(v) * 1e7) / 1e7;

/**
 * A transação da nota gera comissão? Como `CalculaComissao` da cópia A: só a devolução que referencia (TIPO D) herda a
 * comissão — e, pela D27, vale a da transação da nota de origem. Outra transação que referencia (ex.: simples faturamento,
 * remessa de entrega futura) segue a própria marca: herdar da origem pagaria a mesma venda duas vezes (D28).
 */
function transacaoComissiona(nota) {
	const tr = nota.transacao || {};
	if (t(tr.referenciar) === 'S' && t(tr.tipo) === 'D') return t(nota.origem_comissao) === 'S';
	return t(tr.comissao) === 'S';
}

/** Valor da parcela para o rateio (TContaReceber.getValorParaComissao): o pago, na baixa parcial; senão o valor. */
const valorParaComissao = (p) => (t(p.parcial) === 'S' && n(p.valor_pago) > 0 ? n(p.valor_pago) : n(p.valor));

/** Item sem comissão pelo status (cortesia, garantia, repasse sem a marca da transação; R sempre). */
function semComissaoPeloStatus(status, tr, sufixo) {
	const s = t(status);
	if (s === 'R') return true;
	const marca = { C: `cortesia_${sufixo}`, G: `garantia_${sufixo}`, D: `repasse_${sufixo}` }[s];
	return !!marca && t(tr[marca]) !== 'S';
}

/** Rateio dos itens pelas parcelas: com duas ou mais, proporcional ao valor de cada uma; sem parcela, uma "parcela 0". */
function rateio(parcelas) {
	if (!parcelas.length) return [{ codigo: 0, tipo_recebimento: 0, parte: 1 }];
	if (parcelas.length === 1) return [{ codigo: n(parcelas[0].codigo), tipo_recebimento: n(parcelas[0].tipo_recebimento), parte: 1 }];
	const total = parcelas.reduce((s, p) => s + valorParaComissao(p), 0) || 1;
	return parcelas.map((p) => ({ codigo: n(p.codigo), tipo_recebimento: n(p.tipo_recebimento), parte: valorParaComissao(p) / total }));
}

/** Comissões por item (ComissaoAutoFat): uma linha por vendedor × item × parcela, com a regra usada. */
function calcularItens(nota, opcoes) {
	const { parametros: par, catalogo, vendedor: filtro = 0, totalPeriodo = () => 0 } = opcoes;
	const cab = nota.cabecalho;
	const tr = nota.transacao || {};
	// D29: a devolução que referencia procura a regra pela transação da venda de origem (a cópia A usava a da devolução e,
	// com regra específica por transação, o estorno sumia e o vendedor ficava com a comissão da mercadoria devolvida)
	const regraDaOrigem = t(tr.tipo) === 'D' && t(tr.referenciar) === 'S' && nota.origem && n(nota.origem.transacao) > 0;
	const comissionados = nota.vendedores.filter((v) => t(v.comissionado) !== 'N');
	const qtde = comissionados.length;
	if (!qtde) return [];
	const indicacao = qtde > 1 && comissionados.some((v) => t(v.tipo) === 'I');
	const porParcela = t(par.TIPO_PGTO_COMIS) === 'P';
	const bruto = t(par.COMISSAO_VALOR_BRUTO_ITEM) === 'S';
	const faixaAtiva = t(par.COMISSAO_POR_FAIXA_DE_VALOR) === 'S';
	const juros = n(cab.juros_cli) + n(cab.juros_pgto);
	const totalItens = n(cab.total_produtos) + n(cab.total_servicos);
	const descV = n(cab.desc_prod) + n(cab.desc_serv);
	const descP = r2(totalItens !== 0 ? (descV / totalItens) * 100 : 0);
	const icmsP = n(cab.base_icms) > 0 ? (n(cab.valor_icms) / n(cab.base_icms)) * 100 : 0;
	const cli = nota.cliente || {};
	const empUf = t((nota.empresa || {}).estado);
	const cliUf = t(cli.estado);
	const dominio = empUf === 'EX' || cliUf === 'EX' ? 'N' : empUf !== cliUf ? 'I' : 'E';
	// Devolução que referencia outra nota: os itens são rateados pelas parcelas da nota devolvida
	const devolucaoReferenciada = t(tr.tipo) === 'D' && t(tr.referenciar) === 'S';
	const parcelas = devolucaoReferenciada ? ((nota.origem && nota.origem.parcelas) || []) : nota.parcelas;
	const partes = rateio(parcelas);
	// N3: "descontar o ICMS da base" tira o ICMS proporcional ao item (produtos), não o ICMS da nota inteira (D5)
	const liquidoProdutos = nota.produtos.reduce((s, p) => s + n(p.unitario) * n(p.quantidade) - n(p.desconto), 0);
	const icmsDoItem = (tipo, liquido) => (tipo === 'P' && liquidoProdutos > 0 ? (n(cab.valor_icms) * liquido) / liquidoProdutos : 0);

	// Devolução de produtos com "considerar origem" cuja nota de origem gerou crédito por regra de comissão: produtos não calculados
	const pularProdutos = n(cab.nf_devolvida) > 0 && t(tr.considerar_origem) === 'S' && !!(nota.origem && nota.origem.creditos && nota.origem.creditos.length);

	const linhas = [];
	const grupos = [
		{ tipo: 'P', lista: pularProdutos ? [] : nota.produtos, chave: (i) => i.produto, sufixo: 'prod' },
		{ tipo: 'S', lista: nota.servicos, chave: (i) => i.servico, sufixo: 'serv' },
	];
	// Nota com vários pedidos (faturamento de saída, etapa 3): o item com `vendedores` (os do pedido de origem) comissiona
	// só esses; a divisão da venda compartilhada conta os comissionados do item. Sem a lista (ou sem nenhum deles na nota),
	// vale para todos os comissionados da nota, como sempre.
	const doItem = (it) => {
		if (!Array.isArray(it.vendedores) || !it.vendedores.length) return null;
		const lista = comissionados.filter((v) => it.vendedores.includes(n(v.vendedor)));
		return lista.length ? lista : null;
	};
	for (const vend of comissionados) { // D2: só comissionados, nos produtos e nos serviços
		if (filtro && n(vend.vendedor) !== n(filtro)) continue;
		for (const g of grupos) {
			for (const it of g.lista) {
				const doPedido = doItem(it);
				if (doPedido && !doPedido.includes(vend)) continue;
				const qtdeItem = doPedido ? doPedido.length : qtde;
				const indicacaoItem = doPedido ? qtdeItem > 1 && doPedido.some((v) => t(v.tipo) === 'I') : indicacao;
				const valorBrutoItem = n(it.unitario) * n(it.quantidade);
				const valorItem = bruto ? valorBrutoItem : valorBrutoItem - n(it.desconto);
				const liquido = valorBrutoItem - n(it.desconto);
				const rent = regras.rentabilidade({ custoMedio: it.custo_medio, quantidade: it.quantidade, unitario: it.unitario, desconto: it.desconto, juros });
				const descPUnit = valorBrutoItem === 0 ? 0 : (n(it.desconto) / valorBrutoItem) * 100;
				const unitLiquido = n(it.quantidade) ? ((valorItem * 100) / (100 + juros)) / n(it.quantidade) : 0;
				const precoVenda = (n(it.preco_tabela) * 100) / (100 + juros);
				for (const parte of partes) {
					// D3: tudo do item começa zerado (o desktop herdava regra, crédito e incidência do item anterior)
					let regra = null;
					let pct = 0;
					if (!semComissaoPeloStatus(it.status, tr, g.sufixo)) {
						const ctx = {
							prodServ: g.tipo, codigo: n(g.chave(it)), grupo: n(it.grupo), subgrupo: n(it.subgrupo), marca: n(it.marca),
							classFiscal: n(it.class_fiscal), tipoProd: n(it.tipo), fornecedores: new Set((it.fornecedores || []).map(Number)),
							cliente: n(cab.cliente), regiao: n(cli.regiao), subregiao: n(cli.subregiao), dominio,
							pessoa: String(cli.pessoa ?? '').trim().charAt(0), consumidorFinal: String(cli.consumidor_final ?? '').trim().charAt(0),
							atividade: String(cli.atividade ?? '').trim().charAt(0), centro: n(cab.depart), filial: n(cab.filial),
							transacao: regraDaOrigem ? n(nota.origem.transacao) : n(cab.transacao), filialTransacao: regraDaOrigem ? n(nota.origem.filial) : n(cab.filial), serie: n(cab.serie), formaPgto: n(cab.forma_pagamento), tipoRecebimento: parte.tipo_recebimento,
							porParcela, vendedor: n(vend.vendedor), tabela: g.tipo === 'P' ? n(it.tabela) : 0,
							rentV: rent.valor, rentP: rent.percentual, descV, descP, descVUnit: n(it.desconto), descPUnit,
							icmsV: n(cab.valor_icms), icmsP, prazo: n(cab.prazo_medio), compart: qtdeItem > 1 ? 'C' : 'G', indicacao: indicacaoItem,
						};
						regra = regras.escolher(catalogo, ctx);
						if (!regra && ctx.compart === 'C') regra = regras.escolher(catalogo, { ...ctx, compart: 'G' });
						if (regra) {
							pct = regras.percentual(catalogo, regra, {
								custoMedio: it.custo_medio, unitLiquido, precoVenda, faixaAtiva,
								totalPeriodo: faixaAtiva ? totalPeriodo(n(vend.vendedor), porParcela ? parte.codigo : 0) : 0,
							});
						}
					}
					let base = regras.valorBase(par.BASE_COMIS, {
						valor: valorItem, custoMedio: it.custo_medio, quantidade: it.quantidade, ultimoCusto: it.ult_custo, juros,
						incidencia: regra ? n(regra.INCIDENCIA) : 100,
					});
					if (regra && t(regra.DESCONTAR_ICMS_BASE_CALCULO) === 'S') base -= icmsDoItem(g.tipo, liquido);
					if (!regra || t(regra.BASE_COMPART) === 'D') base /= qtdeItem;
					base *= parte.parte;
					const valor = (base * pct) / 100;
					// N4: crédito ao cliente só quando o vendedor tem cliente vinculado; sem ele, vale como comissão (D19)
					const credito = !!regra && t(regra.GERAR_CREDITO) === 'S' && n(vend.cliente_id) > 0;
					linhas.push({
						vendedor: n(vend.vendedor), tipo: g.tipo, item: n(it.item), chave: n(g.chave(it)), conta_receber: parte.codigo,
						regra: regra ? regra.CODIGO : 0, percentual: pct, base: r7(base), comissao: credito ? 0 : r7(valor), credito: credito ? r7(valor) : 0,
					});
				}
			}
		}
	}
	return linhas;
}

/**
 * Liberação de uma comissão por parcela (LIBER_COMIS): AF ao faturar; AP ao pagar a parcela; AC ao pagar e com os cheques
 * compensados (cheque substituído por outro título já pago libera na data dele); ACC e M não liberam aqui.
 */
function liberacaoParcela(par, cab, p) {
	const lib = t(par.LIBER_COMIS);
	if (lib === 'AF') return { liberado: 'S', data_lib: cab.data_saida };
	if (!p || !(n(p.valor_pago) > 0)) return { liberado: 'N', data_lib: null };
	if (lib === 'AP') return { liberado: 'S', data_lib: p.data_pgto || null };
	if (lib === 'AC') {
		const ch = p.cheque || {};
		if (!ch.pendente) return { liberado: 'S', data_lib: p.data_pgto || null };
		if (ch.substituto_pago) return { liberado: 'S', data_lib: ch.substituto_pago };
	}
	return { liberado: 'N', data_lib: null };
}

/** Liberação da comissão por faturamento: AF; AP/AC só com todas as parcelas pagas (AC: e os cheques compensados). */
function liberacaoNota(par, nota) {
	const lib = t(par.LIBER_COMIS);
	const saida = nota.cabecalho.data_saida;
	if (lib === 'AF') return { liberado: 'S', data_lib: saida };
	if (['AP', 'AC'].includes(lib) && !n(nota.em_aberto) && !(lib === 'AC' && nota.cheque_pendente)) return { liberado: 'S', data_lib: saida };
	return { liberado: 'N', data_lib: null };
}

/**
 * Calcula a nota inteira. Devolve:
 *   itens       linhas para comis_ger (só com comissão ou crédito ≠ 0 — N6/D21)
 *   pagamentos  linhas para comis_pgto: { vendedor, cod_rec, vencimento, base, comissao, liberado, data_lib }
 *   vendNf      [{ codigo, vendedor, base_prod, base_serv, comis_prod, comis_serv, comissionado }]
 *   creditos    [{ vendedor, cliente, tipo: 'C'|'D', valor, regra }] (o anterior da nota é sempre revertido — D9/D20)
 *   vendedores  códigos dos vendedores recalculados (os que terão as linhas antigas apagadas)
 */
function calcularNota(nota, opcoes) {
	const par = opcoes.parametros;
	const filtro = n(opcoes.vendedor);
	const cab = nota.cabecalho;
	const tr = nota.transacao || {};
	const porParcela = t(par.TIPO_PGTO_COMIS) === 'P';
	// N5: comissão negativa pela transação de devolução, nos dois modos (D14)
	const sinal = t(tr.tipo) === 'D' ? -1 : 1;
	const todas = calcularItens(nota, opcoes);
	const itens = todas.filter((l) => l.comissao > 0 || l.credito > 0);

	const vendedores = nota.vendedores.filter((v) => !filtro || n(v.vendedor) === filtro);
	const pagamentos = [];
	const vendNf = [];
	const creditos = [];
	for (const vend of vendedores) {
		const codigo = n(vend.vendedor);
		const minhas = itens.filter((l) => l.vendedor === codigo);
		const comissao = minhas.filter((l) => l.comissao > 0);
		// D6: totais separados de produtos e serviços, sem zerar o que já foi somado
		const soma = (tipo, campo) => comissao.filter((l) => l.tipo === tipo).reduce((s, l) => s + l[campo], 0);
		const tot = { base_prod: soma('P', 'base'), base_serv: soma('S', 'base'), comis_prod: soma('P', 'comissao'), comis_serv: soma('S', 'comissao') };
		vendNf.push({ codigo: n(vend.codigo), vendedor: codigo, base_prod: r2(tot.base_prod), base_serv: r2(tot.base_serv),
			comis_prod: r2(tot.comis_prod), comis_serv: r2(tot.comis_serv), comissionado: String(vend.comissionado ?? '').trim() || 'S' });
		const baseTotal = tot.base_prod + tot.base_serv;
		const comisTotal = tot.comis_prod + tot.comis_serv;

		// D7/N4: a comissão dos itens sem crédito é gravada mesmo quando outro item gerou crédito
		if (comisTotal > 0) {
			const linha = (cod_rec, vencimento, base, valor, lib) => ({
				vendedor: codigo, cod_rec: n(cod_rec), vencimento, base: r2(base), comissao: r2(valor), liberado: lib.liberado, data_lib: lib.data_lib,
			});
			if (!porParcela) {
				pagamentos.push(linha(0, cab.data_saida, sinal * baseTotal, sinal * comisTotal, liberacaoNota(par, nota)));
			} else if (t(tr.referenciar) !== 'S') {
				const porParc = new Map();
				for (const l of comissao) {
					const atual = porParc.get(l.conta_receber) || { base: 0, comissao: 0 };
					porParc.set(l.conta_receber, { base: atual.base + l.base, comissao: atual.comissao + l.comissao });
				}
				const validas = nota.parcelas.filter((p) => porParc.has(n(p.codigo)));
				if (validas.length) {
					for (const p of validas) {
						const v = porParc.get(n(p.codigo));
						pagamentos.push(linha(p.codigo, p.vencimento, sinal * v.base, sinal * v.comissao, liberacaoParcela(par, cab, p)));
					}
				} else {
					// Sem parcela: uma comissão da nota, liberada (como o desktop)
					pagamentos.push(linha(0, cab.data_saida, sinal * baseTotal, sinal * comisTotal, { liberado: 'S', data_lib: cab.data_saida }));
				}
			} else {
				// Devolução que referencia outra nota: espelha as parcelas da comissão da nota devolvida (com "considerar origem")
				const origem = ((nota.origem && nota.origem.pagamentos) || []).filter((p) => n(p.vend) === codigo);
				if (origem.length && t(tr.considerar_origem) === 'S') {
					// D8: proporção pelas parcelas da origem e valores recém-calculados (o desktop usava o vend_nf do cálculo anterior)
					const baseOrigem = origem.reduce((s, p) => s + n(p.base), 0);
					let acumBase = 0;
					let acumValor = 0;
					origem.forEach((p, i) => {
						let base;
						let valor;
						if (i === origem.length - 1) {
							base = baseTotal - acumBase;
							valor = comisTotal - acumValor;
						} else {
							const parte = baseOrigem !== 0 ? n(p.base) / baseOrigem : 0;
							base = r2(baseTotal * parte);
							valor = r2(comisTotal * parte);
						}
						acumBase += base;
						acumValor += valor;
						const liberada = t(p.liberado) === 'S';
						pagamentos.push(linha(p.cod_rec, p.vencimento, -base, -valor, { liberado: liberada ? 'S' : 'N', data_lib: liberada ? cab.data_saida : null }));
					});
				} else {
					pagamentos.push(linha(0, cab.data_saida, -baseTotal, -comisTotal, { liberado: 'S', data_lib: cab.data_saida }));
				}
			}
		}

		// Crédito (ou débito, na devolução) ao cliente vinculado ao vendedor
		const cliente = n(vend.cliente_id);
		if (cliente > 0) {
			const totalCredito = r2(minhas.reduce((s, l) => s + l.credito, 0));
			let debito = 0;
			if (n(cab.nf_devolvida) > 0 && nota.origem) {
				const doCliente = (nota.origem.creditos || []).find((c) => n(c.cliente) === cliente);
				debito = doCliente ? n(doCliente.valor) : 0;
				if (debito > 0 && n(nota.origem.total_nf) > n(cab.total_nf) && n(nota.origem.total_nf) > 0) debito *= n(cab.total_nf) / n(nota.origem.total_nf);
				debito = r2(debito);
			}
			const regra = (minhas.find((l) => l.credito > 0) || {}).regra || 0;
			if (totalCredito > 0) creditos.push({ vendedor: codigo, cliente, tipo: 'C', valor: totalCredito, regra });
			else if (debito > 0) creditos.push({ vendedor: codigo, cliente, tipo: 'D', valor: debito, regra });
		}
	}
	return { itens, pagamentos, vendNf, creditos, vendedores: vendedores.map((v) => n(v.vendedor)) };
}

module.exports = { calcularNota, calcularItens, transacaoComissiona, rateio, liberacaoParcela, liberacaoNota, valorParaComissao };
