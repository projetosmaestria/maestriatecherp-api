/*
 * Etiquetas da tela de Endereços (POST /enderecamento/etiquetas, decisão 14 de docs/enderecamento/decisoes.md):
 * permissão 1039.05 (403 com o caminho, nada é lido), marcados na ordem do nome e com a condição das empresas
 * liberadas, filtrados só os ativos (aviso com os inativos), limite de 500 por vez, todos inativos 422, erros da
 * geração (404 de empresa não liberada) no formato da tela e do aplicativo.
 * Sem banco: banco do endereçamento falso e a geração das etiquetas trocada por um dublê.
 * Rodar: npx jest test/estoque/enderecamento_etiquetas.test.js
 */
jest.mock('../../services/enderecamento/banco', () => {
	const estado = { regras: [] };
	return {
		estado,
		PRI: () => '`t_principal`',
		PUB: () => '`t_publico`',
		consultar: jest.fn(async (sql, repl) => {
			const r = estado.regras.find(([padrao]) => padrao.test(sql));
			if (!r) return [];
			return typeof r[1] === 'function' ? r[1](repl || {}, sql) : r[1];
		}),
		executar: jest.fn(),
		inserir: jest.fn(),
		transacao: jest.fn(async (fn) => fn({})),
		escapar: (v) => (typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`),
	};
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
}));
jest.mock('../../services/etiquetas/geracao', () => ({ gerar: jest.fn() }));
jest.mock('../../controllers/geral/etiquetas', () => ({
	_internos: {
		apelido: jest.fn(async () => 'Rafael'),
		enviarPdf: jest.fn((res, r, nome) => { res.set('Content-Type', 'application/pdf'); res.pdf = { ...r, nome }; res.send(r.buffer); }),
	},
}));

const banco = require('../../services/enderecamento/banco');
const helper = require('../../utils/helper.util');
const geracao = require('../../services/etiquetas/geracao');
const endereco = require('../../controllers/enderecamento/enderecamento');

const quando = (padrao, resposta) => banco.estado.regras.unshift([padrao, resposta]);
function resposta() {
	const res = { statusCode: 200, corpo: null, headers: {} };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	res.set = (k, v) => { res.headers[k] = v; return res; };
	return res;
}
const pedir = async (body) => {
	const res = resposta();
	await endereco.etiquetas({ userId: 3, query: {}, params: {}, body, headers: {} }, res);
	return res;
};
const pdfGerado = (x = {}) => ({ buffer: Buffer.from('%PDF-1.3'), total: 2, paginas: 2, por_documento: { 10: 1, 11: 1 }, avisos: [], geracao: 'abc', modelo: { id: 7, nome: 'Endereço do estoque 100 × 50' }, ...x });

beforeEach(() => {
	jest.clearAllMocks();
	banco.estado.regras = [];
	helper.verificarPermissao.mockImplementation(async () => true);
	geracao.gerar.mockResolvedValue(pdfGerado());
});

test('sem 1039.05: 403 com o caminho da permissão e nada é lido', async () => {
	helper.verificarPermissao.mockImplementation(async (c) => c !== '1039.05');
	const res = await pedir({ codigos: [10] });
	expect(res.statusCode).toBe(403);
	expect(res.corpo.message).toMatch(/Estoque &gt; 1039 - Endereços &gt; Marcar Relatórios e etiquetas \(1039.05\)/);
	expect(res.corpo.erro).toMatch(/Marcar Relatórios e etiquetas \(1039.05\)/);
	expect(banco.consultar).not.toHaveBeenCalled();
	expect(geracao.gerar).not.toHaveBeenCalled();
});

test('marcados: na ordem do nome, só das empresas liberadas; os de fora vão para a geração (que responde 404)', async () => {
	quando(/SELECT e\.codigo FROM `t_principal`\.enderecamento e WHERE e\.codigo IN/, [{ codigo: 11 }, { codigo: 10 }]);
	const res = await pedir({ codigos: '10,11,99,10', modelo_id: 7, copias: 2, posicao_inicial: 3 });
	const sql = banco.consultar.mock.calls[0][0];
	expect(sql).toMatch(/AND e\.id_filial IN \(1\)/);
	expect(sql).toMatch(/ORDER BY e\.nome/);
	const [, corpo, opcoes] = geracao.gerar.mock.calls[0];
	expect(corpo).toMatchObject({ modelo_id: 7, origem: 'ENDERECO', copias: 2, posicao_inicial: 3, registros: [{ id: 11 }, { id: 10 }, { id: 99 }] });
	expect(opcoes).toEqual({ usuario: 'Rafael' });
	expect(res.headers['Content-Type']).toBe('application/pdf');
	expect(res.pdf.nome).toBe('etiquetas-enderecos-abc.pdf');
});

test('erro da geração (endereço de empresa não liberada): 404 com message e erro', async () => {
	quando(/WHERE e\.codigo IN/, [{ codigo: 10 }]);
	geracao.gerar.mockRejectedValueOnce(Object.assign(new Error('Endereço não encontrado (ou de empresa não liberada para você): 99.'), { status: 404, faltam: [99] }));
	const res = await pedir({ codigos: [10, 99] });
	expect(res.statusCode).toBe(404);
	expect(res.corpo).toMatchObject({ message: expect.stringMatching(/^Endereço não encontrado/), erro: expect.stringMatching(/^Endereço não encontrado/), faltam: [99] });
});

test('mais de 500 marcados: 422 sem gerar', async () => {
	const res = await pedir({ codigos: Array.from({ length: 501 }, (_, i) => i + 1) });
	expect(res.statusCode).toBe(422);
	expect(res.corpo.message).toMatch(/no máximo 500 endereços por vez \(501 selecionados\)/);
	expect(geracao.gerar).not.toHaveBeenCalled();
});

describe('sem marcados: os filtros da listagem', () => {
	test('só os ativos, com as empresas liberadas e o filtro da tela; aviso com os inativos', async () => {
		quando(/SUM\(e\.ativo = 1\)/, [{ ativos: 2, inativos: 1 }]);
		quando(/SELECT e\.codigo FROM `t_principal`\.enderecamento e\s+LEFT JOIN/, [{ codigo: 10 }, { codigo: 11 }]);
		geracao.gerar.mockResolvedValueOnce(pdfGerado({ avisos: ['Aviso da geração'] }));
		const res = await pedir({ filtros: { id_area: 5, ativo: '', ordem: JSON.stringify([{ campo: 'setor_descricao', ordem: 'desc' }]) } });
		const [contagem, lista] = banco.consultar.mock.calls.map((c) => c[0]);
		expect(contagem).toMatch(/e\.id_area = :area/);
		expect(contagem).toMatch(/AND e\.id_filial IN \(1\)/);
		expect(lista).toMatch(/AND e\.ativo = 1 ORDER BY st\.descricao DESC/);
		expect(geracao.gerar.mock.calls[0][1].registros).toEqual([{ id: 10 }, { id: 11 }]);
		expect(res.pdf.avisos).toEqual(['1 endereço inativo dos filtros não foi impresso.', 'Aviso da geração']);
	});
	test('ordem por coluna de contagem (fora da consulta) cai no nome', async () => {
		quando(/SUM\(e\.ativo = 1\)/, [{ ativos: 1, inativos: 0 }]);
		quando(/AND e\.ativo = 1 ORDER BY/, [{ codigo: 10 }]);
		await pedir({ filtros: { ordem: JSON.stringify([{ campo: 'qtd_produtos', ordem: 'asc' }]) } });
		expect(banco.consultar.mock.calls[1][0]).toMatch(/ORDER BY e\.nome ASC, e\.codigo ASC/);
	});
	test('todos inativos: 422 explicando', async () => {
		quando(/SUM\(e\.ativo = 1\)/, [{ ativos: 0, inativos: 3 }]);
		const res = await pedir({ filtros: { ativo: 'N' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/Nenhum endereço ativo nos filtros aplicados \(3 inativos\)/);
		expect(geracao.gerar).not.toHaveBeenCalled();
	});
	test('mais de 500 ativos: 422 pedindo para filtrar mais', async () => {
		quando(/SUM\(e\.ativo = 1\)/, [{ ativos: 800, inativos: 0 }]);
		const res = await pedir({ filtros: {} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/800 endereços ativos: imprima no máximo 500 por vez/);
	});
	test('filtro avançado inválido: 422', async () => {
		const res = await pedir({ filtros: { avancado: '{"tipo":"grupo","condicoes":[{"campo":"inexistente","op":"igual","valor":1}]}' } });
		expect(res.statusCode).toBe(422);
		expect(geracao.gerar).not.toHaveBeenCalled();
	});
});

test('simulação: contagem e avisos em JSON', async () => {
	quando(/WHERE e\.codigo IN/, [{ codigo: 10 }, { codigo: 11 }]);
	geracao.gerar.mockResolvedValueOnce({ simulado: true, total: 4, paginas: 4, por_documento: { 10: 2, 11: 2 }, avisos: [], modelo: { id: 7, nome: 'Endereço do estoque 100 × 50' } });
	const res = await pedir({ codigos: [10, 11], copias: 2, simular: true });
	expect(res.corpo).toEqual({ total: 4, paginas: 4, enderecos: 2, avisos: [], modelo: { id: 7, nome: 'Endereço do estoque 100 × 50' } });
});
