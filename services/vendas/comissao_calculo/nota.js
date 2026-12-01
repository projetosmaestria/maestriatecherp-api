const { moeda, delphi2, mysql, roundDec, paraPar } = require('./arredondamento');
const { regraDoItem } = require('./regra');

/*
 * Comissão dos itens de uma nota (faturamento), como o SAX desktop calcula. Duas rotinas do desktop gravam comis_ger:
 *   origem 'gerador'      Gerador de comissões s/faturamento (344): TComissaoUtils.gerarComissao, ComissaoAutoFat
 *                         (_Shared/uComissaoUtils.pas 358-835 e 970-2232). É o que o "Recalcular pela regra" segue.
 *   origem 'faturamento'  Gravação da nota: FuncoesVendas.GeraComissaoNF (VENDAS/FuncoesVendas.pas 15901-17570), com
 *                         pequenas diferenças (arredondamentos, situação do item, devolução proporcional à nota de origem).
 * Função pura: recebe os dados já lidos (ver dados.js) e devolve uma linha por vendedor × item × título a receber.
 *
 * `dados`: { parametros, nota, empresa_estado, cliente, produtos, servicos, vendedores, titulos, regras,
 *            base_periodo?, devolvida? { itens: [{ VEND, CHAVE, BASE, COMISSAO }], tem_credito } }
 * `opcoes`: { origem = 'gerador', vendedor = 0 (só este vendedor), incidencia_inicial = 0, forcar = false (calcula mesmo
 *            com a nota fora do cálculo, ex.: transação que hoje não gera comissão; usado só na comparação com o desktop) }
 */

const S = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();
const N = (v) => Number(v) || 0;

/** FuncaoRentabProdutoNew (uComisVende.pas 930): margem do item sem os juros, em valor e em % da venda. */
function rentabilidadeItem(custoMedio, qtde, unit, desc, jurosCli, jurosPgto) {
	const [cm, q, u, d, jc, jp] = [custoMedio, qtde, unit, desc, jurosCli, jurosPgto].map(moeda);
	const custoTotal = cm * q;
	const prodTotal = moeda(u * q - d);
	const margem = moeda((prodTotal * 100) / (100 + jc + jp) - custoTotal);
	return { valor: margem, perc: prodTotal > 0 ? moeda((margem / prodTotal) * 100) : 0 };
}

/** ValorBaseCalculo (uComisVende.pas 973): base do item conforme BASE_COMIS, vezes a incidência da regra. */
function valorBaseCalculo(baseComis, totLiq, custoMedio, qtde, ultCusto, jurosCli, jurosPgto, incidencia) {
	const [tl, cm, q, uc, jc, jp, inc] = [totLiq, custoMedio, qtde, ultCusto, jurosCli, jurosPgto, incidencia].map(moeda);
	const semJuros = (tl * 100) / (100 + jc + jp);
	const formulas = {
		C: () => cm * q, U: () => uc * q, V: () => tl, VJ: () => semJuros,
		RC: () => tl - cm * q, RCJ: () => semJuros - cm * q, RU: () => tl - uc * q, RUJ: () => semJuros - uc * q,
	};
	const f = formulas[S(baseComis)];
	const r = f ? moeda(f()) : 0;
	return moeda((r * inc) / 100);
}

/** CalculaComissao (uComissaoUtils.pas 340): a transação gera comissão, ou é devolução que referencia outra nota. */
function transacaoCalcula(nota) {
	if (S(nota.COMISSAO) !== 'N') return true;
	return S(nota.REFERENCIAR) === 'S' && S(nota.TIPO) === 'D';
}

/** A nota entra no cálculo? (o SELECT das notas no gerador e no faturamento). */
function notaElegivel(nota) {
	if (S(nota.CANCELADA) === 'S') return { ok: false, motivo: 'cancelada' };
	if (S(nota.SITUACAO_NFE) === 'D') return { ok: false, motivo: 'denegada' };
	const ref = S(nota.REFERENCIAR) === 'S';
	if (!ref && S(nota.COMISSAO) !== 'S') return { ok: false, motivo: 'transacao_sem_comissao' };
	if (ref && S(nota.COMISSAO_DEVOLVIDA) !== 'S') return { ok: false, motivo: 'transacao_sem_comissao' };
	return { ok: true };
}

/** Valor da parcela para a comissão (TContaReceber.getValorParaComissao): o pago, se a baixa foi parcial. */
const valorParaComissao = (t) => (S(t.PARCIAL) === 'S' && N(t.VALOR_PAGO) > 0 ? N(t.VALOR_PAGO) : N(t.VALOR));

/** Itens com a situação que a transação não comissiona (gerador) ou cortesia/garantia/repasse (faturamento). */
function situacaoBloqueada(origem, tipo, status, nota) {
	const st = S(status);
	if (origem === 'faturamento') return tipo === 'P' ? ['C', 'D', 'G'].includes(st) : false;
	const suf = tipo === 'P' ? 'PROD' : 'SERV';
	return (st === 'C' && S(nota[`COMIS_CORTESIA_${suf}`]) === 'N') || (st === 'G' && S(nota[`COMIS_GARANTIA_${suf}`]) === 'N')
		|| (st === 'D' && S(nota[`COMIS_REPASSE_${suf}`]) === 'N') || st === 'R';
}

function calcularNota(dados, opcoes = {}) {
	const origem = opcoes.origem === 'faturamento' ? 'faturamento' : 'gerador';
	const filtro = N(opcoes.vendedor);
	const p = dados.parametros || {};
	const nota = dados.nota || {};
	const avisos = [];
	const eleg = notaElegivel(nota);
	if (!eleg.ok && !opcoes.forcar) return { origem, elegivel: false, motivo: eleg.motivo, linhas: [], gravadas: [], avisos };

	// Vendedores (vend_nf agrupado por vendedor, na ordem do SEQ); comissionado = cadastro atual do colaborador
	const vistos = new Set();
	const vendedores = [...(dados.vendedores || [])].sort((a, b) => N(a.SEQ) - N(b.SEQ)).filter((v) => {
		if (vistos.has(N(v.VENDEDOR))) return false;
		vistos.add(N(v.VENDEDOR));
		return true;
	});
	const comissionados = vendedores.filter((v) => S(v.COMISSIONADO_ATUAL) !== 'N');
	const qtdeComis = comissionados.length;
	if (qtdeComis <= 0) return { origem, elegivel: true, motivo: 'sem_vendedor_comissionado', linhas: [], gravadas: [], avisos };
	const indicacao = qtdeComis > 1 && comissionados.some((v) => S(v.TIPO) === 'I');

	const jc = N(nota.JUROS_CLI);
	const jp = N(nota.JUROS_PGTO);
	const valorDesc = moeda(N(nota.DESC_PROD) + N(nota.DESC_SERV));
	const totalPS = N(nota.TOTAL_PRODUTOS) + N(nota.TOTAL_SERVICOS);
	const percDesc = paraPar(totalPS !== 0 ? moeda((valorDesc / totalPS) * 100) : 0, 2);
	const percIcms = N(nota.BASE_ICMS) > 0 ? moeda((N(nota.VALOR_ICMS) / N(nota.BASE_ICMS)) * 100) : 0;

	// Títulos a receber (os da nota devolvida, na devolução que referencia outra nota); sem títulos, um "vazio"
	const titulos = (dados.titulos && dados.titulos.length) ? dados.titulos : [{ CODIGO: 0, TIPO_RECEBIMENTO: 0, VALOR: 0, VALOR_PAGO: 0, PARCIAL: 'N' }];
	let totalTitulos = titulos.reduce((s, t) => s + valorParaComissao(t), 0);
	if (totalTitulos === 0) totalTitulos = 1;
	const variasParcelas = titulos.length > 1;
	const calcula = transacaoCalcula(nota);
	// Faixa de valores: só o gerador passa o total do período (a gravação da nota passa zero)
	const basePeriodo = origem === 'gerador' ? (dados.base_periodo || {}) : {};

	// Estado que o desktop mantém entre os itens (variáveis da rotina): sem regra, a incidência fica a da regra anterior
	const estado = { percentual: 0, regra: 0, base_compart: '', incidencia: N(opcoes.incidencia_inicial), gerar_credito: false, descontar_icms: false, empate: false, faixa: false, compart: '' };
	const linhas = [];

	const contexto = (vend, item, tipo, titulo, rent, vbl, pduUnit) => {
		const cad = item.cadastro || {};
		const q = N(item.QUANTIDADE);
		const tipoReceb = N(titulo.TIPO_RECEBIMENTO);
		const tituloLocal = tipoReceb > 0 ? N(titulo.CODIGO) : 0;
		const chaveFaixa = tipo === 'P' && S(p.TIPO_PGTO_COMIS) === 'F' ? 0 : tituloLocal;
		return {
			cliente: { ...(dados.cliente || {}), codigo: N(nota.CODIGO_CLI_FOR) }, empresa_estado: dados.empresa_estado,
			centro: N(nota.DEPART), empresa: N(nota.FILIAL), transacao: N(nota.TRANSACAO), serie: N(nota.COD_SERIE),
			forma_pagamento: N(nota.FORMA_PAGAMENTO), tipo_recebimento: tipoReceb, vendedor: N(vend.VENDEDOR),
			tabela: tipo === 'P' ? N(item.COD_TABELA) : 0, prod_serv: tipo, codigo: N(tipo === 'P' ? item.PRODUTO : item.SERVICO),
			cadastro: { grupo: N(cad.grupo), subgrupo: N(cad.subgrupo), marca: N(cad.marca), class_fiscal: N(cad.class_fiscal), tipo: N(cad.tipo), fornecedores: cad.fornecedores || [] },
			rent_v: rent.valor, rent_p: rent.perc, desc_v: valorDesc, desc_p: percDesc, desc_v_unit: moeda(N(item.DESCONTO)), desc_p_unit: pduUnit,
			icms_v: N(nota.VALOR_ICMS), icms_p: percIcms, prazo: moeda(N(nota.PRAZO_MEDIO)),
			custo_medio: moeda(N(item.CUSTO_MEDIO)), unit_liq: ((vbl * 100) / (100 + jc + jp)) / q, preco_venda: (N(item.PRECO_TABELA) * 100) / (100 + jc + jp),
			compart: qtdeComis > 1 ? 'C' : 'G', indicacao, tipo_pgto_comis: p.TIPO_PGTO_COMIS, faixa_parametro: p.COMISSAO_POR_FAIXA_DE_VALOR,
			base_periodo: N(basePeriodo[chaveFaixa]),
		};
	};

	const registrar = (vend, tipo, item, titulo, base, bloqueado) => {
		const valor = base * (estado.percentual / 100);
		linhas.push({
			vendedor: N(vend.VENDEDOR), seq: N(vend.SEQ), comissionado: S(vend.COMISSIONADO_ATUAL), tipo, item: N(item.ITEM),
			chave: N(tipo === 'P' ? item.PRODUTO : item.SERVICO), titulo: N(titulo.CODIGO),
			regra: bloqueado ? 0 : estado.regra, percentual: estado.percentual, base_exata: base, comissao_exata: valor,
			credito: estado.gerar_credito && !bloqueado, compart: estado.compart, base_compart: estado.base_compart,
			incidencia: estado.incidencia, empate: !bloqueado && estado.empate, faixa: !bloqueado && estado.faixa,
			bloqueio: bloqueado ? `situacao_${S(item.STATUS)}` : null, descontar_icms: estado.descontar_icms,
		});
	};

	const aplicarRegra = (ctx) => {
		const r = regraDoItem(dados.regras, ctx, estado.incidencia);
		Object.assign(estado, { percentual: r.percentual, regra: r.codigo, base_compart: r.base_compart, incidencia: r.incidencia, gerar_credito: r.gerar_credito, descontar_icms: r.descontar_icms, empate: r.empate, faixa: r.faixa, compart: r.compart });
	};

	// ---- Produtos
	const produtos = dados.produtos || [];
	const devolucaoOrigem = N(nota.NF_DEVOLVIDA) > 0 && S(nota.CONSIDERAR_ORIGEM) === 'S';
	let modoProdutos = 'regra';
	if (N(nota.NF_DEVOLVIDA) > 0) {
		if (devolucaoOrigem) modoProdutos = (dados.devolvida && dados.devolvida.tem_credito) ? 'nenhum' : (origem === 'faturamento' ? 'proporcional' : 'regra');
		else if (S(nota.CONSIDERAR_ORIGEM) !== 'N') modoProdutos = 'nenhum';
	}
	if (produtos.length && modoProdutos === 'regra') {
		for (const vend of vendedores) {
			if (filtro > 0 && N(vend.VENDEDOR) !== filtro) continue;
			for (const it of produtos) {
				const u = N(it.UNITARIO);
				const q = N(it.QUANTIDADE);
				const d = N(it.DESCONTO);
				const rent = rentabilidadeItem(it.CUSTO_MEDIO, q, u, d, jc, jp);
				const bruto = origem === 'faturamento' ? roundDec(u * q, 2) : u * q;
				const vbl = moeda(S(p.COMISSAO_VALOR_BRUTO_ITEM) === 'N' ? bruto - d : bruto);
				const pdu = origem === 'faturamento' ? (u > 0 ? moeda((d / (u * q)) * 100) : 0) : (u * q === 0 ? 0 : moeda((d / (u * q)) * 100));
				for (const t of titulos) {
					const bloqueado = situacaoBloqueada(origem, 'P', it.STATUS, nota);
					if (bloqueado) estado.percentual = 0;
					else aplicarRegra(contexto(vend, it, 'P', t, rent, vbl, pdu));
					let base = valorBaseCalculo(p.BASE_COMIS, vbl, it.CUSTO_MEDIO, q, it.ULT_CUSTO, jc, jp, estado.incidencia);
					if (estado.descontar_icms) base -= N(nota.VALOR_ICMS);
					if (!calcula) base = 0;
					if (estado.base_compart === 'D') base /= qtdeComis;
					if (variasParcelas) base *= valorParaComissao(t) / totalTitulos;
					registrar(vend, 'P', it, t, base, bloqueado);
				}
			}
		}
	} else if (produtos.length && modoProdutos === 'proporcional') {
		// ComissaoAutoDevol (FuncoesVendas.pas 16386): devolve a comissão da nota de origem na proporção da base devolvida
		for (const vend of comissionados) {
			if (filtro > 0 && N(vend.VENDEDOR) !== filtro) continue;
			for (const it of produtos) {
				const orig = ((dados.devolvida && dados.devolvida.itens) || []).filter((g) => N(g.VEND) === N(vend.VENDEDOR) && N(g.CHAVE) === N(it.PRODUTO) && S(g.TIPO || 'P') === 'P');
				const ob = orig.reduce((s, g) => s + N(g.BASE), 0);
				const oc = orig.reduce((s, g) => s + N(g.COMISSAO), 0);
				const totLiq = moeda(N(it.UNITARIO) * N(it.QUANTIDADE) - N(it.DESCONTO));
				let nb = valorBaseCalculo(p.BASE_COMIS, totLiq, it.CUSTO_MEDIO, it.QUANTIDADE, it.ULT_CUSTO, jc, jp, estado.incidencia);
				if (S(p.BASE_COMPART) === 'D') nb /= qtdeComis;
				let valor = (nb > ob || ob === 0) ? oc : oc * (moeda((nb * 100) / ob) / 100);
				nb = roundDec(nb, 2);
				valor = roundDec(valor, 2);
				if (!calcula) { nb = 0; valor = 0; }
				linhas.push({
					vendedor: N(vend.VENDEDOR), seq: N(vend.SEQ), comissionado: S(vend.COMISSIONADO_ATUAL), tipo: 'P', item: N(it.ITEM), chave: N(it.PRODUTO), titulo: 0,
					regra: 0, percentual: nb ? moeda((valor * 100) / nb) : 0, base_exata: nb, comissao_exata: valor, credito: false, compart: '', base_compart: S(p.BASE_COMPART),
					incidencia: estado.incidencia, empate: false, faixa: false, bloqueio: null, proporcional_origem: true, descontar_icms: false,
				});
			}
		}
	}

	// ---- Serviços
	for (const vend of vendedores) {
		if (filtro > 0 && N(vend.VENDEDOR) !== filtro) continue;
		if (S(vend.COMISSIONADO_ATUAL) === 'N') continue;
		for (const it of dados.servicos || []) {
			const u = N(it.UNITARIO);
			const q = N(it.QUANTIDADE);
			const d = N(it.DESCONTO);
			const rent = rentabilidadeItem(it.CUSTO_MEDIO, q, u, d, jc, jp);
			const bruto = origem === 'faturamento' ? roundDec(u * q, 2) : u * q;
			const vbl = moeda(S(p.COMISSAO_VALOR_BRUTO_ITEM) === 'N' ? bruto - d : bruto);
			const pdu = origem === 'faturamento' ? (u > 0 ? moeda((d / (u * q)) * 100) : 0) : (u * q !== 0 ? moeda((d / (u * q)) * 100) : 0);
			for (const t of titulos) {
				const bloqueado = situacaoBloqueada(origem, 'S', it.STATUS, nota);
				if (bloqueado) { estado.percentual = 0; estado.base_compart = 'D'; } else aplicarRegra(contexto(vend, it, 'S', t, rent, vbl, pdu));
				let base = valorBaseCalculo(p.BASE_COMIS, vbl, it.CUSTO_MEDIO, q, it.ULT_CUSTO, jc, jp, estado.incidencia);
				if (estado.descontar_icms) base -= N(nota.VALOR_ICMS);
				if (estado.base_compart === 'D') base /= qtdeComis;
				if (!calcula) base = 0;
				if (origem === 'faturamento' ? N(t.VALOR) > 0 : variasParcelas) base *= valorParaComissao(t) / totalTitulos;
				registrar(vend, 'S', it, t, base, bloqueado);
			}
		}
	}

	// ---- O que fica gravado em comis_ger (arredondamentos das tabelas e quem é gravado)
	const gravadas = [];
	for (const l of linhas) {
		const grava = origem === 'faturamento' ? l.comissionado === 'S' : l.comissionado !== 'N';
		if (!grava) continue;
		let baseNf;
		let comNf;
		if (l.proporcional_origem) { baseNf = delphi2(l.base_exata); comNf = delphi2(l.comissao_exata); } else if (origem === 'faturamento' && l.tipo === 'S') {
			baseNf = delphi2(l.base_exata);
			comNf = delphi2(l.comissao_exata);
		} else {
			baseNf = mysql(l.base_exata, 7);
			comNf = mysql(l.comissao_exata, 7);
		}
		let base = mysql(baseNf, 2);
		if (origem === 'faturamento') base = delphi2(base);
		const comissao = l.credito ? 0 : comNf;
		if (l.credito && origem === 'faturamento' && !(vendedores.find((v) => N(v.VENDEDOR) === l.vendedor) || {}).CLIENTE_ID) continue;
		gravadas.push({ ...l, base, comissao, valor_credito: l.credito ? comNf : 0 });
	}
	if (gravadas.some((g) => g.credito)) avisos.push('credito_cliente');
	if (linhas.some((g) => g.faixa)) avisos.push('faixa_de_valor');
	if (linhas.some((g) => g.empate)) avisos.push('empate_de_regras');
	return { origem, elegivel: true, motivo: null, linhas, gravadas, avisos, qtde_comissionados: qtdeComis, indicacao };
}

module.exports = { calcularNota, valorBaseCalculo, rentabilidadeItem, transacaoCalcula, notaElegivel, valorParaComissao, situacaoBloqueada };
