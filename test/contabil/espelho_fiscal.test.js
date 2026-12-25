/*
 * Testes de Contábil e Escrita > Escrita fiscal > Espelho fiscal (services/contabil/espelho_fiscal.js e
 * controllers/contabil/espelho_fiscal.js), sem banco:
 *   - período e empresas (422, empresa não liberada);
 *   - sincronização: o mesmo filtro na contagem e na cópia, só os itens das notas novas, colunas pelo nome,
 *     recuperação de ST só com a 381.02;
 *   - comparação com o faturamento campo a campo;
 *   - atualizar e excluir: 404 para nota fora do espelho, 409 com SPED já gerado até confirmar, tudo numa transação;
 *   - controller: permissões 381.01, 382.02, 382.03 e 382.05 (403 com o caminho) e o log por nota.
 * Rodar: npx jest test/contabil/espelho_fiscal
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = { executados: [], liberadas: null, permissoes: new Set() };

jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "\\'")}'` };
	m.transaction = jest.fn(async (fn) => fn({ id: 'tx', sequelize: m }));
	return m;
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_documentos', () => ({ _interno: { lerTributos: jest.fn(async () => ({ itens: [], servicos: [], totais: {} })) } }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/espelho_fiscal');
const controller = require('../../controllers/contabil/espelho_fiscal');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements, transaction: opcoes.transaction });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements || {}) : resposta;
		}
		if (/^(INSERT|DELETE|UPDATE)/.test(texto)) return [{ affectedRows: 0 }];
		return [];
	});
}
const executados = (re) => mockEstado.executados.filter((e) => re.test(e.sql));
function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const req = (dados = {}) => ({ userId: 1, query: {}, params: {}, body: {}, ...dados });
// Colunas comuns entre a origem e o espelho
const COLUNAS = [/FROM information_schema\.COLUMNS o JOIN information_schema\.COLUMNS e/, [{ c: 'CODIGO' }, { c: 'CHAVE_MVTO' }]];
const SEM_SPED = [/FROM demo_principal\.cad_sped/, []];
const COM_ST = [/information_schema\.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'recuperacao_st'/, [{ n: 1 }]];

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['381.01', '381.02', '382.01', '382.02', '382.03', '382.05']);
});

describe('período e empresas', () => {
	test('mês, datas e limite de 366 dias', () => {
		const p = [];
		expect(servico.lerPeriodo({ mes: '2026-02' }, p)).toEqual({ inicio: '2026-02-01', fim: '2026-02-28' });
		expect(servico.lerPeriodo({ data_inicial: '01/07/2026', data_final: '2026-09-30' }, p)).toEqual({ inicio: '2026-07-01', fim: '2026-09-30' });
		expect(p).toEqual([]);
		servico.lerPeriodo({ mes: '2026-13' }, p);
		servico.lerPeriodo({ data_inicial: '2026-01-01', data_final: '2027-06-01' }, p);
		expect(p).toEqual(['Mês inválido: use o formato mm/aaaa.', 'O período pode ter no máximo 366 dias.']);
	});

	test('sem empresa ou com empresa não liberada: 422 com todos os problemas', async () => {
		responder([]);
		await expect(servico.pendentes(req(), { mes: 'x' })).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('Escolha ao menos uma empresa.') });
		mockEstado.liberadas = [2];
		await expect(servico.pendentes(req(), { filiais: '1,2', mes: '2026-08' })).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('Empresa não liberada para você: 1') });
	});
});

describe('sincronização', () => {
	test('mesmo filtro na seleção, cópia só das notas novas pelas colunas comuns e recuperação de ST', async () => {
		responder([
			COLUNAS, COM_ST,
			[/^SELECT N\.CODIGO codigo, N\.FILIAL filial, [\s\S]+ data FROM demo_principal\.cad_nf N/, [{ codigo: 10, filial: 1, data: '2026-08-02' }, { codigo: 11, filial: 1, data: '2026-08-03' }]],
			[/^SELECT N\.ID_CTE codigo, N\.LIG_ID_FILIAL filial, [\s\S]+ data FROM demo_principal\.cad_cte N/, []],
			[/^INSERT IGNORE INTO demo_principal\.`cad_nf_espelho`/, [{ affectedRows: 2 }]],
			[/^INSERT IGNORE INTO demo_principal\.`mvto_produtos_espelho`/, [{ affectedRows: 5 }]],
			[/^INSERT INTO demo_sped_efd\.recuperacao_st/, [{ affectedRows: 3 }]],
		]);
		const r = await servico.sincronizar(req(), { filiais: [1], mes: '2026-08' }, { recuperacaoSt: true });
		expect(r).toMatchObject({ notas: 2, codigos: [10, 11], itens: 5, recuperacao_st: 3, ctes: 0 });
		const [selecao] = executados(/^SELECT N\.CODIGO codigo, N\.FILIAL filial, [\s\S]+ data FROM demo_principal\.cad_nf N/);
		expect(selecao.sql).toContain("S.GERAR = 'S' AND N.ERRO_GRAV <> 'S' AND N.NUMERO_NF <> 0");
		expect(selecao.sql).toContain('NOT EXISTS (SELECT 1 FROM demo_principal.cad_nf_espelho E WHERE E.CODIGO = N.CODIGO)');
		expect(selecao.replacements).toMatchObject({ filiais: [1], inicio: '2026-08-01', fim: '2026-08-31' });
		const [itens] = executados(/^INSERT IGNORE INTO demo_principal\.`mvto_produtos_espelho`/);
		expect(itens.sql).toContain('(`CODIGO`, `CHAVE_MVTO`) SELECT `CODIGO`, `CHAVE_MVTO` FROM demo_principal.`mvto_produtos` WHERE CHAVE_MVTO IN (:codigos) AND TIPO = \'F\'');
		expect(itens.replacements.codigos).toEqual([10, 11]);
		expect(itens.transaction).toEqual(expect.objectContaining({ id: 'tx' }));
		const [st] = executados(/^INSERT INTO demo_sped_efd\.recuperacao_st/);
		expect(st.sql).toContain('NF.DATA_EMISSAO <= :fim');
		expect(st.sql).toContain("M.TIPO = 'F'");
	});

	test('sem a 381.02 a recuperação de ST não é gerada e a mensagem avisa', async () => {
		mockEstado.permissoes.delete('381.02');
		responder([COLUNAS, COM_ST, [/^SELECT N\.CODIGO codigo FROM/, []]]);
		const res = resposta();
		await controller.sincronizar(req({ body: { filiais: [1], mes: '2026-08' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.message).toContain('o espelho já está em dia');
		expect(res.corpo.message).toContain('falta a permissão 381.02');
		expect(executados(/recuperacao_st \(/)).toHaveLength(0);
	});

	test('sem a 381.01: 403 com o caminho', async () => {
		mockEstado.permissoes.delete('381.01');
		responder([]);
		const res = resposta();
		await controller.sincronizar(req({ body: { filiais: [1], mes: '2026-08' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '381.01', message: expect.stringContaining('381 - Sincronizar Notas') });
		expect(principal.transaction).not.toHaveBeenCalled();
	});
});

describe('comparação com o faturamento', () => {
	const linha = (dados = {}) => ({
		O_CODIGO: 5, E_TOTAL_NF: 100, O_TOTAL_NF: 100, E_VALOR_ICMS: 12, O_VALOR_ICMS: 12, E_DATA_SAIDA_ENTRADA: '2026-08-10',
		O_DATA_SAIDA_ENTRADA: '2026-08-10', itens: 2, itens_espelho: 2, total_itens: 100, total_itens_espelho: 100, ...dados,
	});
	test('igual: nenhuma diferença', () => expect(servico.compararNota(linha())).toEqual([]));
	test('campo a campo, com os valores formatados', () => {
		expect(servico.compararNota(linha({ O_VALOR_ICMS: 0, O_DATA_SAIDA_ENTRADA: '2026-09-01', itens: 3 }))).toEqual([
			{ campo: 'data_saida_entrada', rotulo: 'Data de entrada/saída', espelho: '10/08/2026', faturamento: '01/09/2026' },
			{ campo: 'valor_icms', rotulo: 'Valor do ICMS', espelho: '12,00', faturamento: '0,00' },
			{ campo: 'itens', rotulo: 'Quantidade de itens', espelho: '2', faturamento: '3' },
		]);
	});
	test('nota excluída do faturamento', () => {
		expect(servico.compararNota(linha({ O_CODIGO: null }))).toEqual([{ campo: 'nota', rotulo: 'Nota', espelho: 'no espelho', faturamento: 'excluída do faturamento' }]);
	});
});

describe('atualizar e excluir', () => {
	const nota = (codigo, dados = {}) => ({ codigo, filial: 1, numero: 800 + codigo, data: '2026-08-10', total_nf: 100, valor_icms: 12, cancelada: 'N', ...dados });
	const escolhidas = (lista) => [/^SELECT E\.CODIGO codigo, E\.FILIAL filial, E\.NUMERO_NF numero/, (t, r) => lista.filter((x) => r.codigos.includes(x.codigo))];

	test('nota fora do espelho: 404, nada é apagado', async () => {
		responder([escolhidas([nota(1)])]);
		await expect(servico.excluir(req(), { codigos: '1,2' })).rejects.toMatchObject({ tipo: 'nao_encontrado', message: expect.stringContaining('A nota 2 não está no espelho') });
		expect(executados(/^DELETE/)).toHaveLength(0);
	});

	test('mês com SPED gerado: 409 até confirmar', async () => {
		responder([escolhidas([nota(1)]), [/FROM demo_principal\.cad_sped/, [{ filial: 1, ano: 2026, mes: 8, data: '2026-09-08' }]]]);
		const res = resposta();
		await controller.excluir(req({ body: { codigos: [1] } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo).toMatchObject({ tipo: 'sped_gerado', confirmar: 'confirmar_sped', message: expect.stringContaining('08/2026 (empresa 1, gerado em 08/09/2026)') });
		expect(executados(/^DELETE/)).toHaveLength(0);

		const res2 = resposta();
		await controller.excluir(req({ body: { codigos: [1], confirmar_sped: true } }), res2);
		expect(res2.statusCode).toBe(200);
		expect(executados(/^DELETE FROM demo_principal\.`(cad_nf|mvto_produtos|mvto_tributos|mvto_servicos)_espelho`/)).toHaveLength(4);
		expect(auditoria.registrarLote).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ tabela: 'cad_nf_espelho', registroId: 1, acao: 'E' })]);
	});

	test('atualizar: recopia a que está no faturamento e retira a excluída', async () => {
		responder([
			COLUNAS, SEM_SPED,
			[/FROM demo_principal\.cad_nf_espelho E LEFT JOIN demo_principal\.cad_nf O/, (t, r) => r.codigos.map((c) => ({ codigo: c, O_CODIGO: c === 1 ? 1 : null, E_VALOR_ICMS: 12, O_VALOR_ICMS: 10 }))],
			escolhidas([nota(1), nota(2)]),
			[/^SELECT CODIGO codigo FROM demo_principal\.cad_nf WHERE CODIGO IN/, [{ codigo: 1 }]],
		]);
		const res = resposta();
		await controller.atualizar(req({ body: { codigos: [1, 2] } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.notas.map((x) => [x.codigo, x.acao])).toEqual([[1, 'atualizada'], [2, 'removida']]);
		expect(res.corpo.message).toBe('1 nota(s) atualizada(s) pelo faturamento e 1 retirada(s) do espelho por não existirem mais no faturamento.');
		const copia = executados(/^INSERT IGNORE INTO demo_principal\.`cad_nf_espelho`/);
		expect(copia[0].replacements.codigos).toEqual([1]);
		const log = auditoria.registrarLote.mock.calls[0][1];
		expect(log.map((l) => [l.registroId, l.acao])).toEqual([[1, 'A'], [2, 'E']]);
		expect(log[0].depois.origem).toContain('Valor do ICMS: 12,00 → 10,00');
	});

	test('permissões 382.03, 382.02 e 382.05', async () => {
		mockEstado.permissoes = new Set();
		responder([]);
		for (const [acao, codigo] of [['excluir', '382.03'], ['excluirPeriodo', '382.02'], ['atualizar', '382.05']]) {
			const res = resposta();
			await controller[acao](req({ body: { codigos: [1], filiais: [1], mes: '2026-08' } }), res);
			expect(res.statusCode).toBe(403);
			expect(res.corpo.permissao).toBe(codigo);
		}
		expect(principal.transaction).not.toHaveBeenCalled();
	});

	test('excluir período sem notas: 422', async () => {
		responder([SEM_SPED]);
		await expect(servico.excluirPeriodo(req(), { filiais: [1], mes: '2026-08' })).rejects.toMatchObject({ tipo: 'vazio' });
	});
});

describe('listagem', () => {
	test('filtros da tela, empresas liberadas e banco nas expressões do catálogo', async () => {
		mockEstado.liberadas = [1];
		responder([[/^SELECT COUNT\(\*\) total/, [{ total: 0 }]]]);
		await servico.listar(req(), { filial: '1', mes: '2026-08', ent_sai: 'e', faturamento: 'DX', texto: '808' }, { permitido: () => true });
		const [contagem] = mockEstado.executados;
		expect(contagem.sql).toContain('N.FILIAL = :filial');
		expect(contagem.sql).toContain('N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim');
		expect(contagem.sql).toContain('T.ENT_SAI = :ent_sai');
		expect(contagem.sql).toContain('FROM demo_principal.cad_nf o WHERE o.CODIGO = N.CODIGO');
		expect(contagem.sql).toContain('AND N.FILIAL IN (1)');
		expect(contagem.replacements).toMatchObject({ filial: 1, ent_sai: 'E', faturamento: ['D', 'X'], busca_num: 808 });
	});
});
