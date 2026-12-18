const b = require('./banco');

/*
 * Crédito do cliente na baixa de títulos a receber, como o SAX desktop:
 *   LancaCreditoCliente (uCreditoClienteUtils.pas)  INSERT em financeiro.cred_clie (C = crédito, D = débito/uso)
 *   SaldoCreditoCliente                              publico.cad_clie.CREDITO ± valor; no uso, CRED_LIBERADO − valor (não negativo)
 *   Gravar_Contas_Cred / Gravar_Caixa_Cred (DADOS)   vínculo título ↔ lançamento de crédito, com o COD_BAIXA
 *                                                     (contas_cred na baixa pela conta, caixas_cred na baixa pelo caixa)
 *   Estorno: os lançamentos da baixa são excluídos e o saldo volta pelo valor deles (ver reverter)
 * O saldo do cliente é travado (SELECT ... FOR UPDATE) na transação da baixa antes de conferir e gravar.
 * HISTORICO de cred_clie é BLOB lido pelo desktop em latin1: gravado convertido para latin1.
 */

/** A base tem cred_clie.ORCAMENTO_ID (pedido do lançamento)? Conferido com cache de 5 minutos por empresa. */
const temColunaPedido = () => require('../../ppcp/roteiro').temColuna(`${b.FIN()}.cred_clie`, 'ORCAMENTO_ID');

/** Cliente e saldo de crédito (com `travar`, FOR UPDATE). */
async function ler(t, cliente, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) AS nome,
		IFNULL(CREDITO, 0) AS credito, IFNULL(CRED_LIBERADO, 0) AS liberado
		FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente ${travar ? 'FOR UPDATE' : ''}`, { cliente: Number(cliente) || 0 }, t);
	return c ? { ...c, credito: b.r2(c.credito), liberado: b.r2(c.liberado) } : null;
}

/**
 * Quanto do crédito pode ser usado na baixa: o saldo; com "Bloquear crédito do cliente" na empresa do título
 * (empresas.BLOQ_CRED_CLI), só o que foi liberado (CRED_LIBERADO), como o editClienteCreditoExit do desktop.
 */
function disponivel(cliente, { bloqueado = false } = {}) {
	if (!cliente) return 0;
	const saldo = Math.max(b.r2(cliente.credito), 0);
	return bloqueado ? Math.min(saldo, Math.max(b.r2(cliente.liberado), 0)) : saldo;
}

/**
 * LancaCreditoCliente + SaldoCreditoCliente: grava o lançamento e acerta o saldo. Devolve o CODIGO do cred_clie.
 * caracteristica: N = Normal, E = Especial (CARAC_CREDITO); notaId: nota que gerou o crédito (NOTA_ID);
 * orcamento: pedido (cad_orca) a que o lançamento se refere (cred_clie.ORCAMENTO_ID, opcional): só é gravado quando há
 * pedido e a coluna existe na base (bases sem ela, e o desktop, seguem iguais).
 */
async function lancar(t, { cliente, valor, data, historico, tipo, caracteristica = 'N', notaId = 0, orcamento = 0 }) {
	const v = b.r2(valor);
	if (!(v > 0)) return 0;
	if (!['C', 'D'].includes(tipo)) throw new b.ErroBaixa(422, 'Tipo do lançamento de crédito inválido.');
	const pedido = Number(orcamento) || 0;
	const comPedido = pedido > 0 && await temColunaPedido();
	const id = await b.inserir(`INSERT INTO ${b.FIN()}.cred_clie (CLIENTE, VALOR, DATA, HISTORICO, CREDITO_DEBITO, CARAC_CREDITO, NOTA_ID${comPedido ? ', ORCAMENTO_ID' : ''})
		VALUES (:cliente, :valor, :data, CONVERT(:historico USING latin1), :tipo, :carac, :nota${comPedido ? ', :pedido' : ''})`,
	{
		cliente: Number(cliente) || 0, valor: v, data: b.dataValida(data) || b.agora().data, historico: String(historico || '').slice(0, 1000), tipo,
		carac: caracteristica === 'E' ? 'E' : 'N', nota: Number(notaId) || 0, pedido,
	}, t);
	if (tipo === 'C') {
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET CREDITO = IFNULL(CREDITO, 0) + :valor WHERE CODIGO = :cliente`, { valor: v, cliente: Number(cliente) }, t);
	} else {
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET CREDITO = IFNULL(CREDITO, 0) - :valor, CRED_LIBERADO = GREATEST(IFNULL(CRED_LIBERADO, 0) - :valor, 0)
			WHERE CODIGO = :cliente`, { valor: v, cliente: Number(cliente) }, t);
	}
	return id;
}

/** Gravar_Contas_Cred (conta) / Gravar_Caixa_Cred (caixa): vínculo do título com o lançamento de crédito. */
async function vincular(t, { destino, titulo, credito, codBaixa }) {
	if (!(Number(credito) > 0)) return 0;
	const tabela = destino === 'caixa' ? 'caixas_cred' : 'contas_cred';
	return b.inserir(`INSERT INTO ${b.FIN()}.${tabela} (CT_PAGAR_RECEB, CREDITO, PAGAR_RECEB, COD_BAIXA) VALUES (:titulo, :credito, 'R', :codBaixa)`,
		{ titulo: Number(titulo) || 0, credito: Number(credito), codBaixa: Number(codBaixa) || 0 }, t);
}

/** Vínculos de crédito (contas_cred e caixas_cred) dos títulos a receber, com o lançamento de crédito. */
async function vinculos(t, titulos) {
	const lista = [...new Set((titulos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return [];
	return b.consultar(`
		SELECT 'contas_cred' AS tabela, X.CODIGO AS id, X.CT_PAGAR_RECEB AS titulo, X.CREDITO AS credito, X.COD_BAIXA AS cod_baixa,
		       CC.CLIENTE AS cliente, CC.VALOR AS valor, CC.CREDITO_DEBITO AS tipo
		  FROM ${b.FIN()}.contas_cred X LEFT JOIN ${b.FIN()}.cred_clie CC ON CC.CODIGO = X.CREDITO
		 WHERE X.PAGAR_RECEB = 'R' AND X.CT_PAGAR_RECEB IN (:lista)
		UNION ALL
		SELECT 'caixas_cred', X.CODIGO, X.CT_PAGAR_RECEB, X.CREDITO, X.COD_BAIXA, CC.CLIENTE, CC.VALOR, CC.CREDITO_DEBITO
		  FROM ${b.FIN()}.caixas_cred X LEFT JOIN ${b.FIN()}.cred_clie CC ON CC.CODIGO = X.CREDITO
		 WHERE X.PAGAR_RECEB = 'R' AND X.CT_PAGAR_RECEB IN (:lista)`, { lista }, t);
}

/** Exclui os vínculos e os lançamentos de crédito (estorno da baixa). */
async function excluir(t, { vinculosIds = [], lancamentos = [] }) {
	for (const v of vinculosIds) await b.executar(`DELETE FROM ${b.FIN()}.${v.tabela === 'caixas_cred' ? 'caixas_cred' : 'contas_cred'} WHERE CODIGO = :id`, { id: Number(v.id) }, t);
	const ids = [...new Set(lancamentos.map(Number).filter((n) => n > 0))];
	if (ids.length) await b.executar(`DELETE FROM ${b.FIN()}.cred_clie WHERE CODIGO IN (:ids)`, { ids }, t);
}

/**
 * Desfaz o efeito de um lançamento excluído no saldo do cliente (estorno da baixa): crédito tirado diminui o saldo,
 * débito (uso) tirado devolve o saldo; o liberado não passa do saldo. O desktop recalcula o saldo inteiro pela soma de
 * cred_clie (Recalcular_Creditos); aqui só o lançamento estornado muda o saldo, para não alterar sem aviso o saldo de
 * clientes com diferença antiga entre o cadastro e os lançamentos.
 */
async function reverter(t, { cliente, tipo, valor }) {
	const v = b.r2(valor);
	if (!(v > 0) || !(Number(cliente) > 0)) return;
	if (tipo === 'C') {
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET CREDITO = IFNULL(CREDITO, 0) - :valor WHERE CODIGO = :cliente`, { valor: v, cliente: Number(cliente) }, t);
	} else {
		// O uso tirou o valor também do liberado (lancar): o estorno devolve aos dois (o liberado não passa do saldo;
		// o MySQL aplica o SET da esquerda para a direita, então CREDITO já está atualizado na segunda expressão)
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET CREDITO = IFNULL(CREDITO, 0) + :valor,
			CRED_LIBERADO = LEAST(IFNULL(CRED_LIBERADO, 0) + :valor, GREATEST(CREDITO, 0)) WHERE CODIGO = :cliente`, { valor: v, cliente: Number(cliente) }, t);
	}
	await b.executar(`UPDATE ${b.PUB()}.cad_clie SET CRED_LIBERADO = GREATEST(CREDITO, 0) WHERE CODIGO = :cliente AND IFNULL(CRED_LIBERADO, 0) > GREATEST(CREDITO, 0)`, { cliente: Number(cliente) }, t);
}

/*
 * Lançamentos manuais da tela Financeiro > Créditos de clientes (TForm_CreditoCliente / TCad_CreditoCliente do desktop).
 * Novo: crédito ou débito com a data de hoje; Alterar: só histórico e característica (como o desktop); Excluir: só o
 * lançamento que não veio de uma baixa nem de uma nota (o desktop excluía qualquer um e deixava o vínculo órfão).
 */
const HISTORICO_MAX = 255;
const HISTORICO = 'CONVERT(CONVERT(cr.HISTORICO USING latin1) USING utf8)';

/** Lançamentos (com `travar`, FOR UPDATE), histórico já como texto. */
async function lancamentos(t, codigos, { travar = false } = {}) {
	const ids = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
	if (!ids.length) return [];
	const linhas = await b.consultar(`SELECT cr.CODIGO AS codigo, cr.CLIENTE AS cliente, cr.VALOR AS valor, DATE_FORMAT(cr.DATA, '%Y-%m-%d') AS data,
		${HISTORICO} AS historico, cr.CREDITO_DEBITO AS tipo, cr.CARAC_CREDITO AS caracteristica, cr.NOTA_ID AS nota_id
		FROM ${b.FIN()}.cred_clie cr WHERE cr.CODIGO IN (:ids) ${travar ? 'FOR UPDATE' : ''}`, { ids }, t);
	return linhas.map((l) => ({ ...l, valor: b.r2(l.valor), historico: l.historico || '' }));
}

/** Onde cada lançamento foi gerado ou usado: nota (NOTA_ID) e baixas de recebimento (contas_cred / caixas_cred). */
async function usos(t, codigos) {
	const ids = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
	const mapa = new Map(ids.map((id) => [id, { nota: null, baixas: [] }]));
	if (!ids.length) return mapa;
	const notas = await b.consultar(`SELECT cr.CODIGO AS codigo, n.CODIGO AS nota, TRIM(n.NUMERO) AS numero, n.SERIE AS serie, n.FILIAL AS filial,
		DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') AS emissao, cr.NOTA_ID AS nota_id
		FROM ${b.FIN()}.cred_clie cr LEFT JOIN ${b.PRI()}.cad_nf n ON n.CODIGO = cr.NOTA_ID
		WHERE cr.CODIGO IN (:ids) AND cr.NOTA_ID > 0`, { ids }, t);
	for (const n of notas) mapa.get(n.codigo).nota = { codigo: n.nota_id, numero: n.numero || '', serie: n.serie, filial: n.filial, emissao: n.emissao, existe: !!n.nota };
	const baixas = await b.consultar(`
		SELECT X.CREDITO AS credito, 'conta' AS origem, X.CT_PAGAR_RECEB AS titulo, X.COD_BAIXA AS cod_baixa, r.DOCUMENTO AS documento, r.FILIAL AS filial,
		       DATE_FORMAT(r.DATA_PGTO, '%Y-%m-%d') AS data_pagamento
		  FROM ${b.FIN()}.contas_cred X LEFT JOIN ${b.FIN()}.ct_receb r ON r.CODIGO = X.CT_PAGAR_RECEB
		 WHERE X.PAGAR_RECEB = 'R' AND X.CREDITO IN (:ids)
		UNION ALL
		SELECT X.CREDITO, 'caixa', X.CT_PAGAR_RECEB, X.COD_BAIXA, r.DOCUMENTO, r.FILIAL, DATE_FORMAT(r.DATA_PGTO, '%Y-%m-%d')
		  FROM ${b.FIN()}.caixas_cred X LEFT JOIN ${b.FIN()}.ct_receb r ON r.CODIGO = X.CT_PAGAR_RECEB
		 WHERE X.PAGAR_RECEB = 'R' AND X.CREDITO IN (:ids)`, { ids }, t);
	for (const x of baixas) mapa.get(Number(x.credito)).baixas.push({ ...x, credito: undefined, documento: (x.documento || '').trim() });
	return mapa;
}

/** Texto do bloqueio de um lançamento vinculado, ou '' quando ele é manual. */
function motivoVinculo(uso) {
	if (!uso) return '';
	if (uso.nota) return `gerado pela nota ${uso.nota.numero || uso.nota.codigo} (exclua ou estorne a nota)`;
	if (uso.baixas.length) {
		const docs = [...new Set(uso.baixas.map((x) => x.documento || `título ${x.titulo}`))].slice(0, 3).join(', ');
		return `vinculado à baixa de ${docs} (estorne a baixa em Contas a receber)`;
	}
	return '';
}

function validarManual({ historico, caracteristica }) {
	const problemas = [];
	const texto = String(historico ?? '').trim();
	if (texto.length > HISTORICO_MAX) problemas.push(`O histórico deve ter até ${HISTORICO_MAX} caracteres`);
	if (caracteristica !== undefined && !['N', 'E'].includes(caracteristica)) problemas.push('Característica inválida (use Normal ou Especial)');
	return { texto, problemas };
}

/** Novo lançamento manual (crédito ou débito) com a data de hoje. Devolve o lançamento gravado. */
/*
 * Lançamento manual. `antecipacao` ({ orcamento }) marca o crédito como antecipação do pedido de venda (Reforma
 * Tributária, chamado 52508): o pedido é conferido (mesmo cliente, aprovado e com saldo a faturar), fica gravado no
 * crédito (ORCAMENTO_ID) e, a partir do início da nota de débito da empresa do pedido, nasce a pendência da nota.
 * opcoes: { usuario, req } (req para a empresa liberada ao usuário e a auditoria da pendência).
 */
async function lancarManual({ cliente, tipo, valor, historico, caracteristica = 'N', antecipacao = null }, transaction = null, { usuario = null, req = null } = {}) {
	const { texto, problemas } = validarManual({ historico, caracteristica });
	const v = b.r2(valor);
	if (!['C', 'D'].includes(tipo)) problemas.push('Informe se é crédito ou débito');
	else if (antecipacao && tipo !== 'C') problemas.push('A antecipação de pedido é sempre um crédito do cliente');
	if (!(Number(cliente) > 0)) problemas.push('Informe o cliente');
	if (!(v > 0)) problemas.push('Informe um valor maior que zero');
	else if (v > 99999999.99) problemas.push('O valor deve ser de até 99.999.999,99');
	if (problemas.length) throw new b.ErroBaixa(422, problemas.join('; '), problemas);
	return b.emTransacao(transaction, async (t) => {
		const dono = await ler(t, cliente, { travar: true });
		if (!dono) throw new b.ErroBaixa(422, 'Cliente não encontrado', ['Cliente não encontrado']);
		const notaDebito = antecipacao ? require('../../vendas/nota_debito_antecipacao/registro') : null;
		const pedido = antecipacao ? await notaDebito.conferirPedido(t, { orcamento: antecipacao.orcamento, cliente: dono.codigo, filial: 0 }) : null;
		if (pedido && req && !(await require('../../../utils/filiais_usuario').liberada(req, pedido.FILIAL))) {
			throw new b.ErroBaixa(422, `O pedido ${pedido.CODIGO} é de uma empresa não liberada para você.`, ['Pedido de empresa não liberada']);
		}
		const hoje = b.agora().data;
		const id = await lancar(t, { cliente: dono.codigo, tipo, valor: v, data: hoje, historico: texto, caracteristica, orcamento: pedido ? pedido.CODIGO : 0 });
		const nota = pedido ? await notaDebito.antecipacao(t, {
			filial: pedido.FILIAL, cliente: dono.codigo, orcamento: pedido.CODIGO, credClieId: id, data: hoje, valor: v, usuario, req,
		}) : null;
		const [gravado] = await lancamentos(t, [id]);
		return { lancamento: gravado, antes: dono, depois: await ler(t, dono.codigo), pedido: pedido ? Number(pedido.CODIGO) : 0, nota_debito: nota };
	});
}

/** Alterar: só histórico e característica (valor, tipo, cliente e data não mudam, como no desktop). */
async function alterarManual(codigo, { historico, caracteristica }, transaction = null) {
	const { texto, problemas } = validarManual({ historico, caracteristica });
	if (problemas.length) throw new b.ErroBaixa(422, problemas.join('; '), problemas);
	return b.emTransacao(transaction, async (t) => {
		const [antes] = await lancamentos(t, [codigo], { travar: true });
		if (!antes) throw new b.ErroBaixa(404, 'Lançamento de crédito não encontrado.');
		await b.executar(`UPDATE ${b.FIN()}.cred_clie SET HISTORICO = CONVERT(:historico USING latin1), CARAC_CREDITO = :carac WHERE CODIGO = :codigo`,
			{ historico: historico === undefined ? antes.historico : texto, carac: caracteristica === undefined ? antes.caracteristica : caracteristica, codigo: antes.codigo }, t);
		const [depois] = await lancamentos(t, [codigo]);
		return { antes, depois };
	});
}

/**
 * Exclui lançamentos manuais, tudo ou nada: se algum veio de uma baixa ou de uma nota, nenhum é excluído (409 com a
 * lista). O saldo do cliente volta pelo valor de cada lançamento (crédito tirado diminui, débito tirado devolve).
 */
async function excluirManual(codigos, transaction = null, { req = null } = {}) {
	return b.emTransacao(transaction, async (t) => {
		const lista = await lancamentos(t, codigos, { travar: true });
		if (!lista.length) throw new b.ErroBaixa(404, 'Lançamento(s) de crédito não encontrado(s).');
		const mapa = await usos(t, lista.map((l) => l.codigo));
		const bloqueados = lista.map((l) => ({ l, motivo: motivoVinculo(mapa.get(l.codigo)) })).filter((x) => x.motivo);
		if (bloqueados.length) {
			const detalhes = bloqueados.map((x) => `Lançamento ${x.l.codigo}: ${x.motivo}`);
			throw new b.ErroBaixa(409, `Nenhum lançamento foi excluído: lançamento gerado ou usado por uma baixa ou nota não pode ser excluído aqui; desmarque-o. ${detalhes.join('; ')}`, detalhes);
		}
		// Crédito de antecipação de pedido: nota de débito emitida bloqueia; a pendência é cancelada junto
		const nd = await require('../../vendas/nota_debito_antecipacao/registro').aoExcluirCreditos(t, lista.map((l) => l.codigo), { req });
		if (nd.erros.length) throw new b.ErroBaixa(409, `Nenhum lançamento foi excluído: ${nd.erros.join(' ')}`, nd.erros);
		for (const cliente of [...new Set(lista.map((l) => l.cliente))].sort((x, y) => x - y)) await ler(t, cliente, { travar: true });
		for (const l of lista) await reverter(t, { cliente: l.cliente, tipo: l.tipo, valor: l.valor });
		await b.executar(`DELETE FROM ${b.FIN()}.cred_clie WHERE CODIGO IN (:ids)`, { ids: lista.map((l) => l.codigo) }, t);
		return lista;
	});
}

/**
 * Exclui lançamentos gerados por uma nota, para quem regrava o que a nota gera (ex.: os créditos por regra de comissão
 * no recálculo das comissões, services/vendas/comissao_motor). Na transação de quem chama, tudo ou nada:
 *   - só sai lançamento da própria nota (NOTA_ID = nota): código de outra nota, ou que não existe, responde 422;
 *   - lançamento usado numa baixa de recebimento (contas_cred / caixas_cred) não sai: 409 com a lista (estorne a baixa);
 *   - os clientes são travados em ordem (FOR UPDATE) e o saldo de cada um volta pelo valor do lançamento (reverter).
 * Devolve os lançamentos excluídos.
 */
async function excluirDaNota(t, { nota, codigos }) {
	const codigoNota = Number(nota) || 0;
	const pedidos = [...new Set((codigos || []).map(Number).filter((x) => x > 0))];
	if (!pedidos.length) return [];
	if (!(codigoNota > 0)) throw new b.ErroBaixa(422, 'Informe a nota dos lançamentos de crédito.');
	const lista = await lancamentos(t, pedidos, { travar: true });
	const daNota = new Set(lista.filter((l) => Number(l.nota_id) === codigoNota).map((l) => l.codigo));
	const fora = pedidos.filter((c) => !daNota.has(c));
	if (fora.length) {
		const detalhes = fora.map((c) => `Lançamento ${c}: não é da nota ${codigoNota}`);
		throw new b.ErroBaixa(422, `Nenhum lançamento de crédito foi excluído: ${detalhes.join('; ')}`, detalhes);
	}
	const mapa = await usos(t, pedidos);
	const usados = lista.filter((l) => (mapa.get(l.codigo) || { baixas: [] }).baixas.length);
	if (usados.length) {
		const detalhes = usados.map((l) => `Lançamento ${l.codigo}: ${motivoVinculo({ nota: null, baixas: mapa.get(l.codigo).baixas })}`);
		throw new b.ErroBaixa(409, `Nenhum lançamento de crédito foi excluído: lançamento usado numa baixa não pode ser excluído. ${detalhes.join('; ')}`, detalhes);
	}
	for (const cliente of [...new Set(lista.map((l) => l.cliente))].sort((x, y) => x - y)) await ler(t, cliente, { travar: true });
	for (const l of lista) await reverter(t, { cliente: l.cliente, tipo: l.tipo, valor: l.valor });
	await b.executar(`DELETE FROM ${b.FIN()}.cred_clie WHERE CODIGO IN (:ids) AND NOTA_ID = :nota`, { ids: lista.map((l) => l.codigo), nota: codigoNota }, t);
	return lista;
}

/**
 * Recalcular_Creditos do desktop para um cliente: saldo = soma dos créditos − soma dos débitos; o liberado não passa
 * do saldo. Devolve o saldo antes e depois.
 */
async function recalcular(cliente, transaction = null) {
	return b.emTransacao(transaction, async (t) => {
		const antes = await ler(t, cliente, { travar: true });
		if (!antes) throw new b.ErroBaixa(404, 'Cliente não encontrado.');
		const [s] = await b.consultar(`SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 0) AS total FROM ${b.FIN()}.cred_clie WHERE CLIENTE = :cliente`, { cliente: antes.codigo }, t);
		const total = b.r2(s.total);
		await b.executar(`UPDATE ${b.PUB()}.cad_clie SET CREDITO = :total, CRED_LIBERADO = LEAST(IFNULL(CRED_LIBERADO, 0), GREATEST(:total, 0)) WHERE CODIGO = :cliente`,
			{ total, cliente: antes.codigo }, t);
		return { antes, depois: await ler(t, antes.codigo) };
	});
}

/**
 * Conferência do Recalcular créditos dos clientes (RecalcCredito.pas): clientes cujo saldo gravado (cad_clie.CREDITO)
 * difere da soma dos lançamentos (cred_clie) ou cujo crédito liberado passa do saldo. Com `cliente`, só ele.
 * Devolve { conferidos, data: [{ codigo, nome, credito, liberado, soma, novo_liberado, diferenca, lancamentos }] }.
 */
async function divergencias({ cliente = 0, limite = 5000 } = {}, transaction = null) {
	const codigo = Number(cliente) || 0;
	const linhas = await b.consultar(`
		SELECT c.CODIGO AS codigo, COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO)) AS nome, IFNULL(c.CREDITO, 0) AS credito,
		       IFNULL(c.CRED_LIBERADO, 0) AS liberado, IFNULL(s.total, 0) AS soma, IFNULL(s.qtd, 0) AS lancamentos
		  FROM ${b.PUB()}.cad_clie c
		  LEFT JOIN (SELECT CLIENTE, ROUND(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 2) AS total, COUNT(*) AS qtd
		               FROM ${b.FIN()}.cred_clie ${codigo ? 'WHERE CLIENTE = :codigo' : ''} GROUP BY CLIENTE) s ON s.CLIENTE = c.CODIGO
		 WHERE (ABS(IFNULL(c.CREDITO, 0) - IFNULL(s.total, 0)) >= 0.01 OR IFNULL(c.CRED_LIBERADO, 0) > GREATEST(IFNULL(s.total, 0), 0) + 0.005)
		   ${codigo ? 'AND c.CODIGO = :codigo' : ''}
		 ORDER BY nome, c.CODIGO LIMIT ${Number(limite) || 5000}`, { codigo }, transaction);
	const [n] = codigo ? [{ qtd: 1 }] : await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.PUB()}.cad_clie`, {}, transaction);
	return {
		conferidos: Number(n && n.qtd) || 0,
		data: linhas.map((l) => {
			const soma = b.r2(l.soma);
			const liberado = b.r2(l.liberado);
			return { codigo: l.codigo, nome: l.nome || '', credito: b.r2(l.credito), liberado, soma, novo_liberado: b.r2(Math.min(liberado, Math.max(soma, 0))), diferenca: b.r2(b.r2(l.credito) - soma), lancamentos: Number(l.lancamentos) || 0 };
		}),
	};
}

/** Recalcula vários clientes (os da conferência), numa transação. Devolve só os que mudaram: [{ antes, depois }]. */
async function recalcularVarios(clientes, transaction = null) {
	const lista = [...new Set((clientes || []).map(Number).filter((x) => x > 0))].sort((x, y) => x - y);
	return b.emTransacao(transaction, async (t) => {
		const alterados = [];
		for (const cliente of lista) {
			const r = await recalcular(cliente, t).catch((e) => { if (e.status === 404) return null; throw e; });
			if (r && (r.antes.credito !== r.depois.credito || r.antes.liberado !== r.depois.liberado)) alterados.push(r);
		}
		return alterados;
	});
}

module.exports = {
	ler, disponivel, lancar, vincular, vinculos, excluir, reverter, divergencias, recalcularVarios,
	HISTORICO_MAX, lancamentos, usos, motivoVinculo, lancarManual, alterarManual, excluirManual, recalcular, excluirDaNota,
};
