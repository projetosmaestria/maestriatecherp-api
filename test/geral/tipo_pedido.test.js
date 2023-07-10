const request = require('supertest');

const app = require('../../app');

describe('Tipo de pedido', () => {
    it('GET /tipo_pedido/', () => {
        return request(app)
            .get('/tipo_pedido/')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        data: expect.arrayContaining([
                                expect.objectContaining({
                                    codigo: expect.any(String),
                                    descricao: expect.any(String),
                                    compras: expect.any(String),
                                    vendas: expect.any(String),
                                    dias_parcela_faturamento: expect.any(Number),
                                    ativo: expect.any(String),
                                    data_cadastro: expect.any(String)
                                }),
                            ]),
                        total: expect.any(Number)
                    }),
                );
            });
    });
});