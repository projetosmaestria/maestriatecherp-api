const b = require('../../financeiro/baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const regras = require('./regras');

/*
 * Conhecimentos de transporte (CT-e) na simulação das regras de ICMS, PIS/COFINS e IBS/CBS do CT-e. O cálculo é o do
 * cadastro de CT-e (vendas/cte_cadastro/impostos.js, doCte), que só lê o banco:
 *   - entram só os CT-e com os impostos calculados pelas regras (TRIBUTOS = 'S'); os digitados não mudam com a regra;
 *   - os impostos gravados no CT-e NÃO são passados ao cálculo: sem regra que sirva, doCte usaria esses valores e a
 *     simulação diria que nada muda. Aqui o imposto sem regra fica zerado e aparece em `sem_regra`.
 */

const SEM_DIGITADOS = { calcular: true, icms: { cst: null, base: 0, aliquota: 0, reducao: 0, beneficio: '' }, pis_cofins: { base: 0, aliq_pis: 0, aliq_cofins: 0 } };

/** Os CT-e mais recentes das empresas liberadas ao usuário (como a Consulta CT-e), não cancelados. */
async function recentes(req, def, codigo, f, limite) {
	return b.consultar(`SELECT c.ID_CTE codigo, c.NUMERO_CTE numero, c.LIG_ID_FILIAL filial, DATE_FORMAT(c.DATA_EMISSAO, '%Y-%m-%d') data, c.LIG_ID_TRANSACAO transacao, TRIM(COALESCE(cl.NOME, '')) nome,
			c.TOTAL_PRESTACAO_SERVICO total, c.ID_DESTINATARIO_CLIENTE destinatario, UPPER(TRIM(c.UF_INI)) uf_inicio, UPPER(TRIM(c.UF_FIM)) uf_fim
		FROM ${b.PRI()}.cad_cte c LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = c.LIG_ID_TOMADOR
		WHERE c.ID_CTE <> 0 AND c.TRIBUTOS = 'S' AND c.CANCELADA <> 'S' AND c.TOTAL_PRESTACAO_SERVICO > 0
			AND c.DATA_EMISSAO <= :fim ${f.inicio ? 'AND c.DATA_EMISSAO >= :inicio' : ''} ${f.transacao ? 'AND c.LIG_ID_TRANSACAO = :transacao' : ''} ${f.filial ? 'AND c.LIG_ID_FILIAL = :filial' : ''}
			${await filiais.condicao(req, 'c.LIG_ID_FILIAL')}
		ORDER BY c.DATA_EMISSAO DESC, c.ID_CTE DESC LIMIT ${Number(limite)}`, { ...f });
}

const calcular = (cte, tr) => require('../../vendas/cte_cadastro/impostos').doCte({
	filial: Number(cte.filial), destinatario: Number(cte.destinatario), inicio: { uf: cte.uf_inicio }, fim: { uf: cte.uf_fim }, total: Number(cte.total), impostos: SEM_DIGITADOS,
}, tr);

const SEM_REGRA = { ICMS: (r) => !r.icms.regra, 'PIS/COFINS': (r) => !r.pis_cofins.regra, 'IBS/CBS': (r) => !r.ibscbs };

function valores(r, cte) {
	const i = r.ibscbs || {};
	const valor = (x) => Number(x && x.valor) || 0;
	return regras.valores({
		icms: r.icms.valor, pis: r.pis_cofins.valor_pis, cofins: r.pis_cofins.valor_cofins, ibs: valor(i.ibsEstadual) + valor(i.ibsMunicipal), cbs: valor(i.cbs), total: cte.total,
	});
}
/** O que vai no CT-e além dos valores (CST, base, alíquotas, benefício), sem o código da regra. */
function dados({ icms, pis_cofins: pc, ibscbs }) {
	const semRegra = (o) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => !/regra/i.test(k))) : null);
	return [semRegra(icms), semRegra(pc), semRegra(ibscbs)];
}

/** Compara os dois cálculos de um CT-e. `sem_regra` = impostos que tinham regra e ficam sem nenhuma que sirva. */
function comparar(antes, depois, cte) {
	const semRegra = Object.keys(SEM_REGRA).filter((k) => !SEM_REGRA[k](antes) && SEM_REGRA[k](depois));
	return { ...regras.comparar(valores(antes, cte), valores(depois, cte), dados(antes), dados(depois)), cfops: [], sem_regra: semRegra };
}

module.exports = { recentes, calcular, comparar };
