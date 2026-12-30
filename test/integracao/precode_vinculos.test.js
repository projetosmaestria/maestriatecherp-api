/* Configuração Precode do produto e da grade: conferência, histórico e SKU (partes puras). Rodar: npx jest test/integracao/precode_vinculos */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));
const v = require('../../services/integracao/precode/vinculos');

const atuais = () => new Map([[1, { ...v.PADRAO, integrar: 'S', prazo_adicional: 7, codigos: ['A1'], centros: [9], linha: 3 }], [2, { ...v.PADRAO, linha: 0 }]]);
const um = (e, tipo = 'produto') => v.validar({ empresas: [{ empresa: 1, ...e }] }, atuais(), [1, 2], tipo);

test('o campo que não veio mantém o valor gravado', () => {
	const { valores, erros } = um({ ativo: 'S' });
	expect(erros).toEqual([]);
	expect(valores.get(1)).toMatchObject({ integrar: 'S', ativo: 'S', prazo_adicional: 7, codigos: ['A1'], centros: [9], linha: 3 });
	expect([...valores.keys()]).toEqual([1]);
});
test('códigos vazios e repetidos saem; o agrupador só vale na grade; centro inativo já gravado continua', () => {
	expect(um({ codigos: [' B ', 'b', '', 'C'], centros: [9, 1], agrupador: 'X' }).valores.get(1)).toMatchObject({ codigos: ['B', 'C'], centros: [9, 1], agrupador: '' });
	expect(um({ agrupador: ' G1 ' }, 'grade').valores.get(1).agrupador).toBe('G1');
});
test('lista todos os problemas', () => {
	expect(um({ integrar: 'X', saldo: 'toString', saldo_fixo: -1, prazo_adicional: 1.5, codigos: ['x'.repeat(21)], centros: [5] }).erros).toHaveLength(6);
	expect(v.validar({ empresas: [{ empresa: 8 }, { empresa: 1 }, { empresa: 1 }] }, atuais(), [], 'produto').erros).toHaveLength(2);
	expect(v.validar({}, atuais(), [], 'produto').erros).toEqual(['Informe as empresas.']);
});
test('histórico com rótulos e textos da tela', () => {
	const { valores, rotulos } = v.paraLog(atuais(), [{ id: 9, nome: 'Curitiba' }]);
	expect(valores).toMatchObject({ precode1_integrar: 'Sim', precode1_saldo: 'Calculado pelo sistema', precode1_codigos: 'A1', precode1_centros: 'Curitiba' });
	expect(rotulos.precode1_ativo).toBe('Precode (empresa 1): ativo no painel');
});
test('SKU do produto pelo vínculo da empresa', () => {
	const p = { codigo: 15, num_original: ' R1 ', outro_cod: '' };
	expect(['CODIGO', 'IDENTIFICACAO_1', 'IDENTIFICACAO_2'].map((x) => v.skuProprio(p, x))).toEqual(['15', 'R1', '']);
});
test('tipo desconhecido', async () => { await expect(v.registro('constructor', 1)).rejects.toMatchObject({ status: 404 }); });
