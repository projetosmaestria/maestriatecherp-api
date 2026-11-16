/*
 * ProJuris — controllers (sem banco e sem rede):
 *   controllers/geral/pendencias_integracao.js   reprocessar (433.108), excluir (433.112, tudo ou nada), filial não liberada
 *   controllers/financeiro/contas_receber_projuris.js   vínculo do título (102.38): 403, 422, 409, auditoria
 *   controllers/parametro/integracao_projuris.js  salvar (1014.03): 403, 422, segredos nunca voltam, auditoria;
 *                                                 diferenças: confirmar (433.107) com auditoria
 * Rodar: npx jest test/financeiro/projuris_controllers.test.js
 */
const regras = [];
const executadas = [];
const responder = (sql, repl) => {
	executadas.push({ sql, repl });
	const r = regras.find(([p]) => p.test(sql));
	if (!r) return [];
	return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
};
jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (fn) => (typeof fn === 'function' ? fn('TX') : { commit: jest.fn(), rollback: jest.fn() })),
	query: jest.fn(async (sql, o = {}) => responder(sql, o.replacements || {})),
}));
jest.mock('../../databases/sq_financeiro', () => ({
	transaction: jest.fn(async (fn) => fn('TX')),
	query: jest.fn(async (sql, o = {}) => responder(sql, o.replacements || {})),
}));
jest.mock('../../models/parametro/empresa', () => ({ findOne: jest.fn(async ({ where }) => (where.codigo <= 2 ? { codigo: where.codigo } : null)) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, banco: (n) => `teste_${n}`, prefixo: () => 'teste',
	porEmpresa: (f) => { const o = f(); return () => o; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1),
	condicao: jest.fn(async (req, col) => ` AND ${col} IN (1)`), where: jest.fn(async () => ({})),
}));
jest.mock('../../controllers/financeiro/contas_receber', () => ({
	tituloDaRota: jest.fn(), baixado: (t) => Number(t.valor_pago) > 0,
}));
jest.mock('../../services/financeiro/projuris/fila', () => ({
	processar: jest.fn(async () => ({ processadas: 1, enviadas: 1, erros: 0, itens: [] })), marcar: jest.fn(async () => []),
	empresasLigadas: jest.fn(async () => new Set([1])), limparCache: jest.fn(),
}));
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => true) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const fila = require('../../services/financeiro/projuris/fila');
const receber = require('../../controllers/financeiro/contas_receber');
const pendencias = require('../../controllers/geral/pendencias_integracao');
const vinculo = require('../../controllers/financeiro/contas_receber_projuris');
const integracao = require('../../controllers/parametro/integracao_projuris');

function pedir(fn, req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
		Promise.resolve(fn({ userId: 7, headers: {}, params: {}, query: {}, body: {}, ...req }, res));
	});
}
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
const gravou = (re) => executadas.some((e) => re.test(e.sql) && /^\s*(INSERT|UPDATE|DELETE)/i.test(e.sql));

beforeEach(() => {
	jest.clearAllMocks();
	regras.length = 0;
	executadas.length = 0;
	helper.verificarPermissao.mockImplementation(async () => true);
	delete process.env.PROJURIS_URL_API;
	delete process.env.PROJURIS_LIBERADO;
});

describe('Pendências de integração', () => {
	const linhas = [{ id: 1, api: 'PROJURIS', objeto: 'CONTA_RECEBER', id_objeto: 10, empresa: 1, resultado: 'erro' }, { id: 2, api: 'MERCOS', objeto: 'PRODUTO', id_objeto: 5, empresa: 1, resultado: null }];

	test('reprocessar sem a 433.108: 403 com o caminho e nada enviado', async () => {
		negar('433.108');
		const r = await pedir(pendencias.reprocessar, { body: { ids: [1] } });
		expect(r.status).toBe(403);
		expect(r.corpo.message).toMatch(/Dados ProJuris \(433\.108\)/);
		expect(fila.processar).not.toHaveBeenCalled();
	});

	test('reprocessar de outra integração: 422 (pela web só ProJuris)', async () => {
		regras.push([/FROM teste_principal\.pendencias_integracao p WHERE p\.ID IN/, linhas]);
		const r = await pedir(pendencias.reprocessar, { body: { ids: [1, 2] } });
		expect(r.status).toBe(422);
		expect(fila.processar).not.toHaveBeenCalled();
	});

	test('reprocessar do ProJuris: envia pela fila (manual) com o usuário', async () => {
		regras.push([/FROM teste_principal\.pendencias_integracao p WHERE p\.ID IN/, [linhas[0]]]);
		const r = await pedir(pendencias.reprocessar, { body: { ids: [1] } });
		expect(r.status).toBe(200);
		expect(fila.processar).toHaveBeenCalledWith(expect.objectContaining({ ids: [1], manual: true }));
	});

	test('excluir sem a 433.112: 403 e nada excluído', async () => {
		negar('433.112');
		const r = await pedir(pendencias.excluir, { body: { ids: [1] } });
		expect(r.status).toBe(403);
		expect(r.corpo.message).toMatch(/433\.112/);
		expect(gravou(/DELETE FROM teste_principal\.pendencias_integracao/)).toBe(false);
	});

	test('excluir com uma de outra integração: 409 e nenhuma é excluída (tudo ou nada)', async () => {
		regras.push([/FROM teste_principal\.pendencias_integracao p WHERE p\.ID IN/, linhas]);
		const r = await pedir(pendencias.excluir, { body: { ids: [1, 2] } });
		expect(r.status).toBe(409);
		expect(r.corpo.ids).toEqual([2]);
		expect(gravou(/DELETE FROM/)).toBe(false);
	});

	test('excluir pendência de empresa não liberada: 404 (a consulta filtra as empresas liberadas)', async () => {
		regras.push([/FROM teste_principal\.pendencias_integracao p WHERE p\.ID IN/, []]);
		const r = await pedir(pendencias.excluir, { body: { ids: [9] } });
		expect(r.status).toBe(404);
		expect(executadas.find((e) => /WHERE p\.ID IN/.test(e.sql)).sql).toMatch(/p\.EMPRESA_ID IN \(1\)/);
	});

	test('excluir do ProJuris: apaga e registra a auditoria (E)', async () => {
		regras.push([/FROM teste_principal\.pendencias_integracao p WHERE p\.ID IN/, [linhas[0]]]);
		const r = await pedir(pendencias.excluir, { body: { ids: [1] } });
		expect(r.status).toBe(200);
		expect(gravou(/DELETE FROM teste_principal\.pendencias_integracao WHERE ID IN/)).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'pendencias_integracao', acao: 'E', registroId: 1 }));
	});
});

describe('Vínculo ProJuris do título (102.38)', () => {
	const titulo = { codigo: 10, filial: 1, valor_pago: 0 };
	beforeEach(() => { receber.tituloDaRota.mockResolvedValue(titulo); });

	test('sem a 102.38: 403 e nada gravado', async () => {
		negar('102.38');
		const r = await pedir(vinculo.salvar, { params: { id: 10 }, body: { projuris_id: 1, parcela_projuris_id: 2 } });
		expect(r.status).toBe(403);
		expect(r.corpo.message).toMatch(/Alterar Projuris \(102\.38\)/);
		expect(gravou(/ct_receb_projuris/)).toBe(false);
	});

	test('campos inválidos: 422 com todos os problemas', async () => {
		const r = await pedir(vinculo.salvar, { params: { id: 10 }, body: { projuris_id: 'abc', parcela_projuris_id: '' } });
		expect(r.status).toBe(422);
		expect(r.corpo.campos).toHaveLength(2);
	});

	test('parcela já ligada a outro título: 409 dizendo qual', async () => {
		regras.push([/AND CONTA_RECEBER_ID <> :codigo/, [{ titulo: 55 }]]);
		const r = await pedir(vinculo.salvar, { params: { id: 10 }, body: { projuris_id: 900001, parcela_projuris_id: 700001 } });
		expect(r.status).toBe(409);
		expect(r.corpo.message).toMatch(/título 55/);
		expect(gravou(/INSERT INTO teste_financeiro\.ct_receb_projuris/)).toBe(false);
	});

	test('título de empresa não liberada: 404 (tituloDaRota)', async () => {
		receber.tituloDaRota.mockImplementation(async (req, res) => { res.status(404).json({ message: 'Título a receber não encontrado.' }); return null; });
		const r = await pedir(vinculo.salvar, { params: { id: 99 }, body: { projuris_id: 1, parcela_projuris_id: 2 } });
		expect(r.status).toBe(404);
	});

	test('liga o título, registra a auditoria e, se já recebido, põe a baixa na fila', async () => {
		receber.tituloDaRota.mockResolvedValue({ ...titulo, valor_pago: 100 });
		regras.push([/FROM teste_financeiro\.ct_receb_projuris WHERE CONTA_RECEBER_ID = :codigo/, () => (gravou(/INSERT INTO teste_financeiro\.ct_receb_projuris/) ? [{ id: 1, projuris_id: 900001, parcela_projuris_id: 700001, data_baixa: null }] : [])]);
		const r = await pedir(vinculo.salvar, { params: { id: 10 }, body: { projuris_id: 900001, parcela_projuris_id: 700001 } });
		expect(r.status).toBe(200);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ct_receb_projuris', acao: 'I', registroId: 10 }));
		expect(fila.marcar).toHaveBeenCalledWith('TX', { codigos: [10], evento: 'baixa' });
	});
});

describe('Parâmetros da integração', () => {
	const linha = { ID: 3, EMPRESA_ID: 1, INTEGRACAO_ATIVA: 'S', INTEGRACAO_AUTOMATICA: 'N', CLIENT_ID: 'id-ficticio', CLIENT_SECRET: 'segredo-ficticio', USERNAME: 'usuario@ficticio', PASSWORD: 'senha-ficticia' };

	test('consultar: segredos nunca voltam (só se estão configurados)', async () => {
		regras.push([/FROM teste_principal\.integracao_projuris WHERE EMPRESA_ID/, [linha]]);
		const r = await pedir(integracao.obter, { params: { id: 1 } });
		expect(r.status).toBe(200);
		const texto = JSON.stringify(r.corpo);
		for (const s of ['id-ficticio', 'segredo-ficticio', 'usuario@ficticio', 'senha-ficticia']) expect(texto).not.toContain(s);
		expect(r.corpo).toMatchObject({ ativo: 'S', possui_client_id: true, possui_client_secret: true, possui_usuario: true, possui_senha: true });
		expect(r.corpo.ambiente).toMatchObject({ producao: true, chamadas_liberadas: false });
	});

	test('salvar sem a 1014.03 nem a 315.03: 403', async () => {
		negar('1014.03', '315.03');
		const r = await pedir(integracao.salvar, { params: { id: 1 }, body: { ativo: 'S' } });
		expect(r.status).toBe(403);
		expect(gravou(/integracao_projuris/)).toBe(false);
	});

	test('ligar sem acesso completo: 422 listando o que falta', async () => {
		const r = await pedir(integracao.salvar, { params: { id: 1 }, body: { ativo: 'S', client_id: 'x' } });
		expect(r.status).toBe(422);
		expect(r.corpo.message).toMatch(/Client secret, Usuário, Senha/);
	});

	test('empresa não liberada: 404', async () => {
		const r = await pedir(integracao.salvar, { params: { id: 2 }, body: { ativo: 'N' } });
		expect(r.status).toBe(404);
	});

	test('trocar a senha: grava, apaga o token e a auditoria mostra só "alterado"', async () => {
		regras.push([/FROM teste_principal\.integracao_projuris WHERE EMPRESA_ID/, [linha]]);
		const r = await pedir(integracao.salvar, { params: { id: 1 }, body: { senha: 'nova-senha-ficticia' } });
		expect(r.status).toBe(200);
		const up = executadas.find((e) => /UPDATE teste_principal\.integracao_projuris SET/.test(e.sql));
		expect(up.sql).toMatch(/PASSWORD = :senha.*ACCESS_TOKEN = NULL/s);
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log).toMatchObject({ tabela: 'integracao_projuris', acao: 'A' });
		expect(JSON.stringify(log)).not.toContain('nova-senha-ficticia');
		expect(log.depois.senha).toBe('alterado');
	});

	test('confirmar diferenças sem a 433.107: 403; com ela, marca e audita (nada é excluído)', async () => {
		negar('433.107');
		expect((await pedir(integracao.confirmarDiferencas, { body: { ids: [4] } })).status).toBe(403);
		helper.verificarPermissao.mockImplementation(async () => true);
		regras.push([/FROM teste_financeiro\.projuris_diferenca d WHERE d\.ID IN/, [{ id: 4, titulo: 10, tipo: 'VALOR', situacao: 'P', observacao: '' }]]);
		const r = await pedir(integracao.confirmarDiferencas, { body: { ids: [4], observacao: 'Conferido com o jurídico' } });
		expect(r.status).toBe(200);
		expect(gravou(/UPDATE teste_financeiro\.projuris_diferenca SET SITUACAO = 'C'/)).toBe(true);
		expect(gravou(/DELETE/)).toBe(false);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'projuris_diferenca', acao: 'A', registroId: 4 }));
	});

	test('sincronizar sem a 433.106 (clientes): 403', async () => {
		negar('433.106');
		const r = await pedir(integracao.sincronizar, { params: { id: 1 }, body: { tipos: ['CLIENTES'] } });
		expect(r.status).toBe(403);
		expect(r.corpo.message).toMatch(/433\.106/);
	});

	test('sincronizar com as chamadas desligadas no servidor (produção sem PROJURIS_LIBERADO): 409, nada chamado', async () => {
		regras.push([/FROM teste_principal\.integracao_projuris WHERE EMPRESA_ID/, [linha]]);
		const r = await pedir(integracao.sincronizar, { params: { id: 1 }, body: { tipos: ['TITULOS'] } });
		expect(r.status).toBe(409);
		expect(r.corpo.message).toMatch(/desligadas neste servidor/);
	});
});
