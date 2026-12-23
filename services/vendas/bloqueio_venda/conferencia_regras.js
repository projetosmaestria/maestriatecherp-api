const { comparavel, ETAPAS } = require('../excecao_bloqueio/regras');

/*
 * Conferência do bloqueio de venda ao faturar um pedido: funções puras (sem banco), usadas por conferencia.js.
 * Desktop: TPedidoUtils.validarParaFaturamento (VENDAS/objetos/uPedidoUtils.pas) com TClienteUtils.BloqueiaVenda,
 * BloqueiaVendaRedeGrupo e LiberaVenda (_Shared/uClienteUtils.pas).
 *
 * `p` = parâmetros no formato de repositorio.ler() ({ campos, momentos, bloqueio_grupo }). O faturamento do pedido é
 * a etapa "Finalizar pedido (F9)": BloqueiaVenda é chamada com Bloq = 'V', que lê FIN_PED_MSG/FIN_PED_BLOQ, e
 * LiberaVenda com Local = 'FP', que lê FIN_PEDIDO das exceções.
 *
 * O orçamento usa as mesmas regras nas etapas dele (Bloq 'O'/'I', 'O'/'F' e 'R'/'F' do desktop): `etapa` escolhe as
 * colunas da mensagem e do bloqueio (bloq_venda) e a coluna das exceções (regras_liberacao).
 */

const ETAPA_PADRAO = 'fin_pedido';
/** Coluna de regras_liberacao da etapa (ex.: fin_orcamento → FIN_ORCAMENTO). */
function colunaExcecao(etapa = ETAPA_PADRAO) {
	const e = ETAPAS.find((x) => x.chave === etapa);
	if (!e) throw new Error(`Etapa de bloqueio de venda desconhecida: ${etapa}`);
	return e.coluna;
}

const num = (v) => Number(v) || 0;
const moeda = (v) => `R$ ${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (v) => `${num(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const dias = (n) => `${n} dia${n === 1 ? '' : 's'}`;
const codigo5 = (c) => String(c).padStart(5, '0');

/** Pedido com item em permuta não é faturado (validarParaFaturamento, pu.pas 2667-2686). Devolve o motivo ou null. */
function motivoPermuta(itens) {
	const produtos = [...new Set((itens || []).filter((i) => i && (i.permuta === 'S' || i.permuta === true)).map((i) => i.produto))];
	if (!produtos.length) return null;
	return `Não é possível faturar pedido com item em permuta (produto${produtos.length > 1 ? 's' : ''} ${produtos.join(', ')}).`;
}

/**
 * Etapa do faturamento do pedido (cu.pas 640-680, Bloq = 'V'): com o cliente bloqueado, a mensagem aparece se
 * "Finalizar pedido" tem a mensagem marcada e barra a venda se tem o bloqueio marcado.
 */
function momento(p, bloqueado, etapa = ETAPA_PADRAO) {
	const m = (p && p.momentos && p.momentos[etapa]) || {};
	const exibe = !!bloqueado && m.mensagem === 'S';
	return { exibe, barra: exibe && m.bloqueio === 'S' };
}

/** A conferência do cliente pode dar algum resultado? (sem a mensagem na etapa, o desktop não mostra nem barra nada) */
const etapaLigada = (p, etapa = ETAPA_PADRAO) => !!(p && p.momentos && p.momentos[etapa] && p.momentos[etapa].mensagem === 'S');

/** Limite de dias de atraso: o do cadastro do cliente (DIAS_BLOQUEIO) vale antes do parâmetro (cu.pas 437-480). */
const limiteAtraso = (diasCliente, diasParametro) => (num(diasCliente) > 0 ? num(diasCliente) : num(diasParametro));

/** O crédito é comparado? Limite positivo, ou zerado/negativo com "Comparar também quem tem limite zerado" (cu.pas 610-636). */
const comparaCredito = (p, limite) => num(limite) > 0 || p.campos.credito_zerado === 'S';

/**
 * Limite de crédito (cu.pas 482-636): soma os comparativos marcados e compara com o LIMITE_CREDITO do cliente.
 * `v` = { aVencer, vencidos, pedidosAbertos, carteira, devolvidos }. Devolve { estourado, total, partes }.
 */
function credito(p, limite, v, totalPedido) {
	const c = p.campos;
	const partes = [];
	if (c.comparar_a_vencer === 'S') partes.push(['recebimentos a vencer', num(v.aVencer)]);
	if (c.comparar_vencidos === 'S') partes.push([c.dias_vencidos > 0 ? `recebimentos vencidos há mais de ${dias(c.dias_vencidos)}` : 'recebimentos vencidos', num(v.vencidos)]);
	if (c.comparar_pedidos_abertos === 'S') partes.push(['pedidos em aberto', num(v.pedidosAbertos)]);
	if (c.comparar_pedido_atual === 'S') partes.push(['este pedido', num(totalPedido)]);
	if (c.comparar_cheques_carteira === 'S') partes.push(['cheques em carteira', num(v.carteira)]);
	if (c.comparar_cheques_devolvidos === 'S') partes.push(['cheques devolvidos', num(v.devolvidos)]);
	const total = Math.round(partes.reduce((s, [, x]) => s + x, 0) * 100) / 100;
	const estourado = comparaCredito(p, limite) && num(limite) < total;
	return { estourado, total, partes };
}

/**
 * Conferência do cliente (TClienteUtils.BloqueiaVenda, cu.pas 229-759). `d` = dados lidos do banco:
 *   cliente: { bloqueado, ativo, diasBloqueio, limiteCredito, diasSerasa (null = sem consulta) }
 *   maiorAtraso (dias do título em aberto mais atrasado, null = nenhum), diasSemComprar (null = nunca comprou),
 *   cheques: { carteiraTotal, carteira, devolvidosQtd, devolvidos, substituidosQtd, substituidos, depositadosQtd, depositados },
 *   receber: { aVencer, vencidos }, pedidosAbertos, sucata: { saldo, debitosVencidos }
 * `pedido` = { total, descontoProdutosPct, descontoServicosPct }. Devolve { bloqueado, motivos } (todos os motivos).
 */
function avaliarCliente(p, d, pedido = {}) {
	const c = p.campos;
	const cli = d.cliente || {};
	const ch = d.cheques || {};
	const motivos = [];

	if (c.cliente_bloqueado === 'S' && cli.bloqueado === 'S') motivos.push('Cliente bloqueado manualmente no cadastro.');
	if (c.cliente_inativo === 'S' && cli.ativo === 'N') motivos.push('Cliente inativo.');
	if (c.cheques_carteira > 0 && num(ch.carteiraTotal) > c.cheques_carteira) {
		motivos.push(`Possui ${moeda(ch.carteiraTotal)} em cheques em carteira (o limite é ${moeda(c.cheques_carteira)}).`);
	}
	if (c.desconto_maximo > 0) {
		const desconto = Math.max(num(pedido.descontoProdutosPct), num(pedido.descontoServicosPct));
		if (desconto > c.desconto_maximo) motivos.push(`Desconto de ${pct(desconto)}, acima do máximo permitido de ${pct(c.desconto_maximo)}.`);
	}
	if (c.cheques_devolvidos === 'S') {
		if (num(ch.devolvidosQtd) > 0) motivos.push('Possui cheques devolvidos.');
		if (num(ch.substituidosQtd) > 0) motivos.push('Possui recebimentos em aberto referentes a cheques devolvidos.');
		if (num(ch.depositadosQtd) > 0) motivos.push('Possui cheques devolvidos com depósitos não confirmados.');
	}
	if (c.dias_sem_comprar > 0 && (d.diasSemComprar === null || d.diasSemComprar === undefined || num(d.diasSemComprar) > c.dias_sem_comprar)) {
		motivos.push(`Está há mais de ${dias(c.dias_sem_comprar)} sem comprar.`);
	}
	const limite = limiteAtraso(cli.diasBloqueio, c.dias_atraso);
	if (limite > 0 && d.maiorAtraso !== null && d.maiorAtraso !== undefined && num(d.maiorAtraso) > limite) {
		motivos.push(`Possui recebimentos atrasados há mais de ${dias(limite)}.`);
	}
	const r = d.receber || {};
	const cr = credito(p, cli.limiteCredito, {
		aVencer: r.aVencer, vencidos: r.vencidos, pedidosAbertos: d.pedidosAbertos, carteira: ch.carteira,
		devolvidos: num(ch.devolvidos) + num(ch.substituidos) + num(ch.depositados),
	}, pedido.total);
	if (cr.estourado) {
		motivos.push(`O limite de crédito (${moeda(cli.limiteCredito)}) é menor que o total comparado (${moeda(cr.total)}: ${cr.partes.map(([n, v]) => `${n} ${moeda(v)}`).join(', ')}).`);
	}
	if (c.dias_serasa > 0 && cli.diasSerasa !== null && cli.diasSerasa !== undefined && num(cli.diasSerasa) > c.dias_serasa) {
		motivos.push(`A última consulta ao SERASA tem mais de ${dias(c.dias_serasa)}.`);
	}
	const s = d.sucata || {};
	if (c.controle_sucata === 'S' && num(s.saldo) < 0 && num(s.debitosVencidos) > 0) {
		motivos.push(`Possui débito de sucata vencido (${s.debitosVencidos} lançamento${s.debitosVencidos > 1 ? 's' : ''}; saldo devedor de ${Math.abs(num(s.saldo)).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}).`);
	}
	return { bloqueado: motivos.length > 0, motivos };
}

/**
 * Rede/grupo do cliente (TClienteUtils.BloqueiaVendaRedeGrupo, cu.pas 761-990): confere os outros clientes do mesmo
 * grupo. `outros` = [{ codigo, bloqueado, ativo, diasBloqueio, chequesDevolvidos (qtd), maiorAtraso }].
 * Devolve { bloqueado, motivos, clientes }.
 */
function avaliarGrupo(p, outros) {
	const c = p.campos;
	const motivos = [];
	const clientes = [];
	for (const o of outros || []) {
		const deste = [];
		if (c.grupo_bloqueados === 'S' && o.bloqueado === 'S') deste.push('bloqueado manualmente');
		if (c.grupo_inativos === 'S' && o.ativo === 'N') deste.push('inativo');
		if (c.grupo_cheques_devolvidos === 'S' && num(o.chequesDevolvidos) > 0) deste.push('com cheques devolvidos');
		const limite = limiteAtraso(o.diasBloqueio, c.dias_atraso);
		if (c.grupo_dias_atraso === 'S' && limite > 0 && o.maiorAtraso !== null && o.maiorAtraso !== undefined && num(o.maiorAtraso) > limite) {
			deste.push(`com recebimentos atrasados há mais de ${dias(limite)}`);
		}
		if (deste.length) {
			clientes.push(Number(o.codigo));
			motivos.push(`Cliente ${codigo5(o.codigo)} do mesmo grupo: ${deste.join(', ')}.`);
		}
	}
	return { bloqueado: clientes.length > 0, motivos, clientes };
}

/** Domínio da venda para a exceção condicional (cu.pas 1090-1096): N internacional, I interestadual, E estadual. */
function dominio(estadoEmpresa, estadoCliente) {
	const e = String(estadoEmpresa || '').trim().toUpperCase();
	const c = String(estadoCliente || '').trim().toUpperCase();
	if (e === 'EX' || c === 'EX') return 'N';
	return e !== c ? 'I' : 'E';
}

const vazia = (v) => comparavel(v) === '';

/**
 * A exceção (regra de liberação) se encaixa no item? (consulta de TClienteUtils.LiberaVenda, cu.pas 1129-1205)
 * `regra` = { colunas (linha de regras_liberacao), itens: [{ tipo, codigo, aux }] }.
 * `x` = { pedido, cliente, regioes[], subregioes[], dominio, pessoa, consumidorFinal, atividade, centroCusto, filial,
 *         transacao, serie, formaPagamento, vendedor, tabela, tipo: 'P'|'S', codigo, grupo, subgrupo, marca,
 *         classFiscal, tipoProduto, fornecedores[], hoje: 'AAAA-MM-DD', valor }.
 */
function encaixa(regra, x) {
	const r = regra.colunas;
	const tem = (tipo, codigo, aux) => regra.itens.some((i) => i.tipo === tipo && Number(i.codigo) === Number(codigo) && (aux === undefined || Number(i.aux || 0) === Number(aux)));
	const algum = (tipo, lista) => (lista || []).some((c) => tem(tipo, c));
	const em = (v, valor) => v === '*' || v === valor;
	const zeroOu = (v, valor) => num(v) === 0 || num(v) === num(valor);

	if (r.ATIVO !== 'S' || r[colunaExcecao(x.etapa)] !== 'S') return false;
	// Clientes, regiões e subregiões
	if (r.APLIC_REG === 'C') {
		if (!(em(r.DOMINIO, x.dominio) && em(r.PESSOA, x.pessoa) && em(r.CONSUM_FINAL, x.consumidorFinal) && em(r.ATIV_EMPR, x.atividade))) return false;
	} else if (r.APLIC_REG === 'E') {
		const ok = r.SUBAPLIC_REG === 'R' ? algum('R', x.regioes) : r.SUBAPLIC_REG === 'S' ? algum('R', x.subregioes) : r.SUBAPLIC_REG === 'C' && tem('R', x.cliente);
		if (!ok) return false;
	}
	if (r.APLIC_CENTR === 'E' && !tem('E', x.centroCusto)) return false;
	if (r.APLIC_TRANS === 'E' && !tem('T', x.transacao, x.filial)) return false;
	if (r.APLIC_PED === 'E' && !tem('O', x.pedido)) return false;
	if (r.APLIC_SERIES === 'E' && !tem('I', x.serie)) return false;
	if (r.APLIC_PGTO === 'E' && !tem('F', x.formaPagamento)) return false;
	if (r.APLIC_VEND === 'E' && !tem('V', x.vendedor)) return false;
	if (r.APLIC_TAB === 'E' && !tem('B', x.tabela)) return false;
	if (x.tipo === 'P') {
		// Produto: a dimensão de serviços precisa ser geral (no desktop o código do produto era comparado com a lista de serviços)
		if (r.APLIC_SERV === 'E') return false;
		if (r.APLIC_PROD === 'C') {
			const tipos = String(r.TIPO_PROD || '');
			if (!(zeroOu(r.GRUPO, x.grupo) && zeroOu(r.SUBGRUPO, x.subgrupo) && zeroOu(r.MARCA, x.marca) && zeroOu(r.CLASS_FISCAL, x.classFiscal)
				&& (num(r.FORNECEDOR) === 0 || (x.fornecedores || []).map(Number).includes(num(r.FORNECEDOR)))
				&& tipos[num(x.tipoProduto)] === 'S')) return false;
		} else if (r.APLIC_PROD === 'E') {
			const s = r.SUBAPLIC_PROD;
			const ok = s === 'P' ? tem('P', x.codigo) : s === 'C' ? tem('P', x.classFiscal) : s === 'M' ? tem('P', x.marca)
				: s === 'S' ? tem('P', x.subgrupo, x.grupo) : s === 'G' && tem('P', x.grupo);
			if (!ok) return false;
		}
	} else {
		// Serviço: a dimensão de produtos precisa ser geral (no desktop o código do serviço era comparado com a de produtos)
		if (r.APLIC_PROD !== 'G') return false;
		if (r.APLIC_SERV === 'E') {
			const ok = r.SUBAPLIC_SERV === 'G' ? tem('S', x.grupo) : r.SUBAPLIC_SERV === 'S' && tem('S', x.codigo);
			if (!ok) return false;
		}
	}
	// Validade (data zerada = sem limite) e faixa de valores (só com valor; zero = sem limite)
	if (x.hoje) {
		if (!vazia(r.DATA_INICIAL) && comparavel(r.DATA_INICIAL) > x.hoje) return false;
		if (!vazia(r.DATA_FINAL) && comparavel(r.DATA_FINAL) < x.hoje) return false;
	}
	if (num(x.valor) !== 0) {
		if (num(r.VALOR_INICIAL) !== 0 && num(r.VALOR_INICIAL) > num(x.valor)) return false;
		if (num(r.VALOR_FINAL) !== 0 && num(r.VALOR_FINAL) < num(x.valor)) return false;
	}
	return true;
}

/** Primeira exceção (menor código, como a consulta do desktop) que se encaixa no item; 0 se nenhuma. */
function excecaoDoItem(regras, x) {
	const r = (regras || []).find((g) => encaixa(g, x));
	return r ? Number(r.colunas.CODIGO) : 0;
}

/**
 * Exceções para o pedido (pu.pas 2689-2875): cada produto e cada serviço, com cada vendedor do pedido, precisa de uma
 * exceção que libere. `base` = contexto do cliente/pedido; `produtos`/`servicos` = [{ codigo, ... dados do cadastro }].
 * Devolve { liberado, excecao (código da primeira que liberou ou null), produtos: [códigos sem exceção], servicos }.
 */
function liberarPorExcecao(regras, base, { produtos = [], servicos = [], vendedores = [] }) {
	const vends = vendedores.length ? vendedores : [0];
	const semProd = new Set();
	const semServ = new Set();
	let excecao = null;
	for (const vendedor of vends) {
		for (const p of produtos) {
			const c = excecaoDoItem(regras, { ...base, ...p, vendedor, tipo: 'P' });
			if (!c) semProd.add(p.codigo); else if (excecao === null) excecao = c;
		}
		for (const s of servicos) {
			const c = excecaoDoItem(regras, { ...base, ...s, vendedor, tipo: 'S', tabela: 0 });
			if (!c) semServ.add(s.codigo); else if (excecao === null) excecao = c;
		}
	}
	const liberado = !semProd.size && !semServ.size && (produtos.length + servicos.length) > 0;
	return { liberado, excecao: liberado ? excecao : null, produtos: [...semProd], servicos: [...semServ] };
}

module.exports = {
	moeda, colunaExcecao, motivoPermuta, momento, etapaLigada, limiteAtraso, comparaCredito, credito, avaliarCliente, avaliarGrupo, dominio, encaixa,
	excecaoDoItem, liberarPorExcecao,
};
