/*
 * Etiquetas de expedição da Precode (services/integracao/precode/etiquetas) com o banco simulado e a Precode do
 * demo/precode_simulado.js (nunca a real). Rodar: npx jest test/integracao/precode_etiquetas
 */
const mockGuardadas = new Map();
let mockNotas = [];
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, m) { super(m); this.status = status; } }
	return {
		ErroBaixa, PRI: () => 'p', PUB: () => 'u', emTransacao: (t, f) => f(t || {}),
		consultar: async (sql, r) => {
			if (/FROM p\.cad_nf/.test(sql)) return mockNotas.filter((n) => r.codigos.includes(n.codigo)).map((n) => ({ ...n, etiqueta: mockGuardadas.has(n.pedido) ? 1 : null }));
			if (/FROM p\.empresas/.test(sql)) return [{ filial: 1, url: mockUrl, token: 'token-demo' }];
			if (/pedido_precode_etiqueta/.test(sql)) return mockGuardadas.has(r.pedido) ? [{ id: 1, ...mockGuardadas.get(r.pedido) }] : [];
			return [];
		},
		executar: async (sql, r) => { mockGuardadas.set(r.pedido, { formato: r.formato, conteudo: r.conteudo }); },
	};
});
let mockUrl = '';
const { PDFDocument } = require('pdf-lib');
const simulador = require('../../demo/precode_simulado');
const { criarCliente } = require('../../services/integracao/precode/cliente');
const etiquetas = require('../../services/integracao/precode/etiquetas');

const nota = (codigo, extra = {}) => ({
	codigo, numero: codigo, serie: '1', filial: 1, pedido: codigo * 10, cancelada: 'N', id_precode: String(codigo * 10), precode: 'S', integracao: 'ATIVO', recuperar: 'S', formato: 'PADRAO', transportadora: 'Expresso', destinatario: 'Cliente', ...extra,
});
const paginas = async (r) => (await PDFDocument.load(Buffer.from(r.pdf, 'base64'))).getPageCount();
let sim; const api = criarCliente(); const ctx = {};

beforeAll(async () => { sim = simulador.criar(); mockUrl = `http://127.0.0.1:${await sim.ouvir(0)}`; });
afterAll(() => sim.fechar());
beforeEach(() => { mockGuardadas.clear(); sim.chamadas.length = 0; });

test('pendências antes de buscar; a etiqueta guardada só precisa do pedido', () => {
	const p = (e) => etiquetas.pendencia(nota(1, e));
	expect(p({})).toBe('');
	expect(p({ cancelada: 'S', etiqueta: 5 })).toMatch(/cancelado/);
	expect(p({ pedido: 0 })).toMatch(/não tem pedido/);
	expect(p({ integracao: 'INATIVO' })).toMatch(/não está ativa/);
	expect(p({ precode: 'N' })).toMatch(/não veio da Precode/);
	expect(p({ recuperar: 'N' })).toMatch(/não busca as etiquetas/);
	expect(p({ transportadora: '' })).toMatch(/não tem transportadora/);
	expect(p({ formato: 'NENHUM' })).toMatch(/sem o tipo de etiqueta/);
	expect(p({ integracao: 'INATIVO', formato: 'NENHUM', etiqueta: 5 })).toBe('');
});

test('busca, guarda e usa a guardada; o mesmo pedido sai uma vez', async () => {
	mockNotas = [nota(1), nota(2), nota(3, { pedido: 10, id_precode: '10' })];
	const r = await etiquetas.imprimir([1, 2, 3], { ctx, api });
	expect(r.falhas).toEqual([]);
	expect(r.impressas).toEqual([1, 2, 3]);
	expect(await paginas(r)).toBe(2);
	expect(sim.chamadas).toEqual(['10:json', '10:pdf', '20:json', '20:pdf']);
	sim.chamadas.length = 0;
	expect(await paginas(await etiquetas.imprimir([1, 2], { ctx, api }))).toBe(2);
	expect(sim.chamadas).toEqual([]);
});

test('térmica: guarda o ZIP, imprime em PDF e baixa o ZPL', async () => {
	mockNotas = [nota(4, { formato: 'TERMICA' }), nota(5)];
	const r = await etiquetas.imprimir([4], { ctx, api });
	expect(await paginas(r)).toBe(1);
	expect(mockGuardadas.get(40).formato).toBe('TERMICA');
	const z = await etiquetas.imprimir([4, 5], { tipo: 'zpl', ctx, api });
	expect(z.zpl).toMatch(/^\^XA.*Pedido 40.*\^XZ$/);
	expect(z.pdf).toBe('');
	expect(z.falhas).toEqual([{ codigo: 5, motivo: 'A etiqueta desta nota é só em PDF.' }]);
});

test('recusa da Precode e resposta sem arquivo ficam em falhas, sem guardar nada nem impedir as outras', async () => {
	mockNotas = [nota(90), nota(80), nota(6)];
	const r = await etiquetas.imprimir([90, 80, 6], { ctx, api });
	expect(r.impressas).toEqual([6]);
	expect(r.falhas[0].motivo).toMatch(/17 - Etiqueta ainda não liberada/);
	expect(r.falhas[1].motivo).toMatch(/não devolveu a etiqueta.*Pedido sem etiqueta/);
	expect([...mockGuardadas.keys()]).toEqual([60]);
});

test('limite de notas e lista vazia', async () => {
	await expect(etiquetas.listar([])).rejects.toMatchObject({ status: 422 });
	await expect(etiquetas.listar(Array.from({ length: 51 }, (_, i) => i + 1))).rejects.toMatchObject({ status: 422 });
});
