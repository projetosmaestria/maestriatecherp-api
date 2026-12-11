/*
 * Testes de Contábil > Histórico contábil (services/contabil/historico.js e controllers/contabil/historico.js), sem
 * banco: validação (descrição obrigatória, longa, repetida sem diferenciar maiúsculas, caracteres fora do latin1,
 * código relacional), aviso de código relacional repetido, busca rápida, contagens só das empresas liberadas,
 * exclusão tudo ou nada (409 com o uso, inclusive de empresas não liberadas) e 403 sem a permissão 172.01.
 * Rodar: npx jest test/contabil/historico
 */
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['172.01']) };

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
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `\`demo_${sufixo}\``, prefixo: () => 'demo' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/historico');
const controller = require('../../controllers/contabil/historico');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

// Cada consulta devolve a primeira resposta cuja expressão casa com o SQL (na ordem cadastrada)
function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements) : resposta;
		}
		return opcoes.type === 'INSERT' ? [0, 1] : [];
	});
}

const linha = (dados = {}) => ({
	id: 10, descricao: 'Recebimento de aluguel', cod_relacional: '191', imprimir_descricao: 'N',
	data_cadastro: '2026-03-01', data_alteracao: null, relacional_repetido: 'N', ...dados,
});
const LER = /FROM contabil_historico h WHERE h\.ID_HISTORICO = :codigo/;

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
	mockEstado.permissoes = new Set(['172.01']);
});

describe('lerDados', () => {
	test('descrição obrigatória e limpa, código relacional até 20, imprimir S/N', () => {
		expect(servico.lerDados({}).problemas).toEqual(['Informe a descrição.']);
		expect(servico.lerDados({ descricao: '  Juros   pagos  ', cod_relacional: ' 12 ', imprimir_descricao: 's' }))
			.toEqual({ dados: { descricao: 'Juros pagos', cod_relacional: '12', imprimir_descricao: 'S' }, problemas: [] });
		expect(servico.lerDados({ descricao: 'x'.repeat(256), cod_relacional: '1'.repeat(21), imprimir_descricao: 'X' }).problemas).toEqual([
			'A descrição pode ter até 255 caracteres (informados: 256).',
			'O código relacional pode ter até 20 caracteres (informados: 21).',
			'Informe se a descrição deve ser impressa antes do complemento (S ou N).',
		]);
	});

	test('código relacional "0" é o mesmo que vazio (padrão do desktop)', () => {
		expect(servico.lerDados({ descricao: 'A', cod_relacional: '0' }).dados.cod_relacional).toBe('');
	});

	test('caracteres que o latin1 do banco não guarda', () => {
		expect(servico.lerDados({ descricao: 'Pagamento “PIX” — tarifa €' }).problemas).toEqual([]);
		expect(servico.lerDados({ descricao: 'Pagamento ✓ 😀' }).problemas)
			.toEqual(['A descrição tem caractere(s) que o banco não aceita: ✓ 😀. Troque por outro(s).']);
	});
});

describe('busca rápida e ordem', () => {
	test('número procura também o código; % e _ escapados', () => {
		expect(servico.condicaoTexto('12')).toEqual({
			sql: 'h.ID_HISTORICO = :busca_codigo OR h.DESCRICAO LIKE :busca_texto OR h.COD_RELACIONAL LIKE :busca_texto',
			repl: { busca_texto: '%12%', busca_codigo: 12 },
		});
		expect(servico.condicaoTexto('juros_1%').repl).toEqual({ busca_texto: '%juros\\_1\\%%' });
		expect(servico.condicaoTexto('  ')).toBeNull();
	});

	test('ordem padrão alfabética e coluna desconhecida ignorada', () => {
		expect(servico.ordenacao('', [])).toBe('h.DESCRICAO ASC, h.ID_HISTORICO ASC');
		expect(servico.ordenacao(JSON.stringify([{ campo: 'codigo', ordem: 'desc' }]), [])).toMatch(/^h\.ID_HISTORICO DESC/);
		expect(servico.ordenacao(JSON.stringify([{ campo: 'x; DROP', ordem: 'desc' }]), [])).toBe('h.DESCRICAO ASC, h.ID_HISTORICO ASC');
	});
});

describe('listagem', () => {
	test('contagem de lançamentos só nas empresas liberadas', async () => {
		mockEstado.liberadas = [1, 3];
		responder([[/SELECT COUNT\(\*\) total/, [{ total: 1 }]], [/FROM contabil_historico h WHERE/, [linha({ col_lancamentos: 4 })]]]);
		const r = await servico.listar({}, { colunas: 'descricao,lancamentos', imprimir_descricao: 'N' }, { permitido: () => true });
		expect(r).toEqual({ total: 1, data: [expect.objectContaining({ numero: 10, descricao: 'Recebimento de aluguel', col_lancamentos: 4 })] });
		const select = mockEstado.executados[1].sql;
		expect(select).toContain('AND l.FILIAL IN (1,3)) `col_lancamentos`');
		expect(select).not.toContain('__FILIAIS_LOTE__');
		expect(mockEstado.executados[0].sql).toContain(":imprimir");
	});

	test('filtro avançado com contagem de lançamentos também segue as empresas', async () => {
		mockEstado.liberadas = [2];
		responder([[/SELECT COUNT\(\*\) total/, [{ total: 0 }]]]);
		await servico.listar({}, { somente_total: '1', avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'lancamentos', operador: 'maior', valor: 0 }] }) }, { permitido: () => true });
		expect(mockEstado.executados[0].sql).toContain('AND l.FILIAL IN (2)');
	});

	test('filtro avançado inválido: 422', async () => {
		responder([]);
		await expect(servico.listar({}, { avancado: '{"op":"E","itens":[{"campo":"inexistente","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('inclusão e alteração', () => {
	test('descrição repetida (outras maiúsculas): 422 com o histórico existente', async () => {
		responder([[/LOWER\(TRIM\(DESCRICAO\)\) = LOWER\(:descricao\)/, [{ id: 7, descricao: 'Juros pagos' }]]]);
		await expect(servico.incluir({}, { descricao: 'JUROS PAGOS' })).rejects.toMatchObject({
			tipo: 'invalido',
			message: 'Já existe o histórico "Juros pagos" (código 7). A descrição não pode se repetir, nem com outras maiúsculas e minúsculas.',
		});
	});

	test('inclui com PADRAO S, código relacional vazio gravado como 0, e avisa o código repetido', async () => {
		responder([
			[/LOWER\(TRIM\(DESCRICAO\)\)/, []],
			[/INSERT INTO contabil_historico/, [11, 1]],
			[LER, [linha({ id: 11, cod_relacional: '191', relacional_repetido: 'S' })]],
			[/WHERE TRIM\(COD_RELACIONAL\) = :relacional/, [{ id: 10, descricao: 'Recebimento de aluguel' }]],
		]);
		const r = await servico.incluir({}, { descricao: 'Aluguel recebido', cod_relacional: '191', imprimir_descricao: 'S' });
		const insert = mockEstado.executados.find((e) => e.sql.startsWith('INSERT'));
		expect(insert.sql).toContain("VALUES (:descricao, 'S', :hoje, :relacional, :imprimir)");
		expect(insert.replacements).toMatchObject({ descricao: 'Aluguel recebido', relacional: '191', imprimir: 'S' });
		expect(r.aviso).toBe('O código relacional 191 também está em 10 - Recebimento de aluguel. Na exportação contábil, esses históricos saem com o mesmo código.');

		mockEstado.executados = [];
		await servico.incluir({}, { descricao: 'Sem código' });
		expect(mockEstado.executados.find((e) => e.sql.startsWith('INSERT')).replacements.relacional).toBe('0');
	});

	test('alteração grava a data de alteração e não conta o próprio como repetido', async () => {
		responder([
			[LER, [linha()]],
			[/LOWER\(TRIM\(DESCRICAO\)\)/, (sql, r) => (r.codigo === 10 ? [] : [{ id: 10 }])],
		]);
		const { antes, depois } = await servico.alterar({}, 10, { descricao: 'Recebimento de aluguel', cod_relacional: '191' });
		expect(antes.numero).toBe(10);
		expect(depois.numero).toBe(10);
		const update = mockEstado.executados.find((e) => e.sql.startsWith('UPDATE'));
		expect(update.sql).toContain('DATA_ALTERACAO = :hoje');
	});

	test('alteração de histórico inexistente: 404', async () => {
		responder([]);
		await expect(servico.alterar({}, 99, { descricao: 'X' })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('uso e exclusão', () => {
	const usoRegras = (extra = []) => [
		[LER, (sql, r) => [linha({ id: r.codigo, descricao: `Histórico ${r.codigo}` })]],
		[/FROM contabil_lote_mvto m LEFT JOIN contabil_lote l/, [{ codigo: 10, total: 5, visiveis: 3 }]],
		[/FROM contabil_lote l WHERE l\.LIG_ID_HISTORICO IN/, []],
		[/FROM contabil_parametros p WHERE p\.ID_HISTO_/, [{ codigo: 10, total: 1, visiveis: 1 }]],
		[/FROM contabil_param_imobiliaria_historico i/, []],
		[/ct_mvto c WHERE c\.LIG_ID_HISTORICO IN/, [{ codigo: 10, total: 2, visiveis: 2 }]],
		...extra,
	];

	test('uso separa o que é das empresas liberadas', async () => {
		mockEstado.liberadas = [1];
		responder(usoRegras());
		const mapa = await servico.uso({}, [10, 11]);
		expect(mapa.get(10)).toEqual({ lancamentos: 3, lotes: 0, contas: 2, parametros: 1, imobiliaria: 0, outras: 2 });
		expect(mapa.get(11)).toEqual({ lancamentos: 0, lotes: 0, contas: 0, parametros: 0, imobiliaria: 0, outras: 0 });
		expect(mockEstado.executados[0].sql).toContain('CASE WHEN 1 = 1 AND l.FILIAL IN (1) THEN 1 ELSE 0 END');
		expect(servico.descreverUso(mapa.get(10))).toEqual([
			'3 lançamento(s) contábil(eis)', '2 conta(s) movimento', '1 parâmetro(s) da integração contábil',
			'2 registro(s) de empresas não liberadas para você',
		]);
	});

	test('tudo ou nada: 409 com o uso e nada excluído', async () => {
		responder(usoRegras());
		await expect(servico.excluir({}, '10,11')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [expect.objectContaining({ numero: 10, nome: 'Histórico 10' })] },
		});
		expect(mockEstado.executados.some((e) => e.sql.startsWith('DELETE'))).toBe(false);
	});

	test('sem uso: exclui todos', async () => {
		responder([[LER, (sql, r) => [linha({ id: r.codigo })]]]);
		const excluidos = await servico.excluir({}, '11,12');
		expect(excluidos.map((r) => r.numero)).toEqual([11, 12]);
		const del = mockEstado.executados.find((e) => e.sql.startsWith('DELETE'));
		expect(del.replacements).toEqual({ codigos: [11, 12] });
	});

	test('código inexistente: 404 e nada excluído', async () => {
		responder([[LER, (sql, r) => (r.codigo === 11 ? [linha({ id: 11 })] : [])]]);
		await expect(servico.excluir({}, '11,99')).rejects.toMatchObject({ tipo: 'nao_encontrado', message: 'Histórico(s) não encontrado(s): 99. Nada foi excluído.' });
	});

	test('leitura mostra contas movimento e parâmetros por empresa', async () => {
		responder(usoRegras([
			[/SELECT c\.CODIGO codigo, TRIM\(c\.NOME\) nome/, [{ codigo: 5, nome: 'Banco Demo', ativa: 'S', recebimento: 1, pagamento: 0 }]],
			[/SELECT p\.FILIAL filial/, [{ filial: 1, empresa: 'Empresa Demo', ID_HISTO_JUROS_PAGOS: 10, ID_HISTO_MULTAS_PAGOS: 10, ID_HISTO_NFSE_PIS: 3 }]],
		]));
		const r = await servico.ler({}, 10);
		expect(r.uso.contas_movimento).toEqual([{ codigo: 5, numero: 5, nome: 'Banco Demo', ativa: true, uso: 'recebimento' }]);
		expect(r.uso.parametros).toEqual([{ filial: 1, empresa: 'Empresa Demo', campos: ['Juros pagos', 'Multas pagas'] }]);
		expect(r.uso.em_uso).toBe(true);
	});
});

describe('controller', () => {
	test('403 sem a 172.01, com o caminho da permissão', async () => {
		mockEstado.permissoes = new Set();
		responder([]);
		for (const [metodo, req] of [['create', { body: { descricao: 'A' } }], ['update', { params: { id: 1 }, body: {} }], ['delete', { params: { id: '1' } }]]) {
			const res = resposta();
			await controller[metodo](req, res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.permissao).toBe('172.01');
			expect(res.corpo.message).toContain('172 - Histórico Contábil');
		}
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('inclusão registra a auditoria e devolve o aviso', async () => {
		responder([
			[/LOWER\(TRIM\(DESCRICAO\)\)/, []],
			[/INSERT INTO contabil_historico/, [11, 1]],
			[LER, [linha({ id: 11, cod_relacional: null })]],
		]);
		const res = resposta();
		await controller.create({ body: { descricao: 'Recebimento de aluguel' } }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ numero: 11, aviso: null });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'contabil_historico', registroId: 11, acao: 'I', descricao: 'Recebimento de aluguel',
		}));
	});

	test('exclusão em uso: 409 com os bloqueados', async () => {
		responder([
			[LER, [linha()]],
			[/FROM contabil_lote_mvto m LEFT JOIN contabil_lote l/, [{ codigo: 10, total: 1, visiveis: 1 }]],
		]);
		const res = resposta();
		await controller.delete({ params: { id: '10' } }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toBe('Nenhum histórico foi excluído. Em uso: 10 - Recebimento de aluguel: 1 lançamento(s) contábil(eis).');
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});
