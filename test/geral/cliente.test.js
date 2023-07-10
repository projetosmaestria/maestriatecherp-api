const request = require('supertest');

const app = require('../../app');

describe('Cliente', () => {
    it('GET /cliente/', () => {
        
        const buffer = expect.objectContaining({
                            type: expect.any(String),
                            data: expect.arrayContaining([])
                        });

        return request(app)
            .get('/cliente/')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        data: expect.arrayContaining([
                                expect.objectContaining({
                                    codigo: expect.any(String),
                                    nome: expect.any(String),
                                    tipo: expect.any(String),
                                    doc: expect.any(String),
                                    endereco: expect.any(String),
                                    numero: expect.any(String),
                                    complemento: expect.any(String),
                                    bairro: expect.any(String),
                                    cep: expect.any(String),
                                    cidade: expect.any(String),
                                    estado: expect.any(String),
                                    pais: expect.any(String),
                                    telefone: expect.any(String),
                                    ativo: expect.any(String),
                                    data_cadastro: expect.any(String),
                                    observacoes: buffer,
                                    obs_bancaria: buffer,
                                    obs_comercial1: buffer,
                                    obs_comercial2: buffer,
                                    obs_comercial3: buffer,
                                    obs_pessoal: buffer,
                                }),
                            ]),
                        total: expect.any(Number)
                    }),
                );
            });
    });
});