/*
 * Pedidos de venda ainda a entregar (a parte "Pedido de venda" do estoque real, funProdVenda do desktop).
 *
 * Regra única, usada pela Movimentação de estoque (coluna Pedidos e estoque real) e pelo Relatório de estoque e
 * entrega futura:
 *   - pedidos aprovados ou faturados em parte (cad_orca.SITUACAO AI, AP ou FP);
 *   - itens aprovados (pro_orca.APROVADO A, C, G ou P); a empresa que monta no faturamento (empresas.MONT_FATUR = S)
 *     não reserva o item "em produção" (P);
 *   - a entregar = (QUANTIDADE - QTDE_MOV) × FATOR_QTDE, na unidade base; com quantidade separada maior, vale a separada;
 *   - pedido de TIPO 5 entra com sinal trocado.
 *
 * QTDE_MOV é a quantidade já entregue que o próprio SAX mantém ao faturar e ao expedir: o desktop do relatório de
 * entrega futura somava as notas ligadas pelo campo PEDIDO, que não pega as entregas feitas por outro caminho.
 */

const SITUACOES_ABERTAS = ['AI', 'AP', 'FP'];

/** Quantidade a entregar do item (alias da tabela pro_orca), na unidade base. */
const quantidadeAEntregar = (t) => `IF(${t}.QTDE_SEPARADA > (${t}.QUANTIDADE - ${t}.QTDE_MOV), ${t}.QTDE_SEPARADA, (${t}.QUANTIDADE - ${t}.QTDE_MOV)) * ${t}.FATOR_QTDE`;

/** Sinal do pedido: o de TIPO 5 entra com sinal trocado. */
const sinal = (co) => `IF(${co}.TIPO = '5', -1, 1)`;

/**
 * Condição do item em aberto. `e` é o alias de empresas ligado a IF(CO.FILIAL > 0, CO.FILIAL, setor.FILIAL),
 * como em `joinEmpresa`.
 */
const condicaoItemAberto = (co = 'CO', po = 'PO', e = 'E') => `${co}.SITUACAO IN (${SITUACOES_ABERTAS.map((s) => `'${s}'`).join(', ')})
				AND ((COALESCE(${e}.MONT_FATUR, 'N') <> 'S' AND ${po}.APROVADO IN ('A', 'C', 'G', 'P'))
					OR (${e}.MONT_FATUR = 'S' AND ${po}.APROVADO IN ('A', 'C', 'G')))`;

/** Joins do setor e da empresa do pedido, usados por `condicaoItemAberto`. */
const joinEmpresa = (principal, co = 'CO', s = 's', e = 'E') => `JOIN ${principal}.setores ${s} ON ${s}.CODIGO = ${co}.SETOR
			LEFT JOIN ${principal}.empresas ${e} ON ${e}.FILIAL = IF(${co}.FILIAL > 0, ${co}.FILIAL, ${s}.FILIAL)`;

module.exports = { SITUACOES_ABERTAS, quantidadeAEntregar, sinal, condicaoItemAberto, joinEmpresa };
