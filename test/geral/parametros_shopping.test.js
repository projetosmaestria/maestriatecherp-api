/*
 * Parâmetros do sistema, assunto "Shopping": serviços e cliente escolhidos numa lista ou na busca, conferidos ao gravar.
 * Rodar: npx jest test/geral/parametros_shopping
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false }));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn() }));
const b = require('../../services/fiscal/dfe/banco');
const parametros = require('../../services/fiscal/darf_cbs/parametros');
const { ASSUNTOS } = require('../../utils/parametros_catalogo');
const { validar } = require('../../controllers/parametro/parametros_sistema')._teste;

const CAT = ASSUNTOS.shopping.sistema;
const itens = Object.entries(CAT).map(([chave, d]) => ({ chave, ...d }));

beforeEach(() => {
	b.consultar.mockReset();
	b.consultar.mockImplementation(async (sql, v) => {
		if (/cad_serv/.test(sql)) return [{ c: 4, n: 'Condomínio' }, { c: 5, n: 'Publicidade' }];
		if (/cad_clie/.test(sql)) return { 1: [{ c: 1, n: 'Cliente Exemplo', a: 'S' }], 2: [{ c: 2, n: 'Cliente Parado', a: 'N' }] }[v.codigo] || [];
		return [];
	});
});

test('o assunto depende do módulo Shopping e tem os parâmetros do desktop', () => {
	expect(ASSUNTOS.shopping.modulo).toBe('shopping');
	expect(Object.keys(CAT)).toEqual(['EXIGIR_EMPRESA', 'SERV_CONDOMINIO', 'SERV_PUBLICIDADE', 'SERV_CHAMADACAPITAL', 'CLIENTE_DIFER_CHAMADACAPITAL', 'INSS', 'IRRF']);
	expect(Object.keys(ASSUNTOS.shopping.empresa)).toEqual(['REC_PADRAO', 'SEPAR_AUTO_EXPED', 'RECEB_CHAMADACAP_ID', 'PLANO_CHAMADACAP_ID']);
});

test('no nível do sistema, os serviços vêm em lista e o cliente só com o gravado', async () => {
	const [a] = await parametros.comOpcoes([{ sistema: itens, empresa: [] }], null, { SERV_CONDOMINIO: 4, SERV_CHAMADACAPITAL: 99, CLIENTE_DIFER_CHAMADACAPITAL: 1 }, 'sistema');
	expect(a.sistema[1].opcoes).toEqual({ 0: 'Em branco', 4: '4 - Condomínio', 5: '5 - Publicidade' });
	expect(a.sistema[3].opcoes[99]).toContain('não está mais na lista');
	expect(a.sistema[4].opcoes).toEqual({ 0: 'Em branco', 1: '1 - Cliente Exemplo' });
	expect(a.empresa).toEqual([]);
});

test('em branco grava 0 onde a coluna não aceita nulo, e NULL nas outras', () => {
	const { valores, problemas } = validar(CAT, { SERV_CONDOMINIO: '', SERV_PUBLICIDADE: '0', SERV_CHAMADACAPITAL: '', CLIENTE_DIFER_CHAMADACAPITAL: '' });
	expect(problemas).toEqual([]);
	expect(valores).toEqual({ SERV_CONDOMINIO: 0, SERV_PUBLICIDADE: 0, SERV_CHAMADACAPITAL: null, CLIENTE_DIFER_CHAMADACAPITAL: null });
});

test('ao gravar, o serviço e o cliente precisam existir e estar ativos; o que não mudou passa', async () => {
	expect(await parametros.conferir(CAT, { SERV_CONDOMINIO: 4, CLIENTE_DIFER_CHAMADACAPITAL: 1 }, null)).toEqual([]);
	expect(await parametros.conferir(CAT, { SERV_CONDOMINIO: 77 }, null)).toHaveLength(1);
	expect(await parametros.conferir(CAT, { CLIENTE_DIFER_CHAMADACAPITAL: 2 }, null)).toEqual([expect.stringContaining('está inativo')]);
	expect(await parametros.conferir(CAT, { CLIENTE_DIFER_CHAMADACAPITAL: 3 }, null)).toEqual([expect.stringContaining('não existe')]);
	expect(await parametros.conferir(CAT, { CLIENTE_DIFER_CHAMADACAPITAL: 3 }, null, { CLIENTE_DIFER_CHAMADACAPITAL: 3 })).toEqual([]);
});
