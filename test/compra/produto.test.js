const request = require('supertest');

const app = require('../../app');

describe('Produto', () => {
    it('GET /produto/', () => {
        
        const buffer = expect.objectContaining({
            type: expect.any(String),
            data: expect.arrayContaining([expect.any(Number)])
        });

        return request(app)
            .get('/produto/')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        total: expect.any(Number),
                        data: expect.arrayContaining([
                            expect.objectContaining({
                                codigo: expect.any(String),
                                grade: expect.any(Number),
                                grupo: expect.any(Number),
                                descricao: expect.any(String),
                                descr_reduz: expect.any(String),
                                num_fabricante: expect.any(String),
                                num_original: expect.any(String),
                                outro_cod: expect.any(String),
                                ult_fornecedor: expect.any(Number),
                                ult_custo: expect.any(String),
                                custo_medio: expect.any(String),
                                data_recad: expect.any(String),
                                data_lancamento: expect.any(String),
                                aplicacao: buffer,
                                indexado: expect.any(String),
                                peso: expect.any(String),
                                destacar: expect.any(String),
                                categoria: expect.any(Number),
                                estoque_min: expect.any(String),
                                garantia: expect.any(Number),
                                volumes: expect.any(String),
                                tipo: expect.any(Number),
                                lote_economico: expect.any(String),
                                descricao_ecommerce: expect.any(String),
                                informacao_html: buffer,
                                observacoes1: expect.any(String),
                                observacoes2: expect.any(String),
                                observacoes3: expect.any(String),
                                origem: expect.any(String),
                                produto_sem_gtin: expect.any(String),
                                contr_lote_serie: expect.any(String),
                                // genero_id: expect.any(Number)|expect.any(Number),
                                ativar_recursos_wms: expect.any(String),
                                class_fiscal: expect.any(Number),
                                marca: expect.any(Number),
                                subgrupo: expect.any(Number),
                                ativar_dropship: expect.any(String),
                                ativo: expect.any(String),
                                data_cadastro: expect.any(String),
                            }),
                        ]),
                    }),
                );
            });
    });
});