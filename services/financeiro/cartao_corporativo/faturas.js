const b = require('../baixa/banco');
const baixa = require('../baixa');
const agrupamento = require('../agrupamento');
const c = require('./comum');
const cal = require('./calendario');
const compras = require('./compras');

/*
 * Faturas do cartão corporativo.
 *
 *   Aberta (A): recebe compras, parcelas, encargos (juros do rotativo, IOF, multa — digitados da fatura do banco, sem
 *     cálculo automático), tarifas/anuidade, estornos/créditos (item negativo, sem título) e o saldo anterior.
 *   Fechar: traz antes os títulos novos com o tipo de pagamento do cartão (captura), confere os comprovantes (cartão com
 *     comprovante obrigatório) e os títulos dos itens (em aberto e fora de agrupamento) e gera o título único da fatura
 *     (fornecedor = emissor, vencimento da fatura) pelo agrupamento de contas a pagar — o desktop o vê como título
 *     agrupado; os itens ficam com AGRUP_DESTINO. Estornos entram como desconto do agrupamento. O rateio do título da
 *     fatura leva o plano/centro/projeto de cada item, para o DRE ver as compras pelo plano delas. O título novo entra
 *     na alçada pelo gatilho (o das compras sai dela ao ser agrupado). Total zero fecha sem título; total negativo vira
 *     crédito na fatura seguinte.
 *   Reabrir: só enquanto não há pagamento — desfaz o agrupamento (os itens voltam a ficar em aberto).
 *   Pagar: pelo serviço único de baixa (baixa/cartao_corporativo.js), total ou parcial; no parcial, o restante vira
 *     título novo (regra do desktop) e entra na fatura seguinte aberta como "saldo anterior", com o vencimento dela.
 *     Antes do vencimento vale (antecipado). Estornar: desfaz a baixa e junta o restante de volta no título.
 * Situação mostrada: aberta, fechada, paga, paga em parte (as duas últimas pelo título da fatura).
 */

const n = c.n;
const r2 = c.r2;
const TIPOS_AVULSOS = ['encargo', 'tarifa', 'estorno'];
const ENCARGOS = { juros: 'Juros do rotativo', iof: 'IOF', multa: 'Multa' };
const NOMES_TIPO = { compra: 'Compra', parcela: 'Parcela', encargo: 'Encargo', tarifa: 'Tarifa/anuidade', estorno: 'Estorno/crédito', saldo: 'Saldo anterior' };

/** Situação mostrada (aberta, fechada, paga, parcial) a partir da gravada e do título da fatura. */
function situacao(f, tituloFatura) {
	if (f.situacao_gravada === 'A') return 'aberta';
	if (!(n(f.titulo) > 0)) return 'paga';
	if (tituloFatura && n(tituloFatura.valor_pago) > 0) return n(f.saldo_levado) > 0 ? 'parcial' : 'paga';
	return 'fechada';
}

async function tituloDaFatura(t, f) {
	if (!(n(f.titulo) > 0)) return null;
	const [p] = await b.consultar(`SELECT CODIGO AS codigo, VALOR AS valor, IFNULL(VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS data_pagamento,
			IFNULL(LIBERADO_PAGAMENTO, 'S') AS liberado, IFNULL(PARCIAL, 'N') AS parcial, TRIM(DOCUMENTO) AS documento
		FROM ${c.T.pagar()} WHERE CODIGO = :c`, { c: n(f.titulo) }, t); // baixas-somente-leitura
	if (!p) return null;
	const [ap] = await b.consultar(`SELECT SITUACAO AS s FROM ${b.FIN()}.aprovacao_titulo WHERE PAGAR_ID = :c`, { c: n(f.titulo) }, t).catch(() => []);
	return { ...p, valor: r2(p.valor), valor_pago: r2(p.valor_pago), data_pagamento: b.dataValida(p.data_pagamento), aprovacao: ap ? ap.s : null };
}

/** Itens da fatura (com o título e o portador); `soPortadores`: lista de portadores visíveis (sem a função 10). */
async function itens(t, faturaId, { soPortadores = null } = {}) {
	const filtro = soPortadores ? `AND i.PORTADOR_ID IN (:portadores)` : '';
	const linhas = await b.consultar(`SELECT i.ID AS id, i.COMPRA_ID AS compra, i.TITULO_ID AS titulo, i.TIPO AS tipo, i.ENCARGO AS encargo, i.PARCELA AS parcela,
			i.PARCELAS AS parcelas, DATE_FORMAT(i.DATA, '%Y-%m-%d') AS data, i.DESCRICAO AS descricao, i.VALOR AS valor, i.PORTADOR_ID AS portador,
			TRIM(COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO)) AS portador_nome, i.PLANO_ID AS plano,
			(SELECT TRIM(SUBSTRING_INDEX(pf.NOME, '\\r', 1)) FROM ${b.PRI()}.plano_financeiro pf WHERE pf.CODIGO = i.PLANO_ID) AS plano_nome,
			i.CENTRO_CUSTO_ID AS centro, i.ORIGEM AS origem, x.FORNECEDOR_ID AS fornecedor,
			(SELECT TRIM(COALESCE(NULLIF(TRIM(fo.NOME_FANTASIA), ''), fo.RAZAO_SOCIAL)) FROM ${b.PUB()}.cad_forn fo WHERE fo.CODIGO = IFNULL(x.FORNECEDOR_ID, p.FORNECEDOR)) AS loja,
			(SELECT COUNT(*) FROM ${c.T.anexo()} a WHERE a.COMPRA_ID = i.COMPRA_ID) AS comprovantes,
			IFNULL(p.VALOR_PAGO, 0) AS titulo_pago, IFNULL(p.AGRUP_DESTINO, 0) AS titulo_agrupado
		FROM ${c.T.item()} i
		LEFT JOIN ${c.T.compra()} x ON x.ID = i.COMPRA_ID
		LEFT JOIN ${c.T.portador()} po ON po.ID = i.PORTADOR_ID
		LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = po.COLABORADOR_ID
		LEFT JOIN ${c.T.pagar()} p ON p.CODIGO = i.TITULO_ID
		WHERE i.FATURA_ID = :fatura ${filtro} ORDER BY i.DATA, i.ID`, { fatura: n(faturaId), portadores: soPortadores && soPortadores.length ? soPortadores : [-1] }, t);
	return linhas.map((l) => ({ ...l, valor: r2(l.valor), comprovantes: n(l.comprovantes), tipo_nome: NOMES_TIPO[l.tipo] || l.tipo, encargo_nome: ENCARGOS[l.encargo] || '' }));
}

/** Totais por tipo a partir dos itens. */
function totais(lista) {
	const t = { compras: 0, encargos: 0, tarifas: 0, creditos: 0, saldo_anterior: 0, total: 0, quantidade: lista.length };
	for (const i of lista) {
		if (i.tipo === 'compra' || i.tipo === 'parcela') t.compras = r2(t.compras + i.valor);
		else if (i.tipo === 'encargo') t.encargos = r2(t.encargos + i.valor);
		else if (i.tipo === 'tarifa') t.tarifas = r2(t.tarifas + i.valor);
		else if (i.tipo === 'estorno') t.creditos = r2(t.creditos + i.valor);
		else if (i.tipo === 'saldo') t.saldo_anterior = r2(t.saldo_anterior + i.valor);
		t.total = r2(t.total + i.valor);
	}
	return t;
}

/** Fatura completa para a tela e o PDF. */
async function detalhe(t, id, { soPortadores = null } = {}) {
	const f = await c.lerFatura(t, id);
	if (!f) return null;
	const cartao = await c.lerCartao(t, f.cartao);
	const titulo = await tituloDaFatura(t, f);
	const todos = await itens(t, id);
	const visiveis = soPortadores ? todos.filter((i) => soPortadores.includes(n(i.portador))) : todos;
	const tot = totais(todos);
	const [anterior] = await b.consultar(`SELECT ID AS id, COMPETENCIA AS competencia FROM ${c.T.fatura()} WHERE CARTAO_ID = :c AND COMPETENCIA < :comp ORDER BY COMPETENCIA DESC LIMIT 1`, { c: f.cartao, comp: f.competencia }, t);
	const [seguinte] = await b.consultar(`SELECT ID AS id, COMPETENCIA AS competencia FROM ${c.T.fatura()} WHERE CARTAO_ID = :c AND COMPETENCIA > :comp ORDER BY COMPETENCIA LIMIT 1`, { c: f.cartao, comp: f.competencia }, t);
	const sit = situacao(f, titulo);
	const [saldoFatura] = n(f.saldo_titulo) > 0 ? await b.consultar(`SELECT f2.ID AS id, f2.COMPETENCIA AS competencia FROM ${c.T.item()} i JOIN ${c.T.fatura()} f2 ON f2.ID = i.FATURA_ID
		WHERE i.TITULO_ID = :t`, { t: n(f.saldo_titulo) }, t) : [];
	return {
		...f, valor_total: r2(f.valor_total), saldo_levado: r2(f.saldo_levado), situacao: sit, cartao_dados: cartao, titulo_dados: titulo,
		totais: tot, total: f.situacao_gravada === 'A' ? tot.total : r2(f.valor_total), itens: visiveis, itens_ocultos: todos.length - visiveis.length,
		pago: titulo ? titulo.valor_pago : 0, anterior: anterior || null, seguinte: seguinte || null, saldo_fatura: saldoFatura || null,
		pode_fechar: f.situacao_gravada === 'A', pode_reabrir: f.situacao_gravada === 'F' && !(titulo && titulo.valor_pago > 0),
		pode_pagar: f.situacao_gravada === 'F' && !!titulo && !(titulo.valor_pago > 0), pode_estornar: !!titulo && titulo.valor_pago > 0,
	};
}

/**
 * Rateio do título da fatura: para cada título dos itens, as linhas de rateio dele (ou o plano/centro/projeto do título),
 * somadas por plano + centro + projeto + atividade; os estornos abatem do grupo do mesmo plano (ou de todos, na proporção).
 */
async function montarRateio(t, titulos, estornos) {
	const lista = [...new Set(titulos.map(Number).filter((x) => x > 0))];
	if (!lista.length) return [];
	const tit = await b.consultar(`SELECT CODIGO AS codigo, VALOR AS valor, CENTRO_CUSTO AS plano, DEPART AS centro, IFNULL(ID_PROJETO, 0) AS projeto, IFNULL(ID_ATIVIDADE, 0) AS atividade
		FROM ${c.T.pagar()} WHERE CODIGO IN (:lista)`, { lista }, t);
	const rat = await b.consultar(`SELECT PAGAR_ID AS titulo, PLANO_ID AS plano, CENTROCUSTO_ID AS centro, PROJETO_ID AS projeto, ATIVIDADE_ID AS atividade, VALOR AS valor, PERCENTUAL AS percentual
		FROM ${b.FIN()}.ct_rateio WHERE PAGAR_ID IN (:lista) ORDER BY ID`, { lista }, t);
	const porTitulo = new Map();
	rat.forEach((r) => { if (!porTitulo.has(n(r.titulo))) porTitulo.set(n(r.titulo), []); porTitulo.get(n(r.titulo)).push(r); });
	const grupos = new Map();
	const somar = (l, valor) => {
		const chave = [n(l.plano), n(l.centro), n(l.projeto), n(l.atividade)].join('|');
		const g = grupos.get(chave) || { plano: n(l.plano), centro: n(l.centro), projeto: n(l.projeto), atividade: n(l.atividade), valor: 0 };
		g.valor = r2(g.valor + valor);
		grupos.set(chave, g);
	};
	for (const x of tit) {
		const linhas = porTitulo.get(n(x.codigo));
		if (linhas && linhas.length) {
			let soma = 0;
			linhas.forEach((l, i) => {
				const v = i < linhas.length - 1 ? (r2(l.valor) > 0 ? r2(l.valor) : r2(n(l.percentual) * n(x.valor) / 100)) : r2(n(x.valor) - soma);
				soma = r2(soma + v);
				somar(l, v);
			});
		} else somar(x, r2(x.valor));
	}
	let lista2 = [...grupos.values()];
	for (const e of estornos) {
		let resto = r2(Math.abs(e.valor));
		const mesmo = lista2.find((g) => n(e.plano) > 0 && g.plano === n(e.plano) && g.valor > 0);
		if (mesmo) { const tira = Math.min(mesmo.valor, resto); mesmo.valor = r2(mesmo.valor - tira); resto = r2(resto - tira); }
		if (resto > 0) {
			const base = lista2.reduce((s, g) => s + Math.max(g.valor, 0), 0);
			if (base > 0) lista2.forEach((g) => { g.valor = r2(g.valor - resto * Math.max(g.valor, 0) / base); });
		}
	}
	lista2 = lista2.filter((g) => g.valor > 0 && g.plano > 0);
	return lista2.sort((a, b2) => b2.valor - a.valor);
}

/** Ajusta o rateio para fechar exatamente o total (a diferença de arredondamento vai para a maior linha). */
function fecharRateio(linhas, total) {
	if (!linhas.length) return linhas;
	const soma = r2(linhas.reduce((s, l) => s + l.valor, 0));
	const dif = r2(total - soma);
	if (Math.abs(dif) > 0) linhas[0].valor = r2(linhas[0].valor + dif);
	return linhas.filter((l) => l.valor > 0);
}

/** Fecha a fatura. Devolve { antes, depois, titulo, avisos }. */
async function fechar(id, { usuario = 0, visivel = async () => true } = {}) {
	const previa = await b.emTransacao(null, (t) => c.lerFatura(t, id));
	if (!previa) throw new c.ErroCartao(404, 'Fatura não encontrada.');
	const cartaoPrevio = await c.lerCartao(null, previa.cartao);
	if (!cartaoPrevio || !(await visivel(cartaoPrevio))) throw new c.ErroCartao(404, 'Fatura não encontrada.');
	if (previa.situacao_gravada !== 'A') throw new c.ErroCartao(409, 'A fatura já está fechada.');
	// Títulos novos com o tipo de pagamento do cartão entram antes de fechar
	await compras.capturar({ cartao: previa.cartao });
	return agrupamento.comTrava('P', () => b.emTransacao(null, async (t) => {
		const cartao = await c.lerCartao(t, previa.cartao, { travar: true });
		const f = await c.lerFatura(t, id, { travar: true });
		if (f.situacao_gravada !== 'A') throw new c.ErroCartao(409, 'A fatura já está fechada.');
		const antes = await detalhe(t, id);
		const lista = antes.itens;
		const impedem = [];
		if (cartao.comprovante_obrigatorio === 'S') {
			const sem = lista.filter((i) => (i.tipo === 'compra' || i.tipo === 'parcela') && n(i.compra) > 0 && i.comprovantes === 0 && i.origem !== 'N');
			sem.forEach((i) => impedem.push(`Compra ${i.compra} (${i.descricao}, ${b.dataBr(i.data)}): sem comprovante anexado.`));
		}
		const comTitulo = lista.filter((i) => n(i.titulo) > 0);
		const presos = await c.titulosPresos(t, comTitulo.map((i) => i.titulo));
		presos.forEach((p) => impedem.push(`Título ${p.titulo}: ${p.motivo}.`));
		if (impedem.length) throw new c.ErroCartao(409, 'A fatura não pode ser fechada ainda:', impedem);

		const tot = totais(lista);
		const avisos = [];
		let tituloId = null;
		let grupo = null;
		if (tot.total > 0) {
			const estornos = lista.filter((i) => i.tipo === 'estorno');
			const desconto = r2(-estornos.reduce((s, i) => s + i.valor, 0));
			const rateio = fecharRateio(await montarRateio(t, comTitulo.map((i) => i.titulo), estornos), tot.total);
			const competencia = cal.competenciaTitulo(f.fechamento);
			const feito = await agrupamento.agruparPagarCartao(t, {
				origens: comTitulo.map((i) => i.titulo), desconto, rateio, usuario,
				dados: {
					filial: cartao.filial, fornecedor: cartao.emissor, tipoPagamento: cartao.tipo_pagamento, plano: rateio.length ? rateio[0].plano : n(cartao.plano_compras),
					centro: rateio.length ? rateio[0].centro : n(cartao.centro_custo), documento: `FAT ${cartao.final || cartao.id} ${c.competenciaBr(f.competencia)}`,
					vencimento: f.vencimento, competencia, historico: `Fatura ${c.competenciaBr(f.competencia)} do cartao corporativo ${cartao.descricao}${cartao.final ? ` final ${cartao.final}` : ''}`,
				},
			});
			tituloId = feito.codigo;
			grupo = feito.grupo;
		} else if (tot.total < 0) {
			const seguinte = await c.faturaAberta(t, cartao, cal.competenciaSeguinte(f.competencia, 1));
			await b.inserir(`INSERT INTO ${c.T.item()} (FATURA_ID, TIPO, PARCELA, PARCELAS, DATA, DESCRICAO, VALOR, ORIGEM, USUARIO_ID, CRIADO_EM)
				VALUES (:fatura, 'estorno', 1, 1, :data, :descricao, :valor, 'S', :usuario, :agora)`, {
				fatura: seguinte.fatura.id, data: f.fechamento, descricao: `Crédito da fatura ${c.competenciaBr(f.competencia)}`, valor: tot.total, usuario: n(usuario) || null, agora: c.agoraTexto(),
			}, t);
			avisos.push(`O total ficou negativo: o crédito de R$ ${b.moeda(-tot.total)} foi para a fatura ${c.competenciaBr(seguinte.fatura.competencia)}.`);
		} else {
			avisos.push('A fatura não tem valor a pagar: fechada sem título.');
		}
		if (b.agora().data < f.fechamento) avisos.push(`Fechada antes do dia de fechamento (${b.dataBr(f.fechamento)}): compras com data até lá entram na fatura seguinte.`);
		await b.executar(`UPDATE ${c.T.fatura()} SET SITUACAO = 'F', TITULO_ID = :titulo, GRUPO = :grupo, VALOR_TOTAL = :total, SALDO_LEVADO = :saldo,
				FECHADA_EM = :agora, FECHADA_POR = :usuario WHERE ID = :id`,
		{ titulo: tituloId, grupo, total: tot.total, saldo: tot.total < 0 ? tot.total : 0, agora: c.agoraTexto(), usuario: n(usuario) || null, id: n(id) }, t);
		return { antes, depois: await detalhe(t, id), titulo: tituloId, avisos };
	}));
}

/** Reabre a fatura (sem pagamento). Devolve { antes, depois }. */
async function reabrir(id, { visivel = async () => true } = {}) {
	return agrupamento.comTrava('P', () => b.emTransacao(null, async (t) => {
		const f = await c.lerFatura(t, id, { travar: true });
		const cartao = f ? await c.lerCartao(t, f.cartao) : null;
		if (!f || !(await visivel(cartao))) throw new c.ErroCartao(404, 'Fatura não encontrada.');
		if (f.situacao_gravada !== 'F') throw new c.ErroCartao(409, 'A fatura já está aberta.');
		const antes = await detalhe(t, id);
		if (antes.titulo_dados && antes.titulo_dados.valor_pago > 0) {
			throw new c.ErroCartao(409, `A fatura tem pagamento (R$ ${b.moeda(antes.titulo_dados.valor_pago)} em ${b.dataBr(antes.titulo_dados.data_pagamento)}): estorne o pagamento antes de reabrir.`);
		}
		if (n(f.grupo) > 0) {
			try {
				await agrupamento.cancelarNaTransacao(t, 'P', n(f.grupo));
			} catch (erro) {
				if (erro instanceof agrupamento.ErroAgrupamento) throw new c.ErroCartao(409, erro.message, (erro.detalhes || []).map((d) => `Título ${d.codigo}: ${d.motivo}`));
				throw erro;
			}
			// O título da fatura saiu: a aprovação dele (alçada) sai junto
			if (n(f.titulo) > 0) {
				await b.executar(`DELETE FROM ${b.FIN()}.aprovacao_titulo WHERE PAGAR_ID = :t`, { t: n(f.titulo) }, t).catch((erro) => { if (!/doesn't exist/i.test(erro.message)) throw erro; });
			}
		}
		if (r2(f.saldo_levado) < 0) {
			// Crédito levado para a fatura seguinte volta (só se ela ainda está aberta)
			const [credito] = await b.consultar(`SELECT i.ID AS id, f2.SITUACAO AS situacao, f2.COMPETENCIA AS competencia FROM ${c.T.item()} i JOIN ${c.T.fatura()} f2 ON f2.ID = i.FATURA_ID
				WHERE f2.CARTAO_ID = :cartao AND i.ORIGEM = 'S' AND i.TIPO = 'estorno' AND i.DESCRICAO = :descricao`, { cartao: f.cartao, descricao: `Crédito da fatura ${c.competenciaBr(f.competencia)}` }, t);
			if (credito && credito.situacao !== 'A') throw new c.ErroCartao(409, `O crédito desta fatura já está na fatura ${c.competenciaBr(credito.competencia)}, que está fechada: reabra-a antes.`);
			if (credito) await b.executar(`DELETE FROM ${c.T.item()} WHERE ID = :id`, { id: credito.id }, t);
		}
		await b.executar(`UPDATE ${c.T.fatura()} SET SITUACAO = 'A', TITULO_ID = NULL, GRUPO = NULL, VALOR_TOTAL = 0, SALDO_LEVADO = 0, SALDO_TITULO_ID = NULL,
			FECHADA_EM = NULL, FECHADA_POR = NULL WHERE ID = :id`, { id: n(id) }, t);
		return { antes, depois: await detalhe(t, id) };
	}));
}

/**
 * Lança item avulso na fatura aberta: encargo (juros, iof, multa) ou tarifa — título a pagar do emissor com o plano
 * do cartão para aquele tipo (ou o informado) — ou estorno/crédito (item negativo, sem título; abate do total).
 * corpo: { tipo, encargo?, valor, data, descricao, plano?, centro?, compra? }. Devolve { item, titulo }.
 */
async function lancarAvulso(faturaId, corpo, { usuario = 0, visivel = async () => true, origem = 'M' } = {}) {
	const tipo = String(corpo.tipo || '');
	const encargo = tipo === 'encargo' ? String(corpo.encargo || '') : null;
	const valor = r2(Math.abs(Number(String(corpo.valor ?? '').replace(',', '.')) || 0));
	const data = b.dataValida(corpo.data) || b.agora().data;
	const descricao = String(corpo.descricao || '').trim();
	const erros = [];
	if (!TIPOS_AVULSOS.includes(tipo)) erros.push('Escolha o tipo do lançamento: encargo, tarifa/anuidade ou estorno/crédito.');
	if (tipo === 'encargo' && !ENCARGOS[encargo]) erros.push('Escolha o encargo: juros do rotativo, IOF ou multa.');
	if (!(valor > 0)) erros.push('Informe o valor (maior que zero).');
	if (descricao.length > 120) erros.push('A descrição pode ter até 120 caracteres.');
	if (erros.length) throw new c.ErroCartao(422, erros.join(' '), erros);
	return b.emTransacao(null, async (t) => {
		const f = await c.lerFatura(t, faturaId, { travar: true });
		const cartao = f ? await c.lerCartao(t, f.cartao) : null;
		if (!f || !(await visivel(cartao))) throw new c.ErroCartao(404, 'Fatura não encontrada.');
		if (f.situacao_gravada !== 'A') throw new c.ErroCartao(409, 'A fatura está fechada: reabra-a (sem pagamento) ou lance na fatura seguinte.');
		const planoPadrao = tipo === 'tarifa' ? cartao.plano_tarifa : tipo === 'encargo' ? cartao[`plano_${encargo}`] : 0;
		const plano = n(corpo.plano) || n(planoPadrao) || (tipo === 'estorno' ? n(cartao.plano_compras) : 0);
		const centro = n(corpo.centro) || n(cartao.centro_custo);
		if (tipo !== 'estorno' && !(plano > 0)) {
			throw new c.ErroCartao(422, `Informe o plano financeiro (ou configure no cartão o plano ${tipo === 'tarifa' ? 'das tarifas' : `de ${ENCARGOS[encargo]}`}).`);
		}
		if (plano > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :x AND TIPO = 'O'`, { x: plano }))) {
			throw new c.ErroCartao(422, `O plano financeiro ${plano} não existe ou não é uma conta de lançamento.`);
		}
		const texto = descricao || (tipo === 'encargo' ? ENCARGOS[encargo] : tipo === 'tarifa' ? 'Tarifa/anuidade' : 'Estorno/crédito');
		let titulo = null;
		if (tipo !== 'estorno') {
			titulo = await c.inserirTitulo(t, {
				filial: cartao.filial, fornecedor: cartao.emissor, valor, vencimento: f.vencimento, documento: `FAT ${cartao.final || cartao.id} ${c.competenciaBr(f.competencia)}`,
				historico: `Cartao corporativo ${cartao.descricao} - fatura ${c.competenciaBr(f.competencia)} - ${texto}`, plano, centro, tipoPagamento: cartao.tipo_pagamento,
				competencia: cal.competenciaTitulo(data),
			});
			await compras.retirarDaAlcada(t, cartao, [titulo]);
		}
		const compra = n(corpo.compra) > 0 ? n(corpo.compra) : null;
		const item = await b.inserir(`INSERT INTO ${c.T.item()} (FATURA_ID, COMPRA_ID, TITULO_ID, TIPO, ENCARGO, PARCELA, PARCELAS, DATA, DESCRICAO, VALOR, PLANO_ID, CENTRO_CUSTO_ID,
				ORIGEM, USUARIO_ID, CRIADO_EM)
			VALUES (:fatura, :compra, :titulo, :tipo, :encargo, 1, 1, :data, :descricao, :valor, :plano, :centro, :origem, :usuario, :agora)`, {
			fatura: f.id, compra, titulo, tipo, encargo, data, descricao: texto.slice(0, 120), valor: tipo === 'estorno' ? -valor : valor, plano: plano || null,
			centro: centro || null, origem, usuario: n(usuario) || null, agora: c.agoraTexto(),
		}, t);
		return { item, titulo, fatura: f.id, tipo, valor: tipo === 'estorno' ? -valor : valor, descricao: texto, cartao };
	});
}

/** Exclui item avulso (encargo, tarifa, estorno) de fatura aberta. Devolve o item excluído. */
async function excluirAvulso(faturaId, itemId, { visivel = async () => true } = {}) {
	return b.emTransacao(null, async (t) => {
		const f = await c.lerFatura(t, faturaId, { travar: true });
		const cartao = f ? await c.lerCartao(t, f.cartao) : null;
		if (!f || !(await visivel(cartao))) throw new c.ErroCartao(404, 'Fatura não encontrada.');
		if (f.situacao_gravada !== 'A') throw new c.ErroCartao(409, 'A fatura está fechada: reabra-a antes de excluir o lançamento.');
		const [i] = await b.consultar(`SELECT ID AS id, TIPO AS tipo, TITULO_ID AS titulo, VALOR AS valor, DESCRICAO AS descricao, ORIGEM AS origem FROM ${c.T.item()}
			WHERE ID = :item AND FATURA_ID = :fatura`, { item: n(itemId), fatura: n(faturaId) }, t);
		if (!i) throw new c.ErroCartao(404, 'Lançamento não encontrado nesta fatura.');
		if (!TIPOS_AVULSOS.includes(i.tipo) || i.origem === 'S') throw new c.ErroCartao(409, 'Só encargos, tarifas e estornos lançados na fatura saem por aqui (compras saem pela tela de compras; o saldo anterior, pelo estorno do pagamento da fatura anterior).');
		const presos = await c.titulosPresos(t, [i.titulo]);
		if (presos.length) throw new c.ErroCartao(409, `Título ${presos[0].titulo}: ${presos[0].motivo}.`);
		await b.executar(`DELETE FROM ${c.T.item()} WHERE ID = :id`, { id: i.id }, t);
		await c.excluirTitulos(t, [i.titulo]);
		await b.executar(`UPDATE ${c.T.linha()} SET ITEM_ID = NULL, SITUACAO = 'P' WHERE ITEM_ID = :id`, { id: i.id }, t);
		return { ...i, valor: r2(i.valor) };
	});
}

/**
 * Paga a fatura fechada (total ou parcial). pedido: { conta, data, valor, historico }. O restante do parcial vai para a
 * primeira fatura aberta seguinte como "saldo anterior". Devolve { antes, depois, pagamento }.
 */
async function pagar(id, pedido, { visivel = async () => true, usuario = 0 } = {}) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const f = await c.lerFatura(t, id, { travar: true });
		const cartao = f ? await c.lerCartao(t, f.cartao, { travar: true }) : null;
		if (!f || !(await visivel(cartao))) throw new c.ErroCartao(404, 'Fatura não encontrada.');
		if (f.situacao_gravada !== 'F') throw new c.ErroCartao(409, 'Feche a fatura antes de pagar.');
		if (!(n(f.titulo) > 0)) throw new c.ErroCartao(409, 'Esta fatura não tem valor a pagar.');
		const antes = await detalhe(t, id);
		const seguinte = await c.faturaAberta(t, cartao, cal.competenciaSeguinte(f.competencia, 1));
		const pagamento = await baixa.cartaoCorporativo.pagarFatura(t, {
			titulo: f.titulo, conta: n(pedido.conta) || n(cartao.conta), data: pedido.data, valor: pedido.valor, historico: pedido.historico,
			vencimentoRestante: seguinte.fatura.vencimento,
		});
		if (pagamento.parcial) {
			await b.inserir(`INSERT INTO ${c.T.item()} (FATURA_ID, TITULO_ID, TIPO, PARCELA, PARCELAS, DATA, DESCRICAO, VALOR, ORIGEM, USUARIO_ID, CRIADO_EM)
				VALUES (:fatura, :titulo, 'saldo', 1, 1, :data, :descricao, :valor, 'S', :usuario, :agora)`, {
				fatura: seguinte.fatura.id, titulo: pagamento.parcial.novo, data: b.dataValida(pedido.data) || b.agora().data,
				descricao: `Saldo da fatura ${c.competenciaBr(f.competencia)}`, valor: pagamento.parcial.restante, usuario: n(usuario) || null, agora: c.agoraTexto(),
			}, t);
			await b.executar(`UPDATE ${c.T.fatura()} SET SALDO_LEVADO = :saldo, SALDO_TITULO_ID = :titulo WHERE ID = :id`, { saldo: pagamento.parcial.restante, titulo: pagamento.parcial.novo, id: n(id) }, t);
			pagamento.fatura_seguinte = { id: seguinte.fatura.id, competencia: seguinte.fatura.competencia, vencimento: seguinte.fatura.vencimento };
		}
		return { antes, depois: await detalhe(t, id), pagamento };
	}));
}

/** Estorna o pagamento da fatura (e o saldo levado, se houver). Devolve { antes, depois, estorno }. */
async function estornar(id, { visivel = async () => true } = {}) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const f = await c.lerFatura(t, id, { travar: true });
		const cartao = f ? await c.lerCartao(t, f.cartao) : null;
		if (!f || !(await visivel(cartao))) throw new c.ErroCartao(404, 'Fatura não encontrada.');
		const antes = await detalhe(t, id);
		if (!antes.titulo_dados || !(antes.titulo_dados.valor_pago > 0)) throw new c.ErroCartao(409, 'A fatura não tem pagamento para estornar.');
		const restante = n(f.saldo_titulo);
		if (restante > 0) {
			const [item] = await b.consultar(`SELECT i.ID AS id, f2.SITUACAO AS situacao, f2.COMPETENCIA AS competencia FROM ${c.T.item()} i JOIN ${c.T.fatura()} f2 ON f2.ID = i.FATURA_ID
				WHERE i.TITULO_ID = :titulo`, { titulo: restante }, t);
			if (item && item.situacao !== 'A') throw new c.ErroCartao(409, `O saldo levado está na fatura ${c.competenciaBr(item.competencia)}, que já foi fechada: reabra-a antes de estornar este pagamento.`);
			if (item) await b.executar(`DELETE FROM ${c.T.item()} WHERE ID = :id`, { id: item.id }, t);
		}
		const estorno = await baixa.cartaoCorporativo.estornarFatura(t, { titulo: f.titulo, restante });
		await b.executar(`UPDATE ${c.T.fatura()} SET SALDO_LEVADO = 0, SALDO_TITULO_ID = NULL WHERE ID = :id`, { id: n(id) }, t);
		return { antes, depois: await detalhe(t, id), estorno };
	}));
}

module.exports = { situacao, itens, totais, detalhe, montarRateio, fecharRateio, fechar, reabrir, lancarAvulso, excluirAvulso, pagar, estornar, ENCARGOS, NOMES_TIPO, TIPOS_AVULSOS };
