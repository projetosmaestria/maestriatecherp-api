/*
 * Testes do caixa/balcão (services/financeiro/caixa_balcao.js), sem banco: as regras dos saldos (porte das
 * getValor* do desktop, conferidas contra 16.334 de 16.342 sessões fechadas da tabacaria) e as regras das ações
 * (situação da sessão, limites, vínculos), com o banco falso de test/financeiro/banco_falso.js.
 * Rodar: npx jest test/financeiro
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(), proximoCodigoBaixa: async () => 777,
		__falso: falso,
	};
});

const b = require('../../services/financeiro/baixa/banco');
const caixa = require('../../services/financeiro/caixa_balcao');

const falso = b.__falso;
const linha = (tipo, cd, valor, extra = {}) => ({ tipo, cd, valor, nf: 0, r: 0, ...extra });
const sessao = (x = {}) => ({
	id: 50, caixa: 3, caixa_nome: 'Caixa da loja', filial: 1, operador: 7, operador_nome: 'Operador', situacao: 'A', chave_conta: 0,
	data_abertura: '2026-11-02', hora_abertura: '08:00:00', data_fechamento: null, hora_fechamento: null, data_encerramento: null, hora_encerramento: null,
	gravado_dinheiro: 0, gravado_cheque_recebido: 0, gravado_cartao: 0, gravado_pix: 0, gravado_cheque_emitido: 0, gravado_credito_cliente: 0, gravado_credito_fornecedor: 0,
	...x,
});
/** Respostas da sessão e dos saldos (componentes de dinheiro informados). */
function prepararSessao(s, componentes = []) {
	falso.quando(/FROM fin\.mov_caixa MC[\s\S]*WHERE MC\.CODIGO = :sessao/, (r) => (Number(r.sessao) === s.id ? [{ ...s }] : []));
	falso.quando(/AS nf, IF\(CM\.MVTO_CAIXA IS NULL/, componentes.map((c) => ({ sessao: s.id, ...c })));
}

beforeEach(() => falso.limpar());

describe('saldos por espécie (regras do desktop)', () => {
	test('dinheiro: D e S com crédito positivo e o resto negativo; troco (S) a débito tira do dinheiro', () => {
		const s = caixa.saldosDosComponentes([linha('D', 'C', 100), linha('D', 'D', 30), linha('S', 'D', 5)]);
		expect(s.dinheiro).toBe(65);
	});

	test('dinheiro: transferência (T) só conta quando não vem de recebimento nem de crédito de cliente em nota', () => {
		const s = caixa.saldosDosComponentes([
			linha('T', 'C', 50), linha('T', 'D', 20),
			linha('T', 'C', 999, { r: 1 }), linha('T', 'D', 888, { nf: 1 }),
		]);
		expect(s.dinheiro).toBe(30);
	});

	test('cartão, pix e cheque emitido: crédito +, o resto −; o que não é crédito nem débito também desconta', () => {
		const s = caixa.saldosDosComponentes([linha('C', 'C', 80), linha('C', 'D', 10), linha('X', 'C', 40), linha('X', '', 5), linha('E', 'D', 25)]);
		expect(s).toMatchObject({ cartao: 70, pix: 35, cheque_emitido: -25 });
	});

	test('créditos e cheques recebidos vêm das consultas próprias; acréscimo, desconto e juros não entram em espécie', () => {
		const s = caixa.saldosDosComponentes([linha('A', 'C', 7), linha('O', 'D', 3), linha('J', 'C', 2)], {
			creditos: { credito_cliente: '-68.67', credito_fornecedor: '12.5' }, chequesRecebidos: '150.10',
		});
		expect(s).toEqual({ dinheiro: 0, cheque_recebido: 150.1, cartao: 0, pix: 0, cheque_emitido: 0, credito_cliente: -68.67, credito_fornecedor: 12.5 });
	});

	test('arredonda em 2 casas e soma o total geral das 7 espécies', () => {
		const s = caixa.saldosDosComponentes([linha('D', 'C', 0.1), linha('D', 'C', 0.2), linha('X', 'C', 1.005)]);
		expect(s.dinheiro).toBe(0.3);
		expect(caixa.totalGeral({ ...s, cartao: 10 })).toBe(b.r2(0.3 + s.pix + 10));
	});

	test('a consulta dos créditos tira as linhas repetidas por título (SELECT DISTINCT do desktop)', () => {
		const sql = caixa.sqlCreditos('IN (:ids)', { banco: 'fin' });
		expect(sql).toMatch(/SELECT DISTINCT g\.sessao, g\.qual, g\.cli_for, g\.tipo, g\.c, g\.d/);
		expect(sql).toMatch(/GROUP BY MV\.COD_MOVCAIXA, CM\.CT_PAGAR_RECEB/);
		expect(caixa.condicaoSessoes([3, 3, 0, 5])).toEqual({ cond: 'IN (:sessoesIds)', repl: { sessoesIds: [3, 5] } });
		expect(caixa.condicaoSessoes({ sql: 'SELECT 1', repl: { a: 1 } })).toEqual({ cond: 'IN (SELECT 1)', repl: { a: 1 } });
	});

	test('saldos() junta componentes, créditos e cheques por sessão', async () => {
		falso.quando(/AS nf, IF\(CM\.MVTO_CAIXA IS NULL/, [{ sessao: 1, ...linha('D', 'C', 10) }, { sessao: 2, ...linha('C', 'C', 5) }]);
		falso.quando(/AS credito_cliente/, [{ sessao: 2, credito_cliente: 3, credito_fornecedor: 0 }]);
		falso.quando(/AS cheque, CH\.VALOR/, [{ sessao: 1, valor: 7 }]);
		const r = await caixa.saldos(null, [1, 2]);
		expect(r.get(1)).toMatchObject({ dinheiro: 10, cheque_recebido: 7, credito_cliente: 0 });
		expect(r.get(2)).toMatchObject({ cartao: 5, credito_cliente: 3 });
	});
});

describe('abrir, fechar e reabrir', () => {
	test('não abre um segundo caixa para o mesmo operador', async () => {
		falso.quando(/WHERE MC\.COD_VEND = :usuario AND MC\.STATUS = 'A'/, [sessao()]);
		await expect(caixa.abrir('T', { usuario: 7, caixa: 3 })).rejects.toMatchObject({ status: 409 });
	});

	test('abre só conta do tipo caixa liberada ao colaborador e sem sessão aberta', async () => {
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ codigo: 3, nome: 'Caixa da loja', tipo: 'C', filial: 1, ativa: 'S' }]);
		await expect(caixa.abrir('T', { usuario: 7, caixa: 3 })).rejects.toMatchObject({ status: 422 }); // sem conta_vendedor
		falso.quando(/FROM fin\.conta_vendedor/, [{ ok: 1 }]);
		falso.quando(/WHERE COD_CX = :caixa AND STATUS = 'A' LIMIT 1 FOR UPDATE/, [{ id: 9, operador: 2 }]);
		await expect(caixa.abrir('T', { usuario: 7, caixa: 3 })).rejects.toMatchObject({ status: 409 });
		falso.quando(/WHERE COD_CX = :caixa AND STATUS = 'A' LIMIT 1 FOR UPDATE/, []);
		falso.quando(/WHERE MC\.CODIGO = :sessao/, [sessao({ id: 1000 })]);
		const s = await caixa.abrir('T', { usuario: 7, caixa: 3, data: '2026-11-02' });
		expect(s.id).toBe(1000);
		const [ins] = falso.gravados(/INSERT INTO fin\.mov_caixa/);
		expect(ins.repl).toMatchObject({ caixa: 3, usuario: 7, data: '2026-11-02' });
	});

	test('fechar grava os 7 saldos calculados e a situação F', async () => {
		prepararSessao(sessao(), [linha('D', 'C', 120), linha('X', 'C', 30)]);
		const r = await caixa.fechar('T', { sessao: 50 });
		expect(r.saldos).toMatchObject({ dinheiro: 120, pix: 30 });
		const [saldos] = falso.gravados(/UPDATE fin\.mov_caixa SET SALDO_DINHEIRO = :s0/);
		expect(saldos.repl).toMatchObject({ s0: 120, s3: 30, sessao: 50 });
		expect(falso.gravados(/STATUS = 'F'/)).toHaveLength(1);
	});

	test('fechar exige o caixa aberto; reabrir recusa encerrado e outro operador sem supervisor', async () => {
		prepararSessao(sessao({ situacao: 'F' }));
		await expect(caixa.fechar('T', { sessao: 50 })).rejects.toMatchObject({ status: 409 });
		await expect(caixa.reabrir('T', { sessao: 50, usuario: 8 })).rejects.toMatchObject({ status: 403 });
		prepararSessao(sessao({ situacao: 'E' }));
		await expect(caixa.reabrir('T', { sessao: 50, usuario: 7 })).rejects.toMatchObject({ status: 409 });
	});

	test('o supervisor reabre o caixa de outro operador e passa a ser o operador', async () => {
		prepararSessao(sessao({ situacao: 'F' }));
		await caixa.reabrir('T', { sessao: 50, usuario: 8, supervisor: true });
		const [up] = falso.gravados(/SET STATUS = 'A', COD_VEND = :usuario/);
		expect(up.repl).toMatchObject({ usuario: 8, sessao: 50 });
	});

	test('reabrir limpa a data e a hora do fechamento anterior (data zero: as colunas não aceitam nulo)', async () => {
		prepararSessao(sessao({ situacao: 'F', data_fechamento: '2026-11-01', hora_fechamento: '18:00:00' }));
		await caixa.reabrir('T', { sessao: 50, usuario: 7 });
		const [up] = falso.gravados(/SET STATUS = 'A', COD_VEND = :usuario/);
		expect(up.sql).toMatch(/DT_FECHAMENTO = '0000-00-00', HR_FECHAMENTO = '00:00:00'/);
		expect(up.repl).toMatchObject({ usuario: 7, sessao: 50 });
		expect(falso.gravados(/SALDO_DINHEIRO/)).toHaveLength(0); // os saldos são regravados no próximo fechamento
	});
});

describe('dinheiro da sessão encerrada (exibição)', () => {
	test('desconta o transferido no encerramento: zero quando foi tudo, com o transferido e o dinheiro de antes à parte', () => {
		const s = caixa.saldosDosComponentes([linha('D', 'C', 250), linha('X', 'C', 30)]);
		const e = caixa.descontarEncerramento(s, 250);
		expect(e).toEqual({ saldos: { ...s, dinheiro: 0 }, transferido_encerramento: 250, dinheiro_antes_encerramento: 250 });
		expect(caixa.totalGeral(e.saldos)).toBe(30);
		expect(s.dinheiro).toBe(250); // o saldo calculado (gravado para o desktop) não muda
		expect(caixa.descontarEncerramento(s, 0)).toEqual({ saldos: s, transferido_encerramento: 0, dinheiro_antes_encerramento: 250 });
		// encerramento de caixa negativo do desktop (débito na conta): volta a zero
		expect(caixa.descontarEncerramento({ ...s, dinheiro: -40 }, -40).saldos.dinheiro).toBe(0);
	});

	test('a consulta do transferido só pega sessões encerradas com lançamento do encerramento (débito na conta negativo)', () => {
		const sql = caixa.sqlTransferidoEncerramento('IN (:ids)', { banco: 'fin' });
		expect(sql).toMatch(/JOIN fin\.mv_conta MTE ON MTE\.CODIGO = ME\.CHAVE_CONTA/);
		expect(sql).toMatch(/ME\.STATUS = 'E' AND ME\.CHAVE_CONTA > 0/);
		expect(sql).toMatch(/IF\(MTE\.CREDITO_DEBITO = 'D', -MTE\.VALOR, MTE\.VALOR\)/);
	});

	test('saldosExibidos e totais descontam só as encerradas; o estorno (F, CHAVE_CONTA 0) volta ao saldo anterior', async () => {
		falso.quando(/AS nf, IF\(CM\.MVTO_CAIXA IS NULL/, [{ sessao: 1, ...linha('D', 'C', 250) }, { sessao: 2, ...linha('D', 'C', 80) }]);
		falso.quando(/AS valor\s+FROM fin\.mov_caixa ME[\s\S]*GROUP BY ME\.CODIGO/, [{ sessao: 1, valor: 250 }]);
		const r = await caixa.saldosExibidos(null, [1, 2]);
		expect(r.get(1)).toMatchObject({ saldos: { dinheiro: 0 }, transferido_encerramento: 250, dinheiro_antes_encerramento: 250 });
		expect(r.get(2)).toMatchObject({ saldos: { dinheiro: 80 }, transferido_encerramento: 0 });

		falso.limpar();
		falso.quando(/AS nf, IF\(CM\.MVTO_CAIXA IS NULL/, [linha('D', 'C', 330)]);
		falso.quando(/AS valor\s+FROM fin\.mov_caixa ME/, [{ valor: 250 }]);
		expect(await caixa.totais(null, [1, 2])).toMatchObject({ dinheiro: 80, transferido_encerramento: 250, dinheiro_antes_encerramento: 330 });

		falso.limpar(); // depois do estorno a sessão não é mais E: a consulta não devolve nada
		falso.quando(/AS nf, IF\(CM\.MVTO_CAIXA IS NULL/, [{ sessao: 1, ...linha('D', 'C', 250) }]);
		expect((await caixa.saldosExibidosDaSessao(null, 1)).saldos.dinheiro).toBe(250);
	});
});

describe('transferências, encerramento e exclusão', () => {
	const conta = { codigo: 4, nome: 'Banco do Brasil', tipo: 'B', filial: 1, ativa: 'S' };
	const plano = () => falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO = :plano AND TIPO = 'O'/, [{ codigo: 9, nome: 'Transferências' }]);

	test('caixa → conta é limitada ao dinheiro do caixa aberto', async () => {
		prepararSessao(sessao(), [linha('D', 'C', 100)]);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [conta]);
		plano();
		await expect(caixa.transferirCaixaParaConta('T', { sessao: 50, conta: 4, valor: 150, plano: 9 })).rejects.toMatchObject({ status: 422 });
		const r = await caixa.transferirCaixaParaConta('T', { sessao: 50, conta: 4, valor: 60, plano: 9, data: '2026-11-02' });
		expect(r.valor).toBe(60);
		const [mc] = falso.gravados(/INSERT INTO fin\.mv_caixa/);
		expect(mc.repl).toMatchObject({ tipo: 'D', especie: 'T', valor: 60, sessao: 50 });
		const [mv] = falso.gravados(/INSERT INTO fin\.mv_conta/);
		expect(mv.repl).toMatchObject({ conta: 4, tipo: 'C', valor: 60, conciliado: 'S', conciliacao: '2026-11-02' });
		expect(falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_SISTEMA/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.ct_mvto SET SALDO_CONCILIADO/)).toHaveLength(1);
	});

	test('não transfere de/para conta do tipo caixa nem com caixa fechado', async () => {
		prepararSessao(sessao(), [linha('D', 'C', 100)]);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [{ ...conta, tipo: 'C' }]);
		await expect(caixa.transferirContaParaCaixa('T', { sessao: 50, conta: 4, valor: 10, plano: 9 })).rejects.toMatchObject({ status: 422 });
		prepararSessao(sessao({ situacao: 'F' }));
		await expect(caixa.transferirContaParaCaixa('T', { sessao: 50, conta: 4, valor: 10, plano: 9 })).rejects.toMatchObject({ status: 409 });
	});

	test('encerrar: só fechado; transfere o dinheiro positivo (plano do parâmetro TRANSFERENCIAS), grava CHAVE_CONTA e passa a E', async () => {
		prepararSessao(sessao({ situacao: 'F' }), [linha('D', 'C', 250)]);
		falso.quando(/FROM fin\.ct_mvto WHERE CODIGO = :conta/, [conta]);
		falso.quando(/SELECT TRANSFERENCIAS AS plano/, [{ plano: 9 }]);
		plano();
		await expect(caixa.encerrar('T', { sessao: 50 })).rejects.toMatchObject({ status: 422 }); // sem conta
		falso.estado.gravacoes = [];
		const r = await caixa.encerrar('T', { sessao: 50, conta: 4, data: '2026-11-02' });
		expect(r.transferencia).toMatchObject({ valor: 250, plano: { codigo: 9 } });
		expect(falso.gravados(/SET CHAVE_CONTA = :mv/)[0].repl).toMatchObject({ sessao: 50 });
		expect(falso.gravados(/SET STATUS = 'E'/)).toHaveLength(1);
		expect(falso.gravados(/UPDATE fin\.cheques/).length).toBeGreaterThan(0);
	});

	test('encerrar sem dinheiro encerra sem transferir; sem movimento pede para excluir', async () => {
		prepararSessao(sessao({ situacao: 'F' }), [linha('D', 'D', 10)]);
		falso.quando(/SELECT COUNT\(\*\) AS qtd FROM fin\.mv_caixa WHERE COD_MOVCAIXA/, [{ qtd: 1 }]);
		const r = await caixa.encerrar('T', { sessao: 50 });
		expect(r.transferencia).toBeNull();
		falso.limpar();
		prepararSessao(sessao({ situacao: 'F' }), []);
		falso.quando(/SELECT COUNT\(\*\) AS qtd FROM fin\.mv_caixa WHERE COD_MOVCAIXA/, [{ qtd: 0 }]);
		await expect(caixa.encerrar('T', { sessao: 50 })).rejects.toMatchObject({ status: 409 });
	});

	test('estornar o encerramento lança o contrário do lançamento do encerramento e zera CHAVE_CONTA', async () => {
		prepararSessao(sessao({ situacao: 'E', chave_conta: 77 }));
		falso.quando(/FROM fin\.mv_conta WHERE CODIGO = :id/, [{ id: 77, conta: 4, tipo: 'C', valor: 250, conciliado: 'S', plano: 9, centro: 0 }]);
		const r = await caixa.estornarEncerramento('T', { sessao: 50, data: '2026-11-03' });
		expect(r.estorno).toMatchObject({ conta: 4, valor: 250, tipo: 'D' });
		const [mv] = falso.gravados(/INSERT INTO fin\.mv_conta/);
		expect(mv.repl).toMatchObject({ tipo: 'D', valor: 250, conta: 4 });
		expect(falso.gravados(/SET STATUS = 'F', CHAVE_CONTA = 0/)).toHaveLength(1);
	});

	test('excluir é tudo ou nada: com lançamento, título, nota ou cheque responde 409 com os vínculos', async () => {
		prepararSessao(sessao({ situacao: 'F' }));
		falso.quando(/FROM fin\.mv_caixa WHERE COD_MOVCAIXA = :id/, [{ qtd: 2 }]);
		falso.quando(/FROM pri\.cad_nf WHERE COD_CAIXA = :id/, [{ qtd: 1 }]);
		await expect(caixa.excluir('T', { sessao: 50 })).rejects.toMatchObject({
			status: 409, detalhes: { vinculos: [{ nome: 'lançamento(s) de caixa', qtd: 2 }, { nome: 'nota(s) fiscal(is)', qtd: 1 }] },
		});
		expect(falso.gravados(/DELETE FROM fin\.mov_caixa/)).toHaveLength(0);
		falso.limpar();
		prepararSessao(sessao({ situacao: 'F' }));
		await caixa.excluir('T', { sessao: 50 });
		expect(falso.gravados(/DELETE FROM fin\.mov_caixa/)).toHaveLength(1);
	});
});
