/*
 * Endereçamento do armazém (WMS do SAX desktop) desfeito ao cancelar ou excluir a nota — services/estoque/wms_nota.js
 * (docs/ordem_faturamento/03_recebimentos_cancelar.md, 20/12/2026), sem banco. Confere, como o ExclusaoFaturaArmazem do
 * desktop (ARMAZEM/entidades/uEnderecoProdutoUtils.pas l. 53-110):
 *  - saída: a quantidade volta ao endereço e a posição fica ocupada; endereço que não existe mais é recriado (o desktop
 *    fazia um UPDATE sem linha e a quantidade se perdia);
 *  - entrada: a quantidade sai do endereço e a posição é desocupada quando zera; sem quantidade suficiente, só aviso;
 *  - linha sem direção (X) segue a nota; o lote de pedidos volta a reservado; o histórico da nota é apagado;
 *  - WMS desligado ou sem as tabelas: nada é tocado;
 *  - a exclusão do faturamento (Gerenciador e Estornar da ordem) desfaz o endereçamento na mesma transação.
 * Rodar: npx jest test/financeiro/wms_nota
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = {};
const mockReset = () => Object.assign(mockBanco, {
	tabelas: ['principal.amz_historico', 'principal.amz_endereco_produto', 'principal.amz_predios_endereco', 'principal.amz_endereco_lotes_ped', 'principal.amz_predios', 'principal.produtos_volumes'],
	wms: 'S', historico: [], enderecos: {}, sql: [],
});
mockReset();

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		mockBanco.sql.push({ sql, r });
		if (/information_schema\.TABLES/.test(sql)) return mockBanco.tabelas.map((t) => ({ s: `teste_${t.split('.')[0]}`, t: t.split('.')[1] }));
		if (/SELECT ATIVAR_RECURSOS_WMS FROM/.test(sql)) return [{ ATIVAR_RECURSOS_WMS: mockBanco.wms }];
		if (/FROM teste_principal\.amz_historico WHERE ID_FATURA/.test(sql)) return mockBanco.historico;
		if (/FROM teste_principal\.amz_endereco_produto\s+WHERE/.test(sql)) {
			const e = mockBanco.enderecos[`${r.produto}:${r.predio}:${r.nivel}:${r.posicao}`];
			return e ? [e] : [];
		}
		if (/FROM teste_principal\.amz_predios WHERE ID/.test(sql)) return [{ ID_GALPAO: 1, ID_RUA: 2 }];
		if (/FROM teste_principal\.produtos_volumes/.test(sql)) return [{ DESCRICAO: 'Caixa 1' }];
		if (/FROM teste_publico\.cad_prod/.test(sql)) return [{ UNIDADE: 'CX' }];
		if (/FROM teste_principal\.mvto_produtos WHERE CHAVE_MVTO/.test(sql)) return [];
		return [];
	}),
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/estoque/movimento', () => ({ estornarVarios: jest.fn(async () => {}) }));
jest.mock('../../services/estoque/locacao_serie', () => ({ desfazerNota: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/faturar_pedido/estorno', () => ({ devolverPedidos: jest.fn(async () => []), titulosResponsavelBaixados: jest.fn(async () => []), condicaoNotaDoTitulo: jest.requireActual('../../services/vendas/faturar_pedido/estorno').condicaoNotaDoTitulo }));
jest.mock('../../services/financeiro/baixa/credito', () => ({ excluirDaNota: jest.fn(async () => []), usos: jest.fn(async () => new Map()) }));
jest.mock('../../services/financeiro/baixa/credito_fornecedor', () => ({ lancar: jest.fn(async () => 1) }));

const auditoria = require('../../utils/auditoria');

let wms;
let exclusao;
const linha = (extra = {}) => ({ ID: 1, ID_PRODUTO: 50, ID_VOLUME: 4, ID_PREDIO: 3, NIVEL: 2, POSICAO: 1, QTDE: 5, ENT_SAI: 'S', ID_LOTEPEDIDO: 0, ...extra });
const achar = (re) => mockBanco.sql.find((x) => re.test(x.sql));
const executou = (re) => mockBanco.sql.some((x) => re.test(x.sql));

beforeEach(() => {
	mockReset();
	jest.clearAllMocks();
	// módulos novos: a lista de tabelas fica guardada no primeiro uso
	jest.isolateModules(() => {
		wms = require('../../services/estoque/wms_nota');
		exclusao = require('../../services/financeiro/faturamento_exclusao');
	});
});

describe('desfazer o endereçamento da nota', () => {
	test('saída: a quantidade volta ao endereço, a posição fica ocupada, o lote volta a reservado e o histórico sai', async () => {
		mockBanco.historico = [linha({ ID_LOTEPEDIDO: 77 })];
		mockBanco.enderecos['50:3:2:1'] = { ID: 900, QTDE_POSICAO: 10 };
		const r = await wms.desfazerDaNota(501, { transaction: { id: 'tx' } });
		expect(achar(/SET QTDE_POSICAO = QTDE_POSICAO \+ :q/).r).toEqual({ q: 5, id: 900 });
		expect(achar(/amz_predios_endereco SET OCUPADO/).r).toMatchObject({ ocupado: 'S', predio: 3, nivel: 2, posicao: 1 });
		expect(achar(/amz_endereco_lotes_ped SET ENDERECO_FLAG = 'R', QTDE_FATURADA = 0/).r).toEqual({ lote: 77, produto: 50 });
		expect(achar(/DELETE FROM teste_principal\.amz_historico WHERE ID_FATURA/).r).toEqual({ nota: 501 });
		expect(r.linhas).toBe(1);
		expect(r.logs[0]).toBe('WMS - O produto 50/volume: Caixa 1 foi adicionado no endereço: Prédio: 3, Nível: 2, Posição: 1, Qtde: 5,0000 na estorno/exclusão do faturamento saída.');
		// tudo na transação de quem chama
		expect(mockBanco.sql.filter((x) => /amz_/.test(x.sql)).length).toBeGreaterThan(0);
	});
	test('saída com o endereço apagado: recriado na mesma posição (o desktop perdia a quantidade)', async () => {
		mockBanco.historico = [linha()];
		await wms.desfazerDaNota(501, {});
		const ins = achar(/INSERT INTO teste_principal\.amz_endereco_produto/);
		expect(ins.r).toMatchObject({ produto: 50, volume: 4, predio: 3, nivel: 2, posicao: 1, q: 5, galpao: 1, rua: 2, unidade: 'CX' });
	});
	test('entrada: baixa do endereço e desocupa ao zerar; sem quantidade suficiente, só aviso', async () => {
		mockBanco.historico = [linha({ ENT_SAI: 'E' }), linha({ ID: 2, ENT_SAI: 'E', POSICAO: 9, QTDE: 8 })];
		mockBanco.enderecos['50:3:2:1'] = { ID: 900, QTDE_POSICAO: 5 };
		mockBanco.enderecos['50:3:2:9'] = { ID: 901, QTDE_POSICAO: 3 };
		const r = await wms.desfazerDaNota(501, {});
		expect(achar(/SET QTDE_POSICAO = QTDE_POSICAO - :q/).r).toEqual({ q: 5, id: 900 });
		expect(achar(/amz_predios_endereco SET OCUPADO/).r).toMatchObject({ ocupado: 'N', posicao: 1 });
		expect(mockBanco.sql.filter((x) => /QTDE_POSICAO - :q/.test(x.sql))).toHaveLength(1);
		expect(r.avisos).toEqual([expect.stringMatching(/produto 50 .*não foi baixado do endereço Prédio: 3, Nível: 2, Posição: 9: o endereço tem 3,0000 e a nota tinha posto 8,0000/)]);
		expect(r.logs).toEqual([expect.stringMatching(/foi excluído\/baixado do endereço/)]);
	});
	test('linha sem direção (X) segue a nota', async () => {
		mockBanco.historico = [linha({ ENT_SAI: 'X' })];
		mockBanco.enderecos['50:3:2:1'] = { ID: 900, QTDE_POSICAO: 5 };
		await wms.desfazerDaNota(501, { entSaiNota: 'E' });
		expect(executou(/QTDE_POSICAO - :q/)).toBe(true);
	});
	test('WMS desligado, sem as tabelas ou sem histórico: nada é tocado', async () => {
		mockBanco.wms = 'N';
		mockBanco.historico = [linha()];
		expect(await wms.desfazerDaNota(501, {})).toEqual({ linhas: 0, logs: [], avisos: [] });
		expect(executou(/amz_historico WHERE ID_FATURA/)).toBe(false);
		mockBanco.wms = 'S';
		mockBanco.tabelas = ['principal.amz_predios'];
		mockBanco.sql = [];
		jest.isolateModules(() => { wms = require('../../services/estoque/wms_nota'); });
		expect((await wms.desfazerDaNota(501, {})).linhas).toBe(0);
		expect(executou(/SELECT ATIVAR_RECURSOS_WMS/)).toBe(false);
	});
	test('logs do desktop só depois, com a marca do MaestriaTech', async () => {
		await wms.registrarLogs({ userId: 1 }, ['WMS - teste']);
		expect(auditoria.logDesktop).toHaveBeenCalledWith({ userId: 1 }, '5', 'WMS - teste (MaestriaTech)');
		await wms.registrarLogs(null, ['x']);
		expect(auditoria.logDesktop).toHaveBeenCalledTimes(1);
	});
});

describe('exclusão do faturamento', () => {
	test('desfaz o endereçamento de cada nota na transação da exclusão e devolve os avisos', async () => {
		mockBanco.historico = [linha()];
		mockBanco.enderecos['50:3:2:1'] = { ID: 900, QTDE_POSICAO: 1 };
		const r = await exclusao.excluir([{ codigo: 555, numero_nf: 1, serie: 2, filial: 1, cli_for: 'C', codigo_cli_for: 9, nf_devolvida: 0, ent_sai: 'S' }], { req: { userId: 3 } });
		expect(r.armazem).toMatchObject({ linhas: 1, avisos: [] });
		const iHist = mockBanco.sql.findIndex((x) => /DELETE FROM teste_principal\.amz_historico/.test(x.sql));
		const iNota = mockBanco.sql.findIndex((x) => /DELETE FROM teste_principal\.cad_nf WHERE CODIGO/.test(x.sql));
		expect(iHist).toBeGreaterThan(-1);
		expect(iHist).toBeLessThan(iNota);
		expect(auditoria.logDesktop).toHaveBeenCalledWith({ userId: 3 }, '5', expect.stringMatching(/^WMS - O produto 50/));
	});
});
