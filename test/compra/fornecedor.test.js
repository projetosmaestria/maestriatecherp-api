const request = require('supertest');

const app = require('../../app');
const FornecedorRepository = require('../../repositories/compra/fornecedor_repository');

describe('Fornecedor', () => {
    // it('GET /fornecedor/', () => {
    //     return request(app)
    //         .get('/fornecedor/')
            
    //         .set('x-access-token', "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6NiwiaWF0IjoxNjY5MjAzOTU2fQ.cGi3vm8PhtBmj42GlsPN4iuv1A-TO13x-0tOM2W880I")
    //         .expect('Content-Type', /json/)
    //         .expect(200)
    //         .then((response) => {
    //             expect(response.body).toEqual(
    //                 expect.objectContaining({
    //                     total: expect.any(Number),
    //                     data: expect.arrayContaining([
    //                         expect.objectContaining({
    //                             codigo: expect.any(String),
    //                             razao_social: expect.any(String),
    //                             nome_fantasia: expect.any(String),
    //                             fis_jur: expect.any(String),
    //                             cnpj: expect.any(String),
    //                             regime_tribut: expect.any(String),
    //                             ativ_empr: expect.any(String),
    //                             contrib: expect.any(String),
    //                             inscricao: expect.any(String),
    //                             suframa: expect.any(String),
    //                             telefone: expect.any(String),
    //                             fax: expect.any(String),
    //                             toll_free: expect.any(String),
    //                             email: expect.any(String)||expect.any(null),
    //                             celular: expect.any(String),
    //                             para_consumo: expect.any(String),
    //                             endereco: expect.any(String),
    //                             numero: expect.any(String),
    //                             complemento: expect.any(String),
    //                             bairro: expect.any(String),
    //                             cidade: expect.any(String),
    //                             estado: expect.any(String),
    //                             pais: expect.any(String),
    //                             cep: expect.any(String),
    //                             cod_cidade_ibge: expect.any(Number),
    //                             observacoes: expect.any(String),
    //                             observacoes2: expect.any(String),
    //                             atividade: expect.any(Number),
    //                             centro_custo: expect.any(Number),
    //                             // rede_grupo: expect.any(Number)||expect.any(null),
    //                             qtde_copia_imprimir_faturamento: expect.any(Number),
    //                             prazo_previsao_entrega_dias: expect.any(Number),
    //                             // cliente_copia_id: expect.any(Number)||expect.any(null),
    //                             // email_compra_automatica: expect.any(Number)||expect.any(null),
    //                             prev_entrega_compra_automatica: expect.any(Number),
    //                             // forma_pgto_compra_automatica_id: expect.any(Number)||expect.any(null),
    //                             // tipo_pgto_compra_automatica_id: expect.any(Number)||expect.any(null),
    //                             taf: expect.any(Number),
    //                             regestadual: expect.any(Number),
    //                             ativo: expect.any(String),
    //                             data_cadastro: expect.any(String),
    //                         }),
    //                     ]),
    //                 }),
    //             );
    //         });
    // });

    test('teste de repositório de fornecedor', async () => {
        console.log(typeof await FornecedorRepository.Listar())
        expect.toEqual(true);
    });
});