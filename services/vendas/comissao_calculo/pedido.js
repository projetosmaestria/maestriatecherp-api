const { moeda, delphi2 } = require('./arredondamento');
const { regraDoItem } = require('./regra');
const { valorBaseCalculo, rentabilidadeItem } = require('./nota');

/*
 * Comissão dos itens de um orçamento/pedido (comis_gerorca), como o Gerador de comissões s/Pedido do SAX desktop
 * (VENDAS/GeradorComisOrca.pas, ComissaoAutoFat 442-790 e a gravação 946-1047). Função pura.
 *
 * Diferenças para a nota: a regra recebe transação, série e ICMS zerados; a tabela é a do item (pro_orca.TABELA); o
 * desconto do ICMS na base usa o ICMS do item (pro_orca.VALOR_ICMS, só produtos); itens com APROVADO C/D/G/R/T não têm
 * comissão; por parcela (TIPO_PGTO_COMIS = P) a base é dividida pelas parcelas do orçamento (par_orca), e o pedido
 * sem parcelas não gera itens; os valores são gravados com Round(…*100)/100 do Delphi.
 *
 * `dados`: { parametros, orcamento, empresa_estado, cliente, produtos, servicos, vendedores, parcelas, regras }
 * `opcoes`: { vendedor = 0, incidencia_inicial = 0 }
 */

const S = (v) => String(v === null || v === undefined ? '' : v).trim().toUpperCase();
const N = (v) => Number(v) || 0;
const SEM_COMISSAO = ['C', 'D', 'G', 'R', 'T'];

function calcularPedido(dados, opcoes = {}) {
	const filtro = N(opcoes.vendedor);
	const p = dados.parametros || {};
	const orc = dados.orcamento || {};
	const vistos = new Set();
	const vendedores = [...(dados.vendedores || [])].sort((a, b) => N(a.SEQ) - N(b.SEQ)).filter((v) => {
		if (vistos.has(N(v.VENDEDOR))) return false;
		vistos.add(N(v.VENDEDOR));
		return true;
	});
	const comissionados = vendedores.filter((v) => S(v.COMISSIONADO_ATUAL) !== 'N');
	const qtdeComis = comissionados.length;
	if (qtdeComis <= 0) return { elegivel: true, motivo: 'sem_vendedor_comissionado', linhas: [], gravadas: [], avisos: [] };
	const indicacao = qtdeComis > 1 && comissionados.some((v) => S(v.TIPO) === 'I');
	const jc = N(orc.JUROS_CLI);
	const jp = N(orc.JUROS_PGTO);
	const valorDesc = moeda(N(orc.DESC_PROD) + N(orc.DESC_SERV));
	const totalPS = N(orc.TOTAL_PRODUTOS) + N(orc.TOTAL_SERVICOS);
	const percDesc = totalPS !== 0 ? moeda((valorDesc / totalPS) * 100) : 0;

	const porParcela = S(p.TIPO_PGTO_COMIS) === 'P';
	const parcelas = porParcela ? (dados.parcelas || []) : [null];
	const totalParcelas = porParcela ? parcelas.reduce((s, x) => s + N(x.VALOR), 0) : 1;

	const estado = { percentual: 0, regra: 0, base_compart: '', incidencia: N(opcoes.incidencia_inicial), gerar_credito: false, descontar_icms: false, empate: false, compart: '' };
	const linhas = [];
	for (const tipo of ['P', 'S']) {
		const itens = tipo === 'P' ? (dados.produtos || []) : (dados.servicos || []);
		for (const vend of vendedores) {
			if (filtro > 0 && N(vend.VENDEDOR) !== filtro) continue;
			if (S(vend.COMISSIONADO_ATUAL) === 'N') continue;
			for (const it of itens) {
				const u = N(it.UNITARIO);
				const q = N(it.QUANTIDADE);
				const d = N(it.DESCONTO);
				const pdu = u * q !== 0 ? moeda((d / (u * q)) * 100) : 0;
				const vbl = moeda(S(p.COMISSAO_VALOR_BRUTO_ITEM) === 'N' ? u * q - d : u * q);
				const rent = rentabilidadeItem(it.CUSTO_MEDIO, q, u, d, jc, jp);
				for (const parc of parcelas) {
					const bloqueado = SEM_COMISSAO.includes(S(it.APROVADO).slice(0, 1));
					if (bloqueado) Object.assign(estado, { percentual: 0, regra: 0, base_compart: 'D', descontar_icms: false });
					else {
						const cad = it.cadastro || {};
						const r = regraDoItem(dados.regras, {
							cliente: { ...(dados.cliente || {}), codigo: N(orc.CLIENTE) }, empresa_estado: dados.empresa_estado,
							centro: N(orc.DEPART), empresa: N(orc.FILIAL), transacao: 0, serie: 0, forma_pagamento: N(orc.FORMA_PAGAMENTO),
							tipo_recebimento: tipo === 'P' && parc ? N(parc.TIPO_RECEB) : 0, vendedor: N(vend.VENDEDOR), tabela: tipo === 'P' ? N(it.TABELA) : 0,
							prod_serv: tipo, codigo: N(tipo === 'P' ? it.PRODUTO : it.SERVICO),
							cadastro: { grupo: N(cad.grupo), subgrupo: N(cad.subgrupo), marca: N(cad.marca), class_fiscal: N(cad.class_fiscal), tipo: N(cad.tipo), fornecedores: cad.fornecedores || [] },
							rent_v: rent.valor, rent_p: rent.perc, desc_v: valorDesc, desc_p: percDesc, desc_v_unit: moeda(d), desc_p_unit: pdu,
							icms_v: 0, icms_p: 0, prazo: moeda(N(orc.PRAZO_MEDIO)), custo_medio: moeda(N(it.CUSTO_MEDIO)),
							unit_liq: ((vbl * 100) / (100 + jc + jp)) / q, preco_venda: (N(it.PRECO_TABELA) * 100) / (100 + jc + jp),
							compart: qtdeComis > 1 ? 'C' : 'G', indicacao, tipo_pgto_comis: p.TIPO_PGTO_COMIS, faixa_parametro: 'N', base_periodo: 0,
						}, estado.incidencia);
						Object.assign(estado, { percentual: r.percentual, regra: r.codigo, base_compart: r.base_compart, incidencia: r.incidencia, gerar_credito: r.gerar_credito, descontar_icms: r.descontar_icms, empate: r.empate, compart: r.compart });
					}
					let base = valorBaseCalculo(p.BASE_COMIS, vbl, it.CUSTO_MEDIO, q, it.ULT_CUSTO, jc, jp, estado.incidencia);
					if (tipo === 'P' && estado.descontar_icms) base -= N(it.VALOR_ICMS);
					if (estado.base_compart === 'D') base /= qtdeComis;
					if (parc) base *= N(parc.VALOR) / totalParcelas;
					const valor = base * (estado.percentual / 100);
					if (estado.gerar_credito) continue; // o gerador s/pedido não grava o item que daria crédito (nem o bloqueado depois dele)
					linhas.push({
						vendedor: N(vend.VENDEDOR), seq: N(vend.SEQ), tipo, item: N(it.SEQUENCIA), chave: N(tipo === 'P' ? it.PRODUTO : it.SERVICO), parcela: parc ? N(parc.CODIGO) : 0,
						regra: bloqueado ? 0 : estado.regra, percentual: estado.percentual, base_exata: base, comissao_exata: valor,
						base: delphi2(base), comissao: delphi2(valor), compart: estado.compart, base_compart: estado.base_compart, incidencia: estado.incidencia,
						empate: !bloqueado && estado.empate, bloqueio: bloqueado ? `aprovado_${S(it.APROVADO)}` : null, descontar_icms: estado.descontar_icms,
					});
				}
			}
		}
	}
	const avisos = [];
	if (linhas.some((l) => l.empate)) avisos.push('empate_de_regras');
	if (porParcela && !(dados.parcelas || []).length) avisos.push('pedido_sem_parcelas');
	return { elegivel: true, motivo: null, linhas, gravadas: linhas, avisos, qtde_comissionados: qtdeComis, indicacao };
}

module.exports = { calcularPedido };
