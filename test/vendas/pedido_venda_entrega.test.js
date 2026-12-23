/*
 * Endereço de entrega do orçamento e do pedido (controllers/vendas/pedido_venda_entrega.js). Sem banco.
 * Rodar: npx jest test/vendas/pedido_venda_entrega.test.js
 */
let cliente;
let permitidas;
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'teste' }));
jest.mock('../../controllers/vendas/pedido_venda', () => ({ interno: { consultar: jest.fn(), pode: jest.fn(), paraLatin1: (t) => String(t ?? '') } }));
jest.mock('../../controllers/vendas/pedido_venda_travas', () => ({ caminho: (p) => `${p.nome} (${p.codigo})`, carteira: jest.fn() }));
const { consultar, pode } = require('../../controllers/vendas/pedido_venda').interno;
const { preparar } = require('../../controllers/vendas/pedido_venda_entrega');

const PRINCIPAL = { e: 'Rua A', n: '1', c: '', b: 'Centro', m: 'Maringá', u: 'PR', cep: '87000-000', ibge: 4115200 };
const ENTREGA = { ee: 'Rua B', en: '2', ec: '', eb: 'Zona 7', em: 'Londrina', eu: 'PR', ecep: '86000000', eibge: 4113700 };
const GRAVADO = { ENDERECO_CLI: 'Rua C', NUMERO_CLI: '3', COMPLEMENTO_CLI: '', BAIRRO_CLI: 'Centro', CIDADE_CLI: 'Maringá', ESTADO_CLI: 'PR', CEP_CLI: '87000-000', CODIGO_IBGE_CLI: '4115200' };
const roda = async (dados) => { const erros = []; return { r: await preparar({ userId: 3 }, { cliente: 7, ...dados }, erros), erros }; };

beforeEach(() => {
	cliente = { ...PRINCIPAL, ...ENTREGA };
	permitidas = [];
	pode.mockImplementation(async (p) => permitidas.includes(p.codigo));
	consultar.mockImplementation(async (sql, r) => (/cad_clie/.test(sql) ? [cliente] : r.cidade === 'Maringá' ? [{ ibge: '4115200' }] : []));
});

test('novo: endereço de entrega do cadastro; sem ele, o principal', async () => {
	expect((await roda({})).r).toMatchObject({ ENDERECO_CLI: 'Rua B', CEP_CLI: '86000-000', CODIGO_IBGE_CLI: '4113700', TIPO_ENDERECO_CLI: 'ENTREGA CLIENTE' });
	cliente = { ...PRINCIPAL };
	expect((await roda({})).r).toMatchObject({ ENDERECO_CLI: 'Rua A', TIPO_ENDERECO_CLI: 'CLIENTE' });
});
test('edição: sem endereço no corpo nada muda; com o cliente trocado vale o do cliente novo', async () => {
	expect((await roda({ gravado: GRAVADO })).r).toEqual({});
	expect((await roda({ gravado: GRAVADO, clienteMudou: true })).r.ENDERECO_CLI).toBe('Rua B');
});
test('mudar exige a 017.32 em aberto e a 019.29 no pedido; igual ao gravado não pede', async () => {
	const informado = { numero: '99' };
	expect((await roda({ gravado: GRAVADO, informado: { numero: '3' } }))).toEqual({ r: {}, erros: [] });
	expect((await roda({ gravado: GRAVADO, informado })).erros[0]).toMatch(/017\.32/);
	permitidas = ['017.32'];
	expect((await roda({ gravado: GRAVADO, informado, aprovado: true })).erros[0]).toMatch(/019\.29/);
	expect((await roda({ gravado: GRAVADO, informado }))).toMatchObject({ erros: [], r: { NUMERO_CLI: '99', ENDERECO_CLI: 'Rua C', CODIGO_IBGE_CLI: '4115200' } });
});
test('campos obrigatórios, CEP e cidade que não existe', async () => {
	permitidas = ['017.32'];
	expect((await roda({ gravado: GRAVADO, informado: { bairro: '', cep: '123' } })).erros).toHaveLength(2);
	expect((await roda({ gravado: GRAVADO, informado: { cidade: 'Maringa do Sul' } })).erros[0]).toMatch(/não existe no cadastro de cidades/);
});
