const request = require('supertest');

const app = require('../../app');

describe('Colaborador', () => {
    it('GET /colaborador/', () => {
        
        const buffer = expect.objectContaining({
            type: expect.any(String),
            data: expect.arrayContaining([])
        });

        return request(app)
            .get('/colaborador/')
            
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
                                tipo: expect.any(String),
                                nome: expect.any(String),
                                apelido: expect.any(String),
                                data_nasc: expect.any(String),
                                endereco: expect.any(String),
                                numero: expect.any(String),
                                complemento: expect.any(String),
                                bairro: expect.any(String),
                                cidade: expect.any(String),
                                estado: expect.any(String),
                                cep: expect.any(String),
                                telefone: expect.any(String),
                                celular: expect.any(String),
                                email: expect.any(String),
                                cpf: expect.any(String),
                                rg: expect.any(String),
                                cod_cidade_ibge: expect.any(Number),
                                cod_pais_ibge: expect.any(String),
                                senha: expect.any(String),
                                acesso: expect.any(String),
                                supervisor: expect.any(String),
                                comissionado: expect.any(String),
                                data_ativacao: expect.any(String),
                                idioma_sistema: expect.any(String),
                                centro_custo: expect.any(Number),
                                setor: expect.any(Number),
                                tipo_pedido: expect.any(Number),
                                // grupo_usuario_id: expect.any(Number)|expect.any(null),
                                // departamento_id: expect.any(Number)|expect.any(null),
                                observacoes: buffer,
                                ativo: expect.any(String),
                                data_cadastro: expect.any(String),
                            }),
                        ]),
                    }),
                );
            });
    });
});