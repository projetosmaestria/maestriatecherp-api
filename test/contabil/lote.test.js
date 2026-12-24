/*
 * Testes de Contábil > Lote de lançamentos (services/contabil/lote.js e controllers/contabil/lote.js), sem banco:
 * leitura do que vem da tela (valor "1.234,56", data, obrigatórios), busca rápida, validação com a lista completa
 * (totalizadora, mesma conta, conta fora do plano, competência encerrada, total de conferência), lote da integração
 * (lançamento antigo sem mudança passa, vínculos preservados, empresa não muda), alteração e exclusão barradas no lote
 * encerrado, exclusão tudo ou nada (409) e as permissões 164.02/.03/.04/.06 (403 com o caminho).
 * Rodar: npx jest test/contabil/lote
 */
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['164.01', '164.02', '164.03', '164.04', '164.06']) };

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
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}` }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/lote');
const controller = require('../../controllers/contabil/lote');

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
// Envio guardado antes de o lançamento exportado voltar para a fila (services/contabil/cordilheira/envios.js)
const ehEnvio = (e) => /^INSERT IGNORE INTO contabil_lote_exportacao_envio/.test(e.sql);
function esperarEnvioAntes(comando) {
	const sql = mockEstado.executados.map((e) => e.sql);
	const envio = sql.findIndex((s) => ehEnvio({ sql: s }));
	expect(envio).toBeGreaterThanOrEqual(0);
	expect(envio).toBeLessThan(sql.findIndex((s) => s.startsWith(comando)));
}
const gravacoes = () => mockEstado.executados.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql) && !ehEnvio(e));

// Lote como o SELECT_BASE devolve
const loteBanco = (dados = {}) => ({
	codigo: 50, filial: 1, empresa_nome: 'Empresa Demo', exercicio: 2026, mes: 11, competencia_codigo: 35,
	data_lancamento: '2026-11-30', data_cadastro: '2026-11-30', data_alteracao: '2026-11-30', data_recalculo: null,
	situacao: 'A', historico: 'Folha de pagamento', modulo: 'M', titulo: 0, cod_baixa: 0, baixa_multipla: 'N',
	total_informado: 100, total: 100, competencia_encerrada: 'N', lancamentos_encerrados: 0, qtd_lancamentos: 1,
	conta_debito: 17, conta_credito: 9102, qtd_exportados: 0, ...dados,
});
// Lançamento como a consulta dos lançamentos devolve
const mvtoBanco = (dados = {}) => ({
	lote: 50, id: 501, conta_debito: 17, conta_credito: 9102, valor: 100, complemento: 'Salários', historico_codigo: 0,
	tipo: 'D', titulo: 0, cod_baixa: 0, documento: '', situacao: 'A', lote_exportacao: 0, servico: 0, ordem: 0,
	exercicio: 2026, mes: 11, debito_no_plano: 'S', credito_no_plano: 'S', ...dados,
});
const PLANO = [
	{ codigo: 1, tipo: 'T', nome: 'Receitas' },
	{ codigo: 17, tipo: 'O', nome: 'Salários' },
	{ codigo: 22, tipo: 'O', nome: 'Aluguel' },
	{ codigo: 9102, tipo: 'O', nome: 'Banco conta movimento' },
	{ codigo: 9103, tipo: 'O', nome: 'Aluguéis a receber' },
];
const planoDe = (texto, r) => PLANO.filter((c) => (r.codigos || []).includes(c.codigo));

const regrasBase = ({ lote = loteBanco(), mvtos = [mvtoBanco()], competencia = { codigo: 35, exercicio: 2026, mes: 11, situacao: 'A' } } = {}) => [
	[/FROM contabil_lote lo LEFT JOIN empresas e ON e\.FILIAL = lo\.FILIAL WHERE lo\.ID_LOTE = :codigo/, () => (lote ? [lote] : [])],
	[/FROM contabil_lote_mvto m LEFT JOIN contabil_historico/, () => mvtos],
	[/FROM plano_contabil WHERE CODIGO IN/, []],
	[/SELECT CODIGO codigo, TIPO tipo, TRIM\(NOME\) nome FROM plano_financeiro/, planoDe],
	[/FROM plano_financeiro WHERE CODIGO IN \(:codigos\)$/, (t, r) => PLANO.filter((c) => r.codigos.includes(c.codigo)).map((c) => ({ codigo: c.codigo, cod_contabil: '', nome: c.nome }))],
	[/SELECT FILIAL FROM empresas WHERE FILIAL = :filial/, (t, r) => (r.filial === 99 ? [] : [{ FILIAL: r.filial }])],
	[/FROM contabil_competencia WHERE CODIGO = :codigo AND FILIAL = :filial/, (t, r) => (competencia && r.codigo === competencia.codigo && r.filial === 1 ? [competencia] : [])],
	[/FROM contabil_historico WHERE ID_HISTORICO IN/, (t, r) => r.codigos.filter((c) => c === 9201).map((c) => ({ codigo: c, descricao: 'Recebimento de aluguel' }))],
	[/FROM contabil_lote WHERE ID_LOTE = :codigo FOR UPDATE/, () => [{ situacao: 'A', filial: 1, exercicio: 2026, mes: 11 }]],
	[/SELECT 1 x FROM contabil_competencia/, []],
	[/TRIM\(DOCUMENTO\) documento FROM demo_financeiro\.ct_receb/, [{ documento: 'DOC-NOVO' }]],
	[/FROM demo_financeiro\.ct_receb r LEFT JOIN/, []],
];

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

const corpoValido = (dados = {}) => ({
	filial: 1, competencia: 35, data_lancamento: '2026-11-30', historico: 'Folha de pagamento',
	lancamentos: [{ conta_debito: 17, conta_credito: 9102, valor: '1.234,56', complemento: 'Salários' }], ...dados,
});

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['164.01', '164.02', '164.03', '164.04', '164.06']);
});

describe('leitura do que vem da tela', () => {
	test('valor em reais com vírgula, data válida e obrigatórios', () => {
		expect(servico.lerValor('1.234,56')).toBe(1234.56);
		expect(servico.lerValor('1234.56')).toBe(1234.56);
		expect(servico.lerValor(10)).toBe(10);
		expect(servico.lerValor('abc')).toBeNaN();
		expect(servico.lerData('2026-02-30')).toBeNull();
		expect(servico.lerData('1899-12-30')).toBeNull();
		expect(servico.lerData('2026-11-30')).toBe('2026-11-30');
		expect(servico.lerDados({}).problemas).toEqual([
			'Informe a empresa.', 'Escolha a competência.', 'Informe a data do lançamento.', 'Informe o histórico do lote.',
			'Inclua ao menos um lançamento no lote.',
		]);
	});

	test('histórico sem espaços repetidos e total de conferência', () => {
		const { dados, problemas } = servico.lerDados(corpoValido({ historico: '  Folha   de  pagamento ', total_conferencia: '1.234,56' }));
		expect(problemas).toEqual([]);
		expect(dados.historico).toBe('Folha de pagamento');
		expect(dados.total_conferencia).toBe(1234.56);
		expect(dados.lancamentos[0]).toMatchObject({ posicao: 1, id: 0, conta_debito: 17, conta_credito: 9102, valor: 1234.56 });
	});
});

describe('busca rápida', () => {
	test('data, competência, número e texto', () => {
		expect(servico.condicaoTexto('30/11/2026').repl).toEqual({ busca_data: '2026-11-30' });
		expect(servico.condicaoTexto('11/2026').repl).toEqual({ busca_mes: 11, busca_ano: 2026 });
		expect(servico.condicaoTexto('1193').sql).toContain('m.CHAVE_MVTO = :busca_num');
		expect(servico.condicaoTexto('50%_x').repl).toEqual({ busca_texto: '%50\\%\\_x%' });
		expect(servico.condicaoTexto(' ')).toBeNull();
	});
});

describe('validação', () => {
	test('lista todos os problemas de uma vez', async () => {
		responder(regrasBase({ competencia: { codigo: 35, exercicio: 2025, mes: 12, situacao: 'E' } }));
		const erro = await servico.validar({}, corpoValido({
			total_conferencia: '5',
			lancamentos: [
				{ conta_debito: 9102, conta_credito: 9102, valor: '0' },
				{ conta_debito: 1, conta_credito: 99999, valor: '10,00' },
				{ conta_debito: 22, conta_credito: 9102, valor: '1', historico_codigo: 777 },
			],
		})).catch((e) => e);
		expect(erro).toBeInstanceOf(servico.ErroLote);
		expect(erro.tipo).toBe('invalido');
		// A moeda formatada usa espaço não separável depois do "R$"
		expect(erro.detalhes.erros.map((e) => e.replace(/ /g, ' '))).toEqual([
			'A competência 12/2025 está encerrada: escolha uma competência aberta.',
			'O valor do lançamento 1 precisa ser maior que zero.',
			'O lançamento 1 tem a mesma conta a débito e a crédito.',
			'A conta 1 (Receitas) do lançamento 2 é totalizadora: escolha uma conta analítica para o débito.',
			'A conta a crédito 99999 do lançamento 2 não existe no plano financeiro.',
			'O histórico padrão 777 do lançamento 3 não existe.',
			'A soma dos lançamentos (R$ 11,00) não confere com o total de conferência informado (R$ 5,00).',
		]);
	});

	test('empresa inexistente, não liberada e competência de outra empresa', async () => {
		responder(regrasBase());
		const inexistente = await servico.validar({}, corpoValido({ filial: 99 })).catch((e) => e);
		expect(inexistente.detalhes.erros).toContain('A empresa 99 não existe.');
		mockEstado.liberadas = [2];
		const naoLiberada = await servico.validar({}, corpoValido()).catch((e) => e);
		expect(naoLiberada.detalhes.erros[0]).toMatch(/A empresa 1 não está liberada para você/);
		mockEstado.liberadas = null;
		const outra = await servico.validar({}, corpoValido({ competencia: 40 })).catch((e) => e);
		expect(outra.detalhes.erros).toEqual(['A competência escolhida não é da empresa do lote. Escolha de novo.']);
	});

	test('lote da integração: lançamento antigo sem mudança passa; a empresa não muda; id de outro lote recusado', async () => {
		const atual = {
			numero: 50, filial: 1, integracao: true,
			lancamentos: [{ id: 501, conta_debito: { codigo: 9102 }, conta_credito: { codigo: 9103 }, valor: 0, historico_codigo: 9201, complemento: 'Aluguel' }],
		};
		responder(regrasBase());
		// Valor zero gravado pela integração e não mexido: aceito (o desktop também não confere o que não mudou)
		const ok = await servico.validar({}, corpoValido({ lancamentos: [{ id: 501, conta_debito: 9102, conta_credito: 9103, valor: 0, historico_codigo: 9201, complemento: 'Aluguel' }] }), { atual });
		expect(ok.lancamentos[0]).toMatchObject({ mudou: false });
		const erro = await servico.validar({}, corpoValido({
			filial: 2,
			lancamentos: [{ id: 999, conta_debito: 9102, conta_credito: 9103, valor: 5 }],
		}), { atual }).catch((e) => e);
		expect(erro.detalhes.erros).toEqual([
			'O lote 50 foi gerado pela integração na empresa 1: a empresa não pode mudar.',
			'A competência escolhida não é da empresa do lote. Escolha de novo.',
			'O lançamento 1 não pertence a este lote (recarregue a tela).',
		]);
	});
});

describe('inclusão', () => {
	test('grava o lote manual com as contas do único lançamento e o complemento padrão', async () => {
		responder([[/^INSERT INTO contabil_lote \(/, [77, 1]], ...regrasBase({ lote: loteBanco({ codigo: 77 }) })]);
		const res = resposta();
		await controller.create({ body: corpoValido({ lancamentos: [{ conta_debito: 9102, conta_credito: 9103, valor: '2.400,00', historico_codigo: 9201 }] }), userId: 1 }, res);
		expect(res.statusCode).toBe(201);
		const [lote, mvto] = gravacoes();
		expect(lote.sql).toMatch(/^INSERT INTO contabil_lote \(/);
		expect(lote.replacements).toMatchObject({ filial: 1, exercicio: 2026, mes: 11, competencia: 35, total: 2400, debito: 9102, credito: 9103 });
		expect(lote.sql).toContain("'M', 0, 0, 'N'");
		expect(mvto.replacements).toMatchObject({ lote: 77, debito: 9102, credito: 9103, valor: 2400, complemento: 'Recebimento de aluguel', historico: 9201 });
		expect(lote.transaction).toEqual({ id: 'tx' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'contabil_lote', acao: 'I', registroId: 77 }));
	});

	test('sem a 164.02: 403 com o caminho e nada gravado', async () => {
		mockEstado.permissoes.delete('164.02');
		responder(regrasBase());
		const res = resposta();
		await controller.create({ body: corpoValido(), userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('164.02');
		expect(res.corpo.message).toContain('164 - Consulta Lançamentos');
		expect(gravacoes()).toEqual([]);
	});
});

describe('alteração', () => {
	test('lote encerrado ou de competência encerrada: 409 e nada gravado', async () => {
		responder(regrasBase({ lote: loteBanco({ situacao: 'E' }) }));
		let res = resposta();
		await controller.update({ params: { id: 50 }, body: corpoValido(), userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toBe('O lote 50 está encerrado e não pode ser alterado.');
		responder(regrasBase({ lote: loteBanco({ competencia_encerrada: 'S' }) }));
		res = resposta();
		await controller.update({ params: { id: 50 }, body: corpoValido(), userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/A competência 11\/2026 da empresa 1 está encerrada/);
		expect(gravacoes()).toEqual([]);
	});

	test('lote da integração sem a 164.06: 403 mesmo com a 164.03', async () => {
		mockEstado.permissoes.delete('164.06');
		responder(regrasBase({ lote: loteBanco({ modulo: 'R', titulo: 1193 }) }));
		const res = resposta();
		await controller.update({ params: { id: 50 }, body: corpoValido(), userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('164.06');
		expect(gravacoes()).toEqual([]);
	});

	test('lote da integração: mantém título, baixa e tipo, refaz o documento e volta a exportar o lançamento alterado', async () => {
		const mvtos = [
			mvtoBanco({ id: 501, conta_debito: 9102, conta_credito: 9103, valor: 2400, tipo: 'R', titulo: 1193, cod_baixa: 5021, documento: 'DOC', lote_exportacao: 3, complemento: 'Aluguel' }),
			mvtoBanco({ id: 502, conta_debito: 9102, conta_credito: 9103, valor: 240, tipo: 'R', titulo: 1193, cod_baixa: 5021, documento: 'DOC', lote_exportacao: 3, complemento: 'Taxa' }),
		];
		responder(regrasBase({ lote: loteBanco({ modulo: 'R', titulo: 1193, qtd_lancamentos: 2, conta_debito: 0, conta_credito: 0 }), mvtos }));
		const res = resposta();
		await controller.update({
			params: { id: 50 }, userId: 1,
			body: corpoValido({ lancamentos: [
				{ id: 501, conta_debito: 9102, conta_credito: 9103, valor: 2400, complemento: 'Aluguel' },
				{ id: 502, conta_debito: 9102, conta_credito: 9103, valor: '250,00', complemento: 'Taxa' },
			] }),
		}, res);
		expect(res.statusCode).toBe(200);
		const alteracoes = gravacoes();
		expect(alteracoes.map((g) => g.sql.slice(0, 33))).toEqual(['UPDATE contabil_lote SET FILIAL =', 'UPDATE contabil_lote_mvto SET EXE']);
		esperarEnvioAntes('UPDATE contabil_lote_mvto SET EXERCICIO');
		const mvto = alteracoes[1];
		expect(mvto.sql).toContain('LOTE_EXPORTACAO = 0');
		expect(mvto.sql).not.toMatch(/CHAVE_MVTO|COD_BAIXA|TIPO_LANCAMENTO/);
		expect(mvto.replacements).toMatchObject({ id: 502, valor: 250, documento: 'DOC-NOVO' });
		expect(alteracoes[0].replacements).toMatchObject({ total: 2650, debito: 0, credito: 0 });
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.descricao).toMatch(/alteração manual em lote gerado pela integração \(Receber, título 1193\)/);
	});

	test('lançamento que saiu da tela é excluído; o novo entra como manual', async () => {
		const mvtos = [mvtoBanco({ id: 501 }), mvtoBanco({ id: 502, valor: 50 })];
		responder(regrasBase({ lote: loteBanco({ qtd_lancamentos: 2 }), mvtos }));
		const res = resposta();
		await controller.update({
			params: { id: 50 }, userId: 1,
			body: corpoValido({ lancamentos: [
				{ id: 501, conta_debito: 17, conta_credito: 9102, valor: 100, complemento: 'Salários' },
				{ conta_debito: 22, conta_credito: 9102, valor: 30, complemento: '' },
			] }),
		}, res);
		expect(res.statusCode).toBe(200);
		const alteracoes = gravacoes();
		expect(alteracoes.map((g) => g.sql.split(' ').slice(0, 3).join(' '))).toEqual([
			'UPDATE contabil_lote SET', 'INSERT INTO contabil_lote_mvto', 'DELETE FROM contabil_lote_mvto',
		]);
		expect(alteracoes[1].replacements).toMatchObject({ debito: 22, valor: 30, complemento: '.' });
		expect(alteracoes[2].replacements).toEqual({ codigo: 50, ids: [502] });
		expect(auditoria.registrar.mock.calls[0][1].descricao).toMatch(/1 lançamento\(s\) removido\(s\)/);
	});

	test('lote com mais lançamentos do que a tela edita: 422', async () => {
		responder(regrasBase({ lote: loteBanco({ qtd_lancamentos: 2500 }) }));
		const res = resposta();
		await controller.update({ params: { id: 50 }, body: corpoValido(), userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(gravacoes()).toEqual([]);
	});
});

describe('exclusão', () => {
	test('tudo ou nada: 409 lista os encerrados e os de competência encerrada', async () => {
		const lotes = { 50: loteBanco(), 51: loteBanco({ codigo: 51, situacao: 'E' }), 52: loteBanco({ codigo: 52, competencia_encerrada: 'S' }) };
		responder([[/WHERE lo\.ID_LOTE = :codigo/, (t, r) => [lotes[r.codigo]]], ...regrasBase()]);
		const res = resposta();
		await controller.delete({ params: { id: '50,51,52' }, userId: 1 }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados).toEqual([
			{ codigo: 51, nome: 'Lote 51 (11/2026, empresa 1)', usos: ['encerrado'] },
			{ codigo: 52, nome: 'Lote 52 (11/2026, empresa 1)', usos: ['competência 11/2026 encerrada'] },
		]);
		expect(gravacoes()).toEqual([]);
	});

	test('de empresa não liberada: 404 e nada excluído', async () => {
		mockEstado.liberadas = [2];
		responder([[/WHERE lo\.ID_LOTE = :codigo AND lo\.FILIAL IN \(2\)/, []], ...regrasBase()]);
		const res = resposta();
		await controller.delete({ params: { id: '50' }, userId: 1 }, res);
		expect(res.statusCode).toBe(404);
		expect(gravacoes()).toEqual([]);
	});

	test('exclui baixas parciais, lançamentos e o lote numa transação, com o log de cada um', async () => {
		responder([[/FOR UPDATE$/, []], ...regrasBase()]);
		const res = resposta();
		await controller.delete({ params: { id: '50' }, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(gravacoes().map((g) => g.sql)).toEqual([
			'DELETE FROM contabil_mvto_baixa WHERE LIG_ID_LOTE IN (:codigos)',
			'DELETE FROM contabil_lote_mvto WHERE LIG_ID_LOTE IN (:codigos)',
			'DELETE FROM contabil_lote WHERE ID_LOTE IN (:codigos)',
		]);
		expect(gravacoes().every((g) => g.transaction && g.transaction.id === 'tx')).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 50 }));
	});

	test('sem a 164.04: 403', async () => {
		mockEstado.permissoes.delete('164.04');
		responder(regrasBase());
		const res = resposta();
		await controller.delete({ params: { id: '50' }, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('164.04');
	});
});

describe('recálculo', () => {
	test('lote manual não é recalculado (422) e sem a 164.06 dá 403', async () => {
		responder(regrasBase());
		let res = resposta();
		await controller.recalcular({ params: { id: 50 }, query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/foi lançado manualmente/);
		mockEstado.permissoes.delete('164.06');
		res = resposta();
		await controller.recalcular({ params: { id: 50 }, query: {}, userId: 5 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('164.06');
	});
});
