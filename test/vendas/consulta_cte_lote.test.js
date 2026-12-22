/*
 * Operações em lote da Consulta CTE (services/vendas/consulta_cte/lote.js): seleção, conferência por operação e relação de
 * divergências. Nada é enviado à SEFAZ aqui. Rodar: npx jest test/vendas/consulta_cte_lote
 */
jest.mock('../../services/vendas/consulta_cte/consulta', () => ({ lerCte: jest.fn() }));
jest.mock('../../services/fiscal/sysnf', () => ({
	cte: { SITUACOES: { N: 'não transmitido', A: 'autorizado', P: 'pendente' }, previa: jest.fn(), usaSysnf: jest.fn(), emitir: jest.fn(), consultar: jest.fn() },
	cteXml: { recuperar: jest.fn() },
}));

const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const consulta = require('../../services/vendas/consulta_cte/consulta');
const sysnf = require('../../services/fiscal/sysnf');
const lote = require('../../services/vendas/consulta_cte/lote');

const CHAVE = '41'.padEnd(44, '7');
const CTES = {
	1: { id: 1, numero: 20, serie: '1', empresa: 2, situacao: 'N', situacao_nome: 'Não transmitido', chave: '', emitente_nome: 'Exemplo', tomador_nome: 'Tomador A' },
	2: { id: 2, numero: 9, serie: '1', empresa: 2, situacao: 'R', situacao_nome: 'Rejeitado', chave: CHAVE, tomador_papel: '0', remetente_nome: 'Remetente B' },
	3: { id: 3, numero: 30, serie: '1', empresa: 1, situacao: 'A', situacao_nome: 'Autorizado', chave: CHAVE },
	4: { id: 4, numero: 31, serie: '1', empresa: 2, situacao: 'P', situacao_nome: 'Pendente', chave: '0'.repeat(44) },
};
const PREVIAS = {
	1: { pendencias: [], ambiente: 'producao' }, 2: { pendencias: ['Informe o produto predominante.'], ambiente: 'homologacao' },
	3: { pendencias: ['Este CT-e já foi autorizado.'], ambiente: 'homologacao' }, 4: { pendencias: ['Este CT-e ficou pendente.'], ambiente: 'homologacao' },
};

beforeEach(() => {
	jest.clearAllMocks();
	consulta.lerCte.mockImplementation(async (id) => { if (!CTES[id]) throw new ErroBaixa(404, 'CT-e não encontrado.'); return CTES[id]; });
	sysnf.cte.previa.mockImplementation(async (id) => PREVIAS[id]);
	sysnf.cte.usaSysnf.mockImplementation(async (filial) => filial === 2);
});

describe('seleção', () => {
	test('aceita texto ou lista e tira os repetidos', () => {
		expect(lote.lerIds('3, 1,3')).toEqual([3, 1]);
		expect(lote.lerIds([5, '6'])).toEqual([5, 6]);
	});
	test.each([['', /Marque/], [undefined, /Marque/], ['1,x', /inválido/], ['0', /inválido/], ['1 OR 1', /inválido/], [Array.from({ length: 101 }, (_, i) => i + 1), /no máximo 100/]])('recusa %p', (v, msg) => {
		expect(() => lote.lerIds(v)).toThrow(msg);
	});
});

describe('conferência', () => {
	test('transmitir: ordena por empresa e número, separa os prontos e conta os de produção', async () => {
		const r = await lote.conferir([1, 2, 3, 4], 'transmitir', { filiais: '' });
		expect(r.itens.map((x) => x.id)).toEqual([3, 2, 1, 4]);
		expect(r).toMatchObject({ prontos: 1, com_pendencia: 3, producao: 1 });
		expect(r.itens.find((x) => x.id === 2)).toMatchObject({ pronto: false, tomador: 'Remetente B', pendencias: ['Informe o produto predominante.'] });
		expect(sysnf.cte.emitir).not.toHaveBeenCalled();
	});
	test('CT-e de empresa não liberada ou excluído aparece com o motivo e não derruba os demais', async () => {
		const r = await lote.conferir([999, 1], 'transmitir', { filiais: '' });
		expect(r).toMatchObject({ prontos: 1, com_pendencia: 1 });
		expect(r.itens.find((x) => x.id === 999).pendencias).toEqual(['CT-e não encontrado.']);
	});
	test('consultar na SEFAZ: exige a chave e a empresa no SysNF', async () => {
		const r = await lote.conferir([1, 2, 3, 4], 'consultar', { filiais: '' });
		const de = (id) => r.itens.find((x) => x.id === id);
		expect(de(2).pronto).toBe(true);
		expect(de(1).pendencias[0]).toMatch(/chave de acesso/);
		expect(de(4).pendencias[0]).toMatch(/chave de acesso/);
		expect(de(3).pendencias[0]).toMatch(/não está habilitada/);
	});
	test('recuperar XML: só depois da resposta da SEFAZ', async () => {
		const r = await lote.conferir([1, 3], 'recuperar_xml', { filiais: '' });
		expect(r.itens.find((x) => x.id === 3).pronto).toBe(true);
		expect(r.itens.find((x) => x.id === 1).pendencias[0]).toMatch(/não transmitido/);
	});
	test.each(['apagar', '', 'constructor'])('operação %p é recusada', async (op) => {
		await expect(lote.conferir([1], op, { filiais: '' })).rejects.toMatchObject({ status: 422 });
	});
	test('falha de banco não vira pendência do CT-e', async () => {
		sysnf.cte.previa.mockRejectedValue(new Error('conexão perdida'));
		await expect(lote.conferir([1], 'transmitir', { filiais: '' })).rejects.toThrow('conexão perdida');
	});
});

test('relação de divergências: só os não autorizados com pendência', async () => {
	const r = await lote.divergencias([1, 2, 3, 4], { filiais: '' });
	expect(r).toMatchObject({ conferidos: 4, ja_transmitidos: 1 });
	expect(r.itens.map((x) => x.id)).toEqual([2, 4]);
});
