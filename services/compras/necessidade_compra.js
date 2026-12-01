/*
 * Compras > Necessidade de compra (SAX Web): a conta, sem acesso ao banco. Usada por
 * controllers/compra/necessidade_compra.js e testada em test/compra/necessidade_compra.test.js.
 *
 * Uma conta só, sempre a mesma (docs/necessidade_compra/01_levantamento.md, seção 4.1 e respostas da seção 6):
 *
 *   Consumo mensal       = saídas dos últimos N meses COMPLETOS ÷ N (padrão 3)
 *                          saídas = faturamento (saídas − devoluções) + produção + requisições (Q) [+ acertos de saída]
 *   Consumo diário       = consumo mensal ÷ 30
 *   Prazo do fornecedor  = mediana dos dias entre o pedido de compra e a entrada da nota (últimos 12 meses, fornecedor da
 *                          linha); sem histórico, o PRAZO_PREVISAO_ENTREGA_DIAS do cadastro; sem os dois, 0
 *   Cobertura (dias)     = prazo + dias para cobrir (padrão 30)
 *   Estoque alvo         = máximo(estoque mínimo, consumo diário × cobertura) × (1 + segurança %);
 *                          com estoque máximo, o alvo não passa dele
 *   Disponível projetado = estoque real pela FORMULA_ESTOQUE_REAL (+ "a receber de compras" quando a fórmula não o tem
 *                          e a empresa conta os pedidos a receber, parâmetro CONSID_COMPRAS)
 *   Falta                = máximo(0, alvo − disponível)
 *   Comprar (sugestão)   = falta na unidade de compra (padrão de entrada), arredondada para cima: inteira quando a
 *                          unidade tem fator > 1 (o fator faz o papel de múltiplo) ou não é fracionável; no mínimo o
 *                          lote econômico, só quando há falta
 *
 * Todas as quantidades de entrada estão na unidade BASE do produto (fator 1): mvto_produtos.QUANTIDADE, saldo de
 * prod_setor × fator, mínimo, máximo e lote econômico do cadastro. A sugestão sai na unidade de compra e na base.
 * Positivo é o que falta: nenhuma opção muda o sentido do número.
 */

const DIAS_MES = 30;
const PADROES = { meses: 3, dias: 30, seguranca: 0, acertos: false };
const LIMITES = { meses: [1, 12], dias: [0, 365], seguranca: [0, 300] };

const numero = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const t = String(v ?? '').trim();
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : 0;
};
const arred = (v, casas = 4) => {
	const m = 10 ** casas;
	return Math.round((numero(v) + Number.EPSILON) * m) / m;
};
const limitar = (v, [min, max]) => Math.min(Math.max(v, min), max);

/** Opções da conta vindas da tela (meses, dias para cobrir, segurança %, acertos), com os padrões e os limites. */
function opcoes(q = {}) {
	const inteiro = (v, padrao) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : padrao);
	return {
		meses: limitar(inteiro(q.meses, PADROES.meses), LIMITES.meses),
		dias: limitar(inteiro(q.dias, PADROES.dias), LIMITES.dias),
		seguranca: limitar(q.seguranca === undefined || q.seguranca === '' ? PADROES.seguranca : Math.max(numero(q.seguranca), 0), LIMITES.seguranca),
		acertos: q.acertos === true || q.acertos === 'S' || q.acertos === '1' || q.acertos === 'true',
	};
}

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Os N meses completos anteriores ao mês de `hoje` (AAAA-MM-DD), do mais antigo ao mais novo, e o intervalo de datas.
 * O mês corrente fica de fora: incompleto, puxaria a média para baixo (defeito do desktop).
 */
function mesesCompletos(hoje, n = PADROES.meses) {
	const [a, m] = String(hoje).slice(0, 7).split('-').map(Number);
	const meses = [];
	for (let i = n; i >= 1; i--) {
		const d = new Date(Date.UTC(a, m - 1 - i, 1));
		meses.push(`${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`);
	}
	const ultimo = new Date(Date.UTC(a, m - 1, 0)); // último dia do mês anterior
	return {
		meses,
		inicio: `${meses[0]}-01`,
		fim: `${ultimo.getUTCFullYear()}-${pad2(ultimo.getUTCMonth() + 1)}-${pad2(ultimo.getUTCDate())}`,
	};
}

/**
 * Consumo de cada mês e a média. `porMes` = { 'AAAA-MM': quantidade líquida (saídas − devoluções) }; mês sem movimento
 * conta zero. Mês com mais devolução que saída fica negativo no detalhe, mas a média nunca fica abaixo de zero.
 */
function consumoMensal(porMes, meses) {
	// Sem arredondar: a média e o diário seguem exatos até o estoque alvo (arredondar aqui dava 145,5999 em vez de 145,6);
	// o arredondamento fica para a apresentação (montarLinha, explicar)
	const lista = (meses || []).map((mes) => ({ mes, quantidade: numero((porMes || {})[mes]) }));
	const total = lista.reduce((s, x) => s + x.quantidade, 0);
	const media = lista.length ? Math.max(total / lista.length, 0) : 0;
	return { meses: lista, total, media, diario: media / DIAS_MES };
}

/** Mediana de uma lista de números (vazia = null). */
function mediana(lista) {
	const v = (lista || []).map(numero).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
	if (!v.length) return null;
	const meio = Math.floor(v.length / 2);
	return v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

/**
 * Prazo de entrega do fornecedor da linha: a mediana dos dias entre o pedido e a entrada da nota (histórico dos últimos
 * 12 meses); sem histórico, o prazo do cadastro; sem os dois, 0. Dias negativos (nota antes do pedido) ficam de fora.
 * Devolve { dias, origem: 'historico' | 'cadastro' | 'sem', pedidos }.
 */
function prazoFornecedor({ historico = [], cadastro = 0 } = {}) {
	const validos = (historico || []).map(numero).filter((d) => d >= 0);
	const m = mediana(validos);
	if (m !== null) return { dias: Math.round(m), origem: 'historico', pedidos: validos.length };
	if (numero(cadastro) > 0) return { dias: Math.round(numero(cadastro)), origem: 'cadastro', pedidos: 0 };
	return { dias: 0, origem: 'sem', pedidos: 0 };
}

/**
 * Mínimo que vale na conta: com um único setor escolhido, o mínimo do produto no setor (prod_setor.ESTOQUE_MINIMO)
 * quando maior que zero; senão, o do cadastro do produto.
 */
function minimoEfetivo({ minimoProduto = 0, minimoSetor = 0, umSetor = false } = {}) {
	if (umSetor && numero(minimoSetor) > 0) return { valor: numero(minimoSetor), origem: 'setor' };
	return { valor: Math.max(numero(minimoProduto), 0), origem: numero(minimoProduto) > 0 ? 'produto' : 'sem' };
}

/** Estoque alvo: máximo(mínimo, consumo diário × cobertura) × (1 + segurança %), limitado ao estoque máximo. */
function alvo({ minimo = 0, maximo = 0, consumoDia = 0, cobertura = 0, seguranca = 0 } = {}) {
	const pelaCobertura = Math.max(numero(consumoDia), 0) * Math.max(numero(cobertura), 0);
	const base = Math.max(numero(minimo), pelaCobertura);
	const comSeguranca = base * (1 + Math.max(numero(seguranca), 0) / 100);
	const limitado = numero(maximo) > 0 && comSeguranca > numero(maximo);
	return {
		valor: arred(limitado ? numero(maximo) : comSeguranca),
		pela_cobertura: arred(pelaCobertura),
		pelo_minimo: numero(minimo) > pelaCobertura,
		limitado_maximo: limitado,
	};
}

/**
 * Disponível projetado pelos componentes do estoque real (`formula.componentes` de estoqueReal.lerFormula: chave, nome,
 * sinal, ativo). Com `considerarCompras` e a fórmula sem o componente "compra", o a receber entra à parte.
 * Devolve { valor, partes: [{ chave, nome, sinal, valor, extra }] }.
 */
function disponivel(componentes = {}, formula = { componentes: [] }, { considerarCompras = false } = {}) {
	const partes = [];
	for (const c of formula.componentes || []) {
		if (!c.ativo) continue;
		partes.push({ chave: c.chave, nome: c.nome, sinal: c.sinal, valor: arred(componentes[c.chave]), extra: false });
	}
	const compraNaFormula = (formula.componentes || []).some((c) => c.chave === 'compra' && c.ativo);
	if (considerarCompras && !compraNaFormula) {
		partes.push({ chave: 'compra', nome: 'Pedido de compra (a receber)', sinal: 1, valor: arred(componentes.compra), extra: true });
	}
	return { valor: arred(partes.reduce((s, p) => s + p.sinal * p.valor, 0)), partes };
}

/**
 * Quantidade a comprar. `falta` na unidade base; `fator` da unidade de compra (padrão de entrada); `fracionavel` da
 * unidade de compra; `loteEconomico` na unidade base; `casas` = casas decimais da quantidade nas compras.
 * Devolve { quantidade (unidade de compra), base (unidade base), lote_economico (true quando subiu pelo lote) }.
 */
function sugerir({ falta = 0, fator = 1, fracionavel = true, loteEconomico = 0, casas = 4 } = {}) {
	const f = numero(fator) > 0 ? numero(fator) : 1;
	if (!(numero(falta) > 1e-9)) return { quantidade: 0, base: 0, lote_economico: false };
	const inteira = f > 1 + 1e-9 || !fracionavel;
	const c = Math.min(Math.max(parseInt(casas, 10) || 0, 0), 7);
	const subir = (v) => (inteira ? Math.ceil(v - 1e-9) : Math.ceil(v * 10 ** c - 1e-7) / 10 ** c);
	let quantidade = subir(numero(falta) / f);
	let peloLote = false;
	if (numero(loteEconomico) > 0) {
		const lote = subir(numero(loteEconomico) / f);
		if (lote > quantidade) { quantidade = lote; peloLote = true; }
	}
	return { quantidade: arred(quantidade, 7), base: arred(quantidade * f, 7), lote_economico: peloLote };
}

/**
 * Conta completa de um produto. Entrada (unidade base):
 *   consumo: { 'AAAA-MM': quantidade }, meses: lista de meses completos, componentes, formula, considerarCompras,
 *   minimoProduto, minimoSetor, umSetor, maximo, loteEconomico, prazo: { historico, cadastro }, opcoes: { dias, seguranca },
 *   unidadeCompra: { sigla, fator, fracionavel }, unidadeBase, casas
 */
function calcular(d = {}) {
	const op = { ...PADROES, ...(d.opcoes || {}) };
	const consumo = consumoMensal(d.consumo, d.meses);
	const prazo = prazoFornecedor(d.prazo);
	const cobertura = prazo.dias + Math.max(numero(op.dias), 0);
	const minimo = minimoEfetivo({ minimoProduto: d.minimoProduto, minimoSetor: d.minimoSetor, umSetor: d.umSetor });
	const a = alvo({ minimo: minimo.valor, maximo: d.maximo, consumoDia: consumo.diario, cobertura, seguranca: op.seguranca });
	const disp = disponivel(d.componentes, d.formula, { considerarCompras: d.considerarCompras });
	const falta = arred(Math.max(a.valor - disp.valor, 0));
	const un = d.unidadeCompra || {};
	const fator = numero(un.fator) > 0 ? numero(un.fator) : 1;
	const sugestao = sugerir({ falta, fator, fracionavel: un.fracionavel !== false && un.fracionavel !== 'N', loteEconomico: d.loteEconomico, casas: d.casas });
	return {
		consumo, prazo, cobertura, minimo, maximo: Math.max(numero(d.maximo), 0), lote_economico: Math.max(numero(d.loteEconomico), 0),
		alvo: a, disponivel: disp, falta, sugestao,
		unidade_compra: { sigla: String(un.sigla || d.unidadeBase || '').trim(), fator },
		unidade_base: String(d.unidadeBase || un.sigla || '').trim(),
		opcoes: { meses: (d.meses || []).length, dias: numero(op.dias), seguranca: numero(op.seguranca) },
	};
}

const qtdBr = (v, casas = 4) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: casas });
const ORIGEM_PRAZO = {
	historico: (p) => `mediana de ${p.pedidos} ${p.pedidos === 1 ? 'entrega' : 'entregas'} nos últimos 12 meses`,
	cadastro: () => 'prazo do cadastro do fornecedor',
	sem: () => 'sem histórico nem prazo no cadastro',
};

/**
 * Passos da conta para a prévia e o relatório: [{ chave, rotulo, valor, unidade, origem }], na ordem em que a conta é
 * feita (unidade base, com a conversão para a unidade de compra no fim).
 */
function explicar(r) {
	const ub = r.unidade_base;
	const passos = [
		{ chave: 'consumo', rotulo: 'Consumo mensal', valor: arred(r.consumo.media), unidade: ub, origem: `média de ${r.opcoes.meses} ${r.opcoes.meses === 1 ? 'mês completo' : 'meses completos'} (${r.consumo.meses.map((m) => `${m.mes.slice(5)}/${m.mes.slice(0, 4)}: ${qtdBr(m.quantidade)}`).join('; ')})` },
		{ chave: 'consumo_diario', rotulo: 'Consumo diário', valor: arred(r.consumo.diario), unidade: ub, origem: 'consumo mensal ÷ 30' },
		{ chave: 'prazo', rotulo: 'Prazo do fornecedor', valor: r.prazo.dias, unidade: 'dias', origem: ORIGEM_PRAZO[r.prazo.origem](r.prazo) },
		{ chave: 'cobertura', rotulo: 'Cobertura', valor: r.cobertura, unidade: 'dias', origem: `prazo (${r.prazo.dias}) + dias para cobrir (${r.opcoes.dias})` },
		{ chave: 'minimo', rotulo: 'Estoque mínimo', valor: r.minimo.valor, unidade: ub, origem: { setor: 'mínimo do produto no setor', produto: 'mínimo do cadastro do produto', sem: 'sem mínimo' }[r.minimo.origem] },
		{ chave: 'alvo', rotulo: 'Estoque alvo', valor: r.alvo.valor, unidade: ub, origem: [
			r.alvo.pelo_minimo ? 'pelo estoque mínimo' : `consumo diário × cobertura (${qtdBr(r.alvo.pela_cobertura)})`,
			r.opcoes.seguranca ? `+ ${qtdBr(r.opcoes.seguranca, 2)}% de segurança` : '',
			r.alvo.limitado_maximo ? `limitado ao estoque máximo (${qtdBr(r.maximo)})` : '',
		].filter(Boolean).join(' ') },
		...r.disponivel.partes.map((p) => ({ chave: `disp_${p.chave}`, rotulo: `${p.sinal < 0 ? '−' : '+'} ${p.nome}`, valor: p.valor, unidade: ub, origem: p.extra ? 'fora da fórmula do estoque real: a empresa conta os pedidos de compra a receber' : 'fórmula do estoque real' })),
		{ chave: 'disponivel', rotulo: 'Disponível projetado', valor: r.disponivel.valor, unidade: ub, origem: 'soma das partes acima' },
		{ chave: 'falta', rotulo: 'Falta', valor: r.falta, unidade: ub, origem: 'estoque alvo − disponível (nunca negativo)' },
		{ chave: 'comprar', rotulo: 'Comprar', valor: r.sugestao.quantidade, unidade: r.unidade_compra.sigla, origem: [
			r.unidade_compra.fator !== 1 ? `${qtdBr(r.sugestao.quantidade)} ${r.unidade_compra.sigla} = ${qtdBr(r.sugestao.base)} ${ub}` : 'arredondada para cima',
			r.sugestao.lote_economico ? `subiu para o lote econômico (${qtdBr(r.lote_economico)} ${ub})` : '',
		].filter(Boolean).join('; ') },
	];
	return passos;
}

module.exports = {
	DIAS_MES, PADROES, LIMITES,
	opcoes, mesesCompletos, consumoMensal, mediana, prazoFornecedor, minimoEfetivo, alvo, disponivel, sugerir, calcular, explicar,
};
