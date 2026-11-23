/*
 * Vendas > Ocorrências de entrega (controllers/vendas/ocorrencia_entrega.js + services/vendas/ocoren/importacao.js),
 * sem banco: o acesso ao banco (services/vendas/ocoren/banco.js) é trocado pelo banco falso de test/financeiro.
 * Cobre: 403 de cada função da 486 (nada gravado), 422 (arquivo vazio/sem ocorrência, código e vínculo inválidos),
 * 409 (arquivo já importado, ocorrência já vinculada), 404 de empresa não liberada, auditoria e as regras de efeito
 * (entregue só se vazia, coleta, 91 entrega, problema só informa, repetida, empresa não liberada, integrações e avisos)
 * e a rota antiga POST /expedicao/nf/:id, que passou a usar a mesma rotina (decisão 16).
 * Rodar: npx jest test/vendas/ocorrencia_entrega.test.js
 */

const mockFalso = require('../financeiro/banco_falso').criar();

jest.mock('../../services/vendas/ocoren/banco', () => {
	class ErroOcoren extends Error {
		constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
	}
	return {
		PRI: () => 'teste_principal', PUB: () => 'teste_publico',
		consultar: (...a) => mockFalso.consultar(...a),
		executar: (...a) => mockFalso.executar(...a),
		inserir: (...a) => mockFalso.inserir(...a),
		emTransacao: jest.fn(async (rotina) => rotina({ id: 'transacao' })),
		agora: () => '2026-11-22 10:00:00',
		ErroOcoren,
	};
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
// Rota antiga POST /expedicao/nf/:id: o controller de expedição só delega (o serviço de expedição abre os modelos do banco)
jest.mock('../../services/vendas/expedicao', () => ({ list: jest.fn(), details: jest.fn() }));
// Usuário com a empresa 1 liberada (a 2 não)
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
	where: jest.fn(async () => ({})),
}));

const fs = require('fs');
const path = require('path');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const controller = require('../../controllers/vendas/ocorrencia_entrega');
const expedicao = require('../../controllers/vendas/expedicao');
const { montar31 } = require('../../services/vendas/ocoren/gerador31');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'ocoren_31_ficticio.txt'));
const corpo = (buf = FIXTURE, nome = 'ocoren_ficticio.txt') => ({ nome, conteudo: Buffer.from(buf).toString('base64') });

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));

// Notas fictícias da empresa 1: 1001 (pedido 501, vendedor 7), 1002, 1003, 1004; nenhuma 1005
const NOTAS = {
	1001: [{ nota: 9001, filial: 1, numero: 1001, serie: '1', pedido: 501, transportadora: 50, vendedor: 7 }],
	1002: [{ nota: 9002, filial: 1, numero: 1002, serie: '1', pedido: 502, transportadora: 50, vendedor: 8 }],
	1003: [{ nota: 9003, filial: 1, numero: 1003, serie: '1', pedido: 0, transportadora: 0, vendedor: 0 }],
	1004: [{ nota: 9004, filial: 1, numero: 1004, serie: '1', pedido: 504, transportadora: 77, vendedor: 7 }],
};

function bancoPadrao() {
	mockFalso.limpar();
	mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega_codigo/, []);
	mockFalso.quando(/FROM teste_principal\.empresas ORDER BY FILIAL/, [
		{ filial: 1, cnpj: '11.222.333/0001-81', nome: 'DEMO' }, { filial: 2, cnpj: '98.765.432/0001-98', nome: 'FILIAL 2' }]);
	mockFalso.quando(/FROM teste_publico\.cad_forn\s+WHERE REPLACE/, [{ codigo: 50, cnpj: '12.345.678/0001-95' }]);
	mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE CNPJ_EMISSOR/, []);
	mockFalso.quando(/FROM teste_principal\.arquivo_ocoren WHERE HASH/, []);
	mockFalso.quando(/JOIN teste_principal\.series s ON/, (repl) => NOTAS[repl.numero] || []);
	mockFalso.quando(/historico_codigo_rastreamento h\s+JOIN/, []);
	mockFalso.quando(/FROM teste_principal\.codigo_rastreamento WHERE COD_NF/, []);
	mockFalso.quando(/FROM teste_principal\.cad_orca WHERE CODIGO = :p/, [{ previsao: '2026-11-25 18:00:00' }]);
	mockFalso.quando(/ATUALIZAR_PEDIDO_OCORREN/, []);
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	bancoPadrao();
});

const rastreiosInseridos = () => mockFalso.gravados(/INSERT INTO teste_principal\.codigo_rastreamento/);
const historicos = () => mockFalso.gravados(/INSERT INTO teste_principal\.historico_codigo_rastreamento/);

describe('permissões (403 com o caminho, nada gravado)', () => {
	test.each([
		['previa', '486.01', () => ({ body: corpo() })],
		['importar', '486.01', () => ({ body: corpo() })],
		['index', '486.02', () => ({})],
		['show', '486.02', () => ({ params: { id: 1 } })],
		['arquivos', '486.02', () => ({})],
		['vincular', '486.03', () => ({ params: { id: 1 }, body: { nota: 9001 } })],
		['reprocessar', '486.03', () => ({ body: { ids: [1] } })],
		['relatorio', '486.04', () => ({})],
		['gravarCodigo', '486.05', () => ({ params: { codigo: '21' }, body: { efeito: 'PROBLEMA' } })],
	])('%s sem a %s', async (metodo, codigo, req) => {
		negar(codigo);
		const res = await pedir(controller[metodo], req());
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('486 - Arquivo OCORREN');
		expect(res.corpo.message).toContain(`(${codigo})`);
		expect(mockFalso.estado.gravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('gravar código exige Configurar ocorrências (486.05) mesmo com Acessar (486.01)', async () => {
		negar('486.05');
		const res = await pedir(controller.gravarCodigo, { params: { codigo: '21' }, body: { efeito: 'PROBLEMA' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Configurar ocorrências (486.05)');
		expect(mockFalso.estado.gravacoes).toHaveLength(0);
	});

	test('consultar os códigos vale com Configurar ocorrências (486.05) sem .01 e .02', async () => {
		negar('486.01', '486.02');
		const res = await pedir(controller.codigos);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.data.length).toBeGreaterThan(100);
	});

	test('exportação (limit=-1) exige também Relatórios (486.04)', async () => {
		negar('486.04');
		const res = await pedir(controller.index, { query: { limit: '-1' } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('(486.04)');
	});
});

describe('importação', () => {
	test('aplica as ocorrências casadas: coleta (00), entrega (01), entrega programada (91); problema e informa só no histórico', async () => {
		const res = await pedir(controller.importar, { body: corpo() });
		expect(res.statusCode).toBe(201);
		expect(res.corpo.resumo).toEqual(expect.objectContaining({ ocorrencias: 5, aplicar: 5, pendentes: 0, repetidas: 0, erros: 1 }));
		// Uma linha de histórico por ocorrência, com o texto do desktop
		expect(historicos().map((g) => g.repl.tipo)).toEqual([
			'00 - Processo de Transporte já Iniciado', '01 - Entrega Realizada Normalmente', '21 - Estabelecimento Fechado',
			'80 - Extravio Total', '91 - Entrega Programada']);
		const primeiroRastreio = rastreiosInseridos()[0].repl;
		expect(primeiroRastreio).toEqual(expect.objectContaining({ nota: 9001, pedido: 501, cod: '1001', coleta: '2026-11-18 09:10:00', previsao: '2026-11-25 18:00:00' }));
		const daNota = (n) => rastreiosInseridos().find((g) => g.repl.nota === n).repl;
		expect(daNota(9002).entrega).toBe('0000-00-00 00:00:00'); // 21 só informa
		expect(daNota(9003).entrega).toBe('0000-00-00 00:00:00'); // 80 é problema: não marca entrega
		expect(daNota(9004).entrega).toBe('2026-11-20 07:55:00'); // 91 conta como entrega
	});

	test('entrega só é preenchida se estiver vazia; coleta também', async () => {
		mockFalso.quando(/FROM teste_principal\.codigo_rastreamento WHERE COD_NF/, (repl) => (repl.nota === 9001
			? [{ codigo: 70, pedido: 501, cod_rastreio: 'BR123', coleta: '2026-11-17 08:00:00', entrega: '2026-11-18 12:00:00', previsao: '2026-11-25 00:00:00' }] : []));
		await pedir(controller.importar, { body: corpo() });
		const updates = mockFalso.gravados(/UPDATE teste_principal\.codigo_rastreamento/);
		expect(updates.filter((g) => g.repl.id === 70)).toHaveLength(0);
		expect(historicos().filter((g) => g.repl.r === 70)).toHaveLength(2);
	});

	test('ocorrência já no histórico do rastreio (gravada pelo desktop) não é aplicada de novo', async () => {
		mockFalso.quando(/historico_codigo_rastreamento h\s+JOIN/, (repl) => (repl.nota === 9001 ? [{ id: 555, rastreio: 70 }] : []));
		await pedir(controller.importar, { body: corpo() });
		expect(historicos().filter((g) => g.repl.r === 70)).toHaveLength(0);
		expect(mockFalso.gravados(/UPDATE teste_principal\.ocorrencia_entrega SET RASTREAMENTO_ID/).some((g) => g.repl.h === 555)).toBe(true);
	});

	test('nota não encontrada, mais de uma nota e empresa desconhecida ficam pendentes; empresa não liberada não é gravada', async () => {
		const arquivo = montar31({ transportadora: { cnpj: '12345678000195', nome: 'TRANSPORTES EXEMPLO' }, ocorrencias: [
			{ cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1005, codigo: '01', data_hora: '2026-11-19 10:00' },
			{ cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1006, codigo: '01', data_hora: '2026-11-19 10:00' },
			{ cnpj_emissor: '55667788000186', serie: '1', numero_nf: 1001, codigo: '01', data_hora: '2026-11-19 10:00' },
			{ cnpj_emissor: '98765432000198', serie: '1', numero_nf: 1001, codigo: '01', data_hora: '2026-11-19 10:00' },
		] });
		NOTAS[1006] = [{ nota: 9006, filial: 1, numero: 1006, serie: '1' }, { nota: 9106, filial: 1, numero: 1006, serie: '001' }];
		const res = await pedir(controller.importar, { body: corpo(arquivo) });
		delete NOTAS[1006];
		expect(res.statusCode).toBe(201);
		expect(res.corpo.linhas.map((l) => l.situacao)).toEqual(['N', 'M', 'E', 'L']);
		const gravadas = mockFalso.gravados(/INSERT IGNORE INTO teste_principal\.ocorrencia_entrega/).map((g) => g.repl.situacao);
		expect(gravadas).toEqual(['N', 'M', 'E']);
		expect(historicos()).toHaveLength(0);
	});

	test('ocorrência repetida (já importada em outro arquivo) não é gravada de novo', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE CNPJ_EMISSOR/, (repl) => (repl.cod === '01' ? [{ id: 1 }] : []));
		const res = await pedir(controller.importar, { body: corpo() });
		expect(res.corpo.resumo.repetidas).toBe(1);
		expect(historicos()).toHaveLength(4);
	});

	test('mesmo arquivo de novo: 409 e nada gravado', async () => {
		mockFalso.quando(/FROM teste_principal\.arquivo_ocoren WHERE HASH/, [{ id: 3, nome: 'ocoren_ficticio.txt', importado_em: '21/11/2026 08:00' }]);
		const res = await pedir(controller.importar, { body: corpo() });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/já foi importado.*arquivo nº 3/);
		expect(mockFalso.estado.gravacoes).toHaveLength(0);
	});

	test('arquivo vazio ou sem ocorrência válida: 422', async () => {
		expect((await pedir(controller.importar, { body: { nome: 'x.txt', conteudo: '' } })).statusCode).toBe(422);
		const res = await pedir(controller.importar, { body: corpo('000 qualquer\n340 x\n') });
		expect(res.statusCode).toBe(422);
		expect(mockFalso.estado.gravacoes).toHaveLength(0);
	});

	test('auditoria do arquivo (I) e de cada rastreio criado; log do desktop', async () => {
		await pedir(controller.importar, { body: corpo() });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'arquivo_ocoren', acao: 'I', registroId: expect.any(Number) }));
		const rastreios = auditoria.registrar.mock.calls.filter(([, d]) => d.tabela === 'codigo_rastreamento');
		expect(rastreios.length).toBeGreaterThanOrEqual(4);
		expect(rastreios[0][1]).toEqual(expect.objectContaining({ acao: 'I', depois: expect.objectContaining({ coleta: '2026-11-18 09:10:00' }), rotulos: expect.any(Object) }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'ARQUIVO OCORREN PROCESSADO COM SUCESSO: ocoren_ficticio.txt');
	});

	test('integração ativa com "atualizar pedido pelo OCOREN": pendência quando a entrega muda', async () => {
		mockFalso.quando(/integracao_magento2 i JOIN/, [{ ok: 1 }]);
		await pedir(controller.importar, { body: corpo() });
		const pend = mockFalso.gravados(/INSERT INTO teste_principal\.pendencias_integracao/);
		expect(pend.length).toBeGreaterThan(0);
		expect(pend.every((g) => g.repl.api === 'MAGENTO2' && g.repl.objeto === 'RASTREIO_TRANSPORTADORA_ENTREGUE')).toBe(true);
	});

	test('configurador avisa o vendedor do pedido pelo sino', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega_codigo/, [{ codigo: '21', efeito: 'PROBLEMA', avisar_vendedor: 'S', avisar_usuarios: '', avisar_grupos: '' }]);
		await pedir(controller.importar, { body: corpo() });
		expect(notificacao.criar).toHaveBeenCalledTimes(1);
		expect(notificacao.criar).toHaveBeenCalledWith(8, expect.objectContaining({ tipo: 'OCORRENCIA_ENTREGA', titulo: 'Ocorrência de entrega: NF 1002' }));
	});

	test('sem configuração: problema (80) avisa o vendedor por padrão e 24 (reentregue) marca a entrega', async () => {
		const arquivo = montar31({ transportadora: { cnpj: '12345678000195', nome: 'TRANSPORTES EXEMPLO' }, ocorrencias: [
			{ cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1001, codigo: '80', data_hora: '2026-11-19 10:00' },
			{ cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1002, codigo: '24', data_hora: '2026-11-19 11:00' },
		] });
		const res = await pedir(controller.importar, { body: corpo(arquivo, 'ocoren_padrao.txt') });
		expect(res.statusCode).toBe(201);
		expect(notificacao.criar).toHaveBeenCalledTimes(1);
		expect(notificacao.criar).toHaveBeenCalledWith(7, expect.objectContaining({ titulo: 'Ocorrência de entrega: NF 1001' }));
		expect(rastreiosInseridos().find((g) => g.repl.nota === 9002).repl.entrega).toBe('2026-11-19 11:00:00');
	});

	test('mensagem da importação com singular e plural certos (sem "(s)")', async () => {
		const res = await pedir(controller.importar, { body: corpo(montar31({ transportadora: { cnpj: '12345678000195', nome: 'TRANSPORTES EXEMPLO' }, ocorrencias: [{ cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1001, codigo: '01', data_hora: '2026-11-19 10:00:00' }] })) });
		expect(res.statusCode).toBe(201);
		expect(res.corpo.message).toBe('Arquivo importado: 1 ocorrência aplicada, 0 pendentes, 0 repetidas.');
	});

	test('prévia não grava nada', async () => {
		const res = await pedir(controller.previa, { body: corpo() });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.resumo.aplicar).toBe(5);
		expect(res.corpo.arquivo.layout).toBe('3.1');
		expect(mockFalso.estado.gravacoes).toHaveLength(0);
	});
});

describe('vincular e reprocessar', () => {
	const pendente = { id: 40, arquivo_id: 3, filial: 1, cnpj_emissor: '11222333000181', serie: '1', numero_nf: 1001, codigo: '01', data_hora: '2026-11-19 10:00:00', situacao: 'N' };
	const nota = (extra = {}) => ({ nota: 9001, filial: 1, numero: 1001, serie: '1', pedido: 501, vendedor: 7, cancelada: 'N', origem: 'P', ...extra });

	test('vincula a pendente à nota e registra a auditoria', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, [pendente]);
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota()]);
		const res = await pedir(controller.vincular, { params: { id: 40 }, body: { nota: 9001 } });
		expect(res.statusCode).toBe(200);
		expect(mockFalso.gravados(/SET FILIAL = :filial, NOTA_ID = :nota/)[0].repl).toEqual(expect.objectContaining({ nota: 9001, id: 40 }));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ocorrencia_entrega', acao: 'A', registroId: 40 }));
	});

	test('vincular refaz as contagens do arquivo (aplicadas e pendentes) e a mensagem cita a nota com a série fiscal', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, [{ ...pendente, serie: '9' }]);
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota()]);
		const res = await pedir(controller.vincular, { params: { id: 40 }, body: { nota: 9001 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toBe('Ocorrência vinculada à nota 1001/1.');
		const contagens = mockFalso.gravados(/UPDATE teste_principal\.arquivo_ocoren SET\s+QTD_APLICADAS/);
		expect(contagens).toHaveLength(1);
		expect(contagens[0].repl).toEqual({ arquivo: 3 });
		expect(contagens[0].sql).toMatch(/QTD_APLICADAS = \(SELECT COUNT\(\*\) FROM teste_principal\.ocorrencia_entrega x WHERE x\.ARQUIVO_ID = :arquivo AND x\.SITUACAO = 'A'\)/);
		expect(contagens[0].sql).toMatch(/QTD_PENDENTES = \(SELECT COUNT\(\*\) FROM teste_principal\.ocorrencia_entrega x WHERE x\.ARQUIVO_ID = :arquivo AND x\.SITUACAO IN \('N', 'M', 'E'\)\)/);
		// A contagem é refeita depois de a ocorrência passar a aplicada, na mesma transação
		const ordem = mockFalso.estado.gravacoes.map((g) => g.sql);
		expect(ordem.findIndex((q) => /QTD_APLICADAS/.test(q))).toBeGreaterThan(ordem.findIndex((q) => /SET FILIAL = :filial, NOTA_ID = :nota/.test(q)));
	});

	test('vínculo recusado (422) não mexe nas contagens do arquivo', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, [pendente]);
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota({ cancelada: 'S' })]);
		expect((await pedir(controller.vincular, { params: { id: 40 }, body: { nota: 9001 } })).statusCode).toBe(422);
		expect(mockFalso.gravados(/arquivo_ocoren/)).toHaveLength(0);
	});

	test('nota de outro número ou cancelada: 422 com todos os problemas', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, [pendente]);
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota({ numero: 2000, cancelada: 'S' })]);
		const res = await pedir(controller.vincular, { params: { id: 40 }, body: { nota: 9001 } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
		expect(historicos()).toHaveLength(0);
	});

	test('ocorrência já vinculada: 409', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, [{ ...pendente, situacao: 'A', nota_id: 9001 }]);
		const res = await pedir(controller.vincular, { params: { id: 40 }, body: { nota: 9001 } });
		expect(res.statusCode).toBe(409);
	});

	test('ocorrência ou nota de empresa não liberada: 404', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, [{ ...pendente, filial: 2 }]);
		expect((await pedir(controller.vincular, { params: { id: 40 }, body: { nota: 9001 } })).statusCode).toBe(404);
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, [{ ...pendente, filial: null, situacao: 'E' }]);
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota({ filial: 2 })]);
		expect((await pedir(controller.vincular, { params: { id: 40 }, body: { nota: 9001 } })).statusCode).toBe(404);
		expect(mockFalso.estado.gravacoes).toHaveLength(0);
	});

	test('reprocessar aplica a que agora casa e mantém a que continua sem nota', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, (repl) => [{ ...pendente, id: repl.id, numero_nf: repl.id === 40 ? 1001 : 1005 }]);
		const res = await pedir(controller.reprocessar, { body: { ids: [40, 41] } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.aplicadas).toBe(1);
		expect(res.corpo.continuam).toEqual([expect.objectContaining({ id: 41, situacao: 'N' })]);
	});

	test('reprocessar identifica a que continua pendente pela nota/série e pela ocorrência (não pelo código interno)', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, (repl) => [{ ...pendente, id: repl.id, serie: '9', numero_nf: repl.id === 40 ? 1001 : 1005, cnpj_emissor: repl.id === 42 ? '00000000000191' : pendente.cnpj_emissor }]);
		mockFalso.quando(/JOIN teste_principal\.series s ON/, (repl) => (NOTAS[repl.numero] || []).map((n) => ({ ...n, serie: '9' })));
		const res = await pedir(controller.reprocessar, { body: { ids: [40, 41, 42] } });
		expect(res.corpo.continuam).toEqual([
			{ id: 41, situacao: 'N', mensagem: 'Nota não encontrada', numero_nf: 1005, serie: '9', nota: '1005/9', codigo: '01', descricao: '01 - Entrega Realizada Normalmente' },
			{ id: 42, situacao: 'E', mensagem: 'Empresa não encontrada', numero_nf: 1005, serie: '9', nota: '1005/9', codigo: '01', descricao: '01 - Entrega Realizada Normalmente' },
		]);
		expect(res.corpo.message).toBe('1 ocorrência vinculada; 2 continuam pendentes.');
		expect(res.corpo.message).not.toMatch(/\(s\)|\(m\)/);
	});

	test('reprocessar refaz as contagens só dos arquivos que tiveram ocorrência vinculada', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, (repl) => [{ ...pendente, id: repl.id, arquivo_id: repl.id === 40 ? 3 : 8, numero_nf: repl.id === 40 ? 1001 : 1005 }]);
		const res = await pedir(controller.reprocessar, { body: { ids: [40, 41] } });
		expect(res.corpo.message).toBe('1 ocorrência vinculada; 1 continua pendente.');
		expect(mockFalso.gravados(/UPDATE teste_principal\.arquivo_ocoren SET\s+QTD_APLICADAS/).map((g) => g.repl)).toEqual([{ arquivo: 3 }]);
	});

	test('reprocessar sem nenhuma nota encontrada: nenhuma contagem refeita e mensagem no plural certo', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega WHERE ID = :id/, (repl) => [{ ...pendente, id: repl.id, numero_nf: 1005 }]);
		const res = await pedir(controller.reprocessar, { body: { ids: [41] } });
		expect(res.corpo.message).toBe('0 ocorrências vinculadas; 1 continua pendente.');
		expect(mockFalso.gravados(/arquivo_ocoren/)).toHaveLength(0);
	});

	test('reprocessar sem seleção: 422', async () => {
		expect((await pedir(controller.reprocessar, { body: {} })).statusCode).toBe(422);
	});
});

describe('rota antiga POST /expedicao/nf/:id (decisão 16: mesma rotina das ocorrências)', () => {
	const nota = (extra = {}) => ({ nota: 9001, filial: 1, numero: 1001, serie: '1', pedido: 501, vendedor: 7, cancelada: 'N', origem: 'P', ...extra });
	const rastreio = (extra = {}) => ({ codigo: 70, cod_orcamento: 501, cod_nf: 9001, cod_rastreio: '1001', data_coleta: null, data_previsao_entrega: '2026-11-25',
		data_entrega: '2026-11-22', data_cadastro: '2026-11-22', observacoes: '', valor_declarado: null, ...extra });
	const marcar = (id = 9001) => pedir(expedicao.nf_entregue, { params: { id } });
	const gravacoes = () => mockFalso.estado.gravacoes;

	beforeEach(() => {
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota()]);
		mockFalso.quando(/FROM teste_principal\.codigo_rastreamento WHERE CODIGO = :id/, (repl) => [rastreio({ codigo: repl.id })]);
	});

	test('sem a 486.01: 403 com o caminho e nada gravado', async () => {
		negar('486.01');
		const res = await marcar();
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/486 - Arquivo OCORREN.*486\.01/);
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('nota sem rastreio: cria o rastreio com a entrega de agora (coleta vazia), histórico com origem API e auditoria', async () => {
		const res = await marcar();
		expect(res.statusCode).toBe(200);
		const [r] = rastreiosInseridos();
		expect(r.repl).toEqual(expect.objectContaining({ nota: 9001, pedido: 501, cod: '1001', entrega: '2026-11-22 10:00:00',
			coleta: '0000-00-00 00:00:00', previsao: '2026-11-25 18:00:00' }));
		const [h] = historicos();
		expect(h.repl).toEqual(expect.objectContaining({ r: 1000, u: 3, origem: 'API', dh: '2026-11-22 10:00:00' }));
		expect(h.repl.tipo).toMatch(/^01 - /);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'codigo_rastreamento', acao: 'I', registroId: 1000,
			depois: expect.objectContaining({ entrega: '2026-11-22 10:00:00' }) }));
		// Nenhuma linha em ocorrencia_entrega (não há arquivo)
		expect(mockFalso.gravados(/ocorrencia_entrega/)).toHaveLength(0);
	});

	test('contrato da resposta: o rastreio com os campos de antes, mais a mensagem', async () => {
		const res = await marcar();
		expect(res.corpo).toEqual(expect.objectContaining({ codigo: 1000, cod_orcamento: 501, cod_nf: 9001, cod_rastreio: '1001', data_coleta: null,
			data_previsao_entrega: '2026-11-25', data_entrega: '2026-11-22', data_cadastro: '2026-11-22', observacoes: '', valor_declarado: null,
			ja_entregue: false, rastreamento_id: 1000, historico_id: 1001 }));
		expect(res.corpo.message).toMatch(/1001 marcada como entregue/);
	});

	test('rastreio já existente sem entrega: só a entrega é preenchida (coleta e código mantidos), auditoria com antes/depois', async () => {
		mockFalso.quando(/FROM teste_principal\.codigo_rastreamento WHERE COD_NF/, [{ codigo: 70, pedido: 501, cod_rastreio: 'BR123', coleta: '2026-11-18 08:00:00', entrega: null, previsao: '2026-11-24 00:00:00' }]);
		const res = await marcar();
		expect(res.statusCode).toBe(200);
		expect(rastreiosInseridos()).toHaveLength(0);
		const [u] = mockFalso.gravados(/UPDATE teste_principal\.codigo_rastreamento SET/);
		expect(u.sql).toMatch(/SET DATA_ENTREGA = :entrega WHERE CODIGO = :id/);
		expect(u.repl).toEqual(expect.objectContaining({ id: 70, entrega: '2026-11-22 10:00:00' }));
		expect(historicos()).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'codigo_rastreamento', acao: 'A', registroId: 70,
			antes: expect.objectContaining({ entrega: null, coleta: '2026-11-18 08:00:00' }), depois: expect.objectContaining({ entrega: '2026-11-22 10:00:00', coleta: '2026-11-18 08:00:00' }) }));
		expect(res.corpo.codigo).toBe(70);
	});

	test('nota já entregue: a data não é trocada, nada é gravado e a resposta avisa', async () => {
		mockFalso.quando(/FROM teste_principal\.codigo_rastreamento WHERE COD_NF/, [{ codigo: 70, pedido: 501, cod_rastreio: 'BR123', coleta: null, entrega: '2026-11-20 15:00:00', previsao: null }]);
		const res = await marcar();
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual(expect.objectContaining({ codigo: 70, ja_entregue: true, historico_id: null }));
		expect(res.corpo.message).toMatch(/já estava marcada como entregue/);
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(notificacao.criar).not.toHaveBeenCalled();
	});

	test('nota inexistente ou de empresa não liberada: 404 e nada gravado', async () => {
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, []);
		expect((await marcar()).statusCode).toBe(404);
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota({ filial: 2 })]);
		expect((await marcar()).statusCode).toBe(404);
		expect(gravacoes()).toHaveLength(0);
	});

	test('nota cancelada e de terceiros: 422 com todos os problemas', async () => {
		mockFalso.quando(/WHERE n\.CODIGO = :codigo/, [nota({ cancelada: 'S', origem: 'T' })]);
		const res = await marcar();
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
		expect(gravacoes()).toHaveLength(0);
	});

	test('nota não informada: 422', async () => {
		expect((await marcar('')).statusCode).toBe(422);
	});

	test('marca a entrega mesmo com o 01 configurado como "só informa"; avisa quem o configurador manda, sem arquivo', async () => {
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega_codigo/, [{ codigo: '01', efeito: 'INFORMA', avisar_vendedor: 'S', avisar_usuarios: '', avisar_grupos: '' }]);
		const res = await marcar();
		expect(res.statusCode).toBe(200);
		expect(rastreiosInseridos()[0].repl.entrega).toBe('2026-11-22 10:00:00');
		expect(notificacao.criar).toHaveBeenCalledWith(7, expect.objectContaining({ tipo: 'OCORRENCIA_ENTREGA', link: 'sales/delivery_occurrences',
			registroTabela: 'codigo_rastreamento', registroId: 1000 }));
	});

	test('integração ativa com "atualizar pedido pelo OCOREN": pendência quando a entrega é marcada', async () => {
		mockFalso.quando(/integracao_plug4market i JOIN/, [{ ok: 1 }]);
		const res = await marcar();
		expect(res.corpo.integracoes).toEqual(['PLUG4MARKET:RASTREIO_TRANSPORTADORA', 'PLUG4MARKET:RASTREIO_TRANSPORTADORA_ENTREGUE']);
		expect(mockFalso.gravados(/INSERT INTO teste_principal\.pendencias_integracao/)).toHaveLength(2);
	});

	test('a importação do arquivo continua gravando o histórico com a origem ARQUIVO_OCORREN', async () => {
		await pedir(controller.importar, { body: corpo() });
		expect(historicos().length).toBeGreaterThan(0);
		expect(historicos().every((h) => h.repl.origem === 'ARQUIVO_OCORREN')).toBe(true);
	});
});

describe('consulta e configurador', () => {
	test('show de ocorrência de empresa não liberada: 404 (condição de filial na consulta)', async () => {
		const res = await pedir(controller.show, { params: { id: 9 } });
		expect(res.statusCode).toBe(404);
		expect(mockFalso.consultar.mock.calls[0][0]).toContain('oe.FILIAL IN (1)');
	});

	test('listagem aplica a filial e recusa filtro avançado inválido (422)', async () => {
		mockFalso.quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		const ok = await pedir(controller.index, { query: {} });
		expect(ok.statusCode).toBe(200);
		expect(mockFalso.consultar.mock.calls[0][0]).toContain('oe.FILIAL IN (1)');
		const ruim = await pedir(controller.index, { query: { avancado: '{"op":"E","itens":[{"campo":"inexistente","operador":"igual","valor":1}]}' } });
		expect(ruim.statusCode).toBe(422);
	});

	test('configurar código: 422 com todos os problemas', async () => {
		mockFalso.quando(/FROM teste_publico\.cad_vend WHERE CODIGO IN/, []);
		const res = await pedir(controller.gravarCodigo, { params: { codigo: '21' }, body: { efeito: 'XYZ', avisar_usuarios: [99] } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toHaveLength(2);
		expect(mockFalso.estado.gravacoes).toHaveLength(0);
	});

	test('configurar código grava e audita antes/depois', async () => {
		mockFalso.quando(/FROM teste_publico\.cad_vend WHERE CODIGO IN/, [{ c: 5, n: 'Colaboradora Exemplo' }]);
		let gravado = [];
		mockFalso.quando(/FROM teste_principal\.ocorrencia_entrega_codigo/, () => gravado);
		mockFalso.executar.mockImplementationOnce(async (sql, repl) => {
			mockFalso.estado.gravacoes.push({ sql, repl });
			gravado = [{ codigo: '21', efeito: 'PROBLEMA', avisar_vendedor: 'S', avisar_usuarios: '5', avisar_grupos: '' }];
			return 1;
		});
		const res = await pedir(controller.gravarCodigo, { params: { codigo: '21' }, body: { efeito: 'PROBLEMA', avisar_vendedor: 'S', avisar_usuarios: [5] } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.data).toEqual(expect.objectContaining({ codigo: '21', efeito: 'PROBLEMA', avisar_vendedor: 'S', avisar_usuarios: [5] }));
		expect(res.corpo.data.avisar_usuarios_detalhe).toEqual([{ codigo: 5, nome: 'Colaboradora Exemplo' }]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'ocorrencia_entrega_codigo', acao: 'A', registroId: '21',
			antes: expect.objectContaining({ efeito: 'Só informa' }), depois: expect.objectContaining({ efeito: 'Problema (só informa)' }),
		}));
	});

	test('códigos: lista do padrão com 00 a 99', async () => {
		const res = await pedir(controller.codigos);
		expect(res.corpo.data.find((c) => c.codigo === '91')).toEqual(expect.objectContaining({ efeito: 'ENTREGUE', padrao: true }));
		expect(res.corpo.data.find((c) => c.codigo === '67').efeito).toBe('COLETA');
		expect(res.corpo.data.find((c) => c.codigo === '24').efeito).toBe('ENTREGUE');
		expect(res.corpo.data.find((c) => c.codigo === '80')).toEqual(expect.objectContaining({ efeito: 'PROBLEMA', avisar_vendedor: 'S', padrao: true }));
	});

	test('listagem e prévia mostram a série da nota vinculada; a do arquivo fica como informação secundária', async () => {
		mockFalso.quando(/SELECT COUNT\(\*\) total/, [{ total: 3 }]);
		mockFalso.quando(/SELECT oe\.ID id/, [
			{ id: 33, codigo: '01', situacao: 'A', filial: 1, numero_nf: 88068, serie: '9', nota_id: 3185, nota_serie: '1' },
			{ id: 34, codigo: '01', situacao: 'A', filial: 1, numero_nf: 88069, serie: '001', nota_id: 3186, nota_serie: '1' },
			{ id: 35, codigo: '01', situacao: 'N', filial: 1, numero_nf: 88070, serie: '9', nota_id: null, nota_serie: null },
		]);
		const res = await pedir(controller.index, { query: {} });
		const linhas = res.corpo.data.map((l) => [l.numero_nf, l.serie, l.serie_arquivo, l.serie_diferente]);
		expect(linhas).toEqual([
			[88068, '1', '9', true], // vinculada à mão a uma nota de outra série: mostra a da nota
			[88069, '1', '001', false], // "001" e "1" são a mesma série
			[88070, '9', '9', false], // pendente: só existe a série do arquivo
		]);
		expect(res.corpo.data[0]).not.toHaveProperty('nota_serie');
		const sql = mockFalso.consultar.mock.calls.find(([q]) => /SELECT oe\.ID id/.test(q))[0];
		expect(sql).toMatch(/LEFT JOIN teste_principal\.series sn ON sn\.CODIGO = n\.SERIE AND sn\.FILIAL = n\.FILIAL/);
		expect(sql).toContain('TRIM(sn.SERIE) nota_serie');
		const um = await pedir(controller.show, { params: { id: 33 } });
		expect(um.corpo.data).toEqual(expect.objectContaining({ serie: '1', serie_arquivo: '9', serie_diferente: true }));
	});

	test('relatórios usam o número da série (series.SERIE), como a grid, e não o nome da série', async () => {
		mockFalso.quando(/FROM teste_principal\.historico_codigo_rastreamento h/, [{ ocorrencia: '01 - Entrega Realizada Normalmente', nota_id: 9001, filial: 1, numero_nf: 910001, serie: '1 ' }]);
		for (const formato of ['entregas', 'agrupado']) {
			mockFalso.consultar.mockClear();
			const res = await pedir(controller.relatorio, { query: { formato } });
			const sql = mockFalso.consultar.mock.calls[0][0];
			expect(sql).toContain('TRIM(s.SERIE) serie');
			expect(sql).not.toMatch(/s\.NOME/);
			const linha = formato === 'agrupado' ? res.corpo.grupos[0].linhas[0] : res.corpo.notas[0];
			expect(`${linha.numero_nf}/${linha.serie}`).toBe('910001/1');
		}
	});

	test('relatório por nota: cada nota com as ocorrências dela e o total de notas', async () => {
		mockFalso.quando(/FROM teste_principal\.historico_codigo_rastreamento h/, [
			{ id: 3, ocorrencia: '01 - Entrega Realizada Normalmente', nota_id: 9001, filial: 1, numero_nf: 1001, serie: '1', data_hora: '2026-11-19 14:32:00' },
			{ id: 1, ocorrencia: '00 - Processo de Transporte já Iniciado', nota_id: 9001, filial: 1, numero_nf: 1001, serie: '1', data_hora: '2026-11-17 09:10:00' },
			{ id: 2, ocorrencia: '21 - Estabelecimento Fechado', nota_id: 9002, filial: 1, numero_nf: 1002, serie: '1', data_hora: '2026-11-19 10:05:00' }]);
		const res = await pedir(controller.relatorio, { query: {} });
		expect(res.corpo.formato).toBe('entregas');
		expect(res.corpo.notas.map((n) => [n.numero_nf, n.ocorrencias.map((o) => o.id)])).toEqual([[1001, [3, 1]], [1002, [2]]]);
		expect(res.corpo).toEqual(expect.objectContaining({ total: 3, total_notas: 2 }));
		expect(res.corpo).not.toHaveProperty('grupos');
		expect(mockFalso.consultar.mock.calls[0][0]).toMatch(/ORDER BY nf\.FILIAL, nf\.NUMERO_NF, nf\.CODIGO, h\.DATA_HORA_ARQUIVO DESC/);
	});

	test('relatórios contam as pendentes de vínculo do mesmo recorte (elas não têm rastreio e ficam de fora)', async () => {
		mockFalso.quando(/COUNT\(\*\) total FROM teste_principal\.ocorrencia_entrega oe/, [{ total: 2 }]);
		const res = await pedir(controller.relatorio, { query: { formato: 'agrupado', data_inicial: '2026-11-01', data_final: '2026-11-30', empresa: '1', transportadora: '50' } });
		expect(res.corpo.pendentes).toBe(2);
		const [sql, repl] = mockFalso.consultar.mock.calls.find(([q]) => /ocorrencia_entrega oe/.test(q));
		expect(sql).toContain("oe.SITUACAO IN ('N', 'M', 'E') AND oe.FILIAL IN (1)");
		expect(sql).toContain('oe.FILIAL = :empresa AND oe.DATA_HORA >= :di AND oe.DATA_HORA <= :df AND oe.TRANSPORTADORA_ID = :transp');
		expect(repl).toEqual(expect.objectContaining({ empresa: 1, transp: 50, di: '2026-11-01 00:00:00', df: '2026-11-30 23:59:59' }));
		// Origem que não é o arquivo OCOREN: as pendentes do arquivo não fazem parte do recorte
		mockFalso.consultar.mockClear();
		const manual = await pedir(controller.relatorio, { query: { origem: 'SAX_MANUAL' } });
		expect(manual.corpo.pendentes).toBe(0);
		expect(mockFalso.consultar.mock.calls.some(([q]) => /ocorrencia_entrega oe/.test(q))).toBe(false);
	});

	test('relatório agrupado: grupos por ocorrência com o total de registros e de notas, a filial e a data final até 23:59:59', async () => {
		mockFalso.quando(/FROM teste_principal\.historico_codigo_rastreamento h/, [
			{ ocorrencia: '01 - Entrega Realizada Normalmente', nota_id: 9001, numero_nf: 1001 }, { ocorrencia: '01 - Entrega Realizada Normalmente', nota_id: 9002, numero_nf: 1002 },
			{ ocorrencia: '01 - Entrega Realizada Normalmente', nota_id: 9002, numero_nf: 1002 },
			{ ocorrencia: '21 - Estabelecimento Fechado', nota_id: 9003, numero_nf: 1003 }]);
		const res = await pedir(controller.relatorio, { query: { formato: 'agrupado', data_final: '2026-11-30' } });
		expect(res.corpo.grupos.map((g) => [g.ocorrencia, g.total, g.notas, g.linhas.length])).toEqual([['01 - Entrega Realizada Normalmente', 3, 2, 3], ['21 - Estabelecimento Fechado', 1, 1, 1]]);
		expect(res.corpo).toEqual(expect.objectContaining({ total: 4, total_notas: 3 }));
		expect(res.corpo).not.toHaveProperty('notas');
		const [sql, repl] = mockFalso.consultar.mock.calls[0];
		expect(sql).toContain('nf.FILIAL IN (1)');
		expect(sql).toMatch(/LEFT JOIN teste_publico\.cad_vend v/);
		expect(repl.df).toBe('2026-11-30 23:59:59');
	});
});
