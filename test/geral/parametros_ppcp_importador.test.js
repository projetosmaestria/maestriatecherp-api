/*
 * Parâmetros do sistema e da empresa, assunto "PPCP: importador de estruturas": os mesmos do cadastro de produtos, com o
 * efeito na importação explicado, e a leitura deles (services/ppcp/importacao_parametros.js).
 * Rodar: npx jest test/geral/parametros_ppcp_importador
 */
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn() }));
jest.mock('../../controllers/compra/produto_vinculos', () => ({ regras: jest.fn(async () => ({ casas_qtde: 2, nivel_padrao: 'A' })), gtinValido: jest.fn() }));
const parametros = require('../../utils/parametros_cliente');
const { regras } = require('../../services/ppcp/importacao_parametros');
const { ASSUNTOS } = require('../../utils/parametros_catalogo');

test('cada parâmetro no nível do desktop, igual ao do assunto de origem e com o efeito no Importador', () => {
	const a = ASSUNTOS.ppcp_importador;
	expect(Object.keys(a.sistema)).toEqual(['COD_PROD_PRODUCAO', 'EXIGIR_NIVEL', 'MPT_PADRAO', 'CODIGO_BARRA_REPETIDO', 'DESCRICAO_IDENTIFICACAO_1', 'DESCRICAO_IDENTIFICACAO_2', 'DEFINICAO_KILO_GRAMA']);
	expect(Object.keys(a.empresa)).toEqual(['DECIMAL_PROD_QTDE', 'INSERIR_COD_BARRAS_XML']);
	for (const nivel of ['sistema', 'empresa']) {
		for (const [chave, d] of Object.entries(a[nivel])) {
			const origem = (ASSUNTOS.produtos[nivel] || {})[chave] || ASSUNTOS.ppcp[nivel][chave];
			expect({ ...d, ajuda: '' }).toEqual({ ...origem, ajuda: '' });
			expect(d.ajuda).toContain('Importador de estruturas');
		}
	}
});

test('regras: as do cadastro de produtos mais a busca da produção e o código de barras repetido', async () => {
	parametros.sistema.mockResolvedValue({ COD_PROD_PRODUCAO: '3', CODIGO_BARRA_REPETIDO: 'S' });
	expect(await regras()).toEqual({ casas_qtde: 2, nivel_padrao: 'A', cod_prod_producao: 3, barras_repetido: true });
	parametros.sistema.mockResolvedValue({ COD_PROD_PRODUCAO: null, CODIGO_BARRA_REPETIDO: null });
	expect(await regras()).toMatchObject({ cod_prod_producao: 0, barras_repetido: false });
});
