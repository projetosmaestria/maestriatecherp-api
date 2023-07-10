const request = require('supertest');

const app = require('../../app');

describe('Setor', () => {
    it('GET /setor/', () => {
        return request(app)
            .get('/setor/')
            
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
                                filial: expect.any(String),
                                est_atual: expect.any(String),
                                nome: expect.any(String),
                                padrao_venda: expect.any(String),
                                padrao_compra: expect.any(String),
                                padrao_producao: expect.any(String),
                                estoque_real_vendas: expect.any(String),
                                considerar_necessidade_compra: expect.any(String),
                                empresa: expect.objectContaining({
                                    codigo: expect.any(String),
                                    razao_social: expect.any(String),
                                    nome_fantasia: expect.any(String),
                                    cnpj: expect.any(String),
                                    inscricao: expect.any(String),
                                    situacao: expect.any(String),
                                    data_cadastro: expect.any(String),
                                    endereco: expect.any(String),
                                    numero: expect.any(String),
                                    complemento: expect.any(String),
                                    bairro: expect.any(String),
                                    cep: expect.any(String),
                                    cidade: expect.any(String),
                                    estado: expect.any(String),
                                    pais: expect.any(String),
                                    telefone: expect.any(String),
                                    email: expect.any(String),
                                }),
                                ativo: expect.any(String),
                                data_cadastro: expect.any(String),
                            }),
                        ]),
                    }),
                );
            });
    });
});