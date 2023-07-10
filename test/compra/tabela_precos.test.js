const request = require('supertest');

const app = require('../../app');

describe('Tabela de Preços', () => {
    it('GET /tab_precos/', () => {
        return request(app)
            .get('/tab_precos/')
            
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
                                ajuste_custo: expect.any(String),
                                ajuste_desc: expect.any(String),
                                ativo: expect.any(String),
                                codigo_externo: expect.any(String),
                                consulta1: expect.any(String),
                                consulta2: expect.any(String),
                                data_cadastro: expect.any(String),
                                descricao: expect.any(String),
                                padrao: expect.any(String),
                                percentual_reajuste_tabela_base: expect.any(String),
                                tabela_base_id: expect.any(Number),
                                tipo_reajuste_tabela_base: expect.any(String),
                                valor_reajuste_tabela_base: expect.any(String),
                            }),
                        ]),
                    }),
                );
            });
    });

    it('GET /tab_precos => items by ID', () => {
        return request(app)
            .get('/tab_precos/Dw65zjB0mPqV9YG0nZEK4RNrv1dMeA')
            
            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)
            .expect(200)
            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        id: expect.any(String),
                        ajuste_custo: expect.any(String),
                        ajuste_desc: expect.any(String),
                        ativo: expect.any(String),
                        codigo: expect.any(String),
                        codigo_externo: expect.any(String),
                        consulta1: expect.any(String),
                        consulta2: expect.any(String),
                        data_cadastro: expect.any(String),
                        descricao: expect.any(String),
                        padrao: expect.any(String),
                        percentual_reajuste_tabela_base: expect.any(String),
                        tabela_base_id: expect.any(Number),
                        tipo_reajuste_tabela_base: expect.any(String),
                        valor_reajuste_tabela_base: expect.any(String),
                        prod_tabprecos: expect.arrayContaining([
                            expect.objectContaining({
                                codigo: expect.any(String),
                                tabela: expect.any(String),
                                produto: expect.any(String),
                                lbv: expect.any(String),
                                lbc: expect.any(String),
                                preco: expect.any(String),
                                promocao: expect.any(String),
                                valid_prom: expect.any(String),
                                perc_lbv_promocao: expect.any(String),
                                perc_lbc_promocao: expect.any(String),
                                validade_preco_normal: expect.any(String),
                                preco_minimo: expect.any(String),
                                nivel: expect.any(String),
                                promocional_marcado: expect.any(String),
                            })
                        ])
                    }),
                );
            });
    });
    
    it('PUT /tab_precos => items by ID', () => {
        return (
        request(app)
            .put('/tab_precos/Dw65zjB0mPqV9YG0nZEK4RNrv1dMeA')

            // Item send code

            .send({
                descricao: "TABELA TRAY",
                ajuste_custo: "P",
                ajuste_desc: "V",
                padrao: "S",
                consulta1: "S",
                consulta2: "N",
                percentual_reajuste_tabela_base: "-5.000",
                tabela_base_id: 1,
                codigo_externo: "",
                tipo_reajuste_tabela_base: "PERCENTUAL",
                valor_reajuste_tabela_base: "0.0000000",
                ativo: "S"
            })

            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)

            .expect(200)

            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        message: expect.any(String)
                    })
                );
            })
        );
    });

    it('POST /tab_precos => create NEW item', () => {
        return (
        request(app)
            .post('/tab_precos')

            // Item send code

            .send({
                descricao: "TABELA TRAY",
                ajuste_custo: "P",
                ajuste_desc: "V",
                padrao: "S",
                consulta1: "S",
                consulta2: "N",
                percentual_reajuste_tabela_base: "-5.000",
                tabela_base_id: 1,
                codigo_externo: "",
                tipo_reajuste_tabela_base: "PERCENTUAL",
                valor_reajuste_tabela_base: "0.0000000",
                ativo: "S"
            })

            .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
            .expect('Content-Type', /json/)

            .expect(200)

            .then((response) => {
                expect(response.body).toEqual(
                    expect.objectContaining({
                        id: expect.any(String),
                        ajuste_custo: "P",
                        ajuste_desc: "V",
                        ativo: "S",
                        codigo_externo: "",
                        consulta1: "S",
                        consulta2: "N",
                        data_cadastro: expect.any(String),
                        descricao: "TABELA TRAY",
                        padrao: "S",
                        percentual_reajuste_tabela_base: "-5.000",
                        tabela_base_id: 1,
                        tipo_reajuste_tabela_base: "PERCENTUAL",
                        valor_reajuste_tabela_base: "0.0000000",
                    })
                );
            })
        );
    });
});