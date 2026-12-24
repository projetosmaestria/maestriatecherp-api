/*
 * SPED PIS/COFINS: geração em segundo plano, opções da tela e visibilidade por empresa (geracao.js, execucao.js e consulta.js),
 * com o banco respondido por mock. Dados inventados. Rodar: npx jest test/sped_contribuicoes/tela
 */
process.env.MULTI_EMPRESA = 'N';
const fs = require('fs');
const os = require('os');
const path = require('path');

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-'));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({
	banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo', config: () => global.pastaSped,
	porEmpresa: (criar) => { let v; return () => (v === undefined ? (v = criar()) : v); },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: (t, f) => f('T'), escape: (v) => `'${v}'` }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../services/sped_contribuicoes/validacao', () => ({ validar: jest.fn(), REGISTROS: { 1100: 'Saldo de créditos' } }));
jest.mock('../../services/sped_contribuicoes/leiaute', () => ({ ...jest.requireActual('../../services/sped_contribuicoes/leiaute'), doPeriodo: jest.fn(async () => ({ codVer: '006' })) }));

global.pastaSped = PASTA;
const b = require('../../services/fiscal/dfe/banco');
const principal = require('../../databases/sq_principal');
const notificacao = require('../../utils/notificacao');
const validacao = require('../../services/sped_contribuicoes/validacao');
const geracao = require('../../services/sped_contribuicoes/geracao');
const execucao = require('../../services/sped_contribuicoes/execucao');
const consulta = require('../../services/sped_contribuicoes/consulta');

const RECIBO = 'A1B2C3D4E5F60718293A4B5C6D7E8F90123456789';
const EMPRESAS = [
	{ FILIAL: 1, CNPJ: '11.222.333/0001-81', NOME: 'Matriz' }, { FILIAL: 2, CNPJ: '11.222.333/0002-62', NOME: 'Filial' }, { FILIAL: 5, CNPJ: '44.555.666/0001-00', NOME: 'Outra' }, { FILIAL: 9, CNPJ: '', NOME: 'Sem CNPJ' },
];
const req = (filiais) => ({ userId: 7, supervisor: filiais ? 'N' : 'S', _filiaisPermitidas: filiais });
const resultado = () => ({
	texto: '|0000|006|\r\n|9999|2|\r\n', qtdLinhas: 2, regime: '1', codVer: '006', totais: { '0000': 1 }, registros: [{ REG: '0000', CNPJ: '11222333000181' }], saldos: [{ origem: '2026-10-01', tributo: 'PIS', codigo: '101', saldo: 5 }],
	resumo: { documentos: {}, notas: 1, excluidas: {}, receitaBruta: {}, receitas: {}, creditos: { '50|03': { pis: 1 } }, fretesSemCredito: [], fretesMarcados: [], creditosConferiveis: [], apuracao: { PIS: { aPagar: 10.5 }, COFINS: { aPagar: 48 } } },
});
let abertas;
let saldoInicial;
let depois;
beforeEach(() => {
	jest.clearAllMocks();
	[abertas, saldoInicial, depois] = [[], null, null];
	principal.query.mockImplementation(async (sql) => {
		if (/FROM demo_principal\.empresas/.test(sql)) return EMPRESAS;
		if (/SALDO_INICIAL/.test(sql)) return [{ mes: saldoInicial }];
		return [];
	});
	b.consultar.mockImplementation(async (sql) => {
		if (/SITUACAO IN \('PROCESSANDO', 'TRANSMITIDA'\)/.test(sql)) return abertas;
		if (/MIN\(COMPETENCIA_ARQUIVO\)/.test(sql)) return [{ mes: depois }];
		if (/FROM demo_principal\.empresas e WHERE e\.FILIAL > 0/.test(sql)) return EMPRESAS.map((e) => ({ filial: e.FILIAL, nome: e.NOME, cnpj: e.CNPJ, lucro: 'R', regime: 'N' }));
		if (/COUNT\(\*\) total/.test(sql)) return [{ total: 1 }];
		return [];
	});
	b.inserir.mockResolvedValue(33);
	b.executar.mockResolvedValue(1);
	validacao.validar.mockImplementation(async () => ({ bloqueios: [], avisos: [], resultado: resultado() }));
});
afterAll(() => fs.rmSync(PASTA, { recursive: true, force: true }));

const PEDIDO = { filial: 2, ano: 2026, mes: 11 };
const gravado = (trecho) => b.executar.mock.calls.find(([sql]) => sql.includes(trecho));

describe('opções da tela', () => {
	test('aceita o que é do catálogo e ignora o resto', () => {
		const o = execucao.lerOpcoes({ regime: 'ambos', apropriacao: 1, atividade: '0', dispensaEcd: 'S', contas: { receita: 1 }, naturezas: { '10|1': '3', '11|1': '77', x: '01' }, fretes: { 12: { indNatFrt: 2 }, 13: { indNatFrt: '8' }, 14: null }, contador: { nome: ' Ana ', senha: 'x' } });
		expect(o).toEqual({ regime: '3', apropriacao: '1', atividade: '0', dispensaEcd: true, naturezas: { '10|1': '03' }, fretes: { 12: { indNatFrt: '2', cst: '50' } }, contador: { nome: 'Ana' } });
		expect(execucao.lerOpcoes(null)).toEqual({ apropriacao: '2', dispensaEcd: false, naturezas: {}, fretes: {} });
	});
	test('recibo: 41 letras e números, com ou sem a pontuação', () => {
		expect(geracao.lerRecibo(`${RECIBO.slice(0, 40).match(/../g).join('.')}-${RECIBO[40]}`)).toBe(RECIBO);
		expect(geracao.lerRecibo('')).toBe('');
		expect(() => geracao.lerRecibo('123')).toThrow('tem 3');
	});
});

describe('geração', () => {
	test('grava o arquivo fora da pasta pública, fecha o saldo e avisa', async () => {
		const { id, geracao: g, tarefa } = await execucao.iniciar(req(), PEDIDO);
		expect([id, g.filial, g.filiais, g.raiz]).toEqual([33, 1, [1, 2], '11222333']); // a filial 2 leva à matriz
		const r = await tarefa;
		expect(r.situacao).toBe('CONCLUIDA');
		expect(r.arquivo).toBe(path.join('demo', 'pis_cofins', '11222333', 'SPED_PIS_COFINS_11222333000181_202611_ORIGINAL_33.txt'));
		expect(fs.readFileSync(path.join(PASTA, r.arquivo), 'latin1')).toContain('|9999|2|');
		const [, valores] = gravado("SITUACAO = 'CONCLUIDA'");
		expect(valores).toMatchObject({ pis: 10.5, cofins: 48, regime: 'NAO_CUMULATIVO', linhas: 2 });
		expect(b.inserir.mock.calls.some(([sql]) => sql.includes('sped_contrib_credito'))).toBe(true);
		expect(notificacao.criar).toHaveBeenCalledWith(7, expect.objectContaining({ situacao: 'C', link: 'accounting/sped_contributions' }));
	});
	test('avisa o primeiro mês seguinte que partiu do saldo antigo', async () => {
		depois = '2026-12-01';
		const r = await (await execucao.iniciar(req(), PEDIDO)).tarefa;
		expect(r.regerar).toBe('2026-12-01');
		expect(notificacao.criar.mock.calls[0][1].mensagem).toContain('O arquivo de 12/2026 partiu do saldo de créditos antigo');
	});
	test('com bloqueio termina com erro, sem arquivo e sem mexer no saldo', async () => {
		validacao.validar.mockResolvedValue({ bloqueios: [{ grupo: 'Notas fiscais', mensagem: 'Falta algo.', quantidade: 2 }], avisos: [], resultado: resultado() });
		const r = await (await execucao.iniciar(req(), PEDIDO)).tarefa;
		expect(r.situacao).toBe('ERRO');
		expect(JSON.parse(gravado('MENSAGEM_ERRO = :mensagem WHERE ID = :id')[1].mensagem).bloqueios).toHaveLength(1);
		expect(b.inserir.mock.calls.some(([sql]) => sql.includes('sped_contrib_credito'))).toBe(false);
	});
	test('falha ao concluir apaga o arquivo e não mostra o erro interno', async () => {
		const erros = jest.spyOn(console, 'error').mockImplementation(() => {});
		b.executar.mockImplementation(async (sql) => { if (sql.includes("'CONCLUIDA'")) throw new Error('conexão perdida'); return 1; });
		b.inserir.mockResolvedValue(44);
		const r = await (await execucao.iniciar(req(), PEDIDO)).tarefa;
		expect(r.situacao).toBe('ERRO');
		expect(fs.existsSync(path.join(PASTA, 'demo', 'pis_cofins', '11222333', 'SPED_PIS_COFINS_11222333000181_202611_ORIGINAL_44.txt'))).toBe(false);
		expect(notificacao.criar.mock.calls[0][1].mensagem).not.toContain('conexão');
		erros.mockRestore();
	});
	test('mês do saldo inicial, ou antes dele, não gera', async () => {
		saldoInicial = '2026-11-01';
		const v = await execucao.validar(req(), PEDIDO);
		expect(v.pode_gerar).toBe(false);
		expect(v.bloqueios[0].mensagem).toContain('11/2026');
		saldoInicial = '2026-10-01';
		expect((await execucao.validar(req(), PEDIDO)).pode_gerar).toBe(true);
	});
	test('uma por vez; transmitido só aceita retificadora, com o recibo', async () => {
		abertas = [{ ANO: 2026, MES: 9, SITUACAO: 'PROCESSANDO' }];
		await expect(execucao.iniciar(req(), PEDIDO)).rejects.toMatchObject({ tipo: 'em_uso' });
		abertas = [{ ANO: 2026, MES: 11, SITUACAO: 'TRANSMITIDA' }];
		await expect(execucao.iniciar(req(), PEDIDO)).rejects.toThrow('retificadora');
		await expect(execucao.iniciar(req(), { ...PEDIDO, finalidade: 'RETIFICADORA' })).rejects.toMatchObject({ tipo: 'invalido' });
		const r = await execucao.iniciar(req(), { ...PEDIDO, finalidade: 'RETIFICADORA', recibo_anterior: RECIBO });
		await r.tarefa;
		expect(validacao.validar.mock.calls[0][0].opcoes).toMatchObject({ finalidade: '1', reciboAnterior: RECIBO });
		abertas = [{ ANO: 2026, MES: 10, SITUACAO: 'TRANSMITIDA' }]; // outro mês não impede
		await (await execucao.iniciar(req(), PEDIDO)).tarefa;
	});
	test.each([[{ ano: 2026, mes: 13 }], [{ ano: 'x', mes: 1 }], [{ finalidade: 'OUTRA' }]])('pedido inválido: %j', async (troca) => {
		await expect(execucao.validar(req(), { ...PEDIDO, ...troca })).rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('marcar como transmitido com o estoque de abertura da CBS', () => {
	const preparar = (totais, estoque) => b.consultar.mockImplementation(async (sql) => {
		if (/sped_contrib_estoque/.test(sql)) return estoque ? [estoque] : [];
		return [{ ID: 1, SITUACAO: 'CONCLUIDA', TOTAIS: JSON.stringify(totais) }];
	});
	const gravou = (tabela) => b.executar.mock.calls.filter(([sql]) => sql.includes(`UPDATE demo_principal.${tabela} `));
	const marcar = () => geracao.marcarTransmitida(1, { data: '2027-01-20' });
	const FECHADO = { ID: 9, SITUACAO: 'FECHADO', FECHADO_EM: '2027-01-05 10:00:00' };

	test('grava a data no estoque, que não reabre mais', async () => {
		preparar({ estoque: { id: 9, fechado_em: '2027-01-05 10:00:00' } }, FECHADO);
		expect((await marcar()).estoque).toBe(9);
		expect(gravou('sped_contrib_estoque')[0][1]).toEqual({ id: 9, data: '2027-01-20' });
		expect(gravou('sped_contrib_geracao')).toHaveLength(1);
	});
	test.each([['reaberto', { ...FECHADO, SITUACAO: 'ABERTO', FECHADO_EM: null }], ['fechado de novo', { ...FECHADO, FECHADO_EM: '2027-01-08 09:00:00' }]])('estoque %s depois do arquivo: recusa', async (_, estoque) => {
		preparar({ estoque: { id: 9, fechado_em: '2027-01-05 10:00:00' } }, estoque);
		await expect(marcar()).rejects.toMatchObject({ tipo: 'em_uso' });
		expect(gravou('sped_contrib_geracao')).toHaveLength(0);
	});
	test('arquivo sem o estoque não mexe nele', async () => {
		preparar({ estoque: null }, FECHADO);
		expect((await marcar()).estoque).toBeNull();
		expect(gravou('sped_contrib_estoque')).toHaveLength(0);
	});
});

describe('só com todas as empresas do CNPJ liberadas', () => {
	test('sem uma delas não valida, não gera e não aparece', async () => {
		await expect(execucao.validar(req([1]), PEDIDO)).rejects.toMatchObject({ tipo: 'nao_encontrado' }); // a 2 não é liberada
		await expect(execucao.validar(req([2]), PEDIDO)).rejects.toMatchObject({ tipo: 'nao_encontrado' }); // falta a 1
		await expect(execucao.validar(req(), { ...PEDIDO, filial: 999 })).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(await consulta.listarGeracoes(req([1]))).toEqual({ total: 0, data: [] });
		expect((await consulta.listarLancamentos(req([]))).total).toBe(0);
	});
	test('a lista traz só as pessoas jurídicas completas', async () => {
		await consulta.listarGeracoes(req([1, 5]));
		expect(b.consultar.mock.calls.find(([sql]) => /COUNT/.test(sql))[1].raizes).toEqual(['44555666']);
		const pessoas = await consulta.pessoasJuridicas(req([1, 5]));
		expect(pessoas.map((p) => [p.raiz, p.completa, p.empresas.length, p.total_empresas])).toEqual([['11222333', false, 1, 2], ['44555666', true, 1, 1]]);
	});
	test('geração de outra pessoa jurídica responde como inexistente', async () => {
		const original = b.consultar.getMockImplementation();
		b.consultar.mockImplementation(async (sql, r) => (/WHERE g\.ID = :id/.test(sql) ? [{ ID: 1, RAIZ_CNPJ: '11222333', SITUACAO: 'CONCLUIDA' }] : original(sql, r)));
		await expect(consulta.geracaoLiberada(req([5]), 1)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect((await consulta.geracaoLiberada(req([1, 2]), 1)).ID).toBe(1);
	});
});

describe('listagem', () => {
	test('ordem e filtro avançado só do catálogo', async () => {
		await consulta.listarGeracoes(req(), { ordem: '[{"campo":"cofins","ordem":"desc"}]', texto: '50%', situacao: 'ERRO,X', limit: '-1' });
		const [sql, r] = b.consultar.mock.calls.find(([s]) => /ORDER BY g\./.test(s));
		expect(sql).toContain('ORDER BY g.VALOR_COFINS DESC, g.ID DESC');
		expect(sql).not.toContain('LIMIT 5');
		expect([r.situacoes, r.busca]).toEqual([['ERRO'], '%50\\%%']);
		await consulta.listarGeracoes(req(), { ordem: '[{"campo":"constructor; DROP","ordem":"desc"}]' });
		await expect(consulta.listarGeracoes(req(), { avancado: '{"op":"E","itens":[{"campo":"senha","operador":"igual","valor":1}]}' })).rejects.toMatchObject({ tipo: 'invalido' });
	});
	test('as colunas da grid têm ordenação e as listas não repetem códigos', () => {
		const t = consulta.tabelas();
		for (const [nome, l] of Object.entries(t)) { const v = l.map((x) => (x && x.valor) || x); expect([nome, new Set(v).size]).toEqual([nome, v.length]); }
		expect(t.codigos_credito.every((c) => !/undefined/.test(c.texto))).toBe(true);
		expect(t.contribuicoes.every((c) => !/undefined/.test(c.texto))).toBe(true);
	});
});
