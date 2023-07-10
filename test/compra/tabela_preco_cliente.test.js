const request = require('supertest');

const app = require('../../app');

describe('Tabela de Preços de Clientes', () => {
    
    it('GET /tab_preco_cliente => items by ID', () => {
        return request(app)
            .get('/tab_preco_cliente/JMj6W5zqGDvbXQbL5DYgkyml21Rao4')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        codigo: expect.any(String),
                        tipo: expect.any(String),
                        nome: expect.any(String),
                        doc: expect.any(String),
                        ativo: expect.any(String),
                        endereco: expect.any(String),
                        numero: expect.any(String),
                        complemento: expect.any(String),
                        bairro: expect.any(String),
                        cep: expect.any(String),
                        cidade: expect.any(String),
                        estado: expect.any(String),
                        pais: expect.any(String),
                        telefone: expect.any(String),
                        data_cadastro: expect.any(String),
                        tabela_precos: expect.arrayContaining([
                            expect.objectContaining({
                                id: expect.any(String),
                                descricao: expect.any(String),
                                ajuste_custo: expect.any(String),
                                ajuste_desc: expect.any(String),
                                padrao: expect.any(String),
                                consulta1: expect.any(String),
                                consulta2: expect.any(String),
                                percentual_reajuste_tabela_base: expect.any(String),
                                //tabela_base_id: null,
                                codigo_externo: expect.any(String),
                                tipo_reajuste_tabela_base: expect.any(String),
                                valor_reajuste_tabela_base: expect.any(String),
                                data_cadastro: expect.any(String),
                                ativo: expect.any(String),
                            })
                        ])
                    }),
                );
            });
    });

    it('POST /tab_preco_cliente => create NEW item', () => {
        return (
        request(app)
            .post('/tab_preco_cliente')

            // Item send code

            .send({
                cliente: "oZ76x9JA5P4w3250jknlLD0GWdBKOq",
                cod_tabela: "BKdlWNzRpo04j37vnZ75wMLQk98Vbm",
                padrao: "N"
            })

            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)

            .expect(200)

            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        codigo: expect.any(String),
                        cliente: "oZ76x9JA5P4w3250jknlLD0GWdBKOq",
                        cod_tabela: "BKdlWNzRpo04j37vnZ75wMLQk98Vbm",
                        padrao: "N"
                    })
                );
            })
        );
    });

});