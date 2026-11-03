const b = require('./banco');

/*
 * Lançamentos em conta movimento (mv_conta) e saldos da conta (ct_mvto), portados do desktop:
 *   Lanca_Conta (DADOS.pas): INSERT em mv_conta; com data de conciliação já nasce conciliado.
 *   Saldo_Conta (DADOS.pas): SALDO_SISTEMA ('S') ou SALDO_CONCILIADO ('C') ± valor.
 * Diferenças de propósito: a data do lançamento é a informada (o desktop grava sempre a data do dia: `Date`
 * no Lanca_Conta, mesmo recebendo outra); o CODIGO vem do INSERT (o desktop relia "o último da conta no dia").
 * Toda gravação em mv_conta feita por baixa, transferência ou encerramento de caixa passa por aqui.
 */

/**
 * Lança na conta e acerta os saldos. Devolve o CODIGO do mv_conta (0 quando o valor é zero, como o desktop).
 *   tipo 'C' (entrada) | 'D' (saída); conciliacao: data (lançamento já conciliado) ou vazio
 *   saldo: false não mexe em ct_mvto (só para rotinas que nunca mexeram, ex.: conciliação do extrato OFX)
 *   extras: colunas opcionais de mv_conta (ID_PROJETO, ID_ATIVIDADE, COMPETENCIA, DEPART, LANCAMENTO_DIRETO)
 */
async function lancar(t, { conta, tipo, valor, historico, plano = 0, centro = 0, data, conciliacao = '', saldo = true, extras = {} }) {
	const v = b.r2(valor);
	if (!v) return 0;
	if (!['C', 'D'].includes(tipo)) throw new b.ErroBaixa(422, 'Tipo do lançamento de conta inválido.');
	const dia = b.dataValida(data) || b.agora().data;
	const conc = b.dataValida(conciliacao);
	const colunasExtras = Object.keys(extras).filter((c) => ['ID_PROJETO', 'ID_ATIVIDADE', 'COMPETENCIA', 'DEPART', 'LANCAMENTO_DIRETO', 'SINCRONIZADO'].includes(c));
	const id = await b.inserir(`
		INSERT INTO ${b.FIN()}.mv_conta (CONTA, DATA_MVTO, CREDITO_DEBITO, VALOR, HISTORICO, CENTRO_CUSTO, LIG_ID_CENTROCUSTO, CONCILIADO, DATA_CONCILIACAO
			${colunasExtras.map((c) => `, ${c}`).join('')})
		VALUES (:conta, :data, :tipo, :valor, :historico, :plano, :centro, :conciliado, :conciliacao ${colunasExtras.map((c) => `, :x_${c}`).join('')})
	`, {
		conta: Number(conta) || 0, data: dia, tipo, valor: Math.abs(v), historico: String(historico || '').slice(0, 250),
		plano: Number(plano) || 0, centro: Number(centro) || 0, conciliado: conc ? 'S' : 'N', conciliacao: conc || '0000-00-00',
		...Object.fromEntries(colunasExtras.map((c) => [`x_${c}`, extras[c]])),
	}, t);
	if (saldo) {
		await ajustarSaldo(t, conta, tipo, 'S', Math.abs(v));
		if (conc) await ajustarSaldo(t, conta, tipo, 'C', Math.abs(v));
	}
	return id;
}

/** Saldo_Conta do desktop: 'S' = saldo do sistema, 'C' = saldo conciliado. */
async function ajustarSaldo(t, conta, tipo, qual, valor) {
	const coluna = qual === 'C' ? 'SALDO_CONCILIADO' : 'SALDO_SISTEMA';
	await b.executar(`UPDATE ${b.FIN()}.ct_mvto SET ${coluna} = ${coluna} ${tipo === 'C' ? '+' : '-'} :valor WHERE CODIGO = :conta`,
		{ valor: b.r2(valor), conta: Number(conta) || 0 }, t);
}

/** Lançamento de conta (para conferir e desfazer). */
async function ler(t, id) {
	const [mv] = await b.consultar(`
		SELECT CODIGO AS id, CONTA AS conta, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data, CREDITO_DEBITO AS tipo, VALOR AS valor,
		       CONVERT(HISTORICO USING utf8) AS historico, CONCILIADO AS conciliado, DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS data_conciliacao,
		       CENTRO_CUSTO AS plano, LIG_ID_CENTROCUSTO AS centro
		  FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id`, { id: Number(id) || 0 }, t);
	return mv || null;
}

/**
 * Exclui o lançamento e desfaz o efeito dele nos saldos da conta (pelo valor lançado; o conciliado só se estava
 * conciliado). Com saldo: false só exclui (rotinas que lançaram sem mexer no saldo). Devolve o lançamento excluído.
 */
async function excluir(t, id, { saldo = true } = {}) {
	const mv = await ler(t, id);
	if (!mv) return null;
	if (saldo) {
		const inverso = mv.tipo === 'C' ? 'D' : 'C';
		await ajustarSaldo(t, mv.conta, inverso, 'S', mv.valor);
		if (mv.conciliado === 'S') await ajustarSaldo(t, mv.conta, inverso, 'C', mv.valor);
	}
	await b.executar(`DELETE FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id`, { id: mv.id }, t);
	// Linha do extrato ligada ao lançamento excluído volta a ficar pendente (sem sugerir o lançamento que sumiu)
	await liberarLinhasDoExtrato(t, mv.id, { manterSugestao: false });
	return mv;
}

/**
 * Concilia um lançamento existente (btnConciliarClick do MOVCONTAS.pas): CONCILIADO = 'S' na data, SALDO_CONCILIADO
 * da conta ± valor (pelo tipo de CADA lançamento — o desktop usa o tipo do registro corrente para a seleção toda) e
 * cheque emitido do lançamento baixado (che_emit SITUACAO = 'B'). Recusa (409) o já conciliado. Devolve o lançamento antes.
 */
async function conciliar(t, id, data) {
	const dia = b.dataValida(data);
	if (!dia) throw new b.ErroBaixa(422, 'Informe a data da conciliação.');
	const [mv] = await b.consultar(`SELECT CODIGO AS id FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id FOR UPDATE`, { id: Number(id) || 0 }, t);
	if (!mv) throw new b.ErroBaixa(404, `Lançamento de conta ${id} não encontrado.`);
	const antes = await ler(t, id);
	if (antes.conciliado === 'S' && b.dataValida(antes.data_conciliacao)) {
		throw new b.ErroBaixa(409, `O lançamento ${id} já está conciliado em ${b.dataBr(antes.data_conciliacao)}.`);
	}
	await b.executar(`UPDATE ${b.FIN()}.mv_conta SET CONCILIADO = 'S', DATA_CONCILIACAO = :dia WHERE CODIGO = :id`, { dia, id: antes.id }, t);
	await ajustarSaldo(t, antes.conta, antes.tipo, 'C', antes.valor);
	await b.executar(`UPDATE ${b.FIN()}.che_emit SET SITUACAO = 'B', DATA_BAIXA = :dia WHERE SITUACAO <> 'D' AND CHAVE_MVTO = :id`, { dia, id: antes.id }, t);
	return antes;
}

/**
 * Desfaz a conciliação (btnDesconciliarClick do MOVCONTAS.pas): CONCILIADO = 'N', SALDO_CONCILIADO estornado, cheque
 * emitido de volta a "a compensar" (SITUACAO = 'A') e a linha do extrato ligada ao lançamento volta a ficar pendente.
 * Recusa (409) o que não está conciliado. Devolve o lançamento antes e as linhas do extrato liberadas.
 */
async function desconciliar(t, id) {
	const [mv] = await b.consultar(`SELECT CODIGO AS id FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id FOR UPDATE`, { id: Number(id) || 0 }, t);
	if (!mv) throw new b.ErroBaixa(404, `Lançamento de conta ${id} não encontrado.`);
	const antes = await ler(t, id);
	if (!(antes.conciliado === 'S' && b.dataValida(antes.data_conciliacao))) throw new b.ErroBaixa(409, `O lançamento ${id} não está conciliado.`);
	await b.executar(`UPDATE ${b.FIN()}.mv_conta SET CONCILIADO = 'N', DATA_CONCILIACAO = '0000-00-00' WHERE CODIGO = :id`, { id: antes.id }, t);
	await ajustarSaldo(t, antes.conta, antes.tipo === 'C' ? 'D' : 'C', 'C', antes.valor);
	await b.executar(`UPDATE ${b.FIN()}.che_emit SET SITUACAO = 'A', DATA_BAIXA = '0000-00-00' WHERE SITUACAO = 'B' AND CHAVE_MVTO = :id`, { id: antes.id }, t);
	const linhas = await liberarLinhasDoExtrato(t, antes.id);
	return { antes, linhas };
}

/** Linhas do extrato ligadas ao lançamento (MV_CONTA_ID, que pode ter vários códigos "1; 2") voltam a pendentes. */
async function liberarLinhasDoExtrato(t, id, { manterSugestao = true } = {}) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, MV_CONTA_ID AS mv FROM ${b.PUB()}.cad_extratobanco_linhas
		WHERE MV_CONTA_ID = :id OR CONCAT(';', REPLACE(REPLACE(MV_CONTA_ID, ' ', ''), ',', ';'), ';') LIKE :like FOR UPDATE`, { id: String(id), like: `%;${id};%` }, t);
	for (const l of linhas) {
		await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET CONCILIADO = 'N', MV_CONTA_ID = NULL, PAGAR_ID = 0,
			SUGESTAO_TIPO = IF(:unico, 'L', NULL), SUGESTAO_ID = IF(:unico, :id, NULL), SUGESTAO_PAGAR_RECEB = NULL, SUGESTAO_NIVEL = IF(:unico, 'S', NULL),
			SUGESTAO_DIFERENCA = 0, SUGESTAO_MOTIVO = IF(:unico, :motivo, NULL), SUGESTAO_MANUAL = 'N',
			CONCILIACAO_ACAO = NULL, CONCILIACAO_USUARIO = NULL, CONCILIACAO_EM = NULL WHERE CODIGO = :codigo`,
		{ codigo: l.codigo, id: Number(id), unico: manterSugestao && !/[;,]/.test(String(l.mv)), motivo: `Lançamento ${id} (estava conciliado com esta linha)` }, t);
	}
	return linhas.map((l) => l.codigo);
}

/** Conta movimento (nome, tipo, empresa). */
async function dados(t, conta) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TIPO_CONTA AS tipo, FILIAL AS filial, ATIVA AS ativa
		FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :conta`, { conta: Number(conta) || 0 }, t);
	return c || null;
}

module.exports = { lancar, ajustarSaldo, ler, excluir, dados, conciliar, desconciliar, liberarLinhasDoExtrato };
