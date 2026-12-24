/*
 * Testes de Contábil > Competências (services/contabil/competencia.js e controllers/contabil/competencia.js), sem banco:
 * validação (empresa, mês, ano com 4 dígitos, repetida, empresa não liberada), busca rápida, alteração barrada
 * (encerrada, movimento com troca de período), exclusão tudo ou nada (409), estorno do encerramento (todos os lotes,
 * numa transação; 422 sem encerramento) e 403 sem a permissão.
 * Rodar: npx jest test/contabil/competencia
 */
const mockEstado = { respostas: [], executados: [], liberadas: null, permissoes: new Set(['163.01', '176.01']) };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/competencia');
const controller = require('../../controllers/contabil/competencia');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

// Cada consulta devolve a primeira resposta cuja expressão casa com o SQL (na ordem cadastrada)
function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements, transaction: opcoes.transaction });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements) : resposta;
		}
		return opcoes.type === 'INSERT' ? [0, 1] : [];
	});
}

const linha = (dados = {}) => ({
	codigo: 10, filial: 1, exercicio: 2026, mes: 3, situacao: 'A', data_apuracao: null, data_encerramento: null,
	data_cadastro: '2026-03-01', empresa_nome: 'Empresa Demo', ...dados,
});
const semMovimento = [/SELECT \(SELECT COUNT\(\*\) FROM contabil_lote l/, [{ lotes: 0, lancamentos: 0, lotes_encerramento: 0, saldos: 0 }]];

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['163.01', '176.01']);
});

describe('lerDados', () => {
	test('empresa, mês e ano obrigatórios, ano com 4 dígitos', () => {
		expect(servico.lerDados({}).problemas).toEqual(['Informe a empresa.', 'Informe o mês (de 1 a 12).', 'Informe o ano com 4 dígitos.']);
		expect(servico.lerDados({ filial: 1, mes: 13, exercicio: 202 }).problemas).toEqual([
			'Informe o mês (de 1 a 12).', 'O ano deve ter 4 dígitos, entre 1900 e 2100 (informado: 202).',
		]);
		expect(servico.lerDados({ filial: '2', mes: '03', exercicio: ' 2026 ' })).toEqual({ dados: { filial: 2, exercicio: 2026, mes: 3 }, problemas: [] });
	});

	test('texto no lugar de número não passa', () => {
		expect(servico.lerDados({ filial: '1a', mes: '3', exercicio: '2026' }).problemas).toEqual(['Informe a empresa.']);
	});
});

describe('busca rápida', () => {
	test('mês/ano, ano, mês e nome do mês', () => {
		expect(servico.condicaoTexto('03/2026')).toEqual({ sql: 'cc.COMPETENCIA = :busca_mes AND cc.EXERCICIO = :busca_ano', repl: { busca_mes: 3, busca_ano: 2026 } });
		expect(servico.condicaoTexto('2026').repl).toEqual({ busca_ano: 2026 });
		expect(servico.condicaoTexto('3').repl).toEqual({ busca_num: 3 });
		expect(servico.condicaoTexto('marco 2026').repl).toEqual({ busca_meses: [3], busca_ano: 2026 });
		expect(servico.condicaoTexto('ju').repl.busca_meses).toEqual([6, 7]);
		expect(servico.condicaoTexto('')).toBeNull();
	});

	test('texto livre procura a empresa, com % e _ escapados', () => {
		expect(servico.condicaoTexto('loja_1%').repl).toEqual({ busca_empresa: '%loja\\_1\\%%' });
	});

	test('ordem padrão: período mais recente primeiro', () => {
		expect(servico.ordenacao('', [])).toBe('cc.EXERCICIO DESC, cc.COMPETENCIA DESC, cc.FILIAL ASC, cc.CODIGO DESC');
		expect(servico.ordenacao(JSON.stringify([{ campo: 'periodo', ordem: 'asc' }]), [])).toMatch(/^cc\.EXERCICIO ASC, cc\.COMPETENCIA ASC/);
		expect(servico.ordenacao(JSON.stringify([{ campo: 'x; DROP', ordem: 'asc' }]), [])).toMatch(/^cc\.EXERCICIO DESC/);
	});
});

describe('listagem', () => {
	test('só as empresas liberadas e filtro de situação', async () => {
		mockEstado.liberadas = [1, 3];
		responder([[/SELECT COUNT\(\*\) total/, [{ total: 1 }]], [/FROM contabil_competencia cc LEFT JOIN empresas/, [linha()]]]);
		const r = await servico.listar({}, { situacao: 'E', filial: '1' }, { permitido: () => true });
		expect(r.total).toBe(1);
		expect(r.data[0]).toMatchObject({ competencia: '03/2026', mes_nome: 'Março', situacao_nome: 'Aberta', empresa_nome: 'Empresa Demo' });
		const contagem = mockEstado.executados[0];
		expect(contagem.sql).toContain('cc.STATUS = :situacao');
		expect(contagem.sql).toContain('cc.FILIAL = :filial');
		expect(contagem.sql).toContain('AND cc.FILIAL IN (1,3)');
	});
});

describe('inclusão', () => {
	test('repetida: 422 com o código da existente', async () => {
		responder([[/FROM empresas WHERE FILIAL/, [{ FILIAL: 1 }]], [/FROM contabil_competencia WHERE FILIAL = :filial/, [{ codigo: 7, situacao: 'A' }]]]);
		await expect(servico.incluir({}, { filial: 1, mes: 3, exercicio: 2026 }))
			.rejects.toMatchObject({ tipo: 'invalido', message: 'Já existe a competência 03/2026 da empresa 1 (código 7).' });
	});

	test('antes da última encerrada: 422', async () => {
		responder([[/FROM empresas WHERE FILIAL/, [{ FILIAL: 1 }]], [/^SELECT MAX\(EXERCICIO/, [{ ultima: 202605 }]]]);
		await expect(servico.incluir({}, { filial: 1, mes: 3, exercicio: 2026 }))
			.rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('já está encerrada até 05/2026') });
		expect(mockEstado.executados.some((e) => e.sql.startsWith('INSERT'))).toBe(false);
	});

	test('empresa não liberada ao usuário', async () => {
		mockEstado.liberadas = [2];
		responder([[/FROM empresas WHERE FILIAL/, [{ FILIAL: 1 }]]]);
		await expect(servico.incluir({}, { filial: 1, mes: 3, exercicio: 2026 }))
			.rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('não está liberada para você') });
	});

	test('grava aberta, com a data de hoje, e registra o log', async () => {
		responder([
			[/FROM empresas WHERE FILIAL/, [{ FILIAL: 1 }]],
			[/^INSERT INTO contabil_competencia/, [10, 1]],
			[/FROM contabil_competencia cc LEFT JOIN empresas/, [linha()]],
		]);
		const res = resposta();
		await controller.create({ body: { filial: 1, mes: 3, exercicio: 2026 }, userId: 1 }, res);
		expect(res.statusCode).toBe(201);
		const insert = mockEstado.executados.find((e) => e.sql.startsWith('INSERT'));
		expect(insert.sql).toContain("'A'");
		expect(insert.replacements).toMatchObject({ filial: 1, exercicio: 2026, mes: 3 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'contabil_competencia', acao: 'I' }));
	});

	test('sem a 163.01: 403 com o caminho e nada gravado', async () => {
		mockEstado.permissoes = new Set();
		const res = resposta();
		await controller.create({ body: { filial: 1, mes: 3, exercicio: 2026 }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('163 - Competências');
		expect(principal.query).not.toHaveBeenCalled();
	});
});

describe('alteração', () => {
	test('encerrada: 409, estorne antes', async () => {
		responder([[/FROM contabil_competencia cc LEFT JOIN empresas/, [linha({ situacao: 'E' })]]]);
		const res = resposta();
		await controller.update({ params: { id: '10' }, body: { filial: 1, mes: 4, exercicio: 2026 }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('Estorne o encerramento antes');
	});

	test('com lotes não muda de período', async () => {
		responder([
			[/FROM contabil_competencia cc LEFT JOIN empresas/, [linha()]],
			[/FROM empresas WHERE FILIAL/, [{ FILIAL: 1 }]],
			[/SELECT \(SELECT COUNT\(\*\) FROM contabil_lote l/, [{ lotes: 5, lancamentos: 40, lotes_encerramento: 0, saldos: 0 }]],
		]);
		await expect(servico.alterar({}, '10', { filial: 1, mes: 4, exercicio: 2026 }))
			.rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('5 lote(s) contábil(eis)') });
		expect(mockEstado.executados.some((e) => e.sql.startsWith('UPDATE'))).toBe(false);
	});

	test('sem movimento: grava o novo período', async () => {
		responder([[/FROM contabil_competencia cc LEFT JOIN empresas/, [linha()]], [/FROM empresas WHERE FILIAL/, [{ FILIAL: 1 }]], semMovimento]);
		await servico.alterar({}, '10', { filial: 1, mes: 4, exercicio: 2026 });
		const update = mockEstado.executados.find((e) => e.sql.startsWith('UPDATE contabil_competencia'));
		expect(update.replacements).toMatchObject({ filial: 1, exercicio: 2026, mes: 4, codigo: 10 });
	});
});

describe('exclusão', () => {
	test('tudo ou nada: 409 lista as encerradas e as com movimento', async () => {
		responder([
			[/FROM contabil_competencia cc LEFT JOIN empresas/, (sql, r) => [r.codigo === 11 ? linha({ codigo: 11, situacao: 'E' }) : linha({ codigo: r.codigo })]],
			semMovimento,
		]);
		const res = resposta();
		await controller.delete({ params: { id: '10,11' }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados).toEqual([{ codigo: 11, nome: '03/2026 - empresa 1', usos: ['encerrada'] }]);
		expect(mockEstado.executados.some((e) => e.sql.startsWith('DELETE'))).toBe(false);
	});

	test('de empresa não liberada: 404 e nada excluído', async () => {
		mockEstado.liberadas = [2];
		responder([[/FROM contabil_competencia cc LEFT JOIN empresas/, []]]);
		await expect(servico.excluir({}, '10')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});

	test('sem movimento: exclui e registra o log de cada uma', async () => {
		responder([[/FROM contabil_competencia cc LEFT JOIN empresas/, (sql, r) => [linha({ codigo: r.codigo })]], semMovimento]);
		const res = resposta();
		await controller.delete({ params: { id: '10,12' }, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		const del = mockEstado.executados.find((e) => e.sql.startsWith('DELETE'));
		expect(del.replacements.codigos).toEqual([10, 12]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});
});

describe('estorno do encerramento', () => {
	test('competência aberta: 422', async () => {
		responder([[/FROM contabil_competencia cc LEFT JOIN empresas/, [linha()]]]);
		await expect(servico.estornar({}, '10')).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('não está encerrada') });
	});

	test('exclui todos os lotes de encerramento do período, numa transação', async () => {
		let leitura = 0;
		responder([
			[/FROM contabil_competencia cc LEFT JOIN empresas/, () => [linha(leitura++ === 0 ? { situacao: 'E', data_encerramento: '2026-04-02' } : {})]],
			[/^SELECT DISTINCT m\.LIG_ID_LOTE lote/, [{ lote: 50 }, { lote: 51 }]],
			[/^SELECT COUNT\(\*\) qtd FROM contabil_lote_mvto/, [{ qtd: 8 }]],
		]);
		const res = resposta();
		await controller.estornar({ params: { id: '10' }, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ lotes: [50, 51], lancamentos: 8 });
		const naTransacao = mockEstado.executados.filter((e) => e.transaction);
		const ordem = naTransacao.map((e) => e.sql.slice(0, 80));
		expect(ordem).toEqual([
			expect.stringMatching(/^SELECT CODIGO FROM contabil_competencia .* FOR UPDATE/),
			expect.stringMatching(/^SELECT TIPO_COMPETENCIA/),
			expect.stringMatching(/^SELECT MAX\(EXERCICIO/),
			expect.stringMatching(/^SELECT DISTINCT m\.LIG_ID_LOTE/),
			expect.stringMatching(/^SELECT COUNT\(\*\) qtd/),
			expect.stringMatching(/^DELETE FROM contabil_lote_mvto/),
			expect.stringMatching(/^UPDATE contabil_lote_mvto m JOIN/),
			expect.stringMatching(/^DELETE FROM contabil_lote WHERE/),
			expect.stringMatching(/^UPDATE contabil_saldos/),
			expect.stringMatching(/^UPDATE contabil_lote SET/),
			expect.stringMatching(/^UPDATE contabil_competencia SET STATUS = 'A', DATA_ENCER/),
		]);
		expect(naTransacao[5].replacements).toMatchObject({ meses: [3] });
		expect(naTransacao[5].replacements.lotes).toEqual([50, 51]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', descricao: expect.stringContaining('estorno do encerramento') }));
	});

	test('há competência encerrada depois: 409 e nada muda', async () => {
		responder([
			[/FROM contabil_competencia cc LEFT JOIN empresas/, [linha({ situacao: 'E' })]],
			[/^SELECT MAX\(EXERCICIO/, [{ ultima: 202605 }]],
		]);
		const res = resposta();
		await controller.estornar({ params: { id: '10' }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toContain('última competência encerrada da empresa (05/2026)');
		expect(mockEstado.executados.some((e) => /^(UPDATE|DELETE)/.test(e.sql))).toBe(false);
	});

	test('anual: reabre os meses do ano encerrados juntos', async () => {
		let leitura = 0;
		responder([
			[/FROM contabil_competencia cc LEFT JOIN empresas/, () => [linha(leitura++ === 0 ? { situacao: 'E', mes: 12 } : { mes: 12 })]],
			[/^SELECT TIPO_COMPETENCIA/, [{ tipo: 'A' }]],
			[/^SELECT MAX\(l\.COMPETENCIA\)/, [{ mes: 9 }]],
			[/^SELECT COMPETENCIA mes/, [{ mes: 10 }, { mes: 11 }, { mes: 12 }]],
			[/^SELECT MAX\(EXERCICIO/, [{ ultima: 202612 }]],
		]);
		const r = await servico.estornar({}, '10');
		expect(r.meses).toEqual(['10/2026', '11/2026', '12/2026']);
		const update = mockEstado.executados.find((e) => e.sql.startsWith('UPDATE contabil_competencia'));
		expect(update.replacements.meses).toEqual([10, 11, 12]);
	});

	test('sem lotes de encerramento: não exclui nada, só reabre', async () => {
		let leitura = 0;
		responder([[/FROM contabil_competencia cc LEFT JOIN empresas/, () => [linha(leitura++ === 0 ? { situacao: 'E' } : {})]]]);
		const r = await servico.estornar({}, '10');
		expect(r.lotes).toEqual([]);
		expect(mockEstado.executados.some((e) => e.sql.startsWith('DELETE'))).toBe(false);
		expect(mockEstado.executados.some((e) => e.sql.startsWith('UPDATE contabil_competencia'))).toBe(true);
	});

	test('sem a 176.01: 403 com o caminho da Apuração de Resultados', async () => {
		mockEstado.permissoes = new Set(['163.01']);
		const res = resposta();
		await controller.estornar({ params: { id: '10' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('176 - Apuração de Resultados');
	});
});
