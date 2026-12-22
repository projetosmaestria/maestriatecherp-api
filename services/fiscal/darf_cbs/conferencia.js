const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const { usuariosComPermissao } = require('../debito_cbs/avisos');
const { PRI, FIN, estrutura } = require('./estrutura');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Acompanhamento dos DARFs gerados (decisões 13, 14 e 18 de docs/fiscal/darf_cbs.md):
 *   - "Pago segundo a Receita": o saldo da busca mais recente (débitos do período ou CBS a apropriar das notas) caiu do
 *     saldo da geração pelo menos o principal do DARF (a cada conferência, depois das buscas);
 *   - vencido: passou a data máxima sem a Receita confirmar o pagamento;
 *   - alertas (uma vez por dia): vencendo em até 2 dias sem baixa, vencido, e título baixado sem a Receita confirmar
 *     depois de 3 dias úteis.
 */

const LINKS = { CONTRIBUINTE: 'accounting/cbs_debits', ADQUIRENTE: 'accounting/ibs_cbs_credits' };
const PERMISSOES = { CONTRIBUINTE: '1060.05', ADQUIRENTE: '1052.07' };
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const brl = (v) => `R$ ${regras.r2(v).toFixed(2).replace('.', ',')}`;

/** Saldo atual segundo a Receita do que o DARF paga. */
async function saldoAtual(d) {
	if (d.TIPO === 'CONTRIBUINTE') return (await consulta.saldoPeriodo(d.CNPJ_BASE, d.PERIODO_ISO)).saldo;
	const [l] = await b.consultar(`SELECT SUM(O.A_APROPRIAR) v FROM ${PRI}.cbs_darf_documento X JOIN ${PRI}.credito_ibscbs_oficial O ON O.DOCUMENTO_ID = X.CREDITO_DOCUMENTO_ID AND O.TRIBUTO = 'CBS'
		WHERE X.DARF_ID = :id`, { id: d.ID });
	return regras.r2(l.v);
}

/*
 * DARFs gerados ainda sem pagamento. Com os pagamentos de CBS (script_pagamentos_cbs.sql), o DARF ligado a um pagamento
 * informado pela Receita fica de fora: a ligação já o deixou PAGO, e o "pago pelo saldo" e o alerta "baixado sem
 * pagamento na Receita" valem só para o que não foi ligado (decisões 7 e 10 de docs/fiscal/pagamentos_cbs.md).
 */
const abertosGerados = async () => {
	const ligado = (await estrutura()).pagamentos ? ` AND NOT EXISTS (SELECT 1 FROM ${PRI}.cbs_pagamento PG WHERE PG.DARF_ID = D.ID)` : '';
	// baixas-somente-leitura: só lê a baixa do título do DARF
	return b.consultar(`SELECT D.*, DATE_FORMAT(D.PERIODO, '%Y-%m-%d') PERIODO_ISO, DATE_FORMAT(D.VENCIMENTO, '%Y-%m-%d') VENCIMENTO_ISO,
		DATE_FORMAT(D.ALERTA_EM, '%Y-%m-%d') ALERTA_ISO, P.VALOR_PAGO TITULO_PAGO, IF(P.DATA_PGTO IS NULL OR P.DATA_PGTO = '0000-00-00', NULL, DATE_FORMAT(P.DATA_PGTO, '%Y-%m-%d')) TITULO_PAGO_EM
	FROM ${PRI}.cbs_darf D LEFT JOIN ${FIN}.ct_pagar P ON P.CODIGO = D.PAGAR_ID WHERE D.SITUACAO IN ('GERADO', 'VENCIDO')${ligado}`);
};

/** Marca os pagos segundo a Receita e os vencidos. Devolve { pagos, vencidos: [linhas] }. */
async function atualizarSituacoes() {
	const pagos = [];
	const vencidos = [];
	for (const d of await abertosGerados()) {
		if (regras.pagoSegundoReceita({ saldoNaGeracao: d.SALDO_NA_GERACAO, principal: d.VALOR_PRINCIPAL, saldoAtual: await saldoAtual(d) })) {
			await b.executar(`UPDATE ${PRI}.cbs_darf SET SITUACAO = 'PAGO', PAGO_RECEITA_EM = NOW() WHERE ID = :id AND SITUACAO IN ('GERADO', 'VENCIDO')`, { id: d.ID });
			pagos.push(d);
		} else if (d.SITUACAO === 'GERADO' && d.VENCIMENTO_ISO && d.VENCIMENTO_ISO < hoje() && !d.TITULO_PAGO_EM) {
			await b.executar(`UPDATE ${PRI}.cbs_darf SET SITUACAO = 'VENCIDO' WHERE ID = :id AND SITUACAO = 'GERADO'`, { id: d.ID });
			vencidos.push(d);
		}
	}
	return { pagos, vencidos };
}

/** Quem pediu e quem pode gerar aquele tipo de DARF. */
async function destinatarios(d) {
	const lista = new Set(await usuariosComPermissao(PERMISSOES[d.TIPO]));
	if (Number(d.USUARIO_ID) > 0) lista.add(Number(d.USUARIO_ID));
	return [...lista];
}

async function avisar(d, aviso) {
	for (const u of await destinatarios(d)) {
		await notificacao.criar(u, { tipo: 'AVISO', link: LINKS[d.TIPO], registroTabela: 'cbs_darf', registroId: Number(d.ID), ...aviso }).catch(() => {});
	}
	await b.executar(`UPDATE ${PRI}.cbs_darf SET ALERTA_EM = NOW() WHERE ID = :id`, { id: d.ID });
}

const descricao = (d) => (d.TIPO === 'CONTRIBUINTE' ? `DARF da CBS de ${d.PERIODO_ISO.slice(5, 7)}/${d.PERIODO_ISO.slice(0, 4)}` : `DARF da CBS das notas do fornecedor (nº ${d.ID})`);

/** Alertas do dia (rotina das 08:00). */
async function alertas() {
	const { vencidos } = await atualizarSituacoes();
	for (const d of vencidos) {
		await avisar(d, { titulo: 'DARF da CBS vencido', situacao: 'E', mensagem: `${descricao(d)} venceu em ${d.VENCIMENTO_ISO.split('-').reverse().join('/')} sem baixa. Use "Gerar de novo" para o valor com multa e juros.` });
	}
	const limite = new Date(`${hoje()}T12:00:00Z`);
	limite.setUTCDate(limite.getUTCDate() + regras.DIAS_AVISO_VENCIMENTO);
	const ate = limite.toISOString().slice(0, 10);
	let n = vencidos.length;
	for (const d of await abertosGerados()) {
		if (d.AMBIENTE !== 'PRODUCAO') continue;
		if (d.SITUACAO === 'GERADO' && !d.TITULO_PAGO_EM && d.VENCIMENTO_ISO >= hoje() && d.VENCIMENTO_ISO <= ate && !d.ALERTA_ISO) {
			await avisar(d, { titulo: 'DARF da CBS vencendo', situacao: 'P', mensagem: `${descricao(d)} (${brl(d.VALOR_TOTAL)}) vence em ${d.VENCIMENTO_ISO.split('-').reverse().join('/')} e ainda não foi baixado.` });
			n++;
		} else if (d.TITULO_PAGO_EM && regras.diasUteisEntre(d.TITULO_PAGO_EM, hoje()) >= regras.DIAS_UTEIS_CONFIRMACAO && (!d.ALERTA_ISO || d.ALERTA_ISO <= d.TITULO_PAGO_EM)) {
			await avisar(d, { titulo: 'DARF da CBS: pagamento não confirmado', situacao: 'E', mensagem: `O título de ${descricao(d)} foi baixado em ${d.TITULO_PAGO_EM.split('-').reverse().join('/')}, mas a Receita ainda mostra o saldo. Confira o comprovante do pagamento.` });
			n++;
		}
	}
	return n;
}

/** Conferência rápida (a cada 5 minutos, com a dos débitos): pedidos abertos e situações. */
async function rodada() {
	if (!(await estrutura()).tabelas) return 0;
	const n = await require('./receita').verificarPendentes();
	await atualizarSituacoes();
	return n;
}

async function rodadaAlertas() {
	if (!(await estrutura()).tabelas) return 0;
	return alertas();
}

module.exports = { saldoAtual, atualizarSituacoes, alertas, rodada, rodadaAlertas, PERMISSOES };
