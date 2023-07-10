const request = require('supertest');

const app = require('../../app');

describe('Forma de pagamento', () => {
    it('GET /forma_pagamento/', () => {
        return request(app)
            .get('/forma_pagamento/')
            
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
                                    descricao: expect.any(String),
                                    desconto: expect.any(String),
                                    acrescimo: expect.any(String),
                                    desc_maximo: expect.any(String),
                                    num_parcelas: expect.any(Number),
                                    intervalo: expect.any(Number),
                                    dias_entrada: expect.any(Number),
                                    prazo_medio: expect.any(String),
                                    ativo: expect.any(String),
                                    data_cadastro: expect.any(String),
                                }),
                            ]),
                    }),
                );
            });
    });
});