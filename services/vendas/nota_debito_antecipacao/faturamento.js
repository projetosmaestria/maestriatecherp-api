const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const parametros = require('./parametros');
const registro = require('./registro');

/*
 * Nota de venda dos pedidos com antecipação (chamado 52508), na transação do faturamento (faturar pedido, um ou
 * vários pedidos). Para cada pendência dos pedidos ainda sem nota de venda:
 *   EMITIDA   a nota de venda referencia a nota de débito (fatur_refer venda → débito, gPagAntecipado no XML) e a
 *             pendência guarda a nota de venda (NOTA_VENDA_ID)
 *   PENDENTE  venda emitida até 5 dias do recebimento: DISPENSADA ("Mercadoria faturada em até 5 dias do recebimento")
 *             com a nota de venda; fora do prazo: continua pendente e o faturamento devolve um aviso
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
	for (const p of pendencias) {
		if (p.SITUACAO === 'EMITIDA') {
			if (Number(p.NOTA_DEBITO_ID) > 0) {
				await b.executar(`INSERT IGNORE INTO ${b.PRI()}.fatur_refer (REFERENCIADOR, REFERENCIADO) VALUES (:nota, :debito)`, { nota: Number(nota), debito: Number(p.NOTA_DEBITO_ID) }, t);
				r.referenciadas.push(Number(p.NOTA_DEBITO_ID));
			}
			await b.executar(`UPDATE ${registro.TABELA()} SET NOTA_VENDA_ID = :nota, ATUALIZADO_EM = :agora WHERE ID = :id`, { nota: Number(nota), agora, id: p.ID }, t);
			registro.auditar(req, t, { id: p.ID, acao: 'A', antes: registro.paraAuditoria(p), depois: registro.paraAuditoria({ ...p, NOTA_VENDA_ID: nota }), descricao: `Referenciada pela nota de venda ${nota}` });
		} else if (regras.dispensaPelaVenda(p.DATA_RECEBIMENTO, emissao)) {
			await b.executar(`UPDATE ${registro.TABELA()} SET SITUACAO = 'DISPENSADA', MOTIVO = :motivo, NOTA_VENDA_ID = :nota, ATUALIZADO_EM = :agora WHERE ID = :id`,
				{ motivo: regras.MOTIVO_DISPENSA_FATURAMENTO, nota: Number(nota), agora, id: p.ID }, t);
			r.dispensadas.push(Number(p.ID));
			registro.auditar(req, t, {
				id: p.ID, acao: 'A', antes: registro.paraAuditoria(p),
				depois: registro.paraAuditoria({ ...p, SITUACAO: 'DISPENSADA', MOTIVO: regras.MOTIVO_DISPENSA_FATURAMENTO, NOTA_VENDA_ID: nota }), descricao: regras.MOTIVO_DISPENSA_FATURAMENTO,
			});
		} else {
			r.avisos.push(`O pedido ${p.ORCAMENTO_ID} tem recebimento antecipado de R$ ${b.moeda(p.VALOR)} em ${b.dataBr(regras.dataIso(p.DATA_RECEBIMENTO))} sem a nota de débito, `
				+ `e esta venda saiu depois de 5 dias do recebimento: emita a nota de débito em Vendas > Notas de débito de antecipações (prazo ${b.dataBr(regras.dataIso(p.PRAZO_EMISSAO))}).`);
		}
	}
	if (r.dispensadas.length) r.avisos.push(`${r.dispensadas.length === 1 ? 'A nota de débito da antecipação foi dispensada' : `${r.dispensadas.length} notas de débito de antecipação foram dispensadas`}: mercadoria faturada em até 5 dias do recebimento.`);
	if (r.referenciadas.length) r.avisos.push(`A nota referencia ${r.referenciadas.length === 1 ? 'a nota de débito' : 'as notas de débito'} da antecipação (${r.referenciadas.join(', ')}).`);
	return r;
}

module.exports = { aoFaturar };
