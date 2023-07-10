const request = require('supertest');

const app = require('../../app');

describe('Espaço usado', () => {
    it('GET /espaco_usado/', () => {
        return request(app)
            .get('/espaco_usado/')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        cte: expect.any(Number),
                        mfde: expect.any(Number),
                        nfe: expect.any(Number),
                        nfse: expect.any(Number),
                        fotos: expect.any(Number),
                        total: expect.any(Number),
                    }),
                );
            });
    });
});