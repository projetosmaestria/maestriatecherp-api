const parametros = require('../../utils/parametros_cliente');
const vinculos = require('../../controllers/compra/produto_vinculos');

/*
 * Parâmetros que o Importador de estruturas segue (catálogo em utils/parametros_catalogo.js, assunto
 * ppcp_importador): os do cadastro de produtos, mais a permissão de código de barras repetido e o código pelo qual
 * a produção procura o produto. O importador do desktop (ImportarDadosPCP.pas) não lê nenhum; a referência é o
 * cadastro de produtos (CadProdutos.pas) e as telas de produção.
 */
async function regras() {
	const [produto, s] = await Promise.all([vinculos.regras(), parametros.sistema()]);
	return {
		...produto,
		cod_prod_producao: Number(s.COD_PROD_PRODUCAO) || 0,
		barras_repetido: String(s.CODIGO_BARRA_REPETIDO || '').trim().toUpperCase() === 'S',
	};
}

module.exports = { regras, gtinValido: vinculos.gtinValido };
