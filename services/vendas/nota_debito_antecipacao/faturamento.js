const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const parametros = require('./parametros');
const registro = require('./registro');

/*
 * Nota de venda dos pedidos com antecipação (chamado 52508), na transação do faturamento (faturar pedido, um ou
 * vários pedidos). Para cada pendência dos pedidos ainda sem nota de venda:
 *   EMITIDA   a nota de venda referencia a nota de débito (fatur_refer venda → débito, gPagAntecipado no XML) e a
 *             pendência guarda a nota de venda (NOTA_VENDA_ID)
 *   PENDENTE  venda emitida até 5 dias do recebimento: dispensa só o que a venda forneceu (valor dos produtos do pedido
 *             nesta nota, consumido da antecipação mais antiga para a mais nova). Coberta por inteiro: DISPENSADA com a
 *             nota de venda; em parte: continua PENDENTE, com VALOR_DISPENSADO, e a nota de débito sai sobre o restante.
 *             Fora do prazo: continua pendente e o faturamento devolve um aviso
 * Sem a tabela, nada acontece. Devolve { avisos, referenciadas: [nota de débito], dispensadas: [id] }.
 */
async function aoFaturar(t, { pedidos, nota, dataEmissao, req = null }) {
	const vazio = { avisos: [], referenciadas: [], dispensadas: [] };
	const lista = [...new Set((pedidos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length || !(Number(nota) > 0) || !(await parametros.instalado(t))) return vazio;
	const pendencias = await b.consultar(`SELECT * FROM ${registro.TABELA()} WHERE ORCAMENTO_ID IN (:lista) AND SITUACAO IN ('PENDENTE', 'EMITIDA')
		AND IFNULL(NOTA_VENDA_ID, 0) = 0 ORDER BY ID FOR UPDATE`, { lista }, t);
	if (!pendencias.length) return vazio;
	const emissao = regras.dataIso(dataEmissao) || b.agora().data;
	const agora = `${b.agora().data} ${b.agora().hora}`;
	const r = { avisos: [], referenciadas: [], dispensadas: [] };
	// Dispensa pelo que esta venda forneceu de cada pedido (só das pendentes dentro dos 5 dias)
	const dispensas = new Map();
	const pendentes = pendencias.filter((p) => p.SITUACAO === 'PENDENTE');
	if (pendentes.some((p) => regras.dispensaPelaVenda(p.DATA_RECEBIMENTO, emissao))) {
		const fornecido = await b.consultar(`SELECT i.PEDIDO, SUM(i.QTDE_MOV * (p.UNITARIO - IF(p.QUANTIDADE > 0, p.DESCONTO / p.QUANTIDADE, 0))) AS VALOR
			FROM ${b.PRI()}.itens_ped_fatur i JOIN ${b.PRI()}.pro_orca p ON p.ORCAMENTO = i.PEDIDO AND p.SEQUENCIA = i.SEQUENCIA
			WHERE i.FATUR = :nota AND i.COMP_VEND = 'V' AND i.PROD_SERV = 'P' AND i.PEDIDO IN (:lista) GROUP BY i.PEDIDO`, { nota: Number(nota), lista }, t);
		const porPedido = new Map(fornecido.map((f) => [Number(f.PEDIDO), Number(f.VALOR) || 0]));
		for (const pedido of new Set(pendentes.map((p) => Number(p.ORCAMENTO_ID)))) {
			const doPedido = pendentes.filter((p) => Number(p.ORCAMENTO_ID) === pedido);
			for (const d of regras.dispensaParcial(doPedido, porPedido.get(pedido) || 0, emissao)) dispensas.set(d.id, d);
		}
	}
	for (const p of pendencias) {
		const dispensa = dispensas.get(Number(p.ID));
		if (p.SITUACAO === 'EMITIDA') {
			if (Number(p.NOTA_DEBITO_ID) > 0) {
				await b.executar(`INSERT IGNORE INTO ${b.PRI()}.fatur_refer (REFERENCIADOR, REFERENCIADO) VALUES (:nota, :debito)`, { nota: Number(nota), debito: Number(p.NOTA_DEBITO_ID) }, t);
				r.referenciadas.push(Number(p.NOTA_DEBITO_ID));
			}
			await b.executar(`UPDATE ${registro.TABELA()} SET NOTA_VENDA_ID = :nota, ATUALIZADO_EM = :agora WHERE ID = :id`, { nota: Number(nota), agora, id: p.ID }, t);
			registro.auditar(req, t, { id: p.ID, acao: 'A', antes: registro.paraAuditoria(p), depois: registro.paraAuditoria({ ...p, NOTA_VENDA_ID: nota }), descricao: `Referenciada pela nota de venda ${nota}` });
		} else if (dispensa && dispensa.total) {
			await b.executar(`UPDATE ${registro.TABELA()} SET SITUACAO = 'DISPENSADA', MOTIVO = :motivo, NOTA_VENDA_ID = :nota, VALOR_DISPENSADO = VALOR, ATUALIZADO_EM = :agora WHERE ID = :id`,
				{ motivo: regras.MOTIVO_DISPENSA_FATURAMENTO, nota: Number(nota), agora, id: p.ID }, t);
			r.dispensadas.push(Number(p.ID));
			registro.auditar(req, t, {
				id: p.ID, acao: 'A', antes: registro.paraAuditoria(p),
				depois: registro.paraAuditoria({ ...p, SITUACAO: 'DISPENSADA', MOTIVO: regras.MOTIVO_DISPENSA_FATURAMENTO, NOTA_VENDA_ID: nota, VALOR_DISPENSADO: p.VALOR }), descricao: regras.MOTIVO_DISPENSA_FATURAMENTO,
			});
		} else if (dispensa) {
			const valorDispensado = b.r2((Number(p.VALOR_DISPENSADO) || 0) + dispensa.dispensado);
			const motivo = `R$ ${b.moeda(valorDispensado)} faturado em até 5 dias do recebimento; a nota de débito sai sobre o restante (R$ ${b.moeda(dispensa.restante)}).`;
			await b.executar(`UPDATE ${registro.TABELA()} SET VALOR_DISPENSADO = :dispensado, MOTIVO = :motivo, ATUALIZADO_EM = :agora WHERE ID = :id`,
				{ dispensado: valorDispensado, motivo, agora, id: p.ID }, t);
			registro.auditar(req, t, {
				id: p.ID, acao: 'A', antes: registro.paraAuditoria(p), depois: registro.paraAuditoria({ ...p, MOTIVO: motivo, VALOR_DISPENSADO: valorDispensado }),
				descricao: `Faturamento parcial em até 5 dias (nota ${nota}): R$ ${b.moeda(dispensa.dispensado)} dispensado`,
			});
			r.avisos.push(`O pedido ${p.ORCAMENTO_ID} tem recebimento antecipado de R$ ${b.moeda(p.VALOR)} em ${b.dataBr(regras.dataIso(p.DATA_RECEBIMENTO))} e esta venda faturou `
				+ `só parte dele: emita a nota de débito do restante (R$ ${b.moeda(dispensa.restante)}) em Vendas > Notas de débito de antecipações até ${b.dataBr(regras.dataIso(p.PRAZO_EMISSAO))}.`);
		} else if (!regras.dispensaPelaVenda(p.DATA_RECEBIMENTO, emissao)) {
			r.avisos.push(`O pedido ${p.ORCAMENTO_ID} tem recebimento antecipado de R$ ${b.moeda(regras.valorNota(p))} em ${b.dataBr(regras.dataIso(p.DATA_RECEBIMENTO))} sem a nota de débito, `
				+ `e esta venda saiu depois de 5 dias do recebimento: emita a nota de débito em Vendas > Notas de débito de antecipações (prazo ${b.dataBr(regras.dataIso(p.PRAZO_EMISSAO))}).`);
		}
	}
	if (r.dispensadas.length) r.avisos.push(`${r.dispensadas.length === 1 ? 'A nota de débito da antecipação foi dispensada' : `${r.dispensadas.length} notas de débito de antecipação foram dispensadas`}: mercadoria faturada em até 5 dias do recebimento.`);
	if (r.referenciadas.length) r.avisos.push(`A nota referencia ${r.referenciadas.length === 1 ? 'a nota de débito' : 'as notas de débito'} da antecipação (${r.referenciadas.join(', ')}).`);
	return r;
}

module.exports = { aoFaturar };
