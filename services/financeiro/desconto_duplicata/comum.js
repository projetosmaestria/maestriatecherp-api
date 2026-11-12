const b = require('../baixa/banco');

/*
 * Desconto de duplicatas (Financeiro > Movimentação > Descontos de duplicatas; desktop DescDuplicatas.pas,
 * CadDescDuplicatas.pas e, no contas a receber, CancelarDescDuplicata.pas / ppEstornarClick de u_consultaReceber.pas).
 * Tabelas do desktop (financeiro):
 *   desc_duplic  o desconto: datas (cadastro, desconto, efetivação), conta do banco (CONTA, não pode ser caixa), valores
 *                (dinheiro = duplicatas − juros − IOF − contrato − documento), planos de cada valor (CONTA_ENTRADA = plano
 *                do dinheiro/duplicatas, CONTA_JUROS, CONTA_IOF, CONTA_CONTRATO, CONTA_DOCUMENTO), centros de custo
 *                (CENTRO_JUROS, CENTRO_IOF, LIG_ID_CENTROCUSTO = das duplicatas), fornecedor (o banco, para os
 *                pagamentos dos encargos), empresa, histórico, SITUACAO A = aberto / D = descontado (efetuado) e os
 *                títulos a pagar gerados na efetivação (PGTO_JUROS, PGTO_IOF, PGTO_CONTRATO, PGTO_DOCUMENTO).
 *   sai_duplic   os títulos do desconto: COD_DESC, COD_DUPLIC (ct_receb), VALOR_JUROS do título, MOVIMENTO (lançamento de
 *                crédito na conta, na efetivação) e DATA_CANCEL (desconto do título cancelado no contas a receber).
 *   ct_receb     título descontado: CONTA_DESCONTO e DATA_DESCONTO; COD_DESC_JUROS = pagamento dos juros do cancelamento.
 */

class ErroDesconto extends Error {
	constructor(status, mensagem, detalhes) {
		super(mensagem);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const SITUACOES = { A: 'Aberto', D: 'Descontado' };
const T = { desconto: () => `${b.FIN()}.desc_duplic`, titulos: () => `${b.FIN()}.sai_duplic` };
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const SEM_DATA = (c) => `(${c} IS NULL OR ${c} <= '1900-01-01')`;
const COM_DATA = (c) => `(${c} > '1900-01-01')`;

module.exports = { ErroDesconto, SITUACOES, T, texto, n, SEM_DATA, COM_DATA };
