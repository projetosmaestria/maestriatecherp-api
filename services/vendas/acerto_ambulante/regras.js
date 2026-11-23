const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, valorReais } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do Acerto de Venda Ambulante, como o desktop (CompAcertoVendaAmbulante):
 *   - cada produto do setor tem o ESTOQUE levado pelo vendedor; a CONTAGEM é o que voltou (começa igual ao estoque);
 *     a QUANTIDADE vendida é estoque − contagem; o TOTAL é quantidade × preço − desconto;
 *   - a contagem não pode passar do estoque (quando o estoque é positivo);
 *   - com algum produto vendido (total > 0), o total de produtos e o de descontos vêm dos produtos; sem nenhum, a tela
 *     informa os dois à mão; o total líquido é produtos − descontos, e precisa haver total de produtos;
 *   - o saldo final é o líquido mais as despesas positivas e menos as negativas;
 *   - só os produtos com total > 0 e as despesas com valor > 0 são gravados.
 * Diferenças de propósito: o desconto não pode passar do valor vendido do produto (no desktop o desconto de um produto
 * sem venda entrava no total de descontos, mas o produto não era gravado e o desconto sumia ao reabrir o acerto).
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r6 = (v) => Math.round((Number(v) || 0) * 1e6) / 1e6;
const numero = (v) => { const n = valorReais(v); return Number.isFinite(n) ? n : NaN; };

/** Filtros da lista: texto (código, vendedor ou apelido, como o desktop) e situações (padrão: em aberto). */
function normalizarFiltros(q = {}) {
	const lista = q.situacoes === undefined || q.situacoes === '' ? t.SITUACOES_PADRAO
		: String(q.situacoes).split(',').map(texto).filter((s) => t.SITUACOES[s]);
	return { texto: texto(q.texto).slice(0, 100), situacoes: lista.length ? [...new Set(lista)] : t.SITUACOES_PADRAO };
}

/** Linha de produto calculada: { ...p, contagem, quantidade, total, preco_zerado }. */
function calcularProduto(p) {
	const estoque = Number(p.estoque) || 0;
	const contagem = p.contagem === null || p.contagem === undefined ? estoque : Number(p.contagem) || 0;
	const preco = Number(p.preco) || 0;
	const desconto = r2(p.desconto);
	const quantidade = r6(estoque - contagem);
	return { ...p, estoque, contagem, preco, desconto, quantidade, total: r2(quantidade * preco - desconto), preco_zerado: preco <= 0 };
}

/**
 * Totais do acerto. produtos = linhas do setor (estoque, contagem, preço, desconto); despesas = [{ sinal: 'P'|'N', valor }];
 * manuais = { total_produtos, total_descontos } (valem só sem produto vendido). Devolve os totais e as linhas calculadas.
 */
function calcular({ produtos = [], despesas = [], manuais = {} }) {
	const linhas = produtos.map(calcularProduto);
	const comVenda = linhas.some((l) => l.total > 0);
	const totalProdutos = comVenda ? r2(linhas.reduce((s, l) => s + l.quantidade * l.preco, 0)) : r2(manuais.total_produtos);
	const totalDescontos = comVenda ? r2(linhas.reduce((s, l) => s + l.desconto, 0)) : r2(manuais.total_descontos);
	const totalLiquido = r2(totalProdutos - totalDescontos);
	const outros = r2(despesas.reduce((s, d) => s + (d.sinal === 'N' ? -1 : 1) * (Number(d.valor) || 0), 0));
	return {
		linhas, com_venda: comVenda, preco_zerado: linhas.some((l) => l.preco_zerado),
		total_produtos: totalProdutos, total_descontos: totalDescontos, total_liquido: totalLiquido, total_outros: outros, saldo_final: r2(totalLiquido + outros),
	};
}

/**
 * Dados enviados pela tela: { data, vendedor, setor, observacao, produtos: [{ produto, contagem, desconto }],
 * despesas: [{ codigo, valor }], total_produtos, total_descontos }. Confere números e obrigatórios do desktop (data,
 * vendedor). Devolve os dados limpos; o cálculo e a conferência contra o estoque ficam em `conferirProdutos`.
 */
function normalizarAcerto(d = {}) {
	const faltas = [];
	const invalidos = [];
	const a = {
		data: dataIso(d.data), vendedor: inteiro(d.vendedor), setor: inteiro(d.setor), observacao: texto(d.observacao),
		total_produtos: 0, total_descontos: 0, produtos: [], despesas: [],
	};
	if (!a.data) faltas.push('uma data válida');
	if (!a.vendedor) faltas.push('o vendedor');
	if (!a.setor) faltas.push('o setor');
	for (const k of ['total_produtos', 'total_descontos']) {
		if (d[k] === undefined || d[k] === '' || d[k] === null) continue;
		const v = numero(d[k]);
		if (!Number.isFinite(v) || v < 0) invalidos.push(k === 'total_produtos' ? 'total de produtos' : 'total de descontos'); else a[k] = r2(v);
	}
	for (const p of Array.isArray(d.produtos) ? d.produtos : []) {
		const produto = inteiro(p.produto);
		const contagem = numero(p.contagem);
		const desconto = p.desconto === undefined || p.desconto === '' ? 0 : numero(p.desconto);
		if (!produto) continue;
		// a contagem pode ser negativa: começa igual ao estoque do setor, que pode estar negativo (o desktop aceitava)
		if (!Number.isFinite(contagem) || !Number.isFinite(desconto) || desconto < 0) { invalidos.push(`produto ${produto}`); continue; }
		a.produtos.push({ produto, contagem: r6(contagem), desconto: r2(desconto) });
	}
	for (const x of Array.isArray(d.despesas) ? d.despesas : []) {
		const codigo = inteiro(x.codigo);
		const valor = x.valor === undefined || x.valor === '' ? 0 : numero(x.valor);
		if (!codigo) continue;
		if (!Number.isFinite(valor) || valor < 0) { invalidos.push(`despesa ${codigo}`); continue; }
		a.despesas.push({ codigo, valor: r2(valor) });
	}
	const problemas = [];
	if (faltas.length) problemas.push(`Informe ${faltas.join(', ')}.`);
	if (invalidos.length) problemas.push(`Confira os valores: ${invalidos.join(', ')}.`);
	if (a.observacao.length > 5000) problemas.push('A observação tem no máximo 5.000 caracteres.');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return a;
}

/**
 * Junta o que a tela mandou com os produtos do setor (estoque e preço do banco) e confere as regras do desktop.
 * setor = [{ produto, descricao, estoque, preco }]. Devolve calcular(...) com as linhas do setor.
 */
function conferirProdutos(a, setor, despesasCadastro) {
	const enviados = new Map(a.produtos.map((p) => [p.produto, p]));
	const linhas = setor.map((s) => {
		const e = enviados.get(s.produto);
		return { ...s, contagem: e ? e.contagem : s.contagem, desconto: e ? e.desconto : (s.desconto || 0) };
	});
	const problemas = [];
	for (const l of linhas.map(calcularProduto)) {
		if (l.estoque > 0 && l.contagem > l.estoque) problemas.push(`${l.produto} - ${l.descricao}: a contagem (${l.contagem}) não pode ser maior que o estoque no setor (${l.estoque})`);
		if (l.desconto > 0 && l.desconto > r2(l.quantidade * l.preco)) problemas.push(`${l.produto} - ${l.descricao}: o desconto passa do valor vendido`);
	}
	const fora = a.produtos.filter((p) => !setor.some((s) => s.produto === p.produto)).map((p) => p.produto);
	if (fora.length) problemas.push(`Produto(s) fora do setor: ${fora.join(', ')}`);
	const sinais = new Map(despesasCadastro.map((x) => [x.codigo, x.sinal]));
	const desconhecidas = a.despesas.filter((x) => !sinais.has(x.codigo)).map((x) => x.codigo);
	if (desconhecidas.length) problemas.push(`Despesa(s) não cadastrada(s): ${desconhecidas.join(', ')}`);
	if (problemas.length) throw erro(422, `${problemas.join('. ')}.`, problemas);
	const r = calcular({ produtos: linhas, despesas: a.despesas.map((x) => ({ ...x, sinal: sinais.get(x.codigo) })), manuais: a });
	if (!(r.total_produtos > 0)) throw erro(422, 'Informe o valor do faturamento: conte os produtos vendidos ou digite o total de produtos.');
	return r;
}

/**
 * O que o acerto permite (os botões do desktop): em aberto, alterar tudo, finalizar e excluir; finalizado, estornar e
 * alterar só as despesas e a observação (o desktop travava o cabeçalho e os produtos); faturado, só as despesas e a
 * observação (sem estorno nem exclusão).
 */
function situacao(a) {
	const s = a.situacao;
	return { alterar: s === 'A', alterar_despesas: true, finalizar: s === 'A', estornar: s === 'I', excluir: s === 'A' };
}

function motivoRecusa(acao, a) {
	if (situacao(a)[acao]) return '';
	if (acao === 'finalizar') return 'O acerto já foi finalizado.';
	if (acao === 'estornar') return a.situacao === 'F' ? 'O acerto já foi faturado.' : 'O acerto ainda não foi finalizado.';
	if (acao === 'excluir') return 'Só o acerto em aberto pode ser excluído.';
	return 'O acerto finalizado ou faturado só aceita mudar as despesas e a observação.';
}

/** Condições da busca (aliases: av = acerto, v = vendedor): { sql, params }. */
function condicoesBusca(f) {
	const c = ['av.CODIGO <> 0', 'av.SITUACAO IN (:situacoes)'];
	const p = { situacoes: f.situacoes };
	texto(f.texto).split(/\s+/).filter(Boolean).slice(0, 10).forEach((palavra, i) => {
		p[`t${i}`] = `%${palavra.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
		const ou = ['v.APELIDO LIKE :t' + i, 'v.NOME LIKE :t' + i];
		if (/^\d+$/.test(palavra)) { p[`n${i}`] = Number(palavra); ou.push(`av.CODIGO = :n${i}`, `av.VENDEDOR = :n${i}`); }
		c.push(`(${ou.join(' OR ')})`);
	});
	return { sql: c.join(' AND '), params: p };
}

module.exports = { normalizarFiltros, calcularProduto, calcular, normalizarAcerto, conferirProdutos, situacao, motivoRecusa, condicoesBusca, erro, r2 };
