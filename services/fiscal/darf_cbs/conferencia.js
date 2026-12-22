const b = require('../dfe/banco');
const { usuariosComPermissao } = require('../debito_cbs/avisos');
const { PRI, FIN, estrutura } = require('./estrutura');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Acompanhamento dos DARFs gerados (decisões 13, 14 e 18 de docs/fiscal/darf_cbs.md):
 *   - "Pago segundo a Receita": o saldo da busca mais recente (débitos do período ou CBS a apropriar das notas) caiu do
 *     saldo da geração pelo menos o principal do DARF (a cada conferência, depois das buscas);
 *   - vencido: passou a data máxima sem a Receita confirmar o pagamento;
 *   - alertas (uma vez por dia): o vencido. Vencendo em até 2 dias sem baixa e título baixado sem a Receita confirmar
 *     depois de 3 dias úteis vão para o resumo diário do painel da CBS (docs/fiscal/painel_cbs.md).
 */

const LINKS = { CONTRIBUINTE: 'accounting/cbs_debits', ADQUIRENTE: 'accounting/ibs_cbs_credits' };
const PERMISSOES = { CONTRIBUINTE: '1060.05', ADQUIRENTE: '1052.07' };
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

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
	// Sino e, com o envio ligado, o e-mail (o DARF vencido é crítico; docs/fiscal/email_alertas_cbs.md)
	await require('../painel_cbs/email').avisar(await destinatarios(d), { tipo: 'AVISO', link: LINKS[d.TIPO], registroTabela: 'cbs_darf', registroId: Number(d.ID), ...aviso },
		{ alerta: 'DARF_VENCIDO', base: d.CNPJ_BASE });
	await b.executar(`UPDATE ${PRI}.cbs_darf SET ALERTA_EM = NOW() WHERE ID = :id`, { id: d.ID });
}

const descricao = (d) => (d.TIPO === 'CONTRIBUINTE' ? `DARF da CBS de ${d.PERIODO_ISO.slice(5, 7)}/${d.PERIODO_ISO.slice(0, 4)}` : `DARF da CBS das notas do fornecedor (nº ${d.ID})`);

/**
 * Alertas do dia (rotina das 08:00): só o DARF vencido, que é crítico. "Vencendo em até 2 dias" e "baixado sem a
 * Receita confirmar" são de atenção e saíram do aviso um a um: entram no resumo diário do painel da CBS
 * (services/fiscal/painel_cbs/alertas.js, decisão 12 de docs/fiscal/painel_cbs.md).
 */
async function alertas() {
	const { vencidos } = await atualizarSituacoes();
	for (const d of vencidos) {
		await avisar(d, { titulo: 'DARF da CBS vencido', situacao: 'E', mensagem: `${descricao(d)} venceu em ${d.VENCIMENTO_ISO.split('-').reverse().join('/')} sem baixa. Use "Gerar de novo" para o valor com multa e juros.` });
	}
	return vencidos.length;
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
