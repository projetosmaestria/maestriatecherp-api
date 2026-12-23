const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Pagamento do frete dos CT-e do MDF-e (grupo infPag), lido como o ADDMDFe do desktop (VENDAS/NFe.pas): as parcelas do CT-e e a
 * conta bancária, na ordem de DadosBancariosMDFe: a conta do tipo de recebimento das parcelas (a do título, se a parcela já
 * gerou o título) e depois a "Conta padrão PIX" da empresa. Sem nenhuma das duas, `banco` volta null (chamado 52365).
 * Usado pelo cadastro e pela transmissão; `consultar(sql, valores, transacao)` é a de quem chama.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const FIN = () => bancoEmpresa.banco('financeiro');
const int = (v) => Math.trunc(Number(v)) || 0;
const semDv = (v) => String(v ?? '').split('-')[0].replace(/\D/g, '');

/**
 * Código do banco e agência como o MDF-e aceita ({ codBanco, codAgencia }) ou null quando a conta não tem os dois. Puros.
 * O dígito depois do hífen não entra (756-0 é o banco 756); o desktop só o tirava da agência e mandava "7560".
 */
function dadosBancarios(banco, agencia) {
	const b = semDv(banco);
	const a = semDv(agencia);
	if (!/[1-9]/.test(b) || !/[1-9]/.test(a)) return null;
	const codBanco = b.padStart(3, '0');
	return codBanco.length <= 5 && a.length <= 10 ? { codBanco, codAgencia: a } : null;
}

const contaDe = (l) => dadosBancarios(l.BANCO, l.AGENCIA);

/**
 * @param {object[]} documentos [{ tipo, codigo, chave }] do MDF-e
 * @returns {Promise<object[]>} um por CT-e da empresa: { id, numero, total, pagador: { nome, documento } | null, parcelas: [{ parcela, vencimento, valor }], banco }
 */
async function doMdfe(consultar, filial, documentos, t = null) {
	const lista = [];
	let padrao;
	for (const doc of documentos.filter((x) => x.tipo === 'CTE')) {
		const [c] = await consultar(`SELECT C.ID_CTE, C.NUMERO_CTE, C.TOTAL_RECEBER, CL.NOME, CL.CPF FROM ${PRI()}.cad_cte C
			LEFT JOIN ${PUB()}.cad_clie CL ON CL.CODIGO = C.ID_EMITENTE AND C.ID_EMITENTE <> 0
			WHERE ${int(doc.codigo) ? 'C.ID_CTE = :codigo' : 'C.CHAVE_CTE = :chave'} LIMIT 1`, { codigo: int(doc.codigo), chave: String(doc.chave || '') }, t);
		if (!c) continue;                  // CT-e de terceiro, informado só pela chave
		const linhas = await consultar(`SELECT P.PARCELA, P.VALOR, DATE_FORMAT(P.DATA_VENCIMENTO, '%Y-%m-%d') AS VENCIMENTO, M.BANCO, M.AGENCIA
			FROM ${PRI()}.cte_parcelas P
			LEFT JOIN ${FIN()}.ct_receb R ON R.CODIGO = P.LIG_CODIGO_CT_RECEB AND P.LIG_CODIGO_CT_RECEB <> 0
			LEFT JOIN ${FIN()}.tip_rece TR ON TR.CODIGO = COALESCE(NULLIF(R.TIPO_RECEBIMENTO, 0), P.LIG_ID_TIPRECE)
			LEFT JOIN ${FIN()}.ct_mvto M ON M.CODIGO = TR.CONTA AND TR.CONTA <> 0
			WHERE P.LIG_ID_CTE = :id ORDER BY P.PARCELA, P.ID`, { id: int(c.ID_CTE) }, t);
		let banco = linhas.map(contaDe).find(Boolean) || null;
		if (linhas.length && !banco) {
			if (padrao === undefined) {
				const [m] = await consultar(`SELECT M.BANCO, M.AGENCIA FROM ${PRI()}.empresas E JOIN ${FIN()}.ct_mvto M ON M.CODIGO = E.CONTA_PADRAO_PIX
					WHERE E.FILIAL = :filial AND E.CONTA_PADRAO_PIX <> 0`, { filial: int(filial) }, t);
				padrao = m ? contaDe(m) : null;
			}
			banco = padrao;
		}
		lista.push({
			id: int(c.ID_CTE), numero: int(c.NUMERO_CTE), total: Number(c.TOTAL_RECEBER) || 0,
			pagador: c.CPF ? { nome: c.NOME, documento: c.CPF } : null,
			parcelas: linhas.map((p) => ({ parcela: int(p.PARCELA), vencimento: p.VENCIMENTO, valor: Number(p.VALOR) || 0 })), banco,
		});
	}
	return lista;
}

module.exports = { doMdfe, dadosBancarios };
