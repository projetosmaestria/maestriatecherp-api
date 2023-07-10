const request = require('supertest');

const app = require('../../app');

describe('Unidade de medida', () => {
    it('GET /unidade_medida/', () => {
        return request(app)
            .get('/unidade_medida/')
            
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
                                sigla: expect.any(String),
                                descricao: expect.any(String),
                                sigla_unidade_tributaria: expect.any(String),
                                descricao_unidade_tributaria: expect.any(String),
                                tipo_medida: expect.any(String),
                                ativo: expect.any(String),
                                // data_cadastro: expect.any(String),
                            }),
                        ]),
                    }),
                );
            });
    });

    // it('GET /unidade_medida/xw4OoaydARVMJnde3EZjKvg092b7QG', () => {
    //     return request(app)
    //         .get('/unidade_medida/xw4OoaydARVMJnde3EZjKvg092b7QG')
            
    //         .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
    //         .expect('Content-Type', /json/)
    //         .expect(200)
    //         .then((response) => {
    //             expect(response.body).toEqual(
    //                 expect.objectContaining({
    //                     codigo: expect.any(String),
    //                     sigla: expect.any(String),
    //                     descricao: expect.any(String),
    //                     sigla_unidade_tributaria: expect.any(String),
    //                     descricao_unidade_tributaria: expect.any(String),
    //                     tipo_medida: expect.any(String),
    //                     ativo: expect.any(String),
    //                     // data_cadastro: expect.any(String),
    //                     taxas: expect.arrayContaining([])
    //                 }),
    //             );
    //         });
    // });
});