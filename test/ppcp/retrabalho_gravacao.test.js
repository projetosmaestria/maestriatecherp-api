/*
 * PPCP > Retrabalhos: gravações dos controllers (despesas, situação e termo de entrega), sem banco. O 403 de cada rota
 * está em retrabalho_rotas.test.js (middleware exigir); aqui ficam o 403 que o controller confere (mudar a situação
 * pelo PUT /:id), 422 com a lista de todos os problemas, 409, empresa não liberada (404) e a auditoria.
 *
 * As regras puras dos serviços são as reais; o que lê ou grava no banco é simulado (db.query e as funções de carga).
 *
 * Rodar: npx jest test/ppcp/retrabalho_gravacao.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../services/ppcp/retrabalho', () => ({
	...jest.requireActual('../../services/ppcp/retrabalho'),
	carregar: jest.fn(), carregarVarios: jest.fn(), validar: jest.fn(), inserir: jest.fn(), atualizar: jest.fn(), gravarAnexos: jest.fn(),
	anexos: jest.fn(async () => []), bloqueioExclusao: jest.fn(async () => ''), executar: jest.fn(async () => []), consultar: jest.fn(async () => []),
}));
jest.mock('../../services/ppcp/retrabalho_despesa', () => ({
	...jest.requireActual('../../services/ppcp/retrabalho_despesa'),
	carregar: jest.fn(), carregarVarios: jest.fn(), validar: jest.fn(), inserir: jest.fn(), atualizar: jest.fn(), gravarComprovante: jest.fn(),
	excluir: jest.fn(), executar: jest.fn(async () => []), existeFornecedor: jest.fn(), existePlano: jest.fn(), existeCentro: jest.fn(),
}));
jest.mock('../../services/financeiro/teto_gastos', () => ({
	conferir: jest.fn(async () => []), doTitulo: (t) => t,
	ErroTetoGastos: class { constructor(lista) { this.mensagem = `Teto de gastos excedido (${lista.length}).`; } },
}));
jest.mock('../../controllers/financeiro/contas_pagar', () => ({
	_cadastro: { validar: jest.fn(async () => []), lerParaLog: jest.fn(async (id) => ({ codigo: id })), LOG: { tabela: 'ct_pagar', entidade: 'Conta a pagar' } },
}));
jest.mock('../../utils/leitura_comprovante', () => ({ ler: jest.fn(async () => ({ lido: true, sugestao: {} })) }));
jest.mock('../../services/integracao/xkeychat', () => ({ ...jest.requireActual('../../services/integracao/xkeychat'), ativo: jest.fn(async () => false) }));
jest.mock('../../services/integracao/xkeychat_fila', () => ({ enfileirar: jest.fn(), processarAgora: jest.fn(), NOMES_SITUACAO: {} }));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/ppcp/retrabalho');
const despesas = require('../../services/ppcp/retrabalho_despesa');
const teto = require('../../services/financeiro/teto_gastos');
const contasPagar = require('../../controllers/financeiro/contas_pagar')._cadastro;
const xkeychat = require('../../services/integracao/xkeychat');
const c = require('../../controllers/ppcp/retrabalho');
const d = require('../../controllers/ppcp/retrabalho_despesa');

// Dados fictícios
const RETRABALHO = { codigo: 12, filial: 1, situacao: 'E', pedido: 300, pedido_numero: '042.26.001-01', cliente_nome: 'Cliente Exemplo', descricao: 'Placa refeita' };
const despesa = (extra = {}) => ({
	id: 34, retrabalho: 12, filial: 1, situacao: 'P', situacao_nome: 'Aguardando aprovação', data: '2026-12-10', descricao: 'Frete da devolução', valor: 150,
	fornecedor: 10, fornecedor_nome: 'Transportes Exemplo', documento: '4321', vencimento: '2026-12-30', plano: 5, centro: 3, ...extra,
});
const TERMO = { id: 55, retrabalho: 12, filial: 1, forma: 'P', situacao: 'G', situacao_gravada: 'G', responsavel: 'Ana', celular: '', data_entrega: '2026-12-10' };
const PDF = { nome: 'comprovante.pdf', conteudo: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 teste').toString('base64')}` };

let transacao;
function respostaFalsa() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((j) => { res.corpo = j; return res; });
	res.set = jest.fn(() => res);
	res.send = jest.fn(() => res);
	return res;
}
async function pedir(fn, { params = {}, body = {}, query = {} } = {}) {
	const res = respostaFalsa();
	await fn({ userId: 7, params, body, query, headers: {}, ip: '127.0.0.1' }, res);
	return res;
}
const gravados = (padrao) => db.query.mock.calls.filter(([sql]) => padrao.test(sql));

beforeEach(() => {
	jest.clearAllMocks();
	transacao = { commit: jest.fn(async () => {}), rollback: jest.fn(async () => {}) };
	db.transaction.mockImplementation(async (fn) => (typeof fn === 'function' ? fn(transacao) : transacao));
	db.query.mockImplementation(async (sql) => {
		if (/retrabalho_termo t/.test(sql)) return [{ ...TERMO }];
		if (/INSERT INTO x_principal\.retrabalho_termo/.test(sql)) return [55, 1];
		if (/INSERT INTO x_financeiro\.ct_pagar/.test(sql)) return [900, 1];
		if (/UPDATE x_principal\.retrabalho_despesa/.test(sql)) return [null, 1];
		return [];
	});
	helper.verificarPermissao.mockImplementation(async () => true);
	servico.carregar.mockImplementation(async () => ({ ...RETRABALHO }));
	servico.consultar.mockImplementation(async () => [{ retrabalho: 12 }]);
	despesas.carregar.mockImplementation(async () => despesa());
	despesas.carregarVarios.mockImplementation(async (ids) => ids.map((id) => despesa({ id })));
	despesas.validar.mockImplementation(async (corpo) => ({ erros: [], dados: { ...corpo, origem: 'S' } }));
	despesas.inserir.mockResolvedValue(34);
	despesas.existeFornecedor.mockResolvedValue({ ativo: true });
	despesas.existePlano.mockResolvedValue({ ativo: true });
	despesas.existeCentro.mockResolvedValue({ ativo: true });
	teto.conferir.mockResolvedValue([]);
	contasPagar.validar.mockResolvedValue([]);
	xkeychat.ativo.mockResolvedValue(false);
});

/* ------------------------------------------------------------------ despesas */

describe('Despesas: lançar (POST /:id/despesas)', () => {
	test('retrabalho de empresa não liberada: 404, nada gravado, sem auditoria', async () => {
		servico.carregar.mockResolvedValue(null);
		const res = await pedir(d.criar, { params: { id: 12 }, body: { descricao: 'Frete', valor: 10 } });
		expect(res.statusCode).toBe(404);
		expect(despesas.inserir).not.toHaveBeenCalled();
		expect(transacao.rollback).toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('campos inválidos: 422 com todos os problemas (validação e comprovante), nada gravado', async () => {
		despesas.validar.mockResolvedValue({ erros: ['Informe a descrição.', 'Informe o valor.'], dados: {} });
		const res = await pedir(d.criar, { params: { id: 12 }, body: { comprovante: { nome: 'virus.exe', conteudo: 'AAAA' } } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a descrição.', 'Informe o valor.', expect.stringContaining('virus.exe')]);
		expect(despesas.inserir).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('lança com o comprovante e registra a auditoria (I) depois de gravar', async () => {
		const res = await pedir(d.criar, { params: { id: 12 }, body: { descricao: 'Frete da devolução', valor: 150, comprovante: PDF } });
		expect(res.statusCode).toBe(201);
		expect(despesas.inserir).toHaveBeenCalledWith(12, expect.objectContaining({ descricao: 'Frete da devolução' }), 7, transacao);
		expect(despesas.gravarComprovante).toHaveBeenCalledWith(12, 34, expect.objectContaining({ nome: 'comprovante.pdf', tipo: 'application/pdf' }), expect.anything(), transacao);
		expect(transacao.commit).toHaveBeenCalled();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'retrabalho_despesa', acao: 'I', registroId: 34, rotulos: despesas.ROTULOS, depois: expect.objectContaining({ valor: '150,00' }),
		}));
	});
});

describe('Despesas: alterar (PUT /despesa/:id)', () => {
	test('despesa de empresa não liberada: 404 sem gravar', async () => {
		despesas.carregar.mockResolvedValue(null);
		const res = await pedir(d.alterar, { params: { despesaId: 34 }, body: { valor: 99 } });
		expect(res.statusCode).toBe(404);
		expect(despesas.atualizar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('aprovada (já gerou o título) ou recusada: 409 dizendo o motivo, sem gravar', async () => {
		for (const [situacao, texto] of [['A', 'título 900'], ['R', 'recusada']]) {
			despesas.carregar.mockResolvedValue(despesa({ situacao, titulo: 900 }));
			const res = await pedir(d.alterar, { params: { despesaId: 34 }, body: { valor: 99 } });
			expect(res.statusCode).toBe(409);
			expect(res.corpo.message).toContain(texto);
		}
		expect(despesas.atualizar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('campos inválidos: 422 com a lista, sem gravar', async () => {
		despesas.validar.mockResolvedValue({ erros: ['Valor inválido.', 'Data inválida.'], dados: {} });
		const res = await pedir(d.alterar, { params: { despesaId: 34 }, body: { valor: 'x', data: '32/13' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Valor inválido.', 'Data inválida.']);
		expect(despesas.atualizar).not.toHaveBeenCalled();
	});

	test('altera e registra a auditoria (A) com antes e depois', async () => {
		despesas.carregar.mockResolvedValueOnce(despesa()).mockResolvedValueOnce(despesa({ valor: 99 }));
		const res = await pedir(d.alterar, { params: { despesaId: 34 }, body: { valor: 99 } });
		expect(res.statusCode).toBe(200);
		expect(despesas.atualizar).toHaveBeenCalledWith(34, expect.anything(), 7, transacao);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'retrabalho_despesa', acao: 'A', registroId: 34, antes: expect.objectContaining({ valor: '150,00' }), depois: expect.objectContaining({ valor: '99,00' }),
		}));
	});
});

describe('Despesas: excluir (DELETE /despesas e /despesa/:id)', () => {
	test('sem despesas escolhidas: 422', async () => {
		const res = await pedir(d.excluir, { query: {} });
		expect(res.statusCode).toBe(422);
		expect(despesas.excluir).not.toHaveBeenCalled();
	});

	test('uma de empresa não liberada: 404 e nenhuma é excluída', async () => {
		despesas.carregarVarios.mockResolvedValue([despesa({ id: 34 })]);
		const res = await pedir(d.excluir, { query: { ids: '34,35' } });
		expect(res.statusCode).toBe(404);
		expect(res.corpo.message).toContain('35');
		expect(despesas.excluir).not.toHaveBeenCalled();
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test('uma aprovada no lote: 409 com o motivo e nenhuma é excluída', async () => {
		despesas.carregarVarios.mockResolvedValue([despesa({ id: 34 }), despesa({ id: 35, situacao: 'A', titulo: 900 })]);
		const res = await pedir(d.excluir, { query: { ids: '34,35' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.conflitos).toEqual([expect.objectContaining({ id: 35 })]);
		expect(despesas.excluir).not.toHaveBeenCalled();
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test('exclui e registra um log E para cada uma, só depois de excluir', async () => {
		const res = await pedir(d.excluir, { query: { ids: '34,36' } });
		expect(res.statusCode).toBe(200);
		expect(despesas.excluir).toHaveBeenCalledWith([34, 36], transacao);
		const [, lote] = auditoria.registrarLote.mock.calls[0];
		expect(lote.map((l) => [l.tabela, l.acao, l.registroId])).toEqual([['retrabalho_despesa', 'E', 34], ['retrabalho_despesa', 'E', 36]]);
		expect(despesas.excluir.mock.invocationCallOrder[0]).toBeLessThan(auditoria.registrarLote.mock.invocationCallOrder[0]);
	});
});

describe('Despesas: aprovar (POST /despesas/aprovar)', () => {
	test('sem despesas: 422 sem abrir transação', async () => {
		const res = await pedir(d.aprovar, { body: { ids: [] } });
		expect(res.statusCode).toBe(422);
		expect(db.transaction).not.toHaveBeenCalled();
	});

	test('de empresa não liberada: 404 e nenhum título gerado', async () => {
		despesas.carregarVarios.mockResolvedValue([]);
		const res = await pedir(d.aprovar, { body: { ids: [34] } });
		expect(res.statusCode).toBe(404);
		expect(gravados(/INSERT INTO x_financeiro\.ct_pagar/)).toHaveLength(0);
	});

	test('faltando dados: 422 com tudo o que falta (todas as despesas) e nenhum título gerado', async () => {
		despesas.carregarVarios.mockResolvedValue([
			despesa({ id: 34, fornecedor: 0, vencimento: '', plano: 0, centro: 0 }),
			despesa({ id: 35, situacao: 'A', titulo: 900 }),
		]);
		despesas.existePlano.mockResolvedValue(null);
		const res = await pedir(d.aprovar, { body: { ids: [34, 35], plano: 99, vencimento: '31/02/2026' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([
			'Plano financeiro 99 não encontrado.', 'Vencimento inválido.',
			expect.stringMatching(/Despesa 34 .*informe o fornecedor/), expect.stringMatching(/Despesa 34 .*informe o vencimento/),
			expect.stringMatching(/Despesa 34 .*informe o centro de custo/), expect.stringMatching(/Despesa 35 .*aprovada/),
		]));
		expect(gravados(/INSERT INTO x_financeiro\.ct_pagar/)).toHaveLength(0);
		expect(transacao.rollback).toHaveBeenCalled();
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test('regra do Contas a pagar recusa: 422 com o motivo da despesa', async () => {
		contasPagar.validar.mockResolvedValue(['Fornecedor não liberado ao colaborador.']);
		const res = await pedir(d.aprovar, { body: { ids: [34] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Despesa 34: Fornecedor não liberado ao colaborador.']);
		expect(gravados(/INSERT INTO x_financeiro\.ct_pagar/)).toHaveLength(0);
	});

	test('acima do teto de gastos: 403 e nenhum título gerado', async () => {
		teto.conferir.mockResolvedValue([{ centro: 3, excesso: 50 }]);
		const res = await pedir(d.aprovar, { body: { ids: [34] } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.teto_gastos).toBe(true);
		expect(gravados(/INSERT INTO x_financeiro\.ct_pagar/)).toHaveLength(0);
	});

	test('outro usuário mudou a despesa no meio: 409 e nada fica gravado', async () => {
		db.query.mockImplementation(async (sql) => (/ct_pagar/.test(sql) ? [900, 1] : [null, 0]));
		const res = await pedir(d.aprovar, { body: { ids: [34] } });
		expect(res.statusCode).toBe(409);
		expect(transacao.rollback).toHaveBeenCalled();
		expect(transacao.commit).not.toHaveBeenCalled();
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test('aprova: gera o título em aberto e registra a auditoria da despesa (A) e do título (I)', async () => {
		despesas.carregarVarios
			.mockResolvedValueOnce([despesa()])
			.mockResolvedValueOnce([despesa({ situacao: 'A', situacao_nome: 'Aprovada', titulo: 900 })]);
		const res = await pedir(d.aprovar, { body: { ids: [34] } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.titulos).toEqual([{ despesa: 34, titulo: 900 }]);
		const [[sql]] = gravados(/INSERT INTO x_financeiro\.ct_pagar/);
		expect(sql).not.toMatch(/VALOR_PAGO|DATA_PGTO|COD_CAIXA/);
		expect(transacao.commit).toHaveBeenCalled();
		const [, lote] = auditoria.registrarLote.mock.calls[0];
		expect(lote).toEqual([expect.objectContaining({ tabela: 'retrabalho_despesa', acao: 'A', registroId: 34 })]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ct_pagar', acao: 'I', registroId: 900 }));
	});
});

describe('Despesas: recusar (POST /despesas/recusar)', () => {
	test('sem despesas e sem motivo: 422 com os dois problemas', async () => {
		const res = await pedir(d.recusar, { body: { ids: [], motivo: '  ' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Escolha as despesas a recusar.', 'Informe o motivo da recusa.']);
		expect(db.transaction).not.toHaveBeenCalled();
	});

	test('de empresa não liberada: 404 sem gravar', async () => {
		despesas.carregarVarios.mockResolvedValue([]);
		const res = await pedir(d.recusar, { body: { ids: [34], motivo: 'Ilegível' } });
		expect(res.statusCode).toBe(404);
		expect(despesas.executar).not.toHaveBeenCalled();
	});

	test('já aprovada: 409 e nenhuma é recusada', async () => {
		despesas.carregarVarios.mockResolvedValue([despesa({ id: 34 }), despesa({ id: 35, situacao: 'A', situacao_nome: 'Aprovada' })]);
		const res = await pedir(d.recusar, { body: { ids: [34, 35], motivo: 'Ilegível' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('35 (aprovada)');
		expect(despesas.executar).not.toHaveBeenCalled();
		expect(auditoria.registrarLote).not.toHaveBeenCalled();
	});

	test('recusa com o motivo e registra a auditoria (A) de cada uma', async () => {
		despesas.carregarVarios
			.mockResolvedValueOnce([despesa()])
			.mockResolvedValueOnce([despesa({ situacao: 'R', situacao_nome: 'Recusada', motivo_recusa: 'Ilegível' })]);
		const res = await pedir(d.recusar, { body: { ids: [34], motivo: ' Comprovante   ilegível ' } });
		expect(res.statusCode).toBe(200);
		expect(despesas.executar).toHaveBeenCalledWith(expect.stringContaining("SITUACAO = 'R'"), expect.objectContaining({ motivo: 'Comprovante ilegível', ids: [34] }), transacao);
		const [, lote] = auditoria.registrarLote.mock.calls[0];
		expect(lote).toEqual([expect.objectContaining({ tabela: 'retrabalho_despesa', acao: 'A', registroId: 34, depois: expect.objectContaining({ motivo_recusa: 'Ilegível' }) })]);
	});
});

describe('Despesas: ler o comprovante (POST /despesas/ler_comprovante)', () => {
	test('sem arquivo ou de tipo não aceito: 422 (não grava nada, por isso não há auditoria nem 409)', async () => {
		let res = await pedir(d.lerComprovante, { body: {} });
		expect(res.statusCode).toBe(422);
		res = await pedir(d.lerComprovante, { body: { arquivo: { nome: 'planilha.exe', conteudo: 'AAAA' } } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toContain('planilha.exe');
		expect(db.query).not.toHaveBeenCalled();
	});
});

/* ------------------------------------------------------------------ situação */

describe('Situação (PUT /:id/situacao e PUT /:id)', () => {
	test('retrabalho de empresa não liberada: 404 sem gravar', async () => {
		servico.carregar.mockResolvedValue(null);
		const res = await pedir(c.situacao, { params: { id: 12 }, body: { situacao: 'R' } });
		expect(res.statusCode).toBe(404);
		expect(servico.executar).not.toHaveBeenCalled();
	});

	test('situação inválida: 422 sem gravar', async () => {
		const res = await pedir(c.situacao, { params: { id: 12 }, body: { situacao: 'X' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(1);
		expect(servico.executar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('a mesma situação: responde sem gravar nem registrar log', async () => {
		const res = await pedir(c.situacao, { params: { id: 12 }, body: { situacao: 'e' } });
		expect(res.statusCode).toBe(200);
		expect(servico.executar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('muda a situação e registra a auditoria (A) com antes e depois', async () => {
		servico.carregar.mockResolvedValueOnce({ ...RETRABALHO }).mockResolvedValueOnce({ ...RETRABALHO, situacao: 'R' });
		const res = await pedir(c.situacao, { params: { id: 12 }, body: { situacao: 'r' } });
		expect(res.statusCode).toBe(200);
		expect(servico.executar).toHaveBeenCalledWith(expect.stringContaining('SET SITUACAO = :situacao'), expect.objectContaining({ situacao: 'R', codigo: 12 }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'retrabalho', acao: 'A', registroId: 12, rotulos: servico.ROTULOS,
			antes: expect.objectContaining({ situacao: expect.anything() }), depois: expect.objectContaining({ situacao: expect.anything() }),
		}));
	});

	test('PUT /:id mudando a situação sem 1048.08 (Alterar situação): 403 com o código, sem gravar', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '1048.08');
		const res = await pedir(c.alterar, { params: { id: 12 }, body: { situacao: 'R', descricao: 'Outra' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '1048.08' });
		expect(res.corpo.message).toContain('(1048.08)');
		expect(servico.atualizar).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('PUT /:id sem 1048.08 mas com a mesma situação gravada: altera normalmente', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '1048.08');
		servico.validar.mockResolvedValue({ erros: [], dados: { descricao: 'Outra' } });
		const res = await pedir(c.alterar, { params: { id: 12 }, body: { situacao: 'E', descricao: 'Outra' } });
		expect(res.statusCode).toBe(200);
		expect(servico.atualizar).toHaveBeenCalled();
	});

	test('POST / sem 1048.08: o retrabalho nasce Aberto, qualquer que seja a situação enviada', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '1048.08');
		servico.validar.mockResolvedValue({ erros: ['Informe o pedido.'], dados: {} });
		await pedir(c.criar, { body: { situacao: 'R' } });
		expect(servico.validar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ situacao: 'A' }));
	});
});

/* ------------------------------------------------------------------ termo de entrega */

describe('Termo de entrega', () => {
	test('retrabalho (ou termo) de empresa não liberada: 404 em gerar, reenviar, anexar e confirmar, sem gravar', async () => {
		servico.carregar.mockResolvedValue(null);
		for (const [fn, params] of [[c.criarTermo, { id: 12 }], [c.reenviarTermo, { termoId: 55 }], [c.termoAssinado, { termoId: 55 }], [c.confirmarTermo, { termoId: 55 }]]) {
			const res = await pedir(fn, { params, body: { observacao: 'ok', arquivo: PDF, forma: 'P', responsavel: 'Ana', data_entrega: '2026-12-10' } });
			expect(res.statusCode).toBe(404);
		}
		expect(gravados(/INSERT|UPDATE/)).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('termo de outro retrabalho: 404', async () => {
		db.query.mockImplementation(async (sql) => (/retrabalho_termo t/.test(sql) ? [{ ...TERMO, retrabalho: 99 }] : []));
		const res = await pedir(c.confirmarTermo, { params: { termoId: 55 }, body: { observacao: 'ok' } });
		expect(res.statusCode).toBe(404);
	});

	test('gerar com campos inválidos: 422 com todos os problemas, sem gravar', async () => {
		const res = await pedir(c.criarTermo, { params: { id: 12 }, body: { forma: 'X', data_entrega: '2999-01-01', hora_entrega: '25:00' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([
			expect.stringContaining('MaestriaTech Chat não está ativo'), 'A data da entrega não pode ser futura.', 'Hora da entrega inválida (use hh:mm).',
			'Informe o nome do responsável na obra.', 'Informe um celular válido com DDD para enviar pelo WhatsApp.',
		]));
		expect(gravados(/INSERT/)).toHaveLength(0);
	});

	test('gerar com o retrabalho ainda aberto: 422 (só Enviado ou Resolvido)', async () => {
		servico.carregar.mockResolvedValue({ ...RETRABALHO, situacao: 'A' });
		const res = await pedir(c.criarTermo, { params: { id: 12 }, body: { forma: 'P', responsavel: 'Ana', data_entrega: '2026-12-10' } });
		expect(res.statusCode).toBe(422);
		expect(gravados(/INSERT/)).toHaveLength(0);
	});

	test('gerar em PDF: grava o termo e registra no histórico do retrabalho (auditoria A)', async () => {
		const res = await pedir(c.criarTermo, { params: { id: 12 }, body: { forma: 'P', responsavel: 'Ana', data_entrega: '2026-12-10', hora_entrega: '09:30' } });
		expect(res.statusCode).toBe(201);
		expect(gravados(/INSERT INTO x_principal\.retrabalho_termo/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'retrabalho', acao: 'A', registroId: 12, depois: { termo_entrega: expect.stringContaining('nº 55') },
		}));
	});

	test('reenviar sem o MaestriaTech Chat ativo: 409; termo já confirmado: 422; nada gravado', async () => {
		let res = await pedir(c.reenviarTermo, { params: { termoId: 55 }, body: {} });
		expect(res.statusCode).toBe(409);
		db.query.mockImplementation(async (sql) => (/retrabalho_termo t/.test(sql) ? [{ ...TERMO, situacao: 'C' }] : []));
		res = await pedir(c.reenviarTermo, { params: { termoId: 55 }, body: {} });
		expect(res.statusCode).toBe(422);
		expect(gravados(/UPDATE/)).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('confirmar sem contar como foi confirmado: 422; termo já confirmado: 422; nada gravado', async () => {
		let res = await pedir(c.confirmarTermo, { params: { termoId: 55 }, body: { observacao: '  ' } });
		expect(res.statusCode).toBe(422);
		db.query.mockImplementation(async (sql) => (/retrabalho_termo t/.test(sql) ? [{ ...TERMO, situacao: 'C' }] : []));
		res = await pedir(c.confirmarTermo, { params: { termoId: 55 }, body: { observacao: 'Respondeu no WhatsApp' } });
		expect(res.statusCode).toBe(422);
		expect(gravados(/UPDATE/)).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('anexar o termo assinado sem arquivo ou de tipo não aceito: 422 sem gravar', async () => {
		let res = await pedir(c.termoAssinado, { params: { termoId: 55 }, body: {} });
		expect(res.statusCode).toBe(422);
		res = await pedir(c.termoAssinado, { params: { termoId: 55 }, body: { arquivo: { nome: 'termo.exe', conteudo: 'AAAA' } } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toContain('termo.exe');
		expect(gravados(/INSERT|UPDATE/)).toHaveLength(0);
	});

	test('anexar com o limite de arquivos do retrabalho atingido: 422 e nada fica gravado', async () => {
		db.query.mockImplementation(async (sql) => {
			if (/retrabalho_termo t/.test(sql)) return [{ ...TERMO }];
			if (/COUNT\(\*\)/.test(sql)) return [{ n: servico.LIMITE_ANEXOS }];
			return [];
		});
		const res = await pedir(c.termoAssinado, { params: { termoId: 55 }, body: { arquivo: PDF } });
		expect(res.statusCode).toBe(422);
		expect(gravados(/INSERT|UPDATE/)).toHaveLength(0);
	});

	test('confirmar manualmente: grava, registra o histórico do termo e a resolução do retrabalho (auditoria A)', async () => {
		servico.carregar.mockResolvedValueOnce({ ...RETRABALHO }).mockResolvedValueOnce({ ...RETRABALHO, situacao: 'R' });
		const res = await pedir(c.confirmarTermo, { params: { termoId: 55 }, body: { observacao: 'Respondeu no WhatsApp em 15/12' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.resolvido).toBe(true);
		expect(gravados(/UPDATE x_principal\.retrabalho_termo SET CONFIRMADO_POR/)).toHaveLength(1);
		expect(gravados(/UPDATE x_principal\.retrabalho SET SITUACAO = 'R'/)).toHaveLength(1);
		const logs = auditoria.registrar.mock.calls.map(([, l]) => l);
		expect(logs).toEqual([
			expect.objectContaining({ tabela: 'retrabalho', acao: 'A', registroId: 12, descricao: expect.stringContaining('confirmado manualmente') }),
			expect.objectContaining({ tabela: 'retrabalho', acao: 'A', registroId: 12, descricao: expect.stringContaining('resolvido') }),
		]);
	});
});
