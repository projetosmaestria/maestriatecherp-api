/*
 * Conciliação bancária, aba Saldos (services/financeiro/conciliacao/saldos.js e o controller): saldo do banco reconstruído,
 * extrato incompleto, categorias de diferença, transação pendente no banco, saldo do OFX/Open Finance, saldo informado à
 * mão, permissões (120.01/120.02/120.04) e contas de outra empresa (404), sem banco (banco falso de banco_falso.js).
 * Rodar: npx jest test/financeiro/conciliacao_saldos.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), agora: () => ({ data: '2026-11-13', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => [{ item: 'Movimentacao - Lançamentos', funcao: 'Novo' }]) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: () => true, condicao: async () => '' }));
jest.mock('../../services/financeiro/conciliacao/acesso', () => ({
	contas: jest.fn(async () => [{ codigo: 4, nome: 'Banco do Brasil', filial: 1 }]),
	conta: jest.fn(async (req, codigo) => (Number(codigo) === 4 ? { codigo: 4, nome: 'Banco do Brasil', filial: 1, open_finance: 0 } : null)),
	ehSupervisor: () => false,
}));

const s = require('../../services/financeiro/conciliacao/saldos');
const ofx = require('../../services/financeiro/conciliacao/ofx');
const extrato = require('../../services/financeiro/conciliacao/extrato');
const of = require('../../services/financeiro/open_finance_service');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/financeiro/conciliacao_bancaria');
const b = require('../../services/financeiro/baixa/banco');

const falso = b.__falso;
beforeEach(() => { falso.limpar(); jest.clearAllMocks(); helper.verificarPermissao.mockImplementation(async () => true); });

const mov = (obj) => new Map(Object.entries(obj).map(([d, [e, sd]]) => [d, { entradas: e, saidas: sd }]));
const todos = () => true;

describe('saldo do banco reconstruído', () => {
	test('Open Finance lido no dia D vale como o fim de D-1 (sem o movimento do dia); mesmo dia: OFX antes do digitado', () => {
		const { pontos, conflitos } = s.normalizarPontos([
			{ codigo: 1, data: '2026-11-10', momento: '2026-11-10 10:00:00', tipo: 'D', origem: 'F', saldo: 1000, movimento_dia: 150 },
			{ codigo: 2, data: '2026-11-05', momento: null, tipo: 'C', origem: 'M', saldo: 500 },
			{ codigo: 3, data: '2026-11-05', momento: null, tipo: 'C', origem: 'O', saldo: 510 },
		]);
		expect(pontos.map((p) => [p.codigo, p.dia, p.valor])).toEqual([[3, '2026-11-05', 510], [1, '2026-11-09', 850]]);
		expect(conflitos).toHaveLength(1);
	});

	test('para trás e para frente a partir do saldo informado; dia sem extrato fica estimado', () => {
		const { pontos } = s.normalizarPontos([{ codigo: 1, data: '2026-11-05', tipo: 'C', origem: 'O', saldo: 1000 }]);
		const movimento = mov({ '2026-11-04': [100, 0], '2026-11-05': [0, 30], '2026-11-06': [50, 20] });
		const coberto = (d) => d <= '2026-11-06';
		const r = s.reconstruir({ ini: '2026-11-04', fim: '2026-11-08', pontos, movimento, coberto });
		expect(r.get('2026-11-03')).toMatchObject({ saldo: 930, selo: 'calculado' }); // 1000 + 30 - 100
		expect(r.get('2026-11-04')).toMatchObject({ saldo: 1030, selo: 'calculado' });
		expect(r.get('2026-11-05')).toMatchObject({ saldo: 1000, selo: 'informado' });
		expect(r.get('2026-11-06')).toMatchObject({ saldo: 1030, selo: 'calculado' });
		expect(r.get('2026-11-07')).toMatchObject({ saldo: 1030, selo: 'estimado', coberto: false });
	});

	test('dois saldos que não fecham com as transações marcam "extrato incompleto" entre eles', () => {
		const { pontos } = s.normalizarPontos([
			{ codigo: 1, data: '2026-11-01', tipo: 'C', origem: 'O', saldo: 1000 },
			{ codigo: 2, data: '2026-11-04', tipo: 'C', origem: 'O', saldo: 1200 },
		]);
		const r = s.reconstruir({ ini: '2026-11-02', fim: '2026-11-04', pontos, movimento: mov({ '2026-11-03': [150, 0] }), coberto: todos });
		expect(r.get('2026-11-03').incompleto).toMatchObject({ valor: 50 });
		expect(r.get('2026-11-02').selo).toBe('estimado');
		expect(r.get('2026-11-04').selo).toBe('informado');
		expect(r.get('2026-11-01').incompleto).toBeNull();
	});

	test('com buraco no extrato entre os dois saldos, só os dias sem extrato ficam incompletos', () => {
		const { pontos } = s.normalizarPontos([
			{ codigo: 1, data: '2026-11-01', tipo: 'C', origem: 'O', saldo: 1000 },
			{ codigo: 2, data: '2026-11-06', tipo: 'C', origem: 'O', saldo: 1700 },
		]);
		const coberto = (d) => d <= '2026-11-02' || d >= '2026-11-05';
		const r = s.reconstruir({ ini: '2026-11-02', fim: '2026-11-06', pontos, movimento: mov({ '2026-11-05': [0, 0] }), coberto });
		expect(r.get('2026-11-03').incompleto).toMatchObject({ valor: 700 });
		expect(r.get('2026-11-05')).toMatchObject({ saldo: 1700, selo: 'calculado', incompleto: null });
		expect(r.get('2026-11-02')).toMatchObject({ saldo: 1000, selo: 'calculado' });
		expect(r.get('2026-11-03').selo).toBe('estimado');
	});

	test('sem saldo informado: sem dado', () => {
		const r = s.reconstruir({ ini: '2026-11-02', fim: '2026-11-02', pontos: [], movimento: new Map(), coberto: todos });
		expect(r.get('2026-11-02')).toMatchObject({ saldo: null, selo: 'sem_dado' });
	});

	test('período de mais de 366 dias ou invertido: 422', () => {
		expect(() => s.periodo({ data_inicial: '2025-01-01', data_final: '2026-11-13' }, '2026-11-13')).toThrow(/1 ano/);
		expect(() => s.periodo({ data_inicial: '2026-11-13', data_final: '2026-11-01' }, '2026-11-13')).toThrow(/depois/);
		expect(s.periodo({}, '2026-11-13')).toEqual({ ini: '2026-10-15', fim: '2026-11-13' });
	});
});

describe('categorias de diferença', () => {
	const ini = '2026-11-02';
	const fim = '2026-11-04';
	const linhas = [
		{ codigo: 1, tipo: 'C', data: '2026-11-02', valor: 100, descricao: 'PIX SEM PAR', conciliado: 'N', ignorada: 'N', situacao_banco: '' },
		{ codigo: 2, tipo: 'C', data: '2026-11-02', valor: 200, descricao: 'TED', conciliado: 'N', ignorada: 'N', sug_tipo: 'T', sug_nivel: 'S', sug_motivo: 'Título X', situacao_banco: '' },
		{ codigo: 3, tipo: 'D', data: '2026-11-03', valor: 50, descricao: 'BOLETO', conciliado: 'S', mv: '900', situacao_banco: '' }, // valor diferente (sistema 45)
		{ codigo: 4, tipo: 'D', data: '2026-11-03', valor: 80, descricao: 'TARIFA', conciliado: 'S', mv: '901', situacao_banco: '' }, // data trocada (conciliado em 04)
		{ codigo: 5, tipo: 'C', data: '2026-11-03', valor: 10, descricao: 'RENDIMENTO', conciliado: 'N', ignorada: 'S', situacao_banco: '' },
		{ codigo: 6, tipo: 'D', data: '2026-11-04', valor: 70, descricao: 'PIX PENDENTE', conciliado: 'N', ignorada: 'N', situacao_banco: 'P' },
		{ codigo: 7, tipo: 'D', data: '2026-11-02', valor: 33, descricao: 'DEB AUTOMATICO', conciliado: 'N', ignorada: 'N', situacao_banco: '' },
	];
	const mvs = new Map([
		[900, { id: 900, conta: 4, tipo: 'D', valor: 45, conciliado: 'S', data_conciliacao: '2026-11-03', historico: 'Boleto' }],
		[901, { id: 901, conta: 4, tipo: 'D', valor: 80, conciliado: 'S', data_conciliacao: '2026-11-04', historico: 'Tarifa' }],
		[902, { id: 902, conta: 4, tipo: 'C', valor: 500, conciliado: 'S', data_conciliacao: '2026-11-04', historico: 'Conciliado à mão' }],
		[903, { id: 903, conta: 4, tipo: 'D', valor: 33, conciliado: 'S', data_conciliacao: '2026-11-03', historico: 'Débito automático' }],
	]);
	const conciliados = [...mvs.values()];
	const abertos = [{ id: 950, conta: 4, tipo: 'D', valor: 999, data_mvto: '2026-11-03', historico: 'Cheque não compensado' }];
	const causas = s.categorizar({ ini, fim, conta: 4, linhas, mvs, conciliados, abertos, coberto: todos });
	const cat = (dia) => (causas.get(dia) || []).map((c) => [c.categoria, c.efeito]);

	test('cada linha e lançamento cai em uma categoria, com o efeito na diferença', () => {
		expect(cat('2026-11-02')).toEqual(expect.arrayContaining([['sem_par', 100], ['sugerida', 200], ['data', -33]]));
		expect(cat('2026-11-03')).toEqual(expect.arrayContaining([['valor', -5], ['data', -80], ['ignorada', 10], ['data', 33], ['so_sistema', 0]]));
		expect(cat('2026-11-04')).toEqual(expect.arrayContaining([['data', 80], ['sem_extrato', -500], ['pendente', 0]]));
	});

	test('lançamento conciliado sem linha com par pendente de mesmo valor em até 3 dias vira "data trocada"', () => {
		const lancado = causas.get('2026-11-03').find((c) => c.lancamento === 903);
		expect(lancado).toMatchObject({ categoria: 'data', linha: 7 });
	});

	test('a soma dos efeitos explica a mudança da diferença; o resto é "não explicado"', () => {
		const { pontos } = s.normalizarPontos([{ codigo: 1, data: '2026-11-01', tipo: 'C', origem: 'O', saldo: 1000 }]);
		const movimento = mov({ '2026-11-02': [300, 33], '2026-11-03': [10, 130] });
		const banco = s.reconstruir({ ini, fim, pontos, movimento, coberto: todos });
		const conc = { base: 1000, dias: mov({ '2026-11-03': [0, 78], '2026-11-04': [500, 80] }) };
		const lanc = { base: 1000, dias: mov({ '2026-11-03': [0, 1077], '2026-11-04': [500, 80] }) };
		const dias = s.montarDias({ ini, fim, banco, movimento, conc, lanc, causas });
		dias.forEach((d) => expect(d.nao_explicado).toBe(0));
		expect(dias.map((d) => d.diferenca)).toEqual([267, 225, -195]); // banco 1267/1147/1147 (a pendente fica fora) − conciliado 1000/922/1342
		expect(dias[1].a_conciliar).toBe(-999);
		const lancado = s.montarDias({ ini, fim, banco, movimento, conc, lanc, causas, comparar: 'lancado' });
		expect(lancado[1].diferenca).toBe(1224);
	});

	test('diferença que já vinha de antes aparece no primeiro dia', () => {
		const { pontos } = s.normalizarPontos([{ codigo: 1, data: '2026-11-01', tipo: 'C', origem: 'O', saldo: 1100 }]);
		const banco = s.reconstruir({ ini, fim: ini, pontos, movimento: new Map(), coberto: todos });
		const [d] = s.montarDias({ ini, fim: ini, banco, conc: { base: 1000, dias: new Map() }, lanc: { base: 1000, dias: new Map() }, causas: new Map() });
		expect(d.pendencias).toEqual({ anterior: 1 });
		expect(d.diferenca).toBe(100);
	});
});

describe('captura do saldo', () => {
	test('OFX: saldo contábil e disponível', () => {
		const t = '<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261022<TRNAMT>10<FITID>a<MEMO>x</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>1234.56<DTASOF>20261031</LEDGERBAL><AVAILBAL><BALAMT>1000,00<DTASOF>20261031</AVAILBAL></STMTRS></OFX>';
		expect(ofx.ler(t)).toMatchObject({ saldo: { valor: 1234.56, data: '2026-10-31' }, disponivel: { valor: 1000, data: '2026-10-31' } });
	});

	test('OFX sem linha nova ainda guarda o saldo (sem repetir a mesma leitura)', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE TIPO_CONTA <> 'C'/, [{ codigo: 4, nome: 'BB', banco: '001', conta: '45678-9', acctid: '45678-9', filial: 1 }]);
		falso.quando(/SELECT l\.CHAVE_BANCO AS chave/, [{ chave: 'a', fitid: 'a' }]);
		falso.quando(/FROM pub\.cad_extratobanco_saldo WHERE CT_MOVTO_ID = :conta AND DATA = :data AND TIPO = :tipo AND ORIGEM = 'O'/, (r) => (r.tipo === 'D' ? [{ codigo: 9 }] : []));
		const t = '<OFX><BANKID>001<ACCTID>45678-9<BANKTRANLIST><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261022<TRNAMT>10<FITID>a<MEMO>x</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>50<DTASOF>20261031</LEDGERBAL><AVAILBAL><BALAMT>40<DTASOF>20261031</AVAILBAL></STMTRS></OFX>';
		const r = await extrato.importarOfx({ conteudo: t, arquivo: 'x.ofx', contaEscolhida: 0, contasPermitidas: [{ codigo: 4, nome: 'BB' }], filiais: [1], usuario: 1 });
		expect(r).toMatchObject({ novas: 0, saldos_guardados: 1 });
		const ins = falso.gravados(/INSERT INTO pub\.cad_extratobanco_saldo/);
		expect(ins).toHaveLength(1);
		expect(ins[0].repl).toMatchObject({ conta: 4, data: '2026-10-31', tipo: 'C', valor: 50 });
		expect(falso.gravados(/INSERT INTO pub\.cad_extratobanco_tabela/)).toHaveLength(0);
	});

	test('Open Finance: PENDING gravada como pendente; volta lançada com o mesmo id e passa a lançada', async () => {
		expect(of.normalizarTransacao({ transactionId: 'x', date: '2026-11-10', amount: '5', status: 'PENDING' }, 'debit')).toMatchObject({ pendente: true, tipo: 'D' });
		expect(of.normalizarTransacao({ transactionId: 'y', date: '2026-11-10', amount: '5', status: 'POSTED' }, 'debit').pendente).toBe(false);
		falso.quando(/SELECT l\.CHAVE_BANCO AS chave/, [{ chave: 'OF:y', fitid: 'y' }]);
		await extrato.gravar('T', {
			conta: { codigo: 7, banco: '341' }, origem: 'F', arquivo: 'of', inicio: '2026-11-01', fim: '2026-11-10',
			transacoes: [{ chave: 'OF:x', fitid: 'x', tipo: 'D', data: '2026-11-10', valor: 5, descricao: 'PIX', pendente: true }, { chave: 'OF:y', fitid: 'y', tipo: 'D', data: '2026-11-09', valor: 5, descricao: 'PIX', pendente: false }],
		});
		expect(falso.gravados(/INSERT IGNORE INTO pub\.cad_extratobanco_linhas/)[0].repl).toMatchObject({ chave: 'OF:x', situacao: 'P' });
		expect(falso.gravados(/SET SITUACAO_BANCO = NULL/)[0].repl).toMatchObject({ chaves: ['OF:y'] });
	});

	test('pendentes que sumiram do banco saem do extrato (nunca conciliadas)', async () => {
		falso.quando(/CHAVE_BANCO AS chave[\s\S]*SITUACAO_BANCO = 'P'[\s\S]*CONCILIADO, 'N'\) <> 'S'/, [{ codigo: 55, chave: 'OF:x' }, { codigo: 56, chave: 'OF:y' }]);
		const n = await of.retirarPendentesSumidas('T', 7, '2026-11-01', '2026-11-10', ['OF:y']);
		expect(n).toBe(1);
		expect(falso.gravados(/DELETE FROM pub\.cad_extratobanco_linhas WHERE CODIGO IN/)[0].repl).toEqual({ ids: [55] });
	});

	test('resposta do saldo do Open Finance: saldo, hora de Brasília e próxima atualização', () => {
		expect(of.lerRespostaSaldo({ balance: 1234.5, updateDateTime: '2026-11-13T13:32:00.000Z', nextUpdate: '2026-11-13T19:32:00Z' }))
			.toEqual({ saldo: 1234.5, momento: '2026-11-13 10:32:00', proxima: '2026-11-13 16:32:00' });
		expect(of.lerRespostaSaldo({ data: { balance: '10.5' } }).saldo).toBe(10.5);
		expect(Number.isNaN(of.lerRespostaSaldo({}).saldo)).toBe(true);
	});
});

describe('saldo informado à mão, permissões e filiais (controller)', () => {
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		return res;
	};
	const pedir = async (fn, req) => { const res = resposta(); await fn({ userId: 3, query: {}, params: {}, body: {}, ...req }, res); return res; };

	test('informar sem a permissão 120.02: 403 com o caminho; nada é gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '120.02');
		const r = await pedir(controller.informarSaldo, { body: { conta: 4, data: '2026-11-10', saldo: 100 } });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toMatch(/120\.02/);
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('ver a aba sem a 120.01: 403', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '120.01');
		expect((await pedir(controller.saldos, { query: { conta: 4 } })).statusCode).toBe(403);
	});

	test('conta de outra empresa (não liberada): 404', async () => {
		expect((await pedir(controller.saldos, { query: { conta: 99 } })).statusCode).toBe(404);
		expect((await pedir(controller.informarSaldo, { body: { conta: 99, data: '2026-11-10', saldo: 100 } })).statusCode).toBe(404);
	});

	test('informar: valida, grava e registra a auditoria (inclusão)', async () => {
		const ruim = await pedir(controller.informarSaldo, { body: { conta: 4, data: '2026-12-01', saldo: '' } });
		expect(ruim.statusCode).toBe(422);
		expect(ruim.corpo.erros).toHaveLength(2);
		falso.quando(/WHERE s\.CODIGO = :c/, [{ codigo: 1000, conta: 4, data: '2026-11-10', tipo: 'C', origem: 'M', saldo: 1250.5, observacao: 'Internet banking' }]);
		const r = await pedir(controller.informarSaldo, { body: { conta: 4, data: '2026-11-10', saldo: '1.250,50', tipo: 'C', observacao: 'Internet banking' } });
		expect(r.statusCode).toBe(201);
		expect(falso.gravados(/INSERT INTO pub\.cad_extratobanco_saldo/)[0].repl).toMatchObject({ conta: 4, data: '2026-11-10', tipo: 'C', saldo: 1250.5, obs: 'Internet banking' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_extratobanco_saldo', acao: 'I', registroId: 1000 }));
	});

	test('excluir: só o informado à mão (409 para OFX e Open Finance); exige 120.04', async () => {
		falso.quando(/WHERE s\.CODIGO = :c/, (r) => (r.c === 5 ? [{ codigo: 5, conta: 4, data: '2026-11-10', tipo: 'D', origem: 'F', saldo: 10 }] : [{ codigo: 6, conta: 4, data: '2026-11-10', tipo: 'C', origem: 'M', saldo: 10 }]));
		expect((await pedir(controller.excluirSaldo, { params: { id: 5 } })).statusCode).toBe(409);
		const ok = await pedir(controller.excluirSaldo, { params: { id: 6 } });
		expect(ok.corpo).toEqual({ success: true });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 6 }));
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '120.04');
		expect((await pedir(controller.excluirSaldo, { params: { id: 6 } })).statusCode).toBe(403);
	});

	test('buscar saldo agora: conta sem Open Finance responde 422', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :c/, [{ codigo: 4, nome: 'BB', open_finance: 0, hash: null }]);
		const r = await pedir(controller.buscarSaldo, { body: { conta: 4 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/não está habilitada no Open Finance/);
	});
});
