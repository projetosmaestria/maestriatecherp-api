/*
 * Parâmetros do sistema do desktop que mudam o SAX Web: aprovação de pagamentos, expedição/mapa de carga, NOTFIS e a
 * característica de divisão dos documentos. Rodar: npx jest test/geral/parametros_expedicao_aprovacao
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false, porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn() }));
const b = require('../../services/fiscal/dfe/banco');
const parametros = require('../../services/fiscal/darf_cbs/parametros');
const { ASSUNTOS, todos } = require('../../utils/parametros_catalogo');
const { INTEGRACOES } = require('../../utils/integracoes_catalogo');
const { validar } = require('../../controllers/parametro/parametros_sistema')._teste;

const CAT = todos('sistema');

beforeEach(() => {
	b.consultar.mockReset();
	b.consultar.mockImplementation(async (sql) => (/caracteristicas/.test(sql) ? [{ c: 3, n: 'Cubagem', u: 'M3' }, { c: 7, n: 'Largura', u: '' }] : []));
});

test('cada parâmetro fica no seu assunto', () => {
	expect(Object.keys(ASSUNTOS.expedicao.sistema)).toEqual(['SEPARAR_CAIXAS_EXPEDICAO', 'CALCULAR_PESO_CARACTERISTICA', 'CALCULAR_VOLUME_CARACTERISTICA', 'CARACTERISTICA_CUBAGEM_ID']);
	expect(ASSUNTOS.contas_pagar.sistema.AVISA_APROVACAO_PAGAMENTOS.tipo).toBe('sn');
	expect(ASSUNTOS.vendas.sistema.CARACTERISTICA_DIVISAO_ID.cadastro).toBe('caracteristica');
});

test('a característica vem em lista, com a unidade', async () => {
	const itens = Object.entries(ASSUNTOS.expedicao.sistema).map(([chave, d]) => ({ chave, ...d }));
	const [a] = await parametros.comOpcoes([{ sistema: itens, empresa: [] }], null, { CARACTERISTICA_CUBAGEM_ID: 9 }, 'sistema');
	expect(a.sistema[3].opcoes).toEqual({ 0: 'Em branco', 3: '3 - Cubagem (M3)', 7: '7 - Largura', 9: expect.stringContaining('não está mais na lista') });
});

test('grava S/N e a característica (em branco = NULL) e recusa valor inválido', () => {
	expect(validar(CAT, { AVISA_APROVACAO_PAGAMENTOS: 'S', SEPARAR_CAIXAS_EXPEDICAO: 'N', CARACTERISTICA_CUBAGEM_ID: '3', CARACTERISTICA_DIVISAO_ID: '' }))
		.toEqual({ valores: { AVISA_APROVACAO_PAGAMENTOS: 'S', SEPARAR_CAIXAS_EXPEDICAO: 'N', CARACTERISTICA_CUBAGEM_ID: 3, CARACTERISTICA_DIVISAO_ID: null }, problemas: [] });
	expect(validar(CAT, { CARACTERISTICA_CUBAGEM_ID: 'x' }).problemas).toHaveLength(1);
});

test('a característica precisa existir; o valor que não mudou passa', async () => {
	expect(await parametros.conferir(CAT, { CARACTERISTICA_CUBAGEM_ID: 3 }, null)).toEqual([]);
	expect(await parametros.conferir(CAT, { CARACTERISTICA_CUBAGEM_ID: 99 }, null)).toHaveLength(1);
	expect(await parametros.conferir(CAT, { CARACTERISTICA_CUBAGEM_ID: 99 }, null, { CARACTERISTICA_CUBAGEM_ID: 99 })).toEqual([]);
});

test('Loja: o Servidor de WhatsApp não manda mais para uma tela sem os campos', () => {
	const i = INTEGRACOES.find((x) => x.chave === 'servidor_whatsapp');
	expect(i.tela).toBeUndefined();
	expect(i.local).toBe('MaestriaTech desktop');
});
