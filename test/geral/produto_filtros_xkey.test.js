/*
 * Produtos: coluna e filtro "Anunciado na Xkey Marketplace" e "SKU na Xkey Marketplace" (etapa 6a) só aparecem com a
 * integração ligada em alguma empresa liberada ao usuário (controllers/compra/produto_filtros.js permissaoDosCampos).
 */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ ...jest.requireActual('../../utils/filiais_usuario'), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/extensoes_produto', () => ({ ...jest.requireActual('../../utils/extensoes_produto'), camposFiltro: async () => ({}), colunasGrid: async () => ({}) }));
jest.mock('../../services/integracao/plug4market/anuncios', () => ({ empresasDaIntegracao: jest.fn() }));

const filiais = require('../../utils/filiais_usuario');
const anuncios = require('../../services/integracao/plug4market/anuncios');
const { CAMPOS, COLUNAS, permissaoDosCampos } = require('../../controllers/compra/produto_filtros');

const req = { userId: 7 };
const ligada = (empresa, ativo = true) => ({ empresa, ativo });

describe('Produtos: campos da MaestriaTech Marketplace nos catálogos', () => {
    test('os dois catálogos têm os campos marcados como da integração', () => {
        for (const cat of [CAMPOS, COLUNAS]) {
            expect(cat.xm_anuncio).toMatchObject({ tipo: 'sn', xkeymarketplace: true });
            expect(cat.xm_sku).toMatchObject({ tipo: 'texto', xkeymarketplace: true });
            expect(cat.xm_sku.sql).toContain('produto_plug4market_anuncio');
        }
    });

    test('integração ligada numa empresa liberada: aparece', async () => {
        anuncios.empresasDaIntegracao.mockResolvedValue([ligada(1)]);
        filiais.permitidas.mockResolvedValue([1, 2]);
        const pode = await permissaoDosCampos(req);
        expect(pode('xm_anuncio', CAMPOS.xm_anuncio)).toBe(true);
        expect(pode('xm_sku', COLUNAS.xm_sku)).toBe(true);
    });

    test('integração desligada, sem empresa liberada ou falha ao consultar: some (os outros campos continuam)', async () => {
        anuncios.empresasDaIntegracao.mockResolvedValue([ligada(1, false)]);
        filiais.permitidas.mockResolvedValue(null);
        expect((await permissaoDosCampos(req))('xm_anuncio', CAMPOS.xm_anuncio)).toBe(false);

        anuncios.empresasDaIntegracao.mockResolvedValue([ligada(3)]);
        filiais.permitidas.mockResolvedValue([1]);
        expect((await permissaoDosCampos(req))('xm_sku', CAMPOS.xm_sku)).toBe(false);

        anuncios.empresasDaIntegracao.mockRejectedValue(new Error("Table 'integracao_plug4market' doesn't exist"));
        const pode = await permissaoDosCampos(req);
        expect(pode('xm_sku', COLUNAS.xm_sku)).toBe(false);
        expect(pode('descricao', CAMPOS.descricao)).toBe(true);
    });
});
