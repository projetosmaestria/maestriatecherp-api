const request = require('supertest');

const app = require('../../app');

describe('Permissões Módulo', () => {
    it('GET /permissoes_modulo/', () => {
        
        return request(app)
            .get('/permissoes_modulo/')
            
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
                                nome: expect.any(String),
                                controlador_frontend: expect.any(String),
                                icone: expect.any(String),
                                icone_hover: expect.any(String),
                            }),
                        ]),
                    }),
                );
            });
    });
});