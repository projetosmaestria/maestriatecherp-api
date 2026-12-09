/*
 * Regras puras dos cartões recebidos (Cartoes.pas, ConciliaCartao.pas e CADCARTAO.pas do desktop): normalizam e
 * conferem o que a tela mandou, calculam taxa/líquido e dizem o que cada lançamento permite. Sem banco: a conferência
 * no banco (lançamento em aberto, conta liberada, plano operacional...) fica em ./gravacao.js.
 */

const LIMITES = { itens: 500, historico: 250, identificacao: 20, parcelas: 99, valor: 99999999.99 };
/** Filtro Conciliado do desktop (ComboBox3): em aberto (padrão), conciliados ou todos. */
const SITUACOES_FILTRO = { abertos: 'N', conciliados: 'S', todos: '' };
/** Filtro Antecipado do desktop (ComboBox4): sem antecipação (padrão), só antecipados ou todos. */
const ANTECIPACOES = ['sem', 'com', 'todos'];

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const codigo = (v) => (/^\d{1,10}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : 0);
const texto = (v) => String(v ?? '').replace(/\0/g, '').replace(/\r\n?/g, '\n').trim();
const marcado = (v) => v === true || ['S', 's', '1', 'true'].includes(String(v ?? ''));
const vazio = (v) => v === undefined || v === null || String(v).trim() === '';

/** Data AAAA-MM-DD existente (aceita também DD/MM/AAAA); vazio quando inválida. */
function dataIso(v) {
	const s = String(v ?? '').trim();
	const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
	const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s.slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso <= '1900-01-01') return '';
	const d = new Date(`${iso}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : '';
}

/** Número em formato brasileiro ou não: 1250.4, "1.250,40", "R$ 3,5". NaN quando inválido; 0 quando vazio. */
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const s = String(v ?? '').trim().replace(/^R\$\s*/, '').replace(/%$/, '').trim();
	if (!s) return 0;
	const normal = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
	return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

/**
 * Taxa e líquido de um lançamento (grid editável do desktop, Grid1CellsChanged): pela taxa % ou pelo líquido
 * informado; sem nenhum dos dois, a taxa % gravada. Devolve { percentual, taxa (R$), liquido } ou { erro }.
 */
function calcularTaxa(bruto, { percentual, liquido, taxaAtual = 0 } = {}) {
	const b = r2(bruto);
	if (!(b > 0)) return { erro: 'valor bruto zerado' };
	if (!vazio(liquido)) {
		const l = r2(numero(liquido));
		if (Number.isNaN(numero(liquido)) || l < 0 || l > b) return { erro: `líquido deve ficar entre 0,00 e o bruto (${b.toFixed(2).replace('.', ',')})` };
		const taxa = r2(b - l);
		return { percentual: r2((taxa / b) * 100), taxa, liquido: l };
	}
	const p = vazio(percentual) ? Number(taxaAtual) || 0 : numero(percentual);
	if (Number.isNaN(p) || p < 0 || p > 100) return { erro: 'taxa deve ficar entre 0 e 100%' };
	const taxa = r2((b * p) / 100);
	return { percentual: r2(p), taxa, liquido: r2(b - taxa) };
}

/**
 * Pedido de conciliação (ConciliaCartao.btnEfetuarClick): { dados, problemas }.
 *   dados = { data, itens: [{ codigo, percentual?, liquido? }], usar_titulo, plano, centro,
 *             pagamento: { fornecedor, plano, centro, tipo_pagamento, filial } }
 * O que depende da taxa (fornecedor, plano e tipo de pagamento da taxa) é cobrado em exigenciasTaxa.
 */
function normalizarConciliacao(body = {}) {
	const problemas = [];
	const brutos = Array.isArray(body.itens) ? body.itens : [];
	const vistos = new Set();
	const itens = [];
	for (const i of brutos) {
		const c = codigo(i && typeof i === 'object' ? i.codigo : i);
		if (!c || vistos.has(c)) continue;
		vistos.add(c);
		const item = { codigo: c };
		if (i && typeof i === 'object' && !vazio(i.liquido)) item.liquido = i.liquido;
		else if (i && typeof i === 'object' && !vazio(i.percentual)) item.percentual = i.percentual;
		itens.push(item);
	}
	const p = body.pagamento || {};
	const dados = {
		data: dataIso(body.data),
		itens,
		usar_titulo: marcado(body.usar_titulo),
		plano: codigo(body.plano),
		centro: codigo(body.centro),
		pagamento: { fornecedor: codigo(p.fornecedor), plano: codigo(p.plano), centro: codigo(p.centro), tipo_pagamento: codigo(p.tipo_pagamento), filial: codigo(p.filial) },
	};
	if (!itens.length) problemas.push('Selecione ao menos um lançamento de cartão.');
	if (itens.length > LIMITES.itens) problemas.push(`Concilie no máximo ${LIMITES.itens} lançamentos por vez (selecionados: ${itens.length}).`);
	if (!dados.data) problemas.push('Informe a data da conciliação.');
	if (!dados.usar_titulo && !dados.plano) problemas.push('Informe o plano financeiro do valor recebido.');
	return { dados, problemas };
}

/** Exigências da taxa (só quando algum lançamento tem taxa a pagar). */
function exigenciasTaxa(pagamento) {
	const problemas = [];
	if (!pagamento.fornecedor) problemas.push('Informe o fornecedor da taxa (a administradora do cartão).');
	if (!pagamento.plano) problemas.push('Informe o plano financeiro da taxa.');
	if (!pagamento.tipo_pagamento) problemas.push('Informe o tipo de pagamento da taxa.');
	if (!pagamento.filial) problemas.push('Informe a empresa do título da taxa.');
	return problemas;
}

/** NSU / código de autorização: até 20 caracteres, sem quebra de linha. */
function identificacao(v, nome) {
	const t = texto(v).replace(/\s+/g, ' ');
	if (t.length > LIMITES.identificacao) return { erro: `O ${nome} pode ter até ${LIMITES.identificacao} caracteres (tem ${t.length}).` };
	return { valor: t };
}

/**
 * Lançamento à mão (CADCARTAO.pas, Gravar): { dados, problemas }.
 *   dados = { cartao (ct_cartao.CODIGO), cliente, valor, parcelas, vencimento, nsu, autorizacao, historico }
 */
function normalizarNovo(body = {}) {
	const problemas = [];
	const dados = {
		cartao: codigo(body.cartao),
		cliente: codigo(body.cliente),
		valor: r2(numero(body.valor)),
		parcelas: vazio(body.parcelas) ? 1 : codigo(body.parcelas),
		vencimento: dataIso(body.vencimento),
		historico: texto(body.historico),
	};
	if (!dados.cartao) problemas.push('Escolha a conta e o cartão.');
	if (!dados.cliente) problemas.push('Informe o cliente.');
	if (Number.isNaN(numero(body.valor)) || !(dados.valor > 0)) problemas.push('Informe um valor maior que zero.');
	else if (dados.valor > LIMITES.valor) problemas.push('Valor acima do permitido.');
	if (!(dados.parcelas >= 1 && dados.parcelas <= LIMITES.parcelas)) problemas.push(`Informe a quantidade de parcelas (1 a ${LIMITES.parcelas}).`);
	if (!dados.vencimento) problemas.push('Informe uma data de crédito válida.');
	if (dados.historico.length > LIMITES.historico) problemas.push(`O histórico pode ter até ${LIMITES.historico} caracteres (tem ${dados.historico.length}).`);
	for (const [campo, nome] of [['nsu', 'NSU'], ['autorizacao', 'código de autorização']]) {
		const r = identificacao(body[campo], nome);
		if (r.erro) problemas.push(r.erro); else dados[campo] = r.valor;
	}
	return { dados, problemas };
}

const nao = (motivo) => ({ pode: false, motivo });
const sim = { pode: true };

/**
 * O que um lançamento permite (as mesmas recusas do desktop, para a tela explicar antes de abrir):
 *   rec = { baixado, antecipacao, titulos (qtd de títulos de origem), conciliado_xkey }
 */
function acoes(rec) {
	const antecipado = Number(rec.antecipacao) > 0;
	const baixado = rec.baixado === 'S' || rec.baixado === true;
	const daBaixa = Number(rec.titulos) > 0;
	return {
		conciliar: antecipado ? nao('Lançamento relacionado a uma antecipação: não é conciliado por aqui.')
			: baixado ? nao('Este cartão já está conciliado.') : sim,
		estornar: !baixado ? nao('Não é possível estornar um cartão em aberto.')
			: antecipado ? nao('Não é possível estornar um cartão relacionado a uma antecipação.')
				: rec.conciliado_xkey ? nao('Conciliado pela MaestriaTech Conciliação: estorne o lote na tela da MaestriaTech Conciliação.') : sim,
		trocar_cartao: baixado ? nao('Não é possível alterar um lançamento conciliado.')
			: antecipado ? nao('Não é possível alterar um lançamento relacionado a uma antecipação.') : sim,
		excluir: daBaixa ? nao('Não é possível excluir um lançamento gerado através da baixa de um documento.')
			: baixado ? nao('Não é possível excluir um lançamento conciliado.')
				: antecipado ? nao('Não é possível excluir um lançamento relacionado a uma antecipação.') : sim,
		nsu: sim,
		autorizacao: sim,
	};
}

/** Situação para a tela: antecipado, conciliado ou em aberto (vencido, hoje ou a receber pela data de crédito). */
function situacao(rec, hoje) {
	if (Number(rec.antecipacao) > 0) return 'antecipado';
	if (rec.baixado === 'S') return 'conciliado';
	if (!rec.credito) return 'aberto';
	return rec.credito < hoje ? 'vencido' : rec.credito === hoje ? 'hoje' : 'a_receber';
}

module.exports = {
	LIMITES, SITUACOES_FILTRO, ANTECIPACOES, r2, codigo, texto, dataIso, numero, calcularTaxa, normalizarConciliacao, exigenciasTaxa,
	identificacao, normalizarNovo, acoes, situacao,
};
