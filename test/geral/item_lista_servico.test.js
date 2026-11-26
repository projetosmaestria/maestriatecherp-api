/*
 * Testes dos itens da lista de serviços (services/geral/item_lista_servico), sem banco: formato do item da LC 116,
 * normalização (descrição, código no município, códigos de tributação), busca, catálogo da grid/filtro avançado e o log.
 * O fluxo gravado foi testado no banco real com itens TESTE.
 * Rodar: npx jest test/geral/item_lista_servico
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const regras = require('../../services/geral/item_lista_servico/regras');
const catalogo = require('../../services/geral/item_lista_servico/catalogo');
const consulta = require('../../services/geral/item_lista_servico/consulta');
const { paraLog } = require('../../controllers/geral/item_lista_servico');
const { compilar } = require('../../utils/filtro_avancado');

describe('item da LC 116', () => {
	test('formato NN.NN a partir de várias formas de digitar', () => {
		expect(regras.codigoServico('14.01')).toBe('14.01');
		expect(regras.codigoServico('1.1')).toBe('01.01');
		expect(regras.codigoServico('0101')).toBe('01.01');
		expect(regras.codigoServico('101')).toBe('01.01');
		expect(regras.codigoServico(' 7.02 ')).toBe('07.02');
	});

	test('inválidos: vazio, grupo zero, letras ou número longo', () => {
		['', '00.01', 'ab.cd', '12345', '1.2.3', '14-01x'].forEach((v) => expect(regras.codigoServico(v)).toBe(''));
	});
});

describe('normalizar', () => {
	const base = (extra = {}) => ({ codigo_servico: '14.01', descricao: 'Lubrificação, limpeza, lustração, revisão...', ...extra });

	test('novo: item, descrição e código no município; sem códigos de tributação', () => {
		expect(regras.normalizar(base({ codigo_servico_municipio: ' 1401 ' }))).toEqual({
			colunas: { CODIGO_SERVICO: '14.01', DESCRICAO: 'Lubrificação, limpeza, lustração, revisão...', CODIGO_SERVICO_MUNICIPIO: '1401' }, tributacoes: [],
		});
	});

	test('alteração não troca o item (como no desktop)', () => {
		expect(regras.normalizar(base({ codigo_servico: '99.99' }), { novo: false }).colunas).not.toHaveProperty('CODIGO_SERVICO');
	});

	test('descrição e tamanhos conferidos', () => {
		expect(() => regras.normalizar(base({ descricao: ' ' }))).toThrow('Informe a descrição');
		expect(() => regras.normalizar(base({ codigo_servico: 'x' }))).toThrow('formato da LC 116');
		expect(() => regras.normalizar(base({ codigo_servico_municipio: '12345678901' }))).toThrow('código do serviço no município');
	});

	test('códigos de tributação: mantêm o id, ignoram linhas vazias e recusam repetidos ou sem código', () => {
		const n = regras.normalizar(base({ tributacoes: [{ id: 7, codigo: '140101', descricao: 'Lubrificação' }, { codigo: '', descricao: '' }, { codigo: '140102' }] }));
		expect(n.tributacoes).toEqual([{ id: 7, codigo: '140101', descricao: 'Lubrificação' }, { id: 0, codigo: '140102', descricao: '' }]);
		expect(() => regras.normalizar(base({ tributacoes: [{ codigo: 'A1' }, { codigo: 'a1' }] }))).toThrow('está repetido');
		expect(() => regras.normalizar(base({ tributacoes: [{ descricao: 'sem código' }] }))).toThrow('informe o código');
		expect(() => regras.normalizar(base({ tributacoes: [{ codigo: '12345678901' }] }))).toThrow('até 10 caracteres');
	});
});

describe('busca, catálogo e log', () => {
	test('busca: item em qualquer formato, número no código e código de tributação', () => {
		const q = consulta.condicoes({ texto: '1401' }, { tributacao: true });
		expect(q.repl).toMatchObject({ n0: 1401, i0: '14.01' });
		expect(q.where).toContain('tributacao_municipio');
		expect(consulta.condicoes({ texto: 'limpeza' }, { tributacao: false }).where).not.toContain('tributacao_municipio');
	});

	test('colunas padrão e filtros prontos compilam (com e sem a tabela de tributação)', () => {
		const padrao = Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
		expect(padrao).toEqual(['codigo_servico', 'descricao', 'codigo_municipio', 'tributacoes']);
		for (const atalho of catalogo.ATALHOS) expect(compilar(JSON.stringify(atalho.definicao), catalogo.campos(), { permitido: () => true }).sql).toBeTruthy();
		expect(catalogo.campos({ tributacao: false })).not.toHaveProperty('tem_tributacao');
		expect(compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'grupo', operador: 'igual', valor: '14' }] }), catalogo.campos(), { permitido: () => true }).sql).toContain('LEFT(TRIM(l.CODIGO_SERVICO), 2)');
	});

	test('log: uma linha por parte', () => {
		expect(paraLog({ codigo_servico: '14.01', descricao: 'Lubrificação', codigo_servico_municipio: '', tributacoes: [{ codigo: '140101', descricao: 'Lub.' }, { codigo: '140102', descricao: '' }] }))
			.toEqual({ codigo_servico: '14.01', descricao: 'Lubrificação', codigo_servico_municipio: '', tributacoes: '140101 - Lub.; 140102' });
	});
});
