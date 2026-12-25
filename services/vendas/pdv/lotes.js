const estoque = require('../../estoque/movimento');
const consultas = require('../../estoque/lotes_consultas');
const { movimenta } = require('../nota_saida/conferencia');
const c = require('../conferencia/comum');
const regras = require('./regras');
const ctx = require('./contexto');

/*
 * Lote/série no SAX PDV (docs/pdv/lote_serie.md, 16 decisões de 25/12/2026): o que o operador pode escolher no item e a
 * conferência ao gravar. A distribuição (soma, série = 1, saldo do lote no setor) é conferida pela nota de saída e a
 * gravação é da rotina única de estoque; aqui só o que é próprio do caixa: o separado para pedidos de venda e ordens de
 * produção não fica disponível e o lote inativo não é vendido.
 */

const TOL = 0.0000001;
const MODOS = ['TODOS', 'ENTER'];

/** Linha do produto no setor (a de travarLinha da rotina, sem travar nem criar) para a conversão da unidade. */
async function linhaDoSetor(produto, setor) {
	const l = await c.primeira(`SELECT PS.CODIGO, U.FATOR_QTDE, U.PADR_ENT, U.PADR_SAI
		FROM ${c.PRI()}.prod_setor PS LEFT JOIN ${c.PUB()}.unid_prod U ON U.CODIGO = PS.ID_UNID_PROD
		WHERE PS.PRODUTO = :produto AND PS.SETOR = :setor AND PS.LIG_COD_REFERENCIA = 0 LIMIT 1`, { produto, setor });
	return l ? { existe: true, fatorUnidade: c.n(l.FATOR_QTDE), padrEnt: l.PADR_ENT || null, padrSai: l.PADR_SAI || null } : { existe: false };
}

/**
 * GET /pdv/lotes?empresa=&produto=&unidade= — lotes do produto que podem sair do setor da transação da estação, na ordem
 * da validade: { exige, tipo_controle (L|S|A), modo (TODOS|ENTER), fator_setor, lotes: [{ id, lote, serie, validade,
 * vencido, dias_para_vencer, saldo }] }. `saldo` é o disponível na unidade vendida; `fator_setor`, quanto uma unidade
 * vendida tira do setor. exige = false: a transação não movimenta o estoque deste produto e a venda segue sem lote.
 */
async function consultar(req, query = {}) {
	const filial = c.inteiro(query.empresa);
	await ctx.exigirAcesso(req, filial);
	const produto = c.inteiro(query.produto);
	const unidade = c.inteiro(query.unidade);
	if (!produto) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o produto.');
	const p = await c.primeira(`SELECT CODIGO, TRIM(DESCRICAO) DESCRICAO, TIPO, CONTR_LOTE_SERIE FROM ${c.PUB()}.cad_prod WHERE CODIGO = :produto`, { produto });
	if (!p) throw new regras.ErroPdv(404, 'nao_encontrado', `O produto ${produto} não existe.`);
	const est = await require('./estacao').daMaquina(req, filial);
	const daEstacao = await ctx.transacao(filial, est && est.transacao && est.transacao.codigo);
	if (!daEstacao) throw new regras.ErroPdv(422, 'sem_transacao', 'A empresa não tem transação de saída para o terminal de caixa.');
	const tr = await c.primeira(`SELECT ENT_SAI, MOV_ESTOQUE, SETOR FROM ${c.PRI()}.transacoes WHERE CODIGO = :t AND FILIAL = :f`, { t: Number(daEstacao.CODIGO), f: filial });
	if (!c.sim(p.CONTR_LOTE_SERIE) || !movimenta(tr, p)) return { exige: false, lotes: [] };
	const setor = Number(tr.SETOR) || 0;
	if (!setor) throw new regras.ErroPdv(422, 'sem_setor', 'A transação do caixa não tem setor de estoque (Cadastros > Transações): sem ele não dá para escolher o lote.');
	let fatorQtde = 1;
	if (unidade) {
		const u = await c.primeira(`SELECT FATOR_QTDE FROM ${c.PUB()}.unid_prod WHERE CODIGO = :unidade AND PRODUTO = :produto`, { unidade, produto });
		if (!u) throw new regras.ErroPdv(422, 'campos_invalidos', `A unidade ${unidade} não é do produto ${produto}.`);
		fatorQtde = c.n(u.FATOR_QTDE) || 1;
	}
	const [r, par, linha] = await Promise.all([
		consultas.saldos(req, { produto, setor, somenteComSaldo: true }),
		c.primeira(`SELECT LISTAR_LOTE_SERIE_PEDIDO MODO FROM ${c.PRI()}.parametros LIMIT 1`),
		linhaDoSetor(produto, setor),
	]);
	const fatorSetor = estoque.quantidadeNoSetor({ quantidade: 1, fatorMovimento: fatorQtde, entSai: 'S', linha }) || 1;
	const ativos = r.lotes.filter((l) => c.texto(l.ativo).toUpperCase() !== 'N');
	const reservado = await consultas.reservadoNoSetor(ativos.map((l) => l.id), setor);
	const modo = c.texto(par && par.MODO).toUpperCase();
	return {
		exige: true, produto, descricao: c.texto(p.DESCRICAO), tipo_controle: r.tipo_controle, modo: MODOS.includes(modo) ? modo : 'TODOS', fator_setor: fatorSetor,
		lotes: ativos.map((l) => ({
			id: l.id, lote: l.lote, serie: l.serie, validade: l.validade, vencido: l.vencido, dias_para_vencer: l.dias_para_vencer,
			// Para baixo: arredondar para cima ofereceria mais do que o lote tem
			saldo: Math.floor(((l.saldo - (reservado.get(l.id) || 0)) / fatorSetor) * 1e6 + 1e-4) / 1e6,
		})).filter((l) => l.saldo > 0),
	};
}

/**
 * Depois de a nota baixar o estoque, na mesma transação (as linhas dos lotes estão travadas por ela): o que ficou no
 * setor tem de cobrir o separado para pedidos e ordens de produção, e o lote inativo não sai. Erro desfaz a venda.
 */
async function conferirNaVenda(t, nota) {
	const linhas = await c.consultar(`SELECT DISTINCT M.LOTE_SERIE, M.SETOR, TRIM(L.LOTE) LOTE, TRIM(L.SERIE) SERIE, L.ATIVO, S.ESTOQUE, TRIM(P.DESCRICAO) DESCRICAO
		FROM ${c.PRI()}.mvto_lotes_series M
			JOIN ${c.PUB()}.lotes_series L ON L.CODIGO = M.LOTE_SERIE
			LEFT JOIN ${c.PUB()}.cad_prod P ON P.CODIGO = L.PRODUTO
			LEFT JOIN ${c.PRI()}.lote_serie_setor S ON S.LOTE_SERIE = M.LOTE_SERIE AND S.SETOR = M.SETOR
		WHERE M.TIPO = 'F' AND M.CHAVE_MVTO = :nota`, { nota }, t);
	if (!linhas.length) return;
	const erros = [];
	const setores = [...new Set(linhas.map((l) => Number(l.SETOR)))];
	for (const setor of setores) {
		const doSetor = linhas.filter((l) => Number(l.SETOR) === setor);
		const reservado = await consultas.reservadoNoSetor(doSetor.map((l) => Number(l.LOTE_SERIE)), setor, t);
		for (const l of doSetor) {
			const nome = `${c.texto(l.DESCRICAO)}: ${nomeLote(l)}`;
			if (c.texto(l.ATIVO).toUpperCase() === 'N') erros.push(`${nome} está inativo. Escolha outro (F7).`);
			else if ((reservado.get(Number(l.LOTE_SERIE)) || 0) - c.n(l.ESTOQUE) > TOL) erros.push(`${nome} não tem essa quantidade livre: parte do saldo está separada para um pedido ou uma ordem de produção. Diminua a quantidade ou escolha outro (F7).`);
		}
	}
	if (erros.length) throw new regras.ErroPdv(422, 'lote_indisponivel', erros.join(' '), { erros });
}

/** "lote L1 / série S1". Pura. */
const nomeLote = (l) => [c.texto(l.LOTE) && `lote ${c.texto(l.LOTE)}`, c.texto(l.SERIE) && `série ${c.texto(l.SERIE)}`].filter(Boolean).join(' / ') || `lote ${l.LOTE_SERIE}`;

/** Lotes/séries dos itens da venda, para o cupom: Map item → [{ lote, serie, quantidade }] (na unidade vendida). */
async function daVenda(nota) {
	const linhas = await c.consultar(`SELECT M.ITEM, M.QUANTIDADE, TRIM(L.LOTE) LOTE, TRIM(L.SERIE) SERIE
		FROM ${c.PRI()}.mvto_lotes_series M JOIN ${c.PUB()}.lotes_series L ON L.CODIGO = M.LOTE_SERIE
		WHERE M.TIPO = 'F' AND M.CHAVE_MVTO = :nota AND (TRIM(L.LOTE) <> '' OR TRIM(L.SERIE) <> '') ORDER BY M.ITEM, M.CODIGO`, { nota });
	const m = new Map();
	for (const l of linhas) {
		const item = Number(l.ITEM);
		if (!m.has(item)) m.set(item, []);
		m.get(item).push({ lote: c.texto(l.LOTE), serie: c.texto(l.SERIE), quantidade: c.n(l.QUANTIDADE) });
	}
	return m;
}

module.exports = { consultar, conferirNaVenda, daVenda };
