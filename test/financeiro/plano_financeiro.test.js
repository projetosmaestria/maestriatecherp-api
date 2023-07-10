const request = require('supertest');

const app = require('../../app');

describe('Plano financeiro', () => {
    it('GET /plano_financeiro/', () => {
        return request(app)
            .get('/plano_financeiro/')
            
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
                                    nome: expect.any(String),
                                    plano_contas: expect.any(String),
                                    tipo: expect.any(String),
                                    superior: expect.any(Number),
                                    cod_contabil: expect.any(String),
                                    tipo_conta: expect.any(String),
                                    receita_despesa: expect.any(String),
                                    id_codigo_contabil: expect.any(Number),
                                    receita_id: expect.any(Number),
                                    ativo: expect.any(String),
                                    data_cadastro: expect.any(String),
                                }),
                            ]),
                    }),
                );
            });
    });
});