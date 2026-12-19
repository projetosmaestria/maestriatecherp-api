/*
 * Previsão de viagem, etapa 2 (chamado 51693): trava das viagens no faturamento do pedido, avisos de FOB/Outro e a
 * impressão com o frete junto (CIF) ou separado (FOB).
 */
jest.mock('../../services/vendas/previsao_viagem/banco', () => ({
	PRI: () => 'dp_principal', PUB: () => 'dp_publico', FIN: () => 'dp_financeiro',
	consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), r2: (v) => Math.round((Number(v) || 0) * 100) / 100, moeda: (v) => String(v), agora: () => ({}),
}));
jest.mock('../../services/vendas/previsao_viagem/consulta', () => ({ ativa: jest.fn(), ler: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v }));

const b = require('../../services/vendas/previsao_viagem/banco');
const consulta = require('../../services/vendas/previsao_viagem/consulta');
const helper = require('../../utils/helper.util');
const faturamento = require('../../services/vendas/previsao_viagem/faturamento');
const { conferirPrevisao, ErroFaturar } = require('../../services/vendas/faturar_pedido/gravacao');
const freteVenda = require('../../services/documentos/provedores/venda_frete');
const motor = require('../../services/documentos/motor');

const previsao = (extra = {}) => ({
	km: 120, modalidade: 'CIF', com_cte: 'N', valor_total: 600, total_viagens: 3, observacoes: '',
	viagens: [{ tipo: 1, descricao: 'Truck', quantidade: 2, valor_viagem: 200, valor_total: 400 }, { tipo: 2, descricao: 'Toco', quantidade: 1, valor_viagem: 200, valor_total: 200 }],
	...extra,
});

/** banco.consultar: 1ª chamada = notas por tipo, 2ª = veículo da placa (Promise.all na ordem). */
function banco({ notas = [], veiculo = { codigo: 7, placa: 'ABC1D23', tipo: 1, descricao: 'Truck' } } = {}) {
	b.consultar.mockImplementation(async (sql) => {
		if (sql.includes('COUNT(DISTINCT nf.CODIGO)')) return notas;
		if (sql.includes('FROM dp_publico.cad_veic v')) return veiculo ? [veiculo] : [];
		return [];
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	consulta.ativa.mockResolvedValue(true);
	consulta.ler.mockResolvedValue(previsao());
	helper.verificarPermissao.mockResolvedValue(false);
});

describe('situação das viagens (como validarFaturamentoPrevisaoViagem do desktop)', () => {
	test('sem o parâmetro ou sem previsão: null', async () => {
		consulta.ativa.mockResolvedValueOnce(false);
		expect(await faturamento.situacao(10, 'ABC-1D23')).toBeNull();
		consulta.ler.mockResolvedValueOnce(null);
		expect(await faturamento.situacao(10, 'ABC-1D23')).toBeNull();
	});

	test('abaixo do previsto: não passa; previstas pela parte inteira', async () => {
		consulta.ler.mockResolvedValueOnce(previsao({ viagens: [{ tipo: 1, descricao: 'Truck', quantidade: 2.6, valor_viagem: 200, valor_total: 520 }] }));
		banco({ notas: [{ tipo: 1, notas: 1 }] });
		const s = await faturamento.situacao(10, 'abc-1d23');
		expect(s).toMatchObject({ previstas: 2, faturadas: 1, acima: false, sem_tipo: false });
		expect(s.viagens[0]).toMatchObject({ previstas: 2, faturadas: 1 });
	});

	test('chegou ao previsto: a próxima nota passa', async () => {
		banco({ notas: [{ tipo: 1, notas: 2 }, { tipo: 2, notas: 1 }] });
		const s = await faturamento.situacao(10, 'ABC1D23');
		expect(s).toMatchObject({ previstas: 2, faturadas: 2, acima: true });
		expect(faturamento.mensagens(s).bloqueio).toContain('previu 2 viagem(ns) de Truck e já tem 2 nota(s)');
	});

	test('veículo de um tipo fora da previsão também pede a confirmação', async () => {
		banco({ veiculo: { codigo: 8, placa: 'XYZ9A88', tipo: 5, descricao: 'Carreta' } });
		const s = await faturamento.situacao(10, 'XYZ9A88');
		expect(s).toMatchObject({ previstas: 0, faturadas: 0, acima: true });
		expect(faturamento.mensagens(s).bloqueio).toContain('do tipo Carreta, que não está na previsão de viagem do pedido 10');
	});

	test('sem placa ou veículo sem tipo: não confere (como o desktop)', async () => {
		banco({ veiculo: { codigo: 8, placa: 'XYZ9A88', tipo: 0, descricao: null } });
		expect(await faturamento.situacao(10, 'XYZ9A88')).toMatchObject({ acima: false, sem_tipo: true });
		banco();
		expect(await faturamento.situacao(10, '')).toMatchObject({ acima: false, sem_tipo: true, veiculo: null });
	});

	test('a contagem ignora canceladas e inclui as notas de vários pedidos', async () => {
		banco();
		await faturamento.situacao(10, 'ABC1D23');
		const sql = b.consultar.mock.calls.map((c) => c[0]).find((x) => x.includes('COUNT(DISTINCT nf.CODIGO)'));
		expect(sql).toContain("COALESCE(nf.CANCELADA, 'N') <> 'S'");
		expect(sql).toContain('pedidos_nf');
		expect(sql).toContain("nf.CLI_FOR = 'C'");
	});
});

describe('conferência no faturamento (gravação)', () => {
	const ds = (extra = {}) => [{ pedido: { CODIGO: 10, PLACA_VEICULO: 'ABC-1D23', VALOR_FRETE: 0, ...extra } }];

	test('acima do previsto sem a 031.11: 409 previsao_viagem com o caminho', async () => {
		banco({ notas: [{ tipo: 1, notas: 2 }] });
		const e = await conferirPrevisao(ds(), {}, { req: { userId: 3 } }).catch((x) => x);
		expect(e).toBeInstanceOf(ErroFaturar);
		expect(e.status).toBe(409);
		expect(e.extra.codigo).toBe('previsao_viagem');
		expect(e.extra.permissao.codigo).toBe('031.11');
		expect(e.extra.permissao.caminho).toContain('031 - Saídas');
	});

	test('acima do previsto com a 031.11: pede confirmação; confirmado, vai para o histórico', async () => {
		helper.verificarPermissao.mockResolvedValue(true);
		banco({ notas: [{ tipo: 1, notas: 2 }] });
		const e = await conferirPrevisao(ds(), {}, { req: { userId: 3 } }).catch((x) => x);
		expect(e.extra.codigo).toBe('confirmar');
		expect(e.extra.confirmacoes.map((x) => x.chave)).toEqual(['previsao_acima']);
		const ok = await conferirPrevisao(ds(), { confirmacoes: ['previsao_acima'] }, { req: { userId: 3 } });
		expect(ok.historico.get(10)).toContain('faturado acima da quantidade prevista para o tipo de veículo Truck (3ª nota, 2 prevista(s))');
	});

	test('FOB com frete zerado pede confirmação; com frete, não', async () => {
		consulta.ler.mockResolvedValue(previsao({ modalidade: 'FOB' }));
		banco();
		const e = await conferirPrevisao(ds(), {}, { req: {} }).catch((x) => x);
		expect(e.extra.confirmacoes.map((x) => x.chave)).toEqual(['fob_sem_frete']);
		await expect(conferirPrevisao(ds({ VALOR_FRETE: 600 }), {}, { req: {} })).resolves.toMatchObject({ avisos: [] });
		await expect(conferirPrevisao(ds(), { confirmacoes: ['fob_sem_frete'] }, { req: {} })).resolves.toBeTruthy();
	});

	test('Outro: aviso do CT-e', async () => {
		consulta.ler.mockResolvedValue(previsao({ modalidade: 'OUTRO' }));
		banco();
		const r = await conferirPrevisao(ds(), {}, { req: {} });
		expect(r.avisos).toEqual(['Pedido 10 com previsão de viagem do tipo Outro: verifique o faturamento do CT-e.']);
	});

	test('pedido sem previsão: nada muda', async () => {
		consulta.ler.mockResolvedValue(null);
		await expect(conferirPrevisao(ds(), {}, { req: {} })).resolves.toEqual({ historico: new Map(), avisos: [], situacoes: [] });
	});
});

describe('impressão com o frete junto (CIF) ou separado (FOB)', () => {
	const cif = () => ({
		frete: 0, total_geral: 1100,
		itens: [
			{ quantidade: 10, unitario: 55, frete_unitario: 5, unitario_sem_frete: 50, desconto: 0, total: 550 },
			{ quantidade: 5, unitario: 110, frete_unitario: 10, unitario_sem_frete: 100, desconto: 0, total: 550 },
		],
		previsao_viagem: previsao({ valor_total: 100 }),
	});

	test('sem previsão: o registro como está', () => {
		const v = { itens: [], frete: 10 };
		expect(freteVenda.ajustar(v, 'FOB')).toEqual({ v, previsao: null, viagens: [] });
	});

	test('CIF gravado e impressão FOB: produto sem frete e o frete no total', () => {
		const r = freteVenda.ajustar(cif(), 'FOB');
		expect(r.v.itens.map((i) => [i.unitario, i.total])).toEqual([[50, 500], [100, 500]]);
		expect(r.v.frete).toBe(100);
		expect(r.previsao).toMatchObject({ impressao_codigo: 'FOB', frete_separado: 100, frete_no_produto: 0, km: 120 });
		expect(r.viagens).toEqual([{ tipo: 'Truck', quantidade: 2, valor_viagem: 200, valor_total: 400 }, { tipo: 'Toco', quantidade: 1, valor_viagem: 200, valor_total: 200 }]);
	});

	test('sem escolha: como gravado (CIF embutido)', () => {
		const r = freteVenda.ajustar(cif(), '');
		expect(r.v.itens.map((i) => i.unitario)).toEqual([55, 110]);
		expect(r.previsao).toMatchObject({ impressao_codigo: 'CIF', frete_no_produto: 100 });
	});

	test('CIF como gravado: unitário exato (7 casas), para a soma dos produtos bater com o total', () => {
		const v = { frete: 0, previsao_viagem: previsao(), itens: [
			{ quantidade: 300, unitario: 49.4153, frete_unitario: 8.1853, unitario_sem_frete: 41.23, desconto: 0 },
			{ quantidade: 1300, unitario: 21.0342, frete_unitario: 3.4841615, unitario_sem_frete: 17.55, desconto: 0 }] };
		const r = freteVenda.ajustar(v, 'CIF');
		expect(r.v.itens.map((i) => [i.unitario, i.total])).toEqual([[49.4153, 14824.59], [21.0341615, 27344.41]]);
	});

	test('FOB gravado e impressão CIF: frete rateado no unitário, total igual', () => {
		const v = { ...cif(), frete: 100, previsao_viagem: previsao({ modalidade: 'FOB', valor_total: 100 }), itens: [
			{ quantidade: 10, unitario: 50, frete_unitario: 0, desconto: 0 }, { quantidade: 5, unitario: 100, frete_unitario: 0, desconto: 0 }] };
		const r = freteVenda.ajustar(v, 'CIF');
		expect(r.v.frete).toBe(0);
		expect(r.v.itens.map((i) => [i.unitario, i.total])).toEqual([[55, 550], [110, 550]]);
		expect(r.previsao.modalidade).toContain('FOB');
	});

	test('bloco "Previsão de viagem" do motor: viagens repetidas; sem previsão, some', () => {
		const html = '<div data-se="previsao.total_viagens" data-se-op="maior" data-se-valor="0"><p>{{previsao.km}} km · {{previsao.impressao}}</p><table><tbody><tr data-repetir="viagens"><td>{{viagem.tipo}}</td><td>{{viagem.quantidade}}</td></tr></tbody></table></div>';
		const r = freteVenda.ajustar(cif(), 'FOB');
		const com = motor.montar({ conteudo: html }, 'pedido_venda', { previsao: r.previsao, viagens: r.viagens }, 'Teste').html;
		expect(com).toContain('Frete separado do produto');
		expect(com).toContain('Truck');
		expect(com).toContain('Toco');
		const sem = motor.montar({ conteudo: html }, 'pedido_venda', { previsao: { total_viagens: '' }, viagens: [] }, 'Teste').html;
		expect(sem).not.toContain('km ·');
	});
});
