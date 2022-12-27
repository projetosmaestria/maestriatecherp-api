//const jwt = require('jsonwebtoken')
const request = require('supertest');

const app = require('../../app');

describe('Grupo Usuário', () => {
    it('GET /grupo_usuario/', () => {
        return request(app)
            //.get('/grupo_usuario/?texto=teste 123')
            .get('/grupo_usuario/')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        data: expect.arrayContaining([
                                expect.objectContaining({
                                    codigo: expect.any(String),
                                    ativo: expect.any(String),
                                    descricao: expect.any(String),
                                    data_cadastro: expect.any(String)
                                }),
                            ]),
                        total: expect.any(Number)
                    }),
                );
            });
    });


    // it('GET / => items by ID', () => {
    //     return request(app)
    //     .get('/1')

    //     .expect('Content-Type', /json/)

    //     .expect(200)

    //     .then((response) => {
    //         expect(response.body).toEqual(
    //         expect.objectContaining({
    //             id: expect.any(String),

    //             name: expect.any(String),

    //             inStock: expect.any(Boolean),
    //         })
    //         );
    //     });
    // });

    // it('GET /id => 404 if item not found', () => {
    //     return request(app).get('/10000000000').expect(404);
    // });

    // it('POST / => create NEW item', () => {
    //     return (
    //     request(app)
    //         .post('/')

    //         // Item send code

    //         .send({
    //         name: 'Xbox Series X',
    //         })

    //         .expect('Content-Type', /json/)

    //         .expect(201)

    //         .then((response) => {
    //         expect(response.body).toEqual(
    //             expect.objectContaining({
    //             name: 'Xbox Series X',

    //             inStock: false,
    //             })
    //         );
    //         })
    //     );
    // });

    // it('POST / => item name correct data type check', () => {
    //     return request(app).post('/').send({ name: 123456789 }).expect(400);
    // });
});