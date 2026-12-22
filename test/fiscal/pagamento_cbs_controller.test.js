/*
 * Pagamentos de CBS — parte HTTP com os serviços simulados: 403 com o caminho da permissão, 404 e 422 dos serviços,
 * auditoria da ligação e os pagamentos de uma nota para Débitos e Créditos.
 * Rodar: npx jest test/fiscal/pagamento_cbs_controller
 */
// Os catálogos montam o nome dos bancos (sem requisição, vale o banco único do .env)
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/pagamento_cbs', () => {
	class ErroPagamento extends Error { constructor(status, m, extra = {}) { super(m); this.status = status; Object.assign(this, extra); } }
	return {
		estrutura: { ErroPagamento, exigir: jest.fn(async () => ({ tabelas: true })), existe: jest.fn(async () => true) },
		regras: jest.requireActual('../../services/fiscal/pagamento_cbs/regras'),
		catalogo: jest.requireActual('../../services/fiscal/pagamento_cbs/catalogo'),
		consulta: {
			listar: jest.fn(async () => ({ total: 0, data: [] })), detalhe: jest.fn(async (req, id) => ({ id })), lerPagamento: jest.fn(async (req, id) => ({ p: { id, numero_darf: '07990000000000004' } })),
			titulosSugeridos: jest.fn(async () => []), porChave: jest.fn(async () => [{ id: 3 }]), empresas: jest.fn(async () => [{ filial: 1, nome: 'Exemplo', base: '11222333' }]),
		},
		ligacao: {
			LOG_PAGAMENTO: jest.requireActual('../../services/fiscal/pagamento_cbs/ligacao').LOG_PAGAMENTO,
			ligarManual: jest.fn(async () => ({ antes: { ligacao: 'Sem ligação' }, depois: { ligacao: 'Manual' } })), desligar: jest.fn(async () => ({ antes: {}, depois: {} })),
		},
		receita: {
			estado: jest.fn(async () => [{ base: '11222333' }]), historico: jest.fn(async () => []), solicitar: jest.fn(async () => ({ buscas: [{ api: 'PAGAMENTOS', id: 1, segundos: 5 }], erros: [] })),
			verificar: jest.fn(async () => ({ situacao: 'CONCLUIDA', usuario: 9 })), pertence: jest.fn(async () => true),
		},
		ErroPagamento,
	};
});
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const pagamentos = require('../../services/fiscal/pagamento_cbs');
const ctrl = require('../../controllers/fiscal/pagamento_cbs');

const chamar = async (rotina, req = {}) => {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await ctrl[rotina]({ userId: 9, query: {}, params: {}, body: {}, ...req }, res);
	return res;
};
const libera = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
beforeEach(() => { jest.clearAllMocks(); libera('1063.01', '1063.02', '1063.03'); });

test.each([
	['index', '1063.01'], ['read', '1063.01'], ['estado', '1063.01'], ['buscas', '1063.01'], ['filtros', '1063.01'], ['verificar', '1063.01'],
	['buscar', '1063.02'], ['titulos', '1063.03'], ['ligar', '1063.03'], ['desligar', '1063.03'],
])('%s sem a permissão: 403 com o caminho', async (rotina, codigo) => {
	libera();
	const r = await chamar(rotina, { params: { id: '5' }, body: { base: '11222333', darf: 3 } });
	expect(r.statusCode).toBe(403);
	expect(r.corpo).toMatchObject({ permissao: codigo, message: expect.stringContaining('1063 - Pagamentos de CBS') });
	expect(pagamentos.ligacao.ligarManual).not.toHaveBeenCalled();
	expect(pagamentos.receita.solicitar).not.toHaveBeenCalled();
});

test('quem só consulta não liga', async () => {
	libera('1063.01');
	expect((await chamar('read', { params: { id: '5' } })).statusCode).toBe(200);
	expect((await chamar('ligar', { params: { id: '5' }, body: { darf: 3 } })).corpo.permissao).toBe('1063.03');
});

test('estado devolve as empresas e as bases', async () => {
	const r = await chamar('estado');
	expect(r.corpo).toEqual({ empresas: [{ filial: 1, nome: 'Exemplo' }], bases: [{ base: '11222333' }] });
});

test('buscar: raiz não liberada é 404; liberada pede as duas APIs', async () => {
	expect((await chamar('buscar', { body: { base: '99888777' } })).statusCode).toBe(404);
	const r = await chamar('buscar', { body: { base: '11222333' } });
	expect(r.statusCode).toBe(200);
	expect(pagamentos.receita.solicitar).toHaveBeenCalledWith('11222333', expect.objectContaining({ api: null }));
	expect(r.corpo.buscas).toHaveLength(1);
});

test('verificar: busca de outra empresa é 404 e o usuário não volta na resposta', async () => {
	pagamentos.receita.pertence.mockResolvedValueOnce(false);
	expect((await chamar('verificar', { params: { id: '7' } })).statusCode).toBe(404);
	const r = await chamar('verificar', { params: { id: '7' } });
	expect(r.corpo).toEqual({ situacao: 'CONCLUIDA' });
});

test('pagamento não encontrado: 404', async () => {
	pagamentos.consulta.detalhe.mockRejectedValueOnce(new pagamentos.ErroPagamento(404, 'Pagamento não encontrado.'));
	const r = await chamar('read', { params: { id: '999' } });
	expect(r.statusCode).toBe(404);
	expect(r.corpo.message).toBe('Pagamento não encontrado.');
});

test('ligar: registra a auditoria do pagamento', async () => {
	const r = await chamar('ligar', { params: { id: '5' }, body: { darf: 3 } });
	expect(r.statusCode).toBe(200);
	expect(pagamentos.ligacao.ligarManual).toHaveBeenCalledWith(expect.anything(), 5, { darf: 3, titulo: undefined });
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cbs_pagamento', registroId: 5, acao: 'A', depois: { ligacao: 'Manual' } }));
	expect(r.corpo.message).toContain('DARF nº 3');
});

test('ligar com o motivo (422) e já ligado (409): sem auditoria', async () => {
	pagamentos.ligacao.ligarManual.mockRejectedValueOnce(new pagamentos.ErroPagamento(422, 'O DARF é de outro ambiente da Receita.', { erros: ['O DARF é de outro ambiente da Receita.'] }));
	const r = await chamar('ligar', { params: { id: '5' }, body: { darf: 3 } });
	expect(r.statusCode).toBe(422);
	expect(r.corpo.erros).toEqual(['O DARF é de outro ambiente da Receita.']);
	pagamentos.ligacao.ligarManual.mockRejectedValueOnce(new pagamentos.ErroPagamento(409, 'O pagamento já está ligado.'));
	expect((await chamar('ligar', { params: { id: '5' }, body: { titulo: 12 } })).statusCode).toBe(409);
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('desligar registra a auditoria', async () => {
	expect((await chamar('desligar', { params: { id: '5' } })).statusCode).toBe(200);
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cbs_pagamento', registroId: 5 }));
});

test('filtro avançado inválido na listagem: 422', async () => {
	const { ErroFiltro } = jest.requireActual('../../utils/filtro_avancado');
	pagamentos.consulta.listar.mockRejectedValueOnce(new ErroFiltro('Campo inválido no filtro: xyz.'));
	const r = await chamar('index', { query: { avancado: '{}' } });
	expect(r.statusCode).toBe(422);
});

test('colunas pedidas: só as do catálogo com SQL vão para a consulta', async () => {
	await chamar('index', { query: { colunas: 'arrecadacao,chaves,inexistente,situacao' } });
	expect(pagamentos.consulta.listar).toHaveBeenCalledWith(expect.anything(), expect.anything(), { extras: ['chaves'] });
});

test('pagamentos da nota: Débitos (1060.01) ou Créditos (1052.01) também veem; sem nenhuma, 403', async () => {
	libera('1052.01');
	expect((await chamar('porChave', { params: { chave: '4126' } })).corpo).toEqual([{ id: 3 }]);
	libera('1060.01');
	expect((await chamar('porChave', { params: { chave: '4126' } })).statusCode).toBe(200);
	libera();
	const r = await chamar('porChave', { params: { chave: '4126' } });
	expect(r.statusCode).toBe(403);
	expect(r.corpo.permissao).toBe('1060.01');
	pagamentos.estrutura.existe.mockResolvedValueOnce(false);
	libera('1060.01');
	expect((await chamar('porChave', { params: { chave: '4126' } })).corpo).toEqual([]);
});
