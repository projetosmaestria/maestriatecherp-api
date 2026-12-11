const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { colunasExistentes } = require('../../utils/parametros_cliente');

/*
 * Setor de estoque dos pedidos de uma empresa, como o SAX desktop (CadOrcamentos.pas e TEmpresaUtils.isEmpresaSetor):
 *
 *   - setor padrão dos pedidos: Empresa > Parâmetros > Contratos/O.S./Orçamento de Venda > "Setor do Estoque Padrão
 *     Pedidos" (empresas.SETOR_PADRAO_PEDIDO_ID), usado quando o vendedor não tem setor no cadastro;
 *   - setores que valem para a empresa além dos dela (setores.FILIAL): os de empresas_setores e o setor padrão.
 *
 * Devolvido em GET /empresa/:id (setor_padrao_pedido e setores_empresa) para o aplicativo e o SAX Web já virem com o
 * setor preenchido. Setor inativo ou inexistente não é sugerido.
 */

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

async function temTabela(nome) {
	const linhas = await consultar(`SHOW TABLES LIKE '${nome}'`).catch(() => []);
	return linhas.length > 0;
}

/** { setor_padrao_pedido: { codigo, nome, filial } | null, setores_empresa: [códigos] } da empresa `filial`. */
async function daEmpresa(filial) {
	const codigo = Number(filial) || 0;
	const vazio = { setor_padrao_pedido: null, setores_empresa: [] };
	if (!codigo) return vazio;

	let padrao = null;
	if ((await colunasExistentes('empresas', ['SETOR_PADRAO_PEDIDO_ID'])).length) {
		const [linha] = await consultar(
			`SELECT s.CODIGO codigo, s.NOME nome, s.FILIAL filial
			   FROM empresas e JOIN setores s ON s.CODIGO = e.SETOR_PADRAO_PEDIDO_ID
			  WHERE e.FILIAL = :codigo AND COALESCE(e.SETOR_PADRAO_PEDIDO_ID, 0) > 0 AND COALESCE(s.ATIVO, 'S') <> 'N'`,
			{ codigo },
		);
		if (linha) padrao = { codigo: Number(linha.codigo), nome: String(linha.nome || '').trim(), filial: helper.verificarCodificarPk(linha.filial) };
	}

	const liberados = (await temTabela('empresas_setores'))
		? (await consultar('SELECT DISTINCT SETOR_ID setor FROM empresas_setores WHERE EMPRESA_ID = :codigo', { codigo })).map((l) => Number(l.setor))
		: [];
	const setores = [...new Set([...liberados, ...(padrao ? [padrao.codigo] : [])])].filter((s) => s > 0);
	return { setor_padrao_pedido: padrao, setores_empresa: setores };
}

module.exports = { daEmpresa };
