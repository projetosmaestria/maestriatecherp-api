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

/** LancaCreditoCliente + SaldoCreditoCliente: grava o lançamento e acerta o saldo. Devolve o CODIGO do cred_clie. */
async function lancar(t, { cliente, valor, data, historico, tipo }) {
	const v = b.r2(valor);
	if (!(v > 0)) return 0;
	if (!['C', 'D'].includes(tipo)) throw new b.ErroBaixa(422, 'Tipo do lançamento de crédito inválido.');
	const id = await b.inserir(`INSERT INTO ${b.FIN()}.cred_clie (CLIENTE, VALOR, DATA, HISTORICO, CREDITO_DEBITO, CARAC_CREDITO, NOTA_ID)
		VALUES (:cliente, :valor, :data, CONVERT(:historico USING latin1), :tipo, 'N', 0)`,
	{ cliente: Number(cliente) || 0, valor: v, data: b.dataValida(data) || b.agora().data, historico: String(historico || '').slice(0, 1000), tipo }, t);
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

module.exports = { ler, disponivel, lancar, vincular, vinculos, excluir, reverter };
