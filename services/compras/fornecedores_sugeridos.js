const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');

/*
 * Fornecedores sugeridos para uma lista de produtos (for_prod: fornecedores do cadastro dos produtos), os que atendem
 * mais produtos primeiro e, entre eles, os de compra mais recente. Só fornecedores ativos e visíveis ao usuário
 * (fornecedores x colaborador). Usado ao gerar cotação pela Necessidade de compra e pela Necessidade de compra para
 * produção.
 *
 *   await sugerir(req, [produtos], { limite = 30 }) → [{ fornecedor, nome, cidade, uf, produtos, codigos, ult_compra }]
 */

const numero = (v) => Number(v) || 0;

async function sugerir(req, produtos, { limite = 30 } = {}) {
	const lista = [...new Set((produtos || []).map(numero).filter(Boolean))];
	if (!lista.length) return [];
	const PRINCIPAL = bancoEmpresa.banco('principal');
	const PUBLICO = bancoEmpresa.banco('publico');
	const visivel = await fornecedorColaborador.condicao(req, 'fp.FORNECEDOR');
	const linhas = await db_principal.query(`SELECT fp.FORNECEDOR fornecedor, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) nome,
			TRIM(f.CIDADE) cidade, TRIM(f.ESTADO) uf, COUNT(DISTINCT fp.PRODUTO) produtos, GROUP_CONCAT(DISTINCT fp.PRODUTO) codigos,
			MAX(IF(fp.ULT_COMPRA > '1900-01-01', DATE_FORMAT(fp.ULT_COMPRA, '%Y-%m-%d'), NULL)) ult_compra
		FROM ${PRINCIPAL}.for_prod fp JOIN ${PUBLICO}.cad_forn f ON f.CODIGO = fp.FORNECEDOR
		WHERE fp.PRODUTO IN (:produtos) AND COALESCE(f.ATIVO, 'S') <> 'N'${visivel}
		GROUP BY fp.FORNECEDOR ORDER BY produtos DESC, ult_compra DESC LIMIT ${Math.max(1, Math.min(numero(limite) || 30, 100))}`,
	{ type: QueryTypes.SELECT, replacements: { produtos: lista } });
	return linhas.map((l) => ({ ...l, fornecedor: numero(l.fornecedor), produtos: numero(l.produtos), codigos: String(l.codigos || '').split(',').map(Number) }));
}

module.exports = { sugerir };
