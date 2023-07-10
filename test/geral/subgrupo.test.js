const request = require('supertest');

const app = require('../../app');

describe('Subgrupo', () => {
    it('GET /subgrupo/', () => {
        return request(app)
            .get('/subgrupo/')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        total: expect.any(Number),
                        data: expect.arrayContaining([
                                expect.objectContaining({
                                    id: expect.any(String),
                                    codigo: expect.any(Number),
                                    cod_grupo: expect.any(String),
                                    descricao: expect.any(String),
                                    ativo: expect.any(String),
                                    data_cadastro: expect.any(String),
                                    grupo: expect.objectContaining({
                                        codigo: expect.any(String),
                                        nome: expect.any(String),
                                        ativo: expect.any(String),
                                        data_cadastro: expect.any(String),
                                    }),
                                }),
                            ]),
                    }),
                );
            });
    });
});