/*
 * Data de emissão e chave da NF-e na nota de entrada (faturamento_entrada.conferirDocumento), sem banco.
 * Rodar: npx jest test/financeiro/nota_entrada_documento
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ define: jest.fn(() => ({ associate: null, belongsTo: jest.fn(), hasMany: jest.fn(), hasOne: jest.fn(), prototype: {} })), query: jest.fn() }));
for (const m of ['financeiro/faturamentos', 'geral/series', 'geral/transacoes', 'parametro/empresa', 'compra/fornecedor', 'geral/cliente', 'vendas/colaborador', 'compra/produto', 'financeiro/vend_nf']) jest.doMock(`../../models/${m}`, () => ({}));
jest.mock('../../services/precos', () => ({}));
jest.mock('../../services/estoque/movimento', () => ({}));
jest.mock('../../services/financeiro/teto_gastos', () => ({}));
jest.mock('../../services/fiscal/tributacao/nota', () => ({}));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));
const { conferirDocumento, ordemDeCompra } = require('../../services/financeiro/faturamento_entrada');

const HOJE = '2026-12-22';
/** Chave fictícia com o dígito certo. */
function chave({ cnpj = '11222333000181', modelo = '55', numero = 123 } = {}) {
	const c = `4126${'12'}${cnpj}${modelo}001${String(numero).padStart(9, '0')}112345678`;
	let soma = 0; let peso = 2;
	for (let i = 42; i >= 0; i--) { soma += Number(c[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	return c + (soma % 11 < 2 ? 0 : 11 - (soma % 11));
}
const conferir = (corpo, extra = {}) => conferirDocumento(corpo, { serie: { origem: 'T', modelo: '55' }, fornecedor: { cnpj: '11.222.333/0001-81' }, hoje: HOJE, ...extra });

test('sem os campos: emissão hoje e sem chave (aplicativo e telas antigas)', () => {
	expect(conferir({})).toEqual({ dataEmissao: HOJE, chave: '', erros: [], avisos: [] });
});
test('data de emissão: anterior vale; futura, depois da entrada ou inválida dá erro', () => {
	expect(conferir({ data_emissao: '2026-12-10' })).toMatchObject({ dataEmissao: '2026-12-10', erros: [] });
	expect(conferir({ data_emissao: '2026-12-23' }).erros[0]).toMatch(/hoje/);
	expect(conferir({ data_emissao: '2026-12-20', dt_saida_entrada: '2026-12-19' }).erros[0]).toMatch(/entrada/);
	expect(conferir({ data_emissao: '31/12/2026' }).erros[0]).toMatch(/inválida/);
});
test('chave: aceita com espaços, confere dígito, série, modelo e número; CNPJ diferente só avisa', () => {
	const c = chave();
	expect(c).toHaveLength(44);
	expect(conferir({ chave_nfe: c.replace(/(.{4})/g, '$1 '), numero_nf: 123 })).toMatchObject({ chave: c, erros: [], avisos: [] });
	expect(conferir({ chave_nfe: c.slice(0, 43) + ((Number(c[43]) + 1) % 10) }).erros[0]).toMatch(/44 dígitos/);
	expect(conferir({ chave_nfe: '123' }).erros[0]).toMatch(/44 dígitos/);
	expect(conferir({ chave_nfe: c }, { serie: { origem: 'P', modelo: '55' } }).erros[0]).toMatch(/série de terceiros/);
	expect(conferir({ chave_nfe: c }, { serie: { origem: 'T', modelo: '01' } }).erros[0]).toMatch(/modelo 55/);
	expect(conferir({ chave_nfe: c, numero_nf: 124 }).erros[0]).toMatch(/nota nº 123/);
	expect(conferir({ chave_nfe: chave({ cnpj: '99888777000166' }) })).toMatchObject({ erros: [], avisos: [expect.stringMatching(/CNPJ/)] });
});
test('ordem de compra do item: opcional, até 15 caracteres e item até 6 números', () => {
	expect(ordemDeCompra({}, 'Item 1')).toEqual({ colunas: null, erros: [] });
	expect(ordemDeCompra({ ordem_compra: ' OC-778 ', item_ordem_compra: '3' }, 'Item 1')).toEqual({ colunas: { ORDEM_COMPRA: 'OC-778', ITEM_ORDEM_COMPRA: 3 }, erros: [] });
	expect(ordemDeCompra({ ordem_compra: 'OC' }, 'Item 1').colunas).toEqual({ ORDEM_COMPRA: 'OC', ITEM_ORDEM_COMPRA: 0 });
	expect(ordemDeCompra({ item_ordem_compra: 3 }, 'Item 1').erros[0]).toMatch(/informe a ordem/);
	expect(ordemDeCompra({ ordem_compra: 'X'.repeat(16) }, 'Item 1').erros[0]).toMatch(/15/);
	expect(ordemDeCompra({ ordem_compra: 'OC', item_ordem_compra: '1234567' }, 'Item 1').erros[0]).toMatch(/6 números/);
});
