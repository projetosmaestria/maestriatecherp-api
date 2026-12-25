/*
 * Fechamento do mês fiscal (services/contabil/fechamento_fiscal e o controller), sem banco: permissões, mês que pode ser
 * fechado, pendências, foto e comparação das notas, reabertura com motivo e aviso, e a trava em quem grava na escrita do mês.
 * Rodar: npx jest test/contabil/fechamento_fiscal
 */
const mockSqls = [];
const mockRespostas = [];
const mockResponder = async (sql, repl) => {
	mockSqls.push({ sql, repl });
	const r = mockRespostas.find(([regex]) => regex.test(sql));
	if (r && r[1] instanceof Error) throw r[1];
	return r ? (typeof r[1] === 'function' ? r[1](sql, repl) : r[1]) : [];
};
const mockPermissoes = new Set();
jest.mock('../../services/fiscal/dfe/banco', () => ({
	consultar: jest.fn((s, r) => mockResponder(s, r)), executar: jest.fn(async (s, r) => { await mockResponder(s, r); return 1; }), inserir: jest.fn(async (s, r) => { await mockResponder(s, r); return 9; }),
	emTransacao: jest.fn((t, f) => f('tx')), escape: (v) => `'${v}'`,
}));
jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn(async (s, o) => mockResponder(s, (o && o.replacements) || {})), escape: (v) => `'${v}'` };
	m.transaction = jest.fn((f) => f({ id: 'tx' }));
	return m;
});
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste', banco: (s) => `teste_${s}` }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), registrarLote: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarCodificarPk: (v) => `h${v}`, verificarDecodificarPk: (v) => String(v).replace(/^h/, ''), verificarPermissao: jest.fn(async (c) => mockPermissoes.has(c)) }));

const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const conferencia = require('../../services/contabil/conferencia_mes');
const fechamento = require('../../services/contabil/fechamento_fiscal');
const documentos = require('../../services/contabil/fechamento_fiscal/documentos');
const trava = require('../../services/contabil/fechamento_fiscal/trava');
const controller = require('../../controllers/contabil/fechamento_fiscal');
const { permissaoDaRota } = require('../../utils/contador_rotas');

const HOJE = '2026-12-25';
const Q = { filial: 1, mes: '2026-11' };
const req = { userId: 7 };
const sim = async () => true;
const semTabela = new Error("Table 'teste_principal.fiscal_fechamento' doesn't exist");
const item = (chave, situacao, quantidade = 0) => ({ chave, titulo: chave, situacao, situacao_nome: situacao, texto: `texto ${chave}`, quantidade, exemplos: [] });
const gravou = (regex) => mockSqls.some((s) => regex.test(s.sql));
let itens;

beforeEach(() => {
	jest.clearAllMocks();
	mockSqls.length = 0;
	mockRespostas.length = 0;
	mockPermissoes.clear();
	filiais.liberada.mockResolvedValue(true);
	itens = [];
	mockRespostas.push([/FROM teste_principal\.empresas WHERE/, [{ filial: 1, regime: 'N' }]]);
	jest.spyOn(conferencia, 'conferir').mockImplementation(async (r, bloco) => ({ bloco, itens: bloco === 'documentos' ? itens : [] }));
});
const linhaTravada = (situacao, usuario = 5) => mockRespostas.push([/SITUACAO situacao[\s\S]+FOR UPDATE/, [{ id: 3, situacao, usuario }]]);

describe('fechar', () => {
	const fechar = (corpo = {}, hoje = HOJE) => fechamento.fechar(req, { ...Q, ...corpo }, sim, hoje);
	test('mês em andamento: 422; empresa não liberada: 404', async () => {
		await expect(fechar({ mes: '2026-12' })).rejects.toMatchObject({ status: 422 });
		filiais.liberada.mockResolvedValue(false);
		await expect(fechar()).rejects.toMatchObject({ status: 404 });
	});
	test('item grave ou sem permissão impede, mesmo confirmado, e nada é gravado', async () => {
		itens = [item('sem_autorizacao', 'GRAVE', 2)];
		await expect(fechar({ confirmadas: ['sem_autorizacao:2'] })).rejects.toMatchObject({ status: 422, detalhes: { tipo: 'grave', pendencias: [expect.objectContaining({ chave: 'sem_autorizacao', quantidade: 2 })] } });
		itens = [item('ciap', 'BLOQUEADO')];
		await expect(fechar()).rejects.toMatchObject({ status: 422, detalhes: { tipo: 'sem_permissao' } });
		expect(gravou(/^(INSERT|UPDATE|DELETE)/)).toBe(false);
	});
	test('aviso pede confirmação, e a confirmação vale só para o que foi lido', async () => {
		itens = [item('numeracao', 'AVISO', 3), item('ciap', 'OK')];
		await expect(fechar()).rejects.toMatchObject({ status: 409, detalhes: { tipo: 'confirmar', pendencias: [expect.objectContaining({ assinatura: 'numeracao:3' })] } });
		await expect(fechar({ confirmadas: ['numeracao:2'] })).rejects.toMatchObject({ status: 409 });
	});
	test('fecha: foto das notas, evento com as pendências e auditoria', async () => {
		itens = [item('numeracao', 'AVISO', 3)];
		linhaTravada('ABERTO');
		mockRespostas.push([/FROM teste_principal\.cad_nf N/, [{ ORIGEM: 'NOTA', DOCUMENTO: 10, NUMERO: 5, SERIE: '1' }]]);
		await expect(fechar({ confirmadas: ['numeracao:3'] })).resolves.toMatchObject({ documentos: 1 });
		expect(conferencia.conferir).toHaveBeenCalledTimes(Object.keys(conferencia.BLOCOS).length);
		expect(mockSqls.find((s) => /INSERT INTO teste_principal\.fiscal_fechamento_documento/.test(s.sql)).repl.linhas[0].slice(0, 3)).toEqual([3, 'NOTA', 10]);
		const evento = mockSqls.find((s) => /fiscal_fechamento_evento/.test(s.sql));
		expect(evento.repl).toMatchObject({ tipo: 'FECHAMENTO', usuario: 7 });
		expect(JSON.parse(evento.repl.detalhes)).toEqual({ pendencias: ['numeracao: texto numeracao'], documentos: 1 });
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ tabela: 'fiscal_fechamento', registroId: 3, depois: expect.objectContaining({ SITUACAO: 'Fechado' }) }));
	});
	test('já fechado (inclusive por outra pessoa durante a conferência): 409; sem as tabelas: 409 com aviso', async () => {
		linhaTravada('FECHADO');
		await expect(fechar()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('já está fechado') });
		mockRespostas.unshift([/fiscal_fechamento/, semTabela]);
		await expect(fechar()).rejects.toMatchObject({ status: 409, message: expect.stringContaining('ainda não foi atualizado') });
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('reabrir', () => {
	const reabrir = (motivo = 'Nota lançada errada') => fechamento.reabrir(req, { ...Q, motivo }, HOJE);
	test('sem motivo: 422; mês aberto ou sem as tabelas: 409', async () => {
		await expect(reabrir('  ab ')).rejects.toMatchObject({ status: 422 });
		await expect(reabrir()).rejects.toMatchObject({ status: 409 });
		mockRespostas.unshift([/fiscal_fechamento/, semTabela]);
		await expect(reabrir()).rejects.toMatchObject({ status: 409 });
	});
	test('reabre, avisa quem fechou e lembra da retificação do SPED transmitido', async () => {
		linhaTravada('FECHADO', 5);
		mockRespostas.push([/sped_geracao/, [{ ok: 1 }]]);
		const r = await reabrir();
		expect(r).toMatchObject({ transmitidos: ['SPED Fiscal'], message: expect.stringContaining('retificador') });
		expect(notificacao.criar).toHaveBeenCalledWith(5, expect.objectContaining({ mensagem: expect.stringContaining('Nota lançada errada') }));
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ depois: { SITUACAO: 'Aberto', MOTIVO: 'Nota lançada errada' } }));
	});
	test('quem fechou e reabre não recebe aviso, e falha no aviso não desfaz a reabertura', async () => {
		linhaTravada('FECHADO', 7);
		await reabrir();
		expect(notificacao.criar).not.toHaveBeenCalled();
		mockRespostas.pop();
		linhaTravada('FECHADO', 5);
		notificacao.criar.mockRejectedValueOnce(new Error('sem sino'));
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		await expect(reabrir()).resolves.toMatchObject({ transmitidos: [] });
		erro.mockRestore();
	});
});

describe('o que mudou depois do fechamento', () => {
	const doc = (x) => ({ ORIGEM: 'NOTA', DOCUMENTO: 1, NUMERO: 100, SERIE: '1', DATA_SAIDA_ENTRADA: '2026-11-10', CANCELADO: 'N', TOTAL: '100.00', ICMS: '12.00', ICMS_ST: 0, IPI: 0, ITENS: 2, RESUMO_ITENS: 999, ...x });
	test('igual não aparece, mesmo com o número em outro formato', () => expect(documentos.comparar([doc()], [doc({ TOTAL: 100, RESUMO_ITENS: '999' })])).toEqual([]));
	test('mudou, entrou, saiu, trocou de mês e CT-e com o mesmo código da nota', () => {
		const r = documentos.comparar(
			[doc(), doc({ DOCUMENTO: 2, NUMERO: 101 }), doc({ DOCUMENTO: 3, NUMERO: 102 }), doc({ DOCUMENTO: 4, NUMERO: 103 }), doc({ ORIGEM: 'CTE', DOCUMENTO: 1, NUMERO: 104 })],
			[doc({ CANCELADO: 'S', TOTAL: '90.00' }), doc({ DOCUMENTO: 4, NUMERO: 103, RESUMO_ITENS: 5 }), doc({ DOCUMENTO: 9, NUMERO: 105 }), doc({ ORIGEM: 'CTE', DOCUMENTO: 1, NUMERO: 104 })],
			[doc({ DOCUMENTO: 3, DATA_SAIDA_ENTRADA: '2026-12-01' })],
		);
		expect(r.map((x) => [x.tipo, x.numero, x.mudancas])).toEqual([
			['MUDOU', 100, ['Cancelado depois do fechamento', 'Total: de 100,00 para 90,00']], ['SAIU', 101, ['Excluído depois do fechamento']],
			['SAIU', 102, ['Data de saída ou entrada mudou para 01/12/2026']], ['MUDOU', 103, ['Produto, CFOP, CST ou imposto de algum item']], ['ENTROU', 105, ['Entrou no mês depois do fechamento']],
		]);
	});
	test('mês aberto volta vazio, sem ler as notas', async () => {
		await expect(fechamento.alteracoes(req, Q, HOJE)).resolves.toEqual({ fechado: false, total: 0, data: [] });
		expect(gravou(/cad_nf/)).toBe(false);
	});
});

describe('trava', () => {
	const fechado = (mes = '2026-11', filial = 1) => mockRespostas.push([/FROM teste_principal\.fiscal_fechamento\s+WHERE/, [{ filial, mes, situacao: 'FECHADO' }]]);
	const erro409 = expect.objectContaining({ message: expect.stringContaining('Mês fiscal fechado: 11/2026 (empresa 1)') });
	test('junta períodos repetidos, ignora data vazia e espera o fechamento em andamento', async () => {
		await trava.fechados([{ filial: 1, data: '2026-11-02' }, { filial: 1, mes: '2026-11' }, { filial: 1, data: null }, { filial: 2, inicio: '2026-01-01', fim: '2026-03-31' }], 'tx');
		expect(mockSqls[0].repl).toEqual({ f0: 1, d0: '2026-11-01', a0: '2026-11-01', f1: 2, d1: '2026-01-01', a1: '2026-03-01' });
		expect(mockSqls[0].sql).toContain('LOCK IN SHARE MODE');
		await expect(trava.fechados([])).resolves.toEqual([]);
	});
	test('sem a tabela nada está fechado; outro erro de banco não é engolido', async () => {
		mockRespostas.unshift([/fiscal_fechamento/, semTabela]);
		await expect(trava.fechados([Q])).resolves.toEqual([]);
		mockRespostas[0][1] = new Error('Connection lost');
		await expect(trava.fechados([Q])).rejects.toThrow('Connection lost');
	});
	test('gerar os SPEDs', async () => {
		fechado();
		await expect(require('../../services/sped_fiscal/geracao').abrir({ filial: 1, ano: 2026, mes: 11 })).rejects.toMatchObject({ status: 409 });
		await expect(require('../../services/sped_contribuicoes/geracao').abrir({ raiz: '1', filial: 1, filiais: [1, 2], ano: 2026, mes: 11, dtIni: '2026-11-01' })).rejects.toMatchObject({ tipo: 'em_uso' });
		expect(gravou(/INSERT/)).toBe(false);
	});
	test('espelho fiscal: sincronizar, atualizar, excluir e excluir o período', async () => {
		fechado();
		const espelho = require('../../services/contabil/espelho_fiscal');
		mockRespostas.push([/FROM teste_principal\.cad_nf N/, [{ codigo: 10, filial: 1, data: '2026-11-05' }]], [/FROM teste_principal\.cad_nf_espelho E/, [{ codigo: 10, filial: 1, data: '2026-11-05' }]]);
		for (const f of [() => espelho.sincronizar(req, { filiais: [1], mes: '2026-11' }), () => espelho.atualizar(req, { codigos: [10] }), () => espelho.excluir(req, { codigos: [10], confirmar_sped: true }), () => espelho.excluirPeriodo(req, { filiais: [1], mes: '2026-11', confirmar_sped: true })]) {
			await expect(f()).rejects.toMatchObject({ tipo: 'mes_fechado' });
		}
		expect(gravou(/^(INSERT|DELETE|UPDATE)/)).toBe(false);
	});
	test('estoque do bloco K: apurar e mudar', async () => {
		fechado();
		const estoque = require('../../services/contabil/estoque_sped');
		mockRespostas.push([/FROM teste_principal\.sped_estoque_apuracao WHERE ID/, [{ ID: 4, FILIAL: 1, ANO: 2026, MES: 11, SITUACAO: 'FECHADA' }]]);
		await expect(estoque.reabrir(req, 4)).rejects.toEqual(erro409);
		expect(gravou(/^UPDATE/)).toBe(false);
	});
	test('CIAP: só impede quando muda parcela de mês fechado', async () => {
		const ciap = require('../../services/contabil/ciap');
		const bem = { id: 8, filial: 1, situacao: 'A', creditar: 'S', geradas: 1, usadas: 0, total_parcelas: 48 };
		let chamada = 0;
		mockRespostas.push([/JOIN teste_principal\.fiscal_fechamento f/, () => (++chamada % 2 ? [{ filial: 1, mes: '2026-11', retrato: 'a' }] : [])], [/FROM teste_sped_efd\.prod_ciap b/, [bem]]);
		fechado();
		await expect(ciap.creditar(req, [8], 'N')).rejects.toEqual(erro409);
		mockRespostas.splice(mockRespostas.findIndex(([r]) => String(r).includes('fechamento f')), 1);
		await expect(ciap.creditar(req, [8], 'N')).resolves.toMatchObject({ novo: 'N' });
	});
	test('lançamento do PIS/COFINS que se repete: encurtar ou esticar só mexe nos meses que saem ou entram', () => {
		const { mesesAlterados } = require('../../services/sped_contribuicoes/cadastro');
		const atual = { TIPO: 'DEPRECIACAO', VALOR: '10.00', COMPETENCIA: '2026-01-01', COMPETENCIA_FIM: '2026-12-01' };
		const com = (x) => mesesAlterados(atual, { ...atual, VALOR: 10, ...x });
		expect(com({})).toEqual([]);
		expect(com({ COMPETENCIA_FIM: '2026-11-01' })).toEqual([{ inicio: '2026-12-01', fim: '2026-12-01' }]);
		expect(com({ COMPETENCIA_FIM: '2027-02-01' })).toEqual([{ inicio: '2027-01-01', fim: '2027-02-01' }]);
		expect(com({ VALOR: 11 })).toHaveLength(2);
	});
	test('importação e antecipação do RS: o mês do crédito também conta', async () => {
		fechado();
		mockRespostas.push([/FROM teste_principal\.sped_icms_rs l/, [{ ID: 2, FILIAL: 1, TIPO: 'ANTECIPACAO', COMPETENCIA_DEBITO: '2026-10-01', COMPETENCIA_CREDITO: '2026-11-01' }]]);
		await expect(require('../../services/contabil/icms_rs').excluir(req, [2])).rejects.toEqual(erro409);
		expect(mockSqls.find((s) => /fiscal_fechamento/.test(s.sql)).repl).toMatchObject({ d0: '2026-10-01', d1: '2026-11-01' });
		expect(gravou(/^DELETE/)).toBe(false);
	});
});

describe('controller e contador', () => {
	const chamar = async (acao, r) => { const res = { status: jest.fn(() => res), json: jest.fn() }; await controller[acao]({ ...req, query: Q, body: Q, ...r }, res); return res; };
	test.each([['index', '1074.01'], ['alteracoes', '1074.01'], ['fechar', '1074.02'], ['reabrir', '1074.03']])('%s sem a %s: 403 com o caminho', async (acao, codigo) => {
		['1074.01', '1074.02', '1074.03'].filter((c) => c !== codigo).forEach((c) => mockPermissoes.add(c));
		const res = await chamar(acao);
		expect(res.status).toHaveBeenCalledWith(403);
		expect(res.json.mock.calls[0][0]).toMatchObject({ permissao: codigo, message: expect.stringContaining(codigo) });
		expect(mockSqls).toEqual([]);
	});
	test('erro da regra volta com o status e as pendências', async () => {
		mockPermissoes.add('1074.02');
		itens = [item('sem_autorizacao', 'GRAVE', 1)];
		const res = await chamar('fechar', { body: { filial: 1, mes: '2020-01' } });
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0]).toMatchObject({ tipo: 'grave', pendencias: [expect.objectContaining({ chave: 'sem_autorizacao' })] });
	});
	test('rotas liberadas para o contador', () => {
		expect(permissaoDaRota('GET', '/contabil_fechamento_fiscal')).toEqual({ permitido: true, codigos: ['1074.01'] });
		expect(permissaoDaRota('POST', '/contabil_fechamento_fiscal/fechar')).toMatchObject({ permitido: true });
	});
});
