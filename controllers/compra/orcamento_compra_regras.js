const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const { empresaDoLogin } = require('../../utils/parametros_cliente');

/*
 * Regras comuns dos orçamentos/pedidos de compra (cad_comp) no SAX Web, como no SAX desktop
 * (VENDAS/ORCA_PED_COMPRA.pas e VENDAS/CadOrdemCompras.pas):
 *
 *   visibilidade(req, 'c')     condição SQL: só as empresas liberadas ao usuário (Colaboradores > Liberação de filial)
 *                              e os fornecedores da lista do colaborador (parâmetro FORNECEDOR_COLABORADOR)
 *   parametros(filial)         parâmetros do sistema e da empresa usados no cadastro e nas ações:
 *       sistema: APROVAR_ORCAMENTO_COMPRA_AUTOMA, DATA_PARCELAS_PEDIDO_COMPRA, AGRUPA_PRODUTOS_VENDA
 *       empresa: OBSERVACOES, FRETE, VER_INATIVO, VER_REPETIDO, UNIT_ZERADO, SEPAR_AUTO_COMPRA
 *     (a empresa do orçamento; sem ela, a do CNPJ do login ou a primeira ativa)
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const sim = (v) => String(v || '').trim().toUpperCase() === 'S';

async function visibilidade(req, alias = 'c') {
	return `${await filiais.condicao(req, `${alias}.FILIAL`)}${await fornecedorColaborador.condicao(req, `${alias}.FORNECEDOR`)}`;
}

async function parametros(filial) {
	const [s] = await consultar(`SELECT APROVAR_ORCAMENTO_COMPRA_AUTOMA aprovar_auto, DATA_PARCELAS_PEDIDO_COMPRA data_parcelas, AGRUPA_PRODUTOS_VENDA agrupa
		FROM ${P()}_principal.parametros LIMIT 1`);
	let codigo = Number(filial) || 0;
	if (!codigo) {
		const e = await empresaDoLogin().catch(() => null);
		codigo = e ? Number(e.filial) || 0 : 0;
	}
	const [e] = codigo ? await consultar(`SELECT FILIAL filial, OBSERVACOES observacoes, FRETE frete, VER_INATIVO ver_inativo, VER_REPETIDO ver_repetido,
		UNIT_ZERADO unit_zerado, SEPAR_AUTO_COMPRA separ_auto FROM ${P()}_principal.empresas WHERE FILIAL = :codigo`, { codigo }) : [];
	const p = s || {};
	const emp = e || {};
	return {
		filial: emp.filial || null,
		aprovar_automatico: sim(p.aprovar_auto),
		data_parcelas: p.data_parcelas === 'DATA_PREVISAO_ENTREGA' ? 'DATA_PREVISAO_ENTREGA' : 'DATA_CADASTRO',
		agrupar_repetidos: sim(p.agrupa),
		// Empresa > Parâmetros: observações e frete do orçamento novo; produto inativo, repetido e unitário zerado
		observacoes_padrao: String(emp.observacoes || '').replace(/\0/g, '').trim(),
		frete_padrao: ['S', 'F', 'C', 'T'].includes(String(emp.frete || '').toUpperCase()) ? String(emp.frete).toUpperCase() : 'S',
		bloquear_inativo: sim(emp.ver_inativo),
		bloquear_repetido: sim(emp.ver_repetido),
		permitir_unitario_zero: String(emp.unit_zerado || 'S').toUpperCase() !== 'N',
		separar_automatico: sim(emp.separ_auto),
	};
}

/** Orçamento (EA, RE) ou pedido (demais situações; cancelado só é pedido se tiver data do pedido). */
function ehPedido(situacao, dataPedido) {
	if (['EA', 'RE'].includes(situacao)) return false;
	if (situacao === 'CA') return !!(dataPedido && String(dataPedido) > '1900-01-01');
	return true;
}

/*
 * Telas separadas como no desktop (ORCA_PED_COMPRA: RadioButton Orçamentos / Pedidos): orçamentos = EA, RE e os
 * cancelados sem data do pedido; pedidos = AI, AP, FP, FI, BM e os cancelados que já eram pedido (com data do pedido).
 * Cada tela tem a sua permissão de consulta (027.01 / 028.01) e de relatórios (027.05 / 028.03).
 */
const TIPOS = {
	orcamento: {
		situacoes: ['EA', 'RE', 'CA'],
		condicao: (a) => `(${a}.SITUACAO IN ('EA', 'RE') OR (${a}.SITUACAO = 'CA' AND IFNULL(${a}.DATA_PEDIDO, '1900-01-01') <= '1900-01-01'))`,
		consultar: { codigo: '027.01', nome: 'Consultar', acao: 'consultar orçamentos de compra', grupo: 'Compra &gt; 027 - Orçamentos' },
	},
	pedido: {
		situacoes: ['AI', 'AP', 'FP', 'FI', 'BM', 'CA'],
		condicao: (a) => `(${a}.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM') OR (${a}.SITUACAO = 'CA' AND ${a}.DATA_PEDIDO > '1900-01-01'))`,
		consultar: { codigo: '028.01', nome: 'Consultar', acao: 'consultar pedidos de compra', grupo: 'Compra &gt; 028 - Pedidos' },
	},
};
/** 'orcamento' | 'pedido' | '' (sem tipo: comportamento antigo, usado pelo aplicativo). */
const tipoPedido = (valor) => (TIPOS[String(valor || '').toLowerCase()] ? String(valor).toLowerCase() : '');
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const avisoPermissao = (x) => `Você não tem permissão para ${x.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${x.grupo} &gt; Marcar ${x.nome} (${x.codigo})</small>`;

module.exports = { visibilidade, parametros, ehPedido, TIPOS, tipoPedido, avisoPermissao, MENSAGEM_FORNECEDOR: fornecedorColaborador.MENSAGEM, fornecedorLiberado: fornecedorColaborador.liberado, filialLiberada: filiais.liberada };
