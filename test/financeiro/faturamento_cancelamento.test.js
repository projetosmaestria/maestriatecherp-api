/*
 * Cancelamento do faturamento de saída — serviço único (decisão C1 de 20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md), sem banco e sem órgão: o SysNF é falso (nenhuma nota é
 * transmitida nem cancelada de verdade). Confere:
 *  - justificativa de 15 a 255 caracteres (422);
 *  - caminho no órgão: autorizada com SysNF (cancela), sem SysNF (desktop), não transmitida (excluir/estornar),
 *    aguardando, denegada, já cancelada no órgão (só o SAX), série sem documento eletrônico;
 *  - motivos: título pago, comissão paga; título recebido da ordem de recebimentos não impede;
 *  - cancelar: órgão chamado com a justificativa, estoque de volta com os itens cancelados, títulos, nota cancelada
 *    com data, justificativa e usuário, auditoria e log do desktop; órgão que recusa não desfaz nada;
 *  - nota já cancelada é ignorada; falha no SAX depois do órgão avisa que a nota já está cancelada no órgão;
 *  - WMS ligado: o endereçamento da nota no armazém volta na mesma transação (histórico apagado, log do desktop);
 *    desligado ou sem as tabelas: o armazém não é tocado.
 * Rodar: npx jest test/financeiro/faturamento_cancelamento
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockBanco = {};
const mockReset = () => Object.assign(mockBanco, {
	tabelas: ['principal.fatur_ordem', 'principal.ordens_fatur', 'principal.comis_pgto', 'principal.mvto_saldos', 'principal.ref_mvto'],
	colunasNf: ['CANCELADA', 'DATA_CANCELAMENTO', 'JUSTIFICATIVA_CANCELAMENTO', 'VENDEDOR_ID_CANCELAMENTO'],
	nota: { codigo: 501, numero_nf: 15, filial: 1, serie: 2, serie_nome: 'NF', situacao_nfe: 'A', cli_for: 'C', codigo_cli_for: 70, dt_saida_entrada: '2026-12-20', total_nf: 150.5, nf_devolvida: 0, ent_sai: 'S' },
	cancelada: 'N', receber: [], pagar: [], comissaoPaga: false, itens: [{ CODIGO: 9001 }, { CODIGO: 9002 }], falharDesfazer: false, sql: [],
	wms: 'N', historico: [], endereco: null, guias: [], guiaTransmitida: false,
});
mockReset();

// Conta corrente do vendedor: testada em test/vendas/conta_corrente_vendedor_faturamento.test.js
jest.mock('../../services/contabil/fechamento_fiscal/trava_documentos', () => require('../utils/mock_trava_fiscal'));
jest.mock('../../services/vendas/conta_corrente_vendedor/faturamento', () => ({
	lancar: jest.fn(async () => ({ lancamentos: [], avisos: [] })), estornar: jest.fn(async () => ({ lancamentos: [], excluidos: [] })), registrarLogs: jest.fn(async () => {}),
}));
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		mockBanco.sql.push({ sql, r: opcoes.replacements || {} });
		if (mockBanco.falharDesfazer && /UPDATE teste_principal\.cad_nf SET CANCELADA/.test(sql)) throw new Error('falha simulada');
		if (/SELECT ID AS id, TIPO_IMPOSTO AS imposto/.test(sql)) return mockBanco.guias;
		if (/teste_principal\.gnre WHERE NOTA_FISCAL_ID/.test(sql) && /RECIBO_RETORNO/.test(sql)) return mockBanco.guiaTransmitida ? [{ achou: 1 }] : [];
		if (/information_schema\.TABLES/.test(sql)) return mockBanco.tabelas.map((t) => ({ s: `teste_${t.split('.')[0]}`, t: t.split('.')[1] }));
		if (/information_schema\.COLUMNS .*TABLE_NAME = 'cad_nf'/s.test(sql)) return mockBanco.colunasNf.map((c) => ({ c }));
		if (/information_schema\.COLUMNS/.test(sql)) return [{ c: 'PARCELA_ID' }];
		if (/FROM teste_principal\.cad_nf n\s+WHERE n\.CODIGO IN/.test(sql)) return mockBanco.nota ? [{ ...mockBanco.nota }] : [];
		if (/IFNULL\(CANCELADA, 'N'\) AS cancelada/.test(sql)) return [{ cancelada: mockBanco.cancelada, situacao_nfse: '', emissao: '2026-12-20', transacao: 3 }];
		if (/FROM teste_financeiro\.ct_pagar WHERE CHAVE_MVTO/.test(sql)) return mockBanco.pagar;
		if (/AS recebimento\s+FROM teste_financeiro\.ct_receb WHERE CHAVE_MVTO/.test(sql)) return mockBanco.receber;
		if (/FROM teste_principal\.comis_pgto WHERE COD_NF/.test(sql) && /^SELECT/.test(sql.trim())) return mockBanco.comissaoPaga ? [{ achou: 1 }] : [];
		if (/SELECT CODIGO FROM teste_principal\.mvto_produtos WHERE CHAVE_MVTO/.test(sql)) return mockBanco.itens;
		if (/SELECT ATIVAR_RECURSOS_WMS FROM/.test(sql)) return [{ ATIVAR_RECURSOS_WMS: mockBanco.wms }];
		if (/FROM teste_principal\.amz_historico WHERE ID_FATURA/.test(sql)) return mockBanco.historico;
		if (/FROM teste_principal\.amz_endereco_produto\s+WHERE/.test(sql)) return mockBanco.endereco ? [mockBanco.endereco] : [];
		return [];
	}),
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../services/estoque/movimento', () => ({ estornarVarios: jest.fn(async () => []) }));
jest.mock('../../services/estoque/locacao_serie', () => ({ desfazerNota: jest.fn(async () => {}) }));
jest.mock('../../services/vendas/faturar_pedido/estorno', () => ({ devolverPedidos: jest.fn(async () => []), titulosResponsavelBaixados: jest.fn(async () => []), condicaoNotaDoTitulo: jest.requireActual('../../services/vendas/faturar_pedido/estorno').condicaoNotaDoTitulo }));
jest.mock('../../services/financeiro/baixa/credito', () => ({ excluirDaNota: jest.fn(async () => []), usos: jest.fn(async () => new Map()) }));
jest.mock('../../services/financeiro/baixa/credito_fornecedor', () => ({ lancar: jest.fn(async () => 1) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
// Órgão falso: o SysNF nunca é chamado de verdade
jest.mock('../../services/fiscal/sysnf', () => ({
	nfe: { cancelar: jest.fn(async () => ({ situacao: 'C', mensagem: 'NF-e cancelada.', protocolo: '135260000000001' })) },
	nfce: { cancelar: jest.fn() }, nfse: { cancelar: jest.fn(async () => ({ situacao: 'C' })) },
}));

const travaFiscal = require('../utils/mock_trava_fiscal');
afterEach(() => { travaFiscal.estado.fechado = false; });
const contaCorrenteVendedor = require('../../services/vendas/conta_corrente_vendedor/faturamento');
const sysnf = require('../../services/fiscal/sysnf');
const estoque = require('../../services/estoque/movimento');
const estornoPedido = require('../../services/vendas/faturar_pedido/estorno');
const auditoria = require('../../utils/auditoria');

let cancelamento;
const roteador = (doc) => ({ documento: jest.fn(async () => doc) });
const NFE_SYSNF = { tipo: 'nfe', nome: 'NF-e', situacao: 'A', usa_sysnf: true };
const JUST = 'Nota emitida com o valor errado';
const executou = (re) => mockBanco.sql.some((x) => re.test(x.sql));

beforeEach(() => {
	mockReset();
	jest.clearAllMocks();
	// módulos novos: as listas de tabelas e colunas ficam guardadas no primeiro uso
	jest.isolateModules(() => { cancelamento = require('../../services/financeiro/faturamento_cancelamento'); });
});

describe('regras', () => {
	test('justificativa de 15 a 255 caracteres', () => {
		expect(() => cancelamento.justificativaValida('curta demais')).toThrow(/de 15 a 255/);
		expect(() => cancelamento.justificativaValida('x'.repeat(256))).toThrow(/de 15 a 255/);
		expect(cancelamento.justificativaValida(`  ${JUST}  `)).toBe(JUST);
	});
	test('caminho no órgão por situação do documento', () => {
		const c = cancelamento.caminhoNoOrgao;
		expect(c(null)).toEqual({ acao: 'nenhuma' });
		expect(c({ tipo: null })).toEqual({ acao: 'nenhuma' });
		expect(c(NFE_SYSNF)).toMatchObject({ acao: 'sysnf', tipo: 'nfe' });
		expect(c({ ...NFE_SYSNF, usa_sysnf: false }).motivo).toMatch(/cancele no SAX desktop/);
		expect(c({ ...NFE_SYSNF, situacao: 'N' }).motivo).toMatch(/não transmitida.*Excluir.*Estornar/);
		expect(c({ ...NFE_SYSNF, situacao: 'R' }).motivo).toMatch(/rejeitada/);
		expect(c({ ...NFE_SYSNF, situacao: 'T' }).motivo).toMatch(/aguardando/);
		expect(c({ ...NFE_SYSNF, situacao: 'D' }).motivo).toMatch(/denegada/);
		expect(c({ ...NFE_SYSNF, situacao: 'C' })).toMatchObject({ acao: 'ja_cancelada' });
	});
});

describe('análise', () => {
	test('título pago e comissão paga impedem; título recebido da ordem de recebimentos não', async () => {
		mockBanco.receber = [{ codigo: 1, documento: 'R-1', valor: 100, valor_pago: 100, pago: 1, tipo: 'R', preservar: 1, recebimento: 1 }];
		let a = await cancelamento.analisar(501, { roteador: roteador(NFE_SYSNF) });
		expect(a).toMatchObject({ pode: true, ignorada: false, motivos: [] });
		expect(a.resumo).toMatchObject({ codigo: 501, documento: 'NF-000000015', eletronico: { tipo: 'nfe', sysnf: true } });

		mockBanco.receber = [{ codigo: 2, documento: 'X-2', valor: 100, valor_pago: 100, pago: 1, tipo: 'R', preservar: 0, recebimento: 0 }];
		mockBanco.comissaoPaga = true;
		a = await cancelamento.analisar(501, { roteador: roteador(NFE_SYSNF) });
		expect(a.pode).toBe(false);
		expect(a.motivos.join(' | ')).toMatch(/título\(s\) já pago\(s\): X-2/);
		expect(a.motivos.join(' | ')).toMatch(/comissão já paga/);
	});
	test('nota de entrada e não transmitida ficam de fora; nota já cancelada é ignorada', async () => {
		mockBanco.nota.ent_sai = 'E';
		let a = await cancelamento.analisar(501, { roteador: roteador({ ...NFE_SYSNF, situacao: 'N' }) });
		expect(a.motivos).toEqual(expect.arrayContaining([expect.stringMatching(/nota de entrada/), expect.stringMatching(/não transmitida/)]));
		mockReset();
		mockBanco.cancelada = 'S';
		a = await cancelamento.analisar(501, { roteador: roteador(NFE_SYSNF) });
		expect(a.ignorada).toBe(true);
		const r = await cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador(NFE_SYSNF) });
		expect(r.situacao).toBe('ja_cancelada');
		expect(sysnf.nfe.cancelar).not.toHaveBeenCalled();
	});
});

describe('cancelar', () => {
	test('órgão pelo SysNF e o MaestriaTech desfeito: estoque, pedido, títulos, nota cancelada, auditoria e log', async () => {
		mockBanco.receber = [{ codigo: 1, documento: 'R-1', valor: 100, valor_pago: 100, pago: 1, tipo: 'R', preservar: 1, recebimento: 1 }];
		const req = { userId: 5 };
		const r = await cancelamento.cancelar(501, { justificativa: JUST, req, roteador: roteador(NFE_SYSNF) });
		expect(r).toMatchObject({ codigo: 501, situacao: 'cancelada', orgao: { documento: 'NF-e', situacao: 'C' } });
		expect(sysnf.nfe.cancelar).toHaveBeenCalledWith(501, { justificativa: JUST }, expect.any(Object));
		expect(estoque.estornarVarios).toHaveBeenCalledWith([9001, 9002], expect.objectContaining({ manterCancelado: true, observacao: 'cancelamento do faturamento' }));
		expect(estornoPedido.devolverPedidos).toHaveBeenCalledWith(501, expect.anything());
		expect(executou(/UPDATE teste_financeiro\.ct_receb SET CHAVE_MVTO = 0 WHERE CHAVE_MVTO = :codigo AND .*ORDEM_FATURAMENTO_RECEBIMENTO = 'S'/s)).toBe(true);
		expect(executou(/DELETE FROM teste_financeiro\.ct_receb WHERE CHAVE_MVTO = :codigo/)).toBe(true);
		expect(executou(/DELETE FROM teste_principal\.fatur_ordem WHERE FATUR = :nota/)).toBe(true);
		expect(executou(/UPDATE teste_principal\.mvto_servicos SET CANCELADA = 'S'/)).toBe(true);
		expect(executou(/DELETE FROM teste_principal\.mvto_saldos WHERE CHAVE_MVTO/)).toBe(true);
		const nf = mockBanco.sql.find((x) => /UPDATE teste_principal\.cad_nf SET CANCELADA = 'S'/.test(x.sql));
		expect(nf.sql).toMatch(/DATA_CANCELAMENTO = CURDATE\(\), JUSTIFICATIVA_CANCELAMENTO = :justificativa, VENDEDOR_ID_CANCELAMENTO = :usuario/);
		expect(nf.r).toEqual({ codigo: 501, justificativa: JUST, usuario: 5 });
		// a conta corrente do vendedor recebe os lançamentos contrários, na mesma transação
		expect(contaCorrenteVendedor.estornar).toHaveBeenCalledWith(expect.anything(), { nota: 501, usuario: 5 });
		expect(contaCorrenteVendedor.registrarLogs).toHaveBeenCalledWith(req, { lancamentos: [], excluidos: [] }, 'cancelamento do faturamento');
		// a nota não é apagada
		expect(executou(/DELETE FROM teste_principal\.cad_nf/)).toBe(false);
		// o título recebido é só desligado (alteração), a nota vira cancelada (alteração)
		expect(auditoria.registrar.mock.calls.map(([, o]) => `${o.tabela}:${o.acao}`)).toEqual(['cad_nf:A', 'ct_receb:A']);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(req, '5', expect.stringMatching(/^CANCELAMENTO DO FATURAMENTO - Número: NF-000000015; Empresa: 1; Tipo: S; Transação: 3; Cliente\/Fornec\.: 70; Valor: 150,50/));
	});
	test('órgão recusa: nada é desfeito no MaestriaTech', async () => {
		sysnf.nfe.cancelar.mockRejectedValueOnce(Object.assign(new Error('Prazo de cancelamento superior ao previsto'), { status: 422 }));
		await expect(cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador(NFE_SYSNF) })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/O órgão não cancelou a NF-e: Prazo/) });
		expect(estoque.estornarVarios).not.toHaveBeenCalled();
		expect(executou(/UPDATE teste_principal\.cad_nf SET CANCELADA/)).toBe(false);
	});
	test('bloqueada: 409 com os motivos e o órgão não é chamado', async () => {
		mockBanco.comissaoPaga = true;
		await expect(cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador(NFE_SYSNF) })).rejects.toMatchObject({ status: 409, extra: { motivos: ['comissão já paga'] } });
		expect(sysnf.nfe.cancelar).not.toHaveBeenCalled();
	});
	test('falha no MaestriaTech depois do órgão: avisa que a nota já está cancelada no órgão; de novo, só o MaestriaTech', async () => {
		mockBanco.falharDesfazer = true;
		await expect(cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador(NFE_SYSNF) }))
			.rejects.toMatchObject({ extra: { cancelada_no_orgao: true }, message: expect.stringMatching(/está cancelada no órgão.*o órgão não é chamado outra vez/) });
		mockBanco.falharDesfazer = false;
		sysnf.nfe.cancelar.mockClear();
		const r = await cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador({ ...NFE_SYSNF, situacao: 'C' }) });
		expect(r.situacao).toBe('cancelada');
		expect(sysnf.nfe.cancelar).not.toHaveBeenCalled();
	});
	test('mês fiscal fechado: o órgão não é chamado e a prévia mostra o motivo', async () => {
		travaFiscal.estado.fechado = true;
		const a = await cancelamento.analisar(501, { roteador: roteador(NFE_SYSNF) });
		expect(a).toMatchObject({ pode: false, motivos: [expect.stringMatching(/mês fiscal 11\/2026 fechado/)] });
		await expect(cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador(NFE_SYSNF) })).rejects.toMatchObject({ status: 409 });
		expect(sysnf.nfe.cancelar).not.toHaveBeenCalled();
		expect(executou(/UPDATE teste_principal\.cad_nf SET CANCELADA/)).toBe(false);
	});
	test('mês fiscal fechado, mas já cancelada no órgão: conclui no MaestriaTech', async () => {
		travaFiscal.estado.fechado = true;
		const r = await cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador({ ...NFE_SYSNF, situacao: 'C' }) });
		expect(r.situacao).toBe('cancelada');
	});
	test('NFS-e pelo SysNF vai com o motivo 1 (erro na emissão)', async () => {
		await cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador({ tipo: 'nfse', nome: 'NFS-e', situacao: 'A', usa_sysnf: true }) });
		expect(sysnf.nfse.cancelar).toHaveBeenCalledWith(501, { motivo: 1, justificativa: JUST }, expect.any(Object));
	});
	test('WMS ligado: o endereçamento da nota volta ao armazém dentro da transação, com aviso e log do desktop', async () => {
		mockBanco.tabelas.push('principal.amz_historico', 'principal.amz_endereco_produto', 'principal.amz_predios_endereco', 'principal.amz_endereco_lotes_ped');
		mockBanco.wms = 'S';
		mockBanco.historico = [{ ID: 1, ID_PRODUTO: 50, ID_VOLUME: 0, ID_PREDIO: 3, NIVEL: 2, POSICAO: 4, QTDE: 5, ENT_SAI: 'S', ID_LOTEPEDIDO: 77 }];
		mockBanco.endereco = { ID: 900, QTDE_POSICAO: 10 };
		const req = { userId: 5 };
		const r = await cancelamento.cancelar(501, { justificativa: JUST, req, roteador: roteador(NFE_SYSNF) });
		const soma = mockBanco.sql.find((x) => /UPDATE teste_principal\.amz_endereco_produto SET QTDE_POSICAO = QTDE_POSICAO \+ :q/.test(x.sql));
		expect(soma.r).toEqual({ q: 5, id: 900 });
		expect(executou(/UPDATE teste_principal\.amz_predios_endereco SET OCUPADO/)).toBe(true);
		expect(mockBanco.sql.find((x) => /amz_endereco_lotes_ped SET ENDERECO_FLAG = 'R'/.test(x.sql)).r).toEqual({ lote: 77, produto: 50 });
		expect(mockBanco.sql.find((x) => /DELETE FROM teste_principal\.amz_historico WHERE ID_FATURA/.test(x.sql)).r).toEqual({ nota: 501 });
		// depois de marcar a nota, na mesma transação: se o armazém falhar, o cancelamento no SAX é desfeito junto
		const iNota = mockBanco.sql.findIndex((x) => /UPDATE teste_principal\.cad_nf SET CANCELADA = 'S'/.test(x.sql));
		const iHist = mockBanco.sql.findIndex((x) => /DELETE FROM teste_principal\.amz_historico/.test(x.sql));
		expect(iHist).toBeGreaterThan(iNota);
		expect(r.avisos).toEqual([expect.stringMatching(/Armazém \(WMS\): o endereçamento de 1 item/)]);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(req, '5', expect.stringMatching(/^WMS - O produto 50\/volume: 0 foi adicionado no endereço: Prédio: 3, Nível: 2, Posição: 4, Qtde: 5,0000/));
	});
	test('WMS desligado (ou sem as tabelas): o armazém não é tocado', async () => {
		mockBanco.tabelas.push('principal.amz_historico', 'principal.amz_endereco_produto');
		mockBanco.historico = [{ ID: 1, ID_PRODUTO: 50, QTDE: 5, ENT_SAI: 'S' }];
		await cancelamento.cancelar(501, { justificativa: JUST, roteador: roteador(NFE_SYSNF) });
		expect(executou(/amz_historico WHERE ID_FATURA/)).toBe(false);
		expect(executou(/amz_endereco_produto/)).toBe(false);
	});
	test('guia GNRE: transmitida impede antes do órgão; não transmitida sai antes da conta a pagar, com auditoria', async () => {
		mockBanco.tabelas.push('principal.gnre');
		mockBanco.guias = [{ id: 9, imposto: 'ICMS', conta: 501 }];
		mockBanco.guiaTransmitida = true;
		const a = await cancelamento.analisar(501, { roteador: roteador(NFE_SYSNF) });
		expect(a.pode).toBe(false);
		expect(a.motivos.join(' | ')).toMatch(/guia GNRE transmitida/);

		mockBanco.guiaTransmitida = false;
		mockBanco.sql = [];
		await cancelamento.cancelar(501, { justificativa: JUST, req: {}, roteador: roteador(NFE_SYSNF) });
		const ordem = (re) => mockBanco.sql.findIndex((x) => re.test(x.sql));
		expect(ordem(/DELETE FROM teste_principal\.gnre WHERE NOTA_FISCAL_ID/)).toBeGreaterThan(-1);
		expect(ordem(/DELETE FROM teste_principal\.gnre/)).toBeLessThan(ordem(/DELETE FROM teste_financeiro\.ct_pagar/));
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'gnre', registroId: 9, acao: 'E' }));
	});

	test('justificativa curta: 422 antes de qualquer leitura', async () => {
		await expect(cancelamento.cancelar(501, { justificativa: 'errado' })).rejects.toMatchObject({ status: 422 });
		expect(mockBanco.sql).toHaveLength(0);
	});
});
