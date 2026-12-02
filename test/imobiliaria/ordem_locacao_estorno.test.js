/*
 * Testes dos estornos e ajustes da ordem de aluguel faturada (services/imobiliaria/ordem_locacao_estorno.js e as ações
 * do controller), sem banco: estorno da ordem, estorno individual, IRRF "empresa assume" e corrigir ligação — bloqueios
 * (409), item não faturado (422), simulação sem gravar, rollback (erro no meio não registra log) e 403 sem a permissão.
 * Rodar: npx jest test/imobiliaria/ordem_locacao_estorno
 */
const mockEstado = { regras: [], executados: [], falharEm: null };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set(['455.01', '455.03', '455.08']);
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const estorno = require('../../services/imobiliaria/ordem_locacao_estorno');
const controller = require('../../controllers/imobiliaria/ordem_locacao');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
beforeEach(() => {
	mockEstado.regras = [];
	mockEstado.executados = [];
	mockEstado.falharEm = null;
	mockPermissoes.clear();
	['455.01', '455.03', '455.08'].forEach((p) => mockPermissoes.add(p));
	jest.clearAllMocks();
	principal.transaction.mockImplementation(async (fn) => fn({ id: 'tx' }));
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = espaco(sql);
		if (/^(INSERT|UPDATE|DELETE)/i.test(s)) {
			if (mockEstado.falharEm && mockEstado.falharEm.test(s)) throw new Error('falha simulada');
			mockEstado.executados.push({ sql: s, repl: opcoes.replacements || {} });
			return [1, 1];
		}
		const regra = mockEstado.regras.find(([p]) => p.test(s));
		if (!regra) return [];
		return typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}, s) : regra[1];
	});
});
function resposta() {
	const r = { statusCode: 200, corpo: null };
	r.status = jest.fn((x) => { r.statusCode = x; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	return r;
}
const req = (extra = {}) => ({ userId: 5, query: {}, params: { id: '50' }, body: {}, ...extra });
const sqls = () => mockEstado.executados.map((e) => e.sql);

function ordemFaturada(x = {}) {
	quando(/From ordens_locacao_parcelas O Where O\.ID_ORDEM = :codigo/, [{ ID_ORDEM: 50, LIG_ID_FILIAL: 1, SITUACAO: 'F', LOTE: 0, DESCRICAO: 'Aluguéis 01/2027', ...x }]);
}
const titulo = (codigo, x = {}) => ({ CODIGO: codigo, FILIAL: 1, DOCUMENTO: `LOJA/${codigo}`, VALOR: 1000, VALOR_PAGO: 0, AGRUP_DESTINO: 0, NOME_REMESSA: '', NUM_BLOQUETO: '', ...x });
function cenarioOrdem({ titulos = [titulo(901), titulo(902)], agrupadores = [], tipos = ['P', 'IR'] } = {}) {
	quando(/Select DISTINCT TIPO_LANCAMENTO tipo/, tipos.map((t) => ({ tipo: t })));
	quando(/VALOR_ORIGINAL > 0/, [{ n: 0 }]);
	quando(/MAX\(IF\(SITUACAO_REPASSE = 'F', 1, 0\)\) f, MAX\(LIG_ID_ORDEM_ADM\) adm From mvto_locacoes Where LIG_ID_ORDEM = :codigo$/, [{ f: 0, adm: 0 }]);
	quando(/MAX\(LIG_ID_ORDEM_CONTRATO_ADM\) adm From locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO/, [{ adm: 0 }]);
	quando(/LIG_CODIGO_CT_RECEB c From locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :codigo And/, titulos.map((x) => ({ c: x.CODIGO })));
	quando(/From dp_financeiro`?\.ct_receb Where CODIGO IN/, titulos);
	quando(/From `dp_financeiro`\.ct_receb Where CODIGO IN/, titulos);
	quando(/ct_receb Where AGRUP_ORIGEM IN/, agrupadores);
}

describe('estorno da ordem', () => {
	test('exclui títulos e ligações, volta a ordem para A com o lote zerado e o movimento para prévia, itens continuam na ordem', async () => {
		ordemFaturada();
		cenarioOrdem({ titulos: [titulo(901, { AGRUP_DESTINO: 7 }), titulo(902)], agrupadores: [{ CODIGO: 950, DOCUMENTO: 'AGRUP', VALOR: 2000, VALOR_PAGO: 0, AGRUP_ORIGEM: 7 }] });
		const res = resposta();
		await controller.estornar(req(), res);
		expect(res.statusCode).toBe(200);
		const s = sqls();
		expect(s.some((x) => /Delete from `dp_financeiro`\.ct_receb Where AGRUP_ORIGEM IN \(:grupos\) And IFNULL\(VALOR_PAGO, 0\) = 0/.test(x))).toBe(true);
		expect(s.some((x) => /Delete from `dp_financeiro`\.ct_receb Where CODIGO IN \(:lista\) And IFNULL\(VALOR_PAGO, 0\) = 0/.test(x))).toBe(true);
		expect(s).toEqual(expect.arrayContaining([
			'Delete from locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :codigo',
			"Update locacao_parcelas set SITUACAO = 'A', LIG_ID_MVTO_LOCA = 0 Where LIG_ID_ORDEM = :codigo",
			"Update locacao_luvas set SITUACAO = 'A', LIG_ID_MVTO_LOCA = 0 Where LIG_ID_ORDEM = :codigo",
			"Update ordens_locacao_parcelas Set SITUACAO = 'A', LIG_ID_LOTE_CONTABIL = 0 Where ID_ORDEM = :codigo",
			"Update mvto_locacoes set DEFINITIVO = 'N', LIG_CODIGO_CT_RECEB = 0 Where LIG_ID_ORDEM = :codigo",
		]));
		// Os itens continuam na ordem (o LIG_ID_ORDEM não é zerado)
		expect(s.filter((x) => /LIG_ID_ORDEM = 0/.test(x))).toEqual([]);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'ESTORNO FATURAMENTO LOCAÇÃO NR. 50');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ordens_locacao_parcelas', registroId: 50, descricao: 'estorno do faturamento' }));
		expect(res.corpo.message).toContain('2 título(s) excluído(s)');
	});

	test('simulação: devolve o plano sem gravar nem registrar log', async () => {
		ordemFaturada();
		cenarioOrdem();
		const res = resposta();
		await controller.estornar(req({ body: { simular: true } }), res);
		expect(res.corpo).toMatchObject({ simulado: true, titulos: [{ codigo: 901 }, { codigo: 902 }] });
		expect(mockEstado.executados).toEqual([]);
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
	});

	test('409 com a lista: título recebido, com remessa, agrupador recebido, lote contábil e I.R. alterado', async () => {
		ordemFaturada({ LOTE: 33 });
		cenarioOrdem({ titulos: [titulo(901, { VALOR_PAGO: 1000 }), titulo(902, { NUM_BLOQUETO: '123', AGRUP_DESTINO: 7 })], agrupadores: [{ CODIGO: 950, DOCUMENTO: 'AGRUP', VALOR_PAGO: 10, AGRUP_ORIGEM: 7 }] });
		quando(/VALOR_ORIGINAL > 0/, [{ n: 1 }]);
		const res = resposta();
		await controller.estornar(req(), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros.join(' | ')).toMatch(/lote contábil 33.*imposto de renda.*LOJA\/901.*recebido.*nosso número.*agrupado AGRUP/s);
		expect(mockEstado.executados).toEqual([]);
	});

	test('repasse definitivo ou título em ordem de repasse: 409; res sperata: 409; ordem não faturada: 422', async () => {
		ordemFaturada();
		cenarioOrdem();
		quando(/MAX\(LIG_ID_ORDEM_CONTRATO_ADM\) adm From locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO/, [{ adm: 19 }]);
		await expect(estorno.estornarOrdem(50)).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { erros: [expect.stringContaining('ordem de repasse 19')] } });
		cenarioOrdem({ tipos: ['R'] });
		await expect(estorno.estornarOrdem(50)).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('res sperata') });
		ordemFaturada({ SITUACAO: 'P' });
		cenarioOrdem();
		await expect(estorno.estornarOrdem(50)).rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('rollback: erro no meio da gravação não registra log nem auditoria (500)', async () => {
		ordemFaturada();
		cenarioOrdem();
		mockEstado.falharEm = /^Update ordens_locacao_parcelas/;
		const res = resposta();
		await controller.estornar(req(), res);
		expect(res.statusCode).toBe(500);
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(principal.transaction).toHaveBeenCalledTimes(1);
	});
});

describe('estorno individual', () => {
	function cenarioItem({ imoveisDoTitulo = [100], titulos = [titulo(901)], restantes = 3 } = {}) {
		ordemFaturada();
		quando(/From locacao_(parcelas|decimo|extras|faturloja) Where LIG_ID_ORDEM = :codigo/, [{ faturado: 1, n: 1 }]);
		quando(/Select ID_CONTROLE id, LIG_CODIGO_CT_RECEB c From mvto_locacoes/, [{ id: 11, c: titulos[0] ? titulos[0].CODIGO : 0 }]);
		quando(/DISTINCT LIG_CODIGO_CT_RECEB c From locacao_ct_receb Where LIG_ID_ORDEM_LOCACAO = :codigo And LIG_ID_MVTO_LOCA IN/, titulos.map((x) => ({ c: x.CODIGO })));
		quando(/DISTINCT M\.LIG_ID_IMOVEL i From locacao_ct_receb L/, imoveisDoTitulo.map((i) => ({ i })));
		quando(/SUM\(TIPO_LANCAMENTO = 'IR' And VALOR_ORIGINAL > 0\) ir/, [{ ir: 0, f: 0, adm: 0, props: 2 }]);
		quando(/MAX\(LIG_ID_ORDEM_CONTRATO_ADM\) adm From locacao_ct_receb Where LIG_CODIGO_CT_RECEB IN/, [{ adm: 0 }]);
		quando(/ct_receb Where CODIGO IN/, titulos);
		quando(/From boxes Where ID_BOX IN/, (r) => r.imoveis.map((i) => ({ n: `Loja ${i}` })));
		quando(/SUM\(LIG_ID_LOCACAO = :locacao\) daLocacao/, [{ n: restantes, daLocacao: 0 }]);
	}

	test('parcela: tira a locação do imóvel da ordem (itens com LIG_ID_ORDEM 0), exclui movimento, títulos e ligações; log do desktop', async () => {
		cenarioItem();
		const res = resposta();
		await controller.estornarItem(req({ body: { tipo: 'parcela', locacao: 84, imovel: 100, parcela: 17 } }), res);
		expect(res.statusCode).toBe(200);
		const s = sqls();
		expect(s.some((x) => /Delete from `dp_financeiro`\.ct_receb Where CODIGO IN \(:codigos\) And IFNULL\(VALOR_PAGO, 0\) = 0 And \(AGRUP_DESTINO IS NULL Or AGRUP_DESTINO = 0\)/.test(x))).toBe(true);
		for (const tabela of ['locacao_parcelas', 'locacao_extras', 'locacao_faturloja']) {
			expect(s).toContain(`Update ${tabela} set SITUACAO = 'A', LIG_ID_MVTO_LOCA = 0, LIG_ID_ORDEM = 0 Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao And LIG_ID_IMOVEL IN (:imoveis)`);
		}
		expect(s).toContain('Delete from mvto_locacoes Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao And LIG_ID_IMOVEL IN (:imoveis) And DECIMO = :decimo');
		expect(s).toContain('Delete from ordens_locacao_filtro Where LIG_ID_ORDEM = :codigo And LIG_ID_LOCACAO = :locacao');
		expect(s.some((x) => /^Update ordens_locacao_parcelas/.test(x))).toBe(false);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'ESTORNO INDIVIDUAL PARCELA DA LOCAÇÃO NR.84/Loja 100, Parcela: 17, Ordem: 50, Títulos: 901');
		expect(res.corpo.message).toContain('saiu da ordem 50');
	});

	test('título que cobre outro imóvel da locação leva o imóvel junto; 13º só o décimo; ordem vazia volta para Em aberto', async () => {
		cenarioItem({ imoveisDoTitulo: [100, 101], restantes: 0 });
		const r = await estorno.estornarIndividual(50, { tipo: 'decimo', locacao: 84, imovel: 100 });
		expect(r).toMatchObject({ imoveis: [100, 101], ordem_vazia: true, outros_imoveis: true });
		const s = sqls();
		expect(s.filter((x) => /^Update locacao_/.test(x))).toEqual([expect.stringContaining('Update locacao_decimo')]);
		expect(s).toContain("Update ordens_locacao_parcelas Set SITUACAO = 'A', LIG_ID_LOTE_CONTABIL = 0 Where ID_ORDEM = :codigo");
		expect(r.logs.map((l) => l[1])).toEqual([expect.stringContaining('ESTORNO INDIVIDUAL PARCELA DÉCIMO NR.84/Loja 100, Loja 101'), 'ESTORNO GERAL ORDEM LOCAÇÃO: 50']);
	});

	test('extra faturado junto com o aluguel: 409 orientando a estornar a parcela; item não faturado: 422; título agrupado: 409', async () => {
		cenarioItem();
		quando(/And TIPO_LANCAMENTO = :tl/, [{ n: 0 }]);
		quando(/MAX\(PARCELA\) p From mvto_locacoes/, [{ p: 17 }]);
		await expect(estorno.estornarIndividual(50, { tipo: 'extra', locacao: 84, imovel: 100 })).rejects.toMatchObject({ tipo: 'em_uso', message: expect.stringContaining('parcela 17') });
		cenarioItem();
		quando(/From locacao_(parcelas|decimo|extras|faturloja) Where LIG_ID_ORDEM = :codigo/, [{ faturado: 0, n: 1 }]);
		await expect(estorno.estornarIndividual(50, { tipo: 'parcela', locacao: 84, imovel: 100, parcela: 17 })).rejects.toMatchObject({ tipo: 'invalido' });
		cenarioItem({ titulos: [titulo(901, { AGRUP_DESTINO: 7 })] });
		await expect(estorno.estornarIndividual(50, { tipo: 'parcela', locacao: 84, imovel: 100, parcela: 17 }))
			.rejects.toMatchObject({ tipo: 'em_uso', detalhes: { erros: [expect.stringContaining('cancele o agrupamento')] } });
	});
});

describe('IRRF (empresa assume)', () => {
	function cenarioIrrf(ir = {}) {
		ordemFaturada();
		quando(/TIPO_LANCAMENTO = 'IR'$/, [{ ID_CONTROLE: 70, VALOR: 150, BASE_CALCULO_IR: 2000, VALOR_ORIGINAL: 0, BASE_ORIGINAL: 0, EMPRESA_ASSUME: 'N', ...ir }]);
		quando(/Join locacao_ct_receb L On L\.LIG_ID_MVTO_LOCA = A\.ID_CONTROLE/, [{ c: 901, adm: 0 }]);
		quando(/ct_receb Where CODIGO IN/, [titulo(901)]);
		quando(/M\.TIPO_LANCAMENTO = :tl Limit 1/, (r) => (r.tl === 'X'
			? [{ EXERCICIO: 2027, COMPETENCIA: 1, VALOR: 300, VALOR_ALUGUEL: 3000, VALOR_DESCONTO: 100, DEB_CRE: 'D', OBSERVACAO: 'antes', IMOVEL: 'Loja 504', PROPRIETARIO: 'Cimentex', CNPJ: '1' }]
			: r.tl === 'E' ? [{ VALOR: 50, DEB_CRE: 'C' }] : []));
		quando(/Select VALOR, IFNULL\(AGRUP_DESTINO, 0\) AGRUP_DESTINO/, [{ VALOR: 2750, AGRUP_DESTINO: 0, DOCUMENTO: 'LOJA/901' }]);
	}
	const corpo = { acao: 'zerar', locacao: 82, imovel: 101, proprietario: 1, decimo: 'N' };

	test('zerar: título = aluguel + extra − desconto, I.R. guardado no original, empresa assume; locacao_auditoria (455.03)', async () => {
		cenarioIrrf();
		const res = resposta();
		await controller.editarIrrf(req({ body: corpo }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ valor_depois: 2950, ir_depois: 0 });
		const titulo901 = mockEstado.executados.find((e) => /Set VALOR = :valor, HISTORICO = :historico Where CODIGO = :c And IFNULL\(VALOR_PAGO, 0\) = 0/.test(e.sql));
		expect(titulo901.repl).toMatchObject({ valor: 2950, c: 901 });
		expect(titulo901.repl.historico).toBe('REF: 1/2027 Loja 504 PROP: Cimentex 1 ALU: 3.000,00 DESC: 100,00 TAXA: 300,00 EXTRA: 50,00 Ordem: 50');
		expect(sqls().some((x) => /VALOR = 0, BASE_CALCULO_IR = 0, EMPRESA_ASSUME = 'S'/.test(x))).toBe(true);
		expect(sqls().some((x) => /^Insert into locacao_auditoria/.test(x))).toBe(true);
	});

	test('recalcular sem valor original: 409; título recebido: 409; 403 sem 455.03', async () => {
		cenarioIrrf({ VALOR: 0 });
		await expect(estorno.editarIrrf(50, { ...corpo, acao: 'recalcular' })).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { erros: [expect.stringContaining('valor original')] } });
		cenarioIrrf();
		quando(/ct_receb Where CODIGO IN/, [titulo(901, { VALOR_PAGO: 10 })]);
		await expect(estorno.editarIrrf(50, corpo)).rejects.toMatchObject({ tipo: 'em_uso' });
		mockPermissoes.delete('455.03');
		const res = resposta();
		await controller.editarIrrf(req({ body: corpo }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Marcar Alterar (455.03)');
	});
});

describe('corrigir ligação', () => {
	test('proprietário no documento do título, como o desktop', () => {
		expect(estorno.proprietarioDoDocumento('I-064,I-/941/13-60')).toBe(941);
		expect(estorno.proprietarioDoDocumento('LojaDem/001/080/04-15')).toBe(1);
		expect(estorno.proprietarioDoDocumento('DEMO-REP-001')).toBe(0);
	});

	test('inclui a ligação que falta, corrige o movimento ligado e o repasse; títulos só da ordem (histórico "Ordem: n" exato)', async () => {
		ordemFaturada();
		quando(/From `dp_financeiro`\.ct_receb R Where/, [{ CODIGO: 901, DOCUMENTO: 'LOJA/3/80', HISTORICO: 'REF: 1/2027 Ordem: 50' }, { CODIGO: 902, DOCUMENTO: 'LOJA/3/81', HISTORICO: 'REF: 1/2027 B Ordem: 50' }]);
		quando(/From mvto_locacoes M Where M\.LIG_ID_ORDEM = :codigo And M\.OBSERVACAO LIKE :obs/, [{ ID_CONTROLE: 11, PARCELA: 5, LIG_ID_PROPRIETARIO: 3, LIG_ID_IMOVEL: 99, LIG_ID_LOCACAO: 80, DECIMO: 'N', LIG_ID_ORDEM_ADM: 0 }]);
		quando(/Select \* From locacao_ct_receb Where LIG_CODIGO_CT_RECEB = :cod/, (r) => (r.cod === 902 ? [{ ID_LIGACAO: 5, LIG_ID_ORDEM_LOCACAO: 50, LIG_ID_MVTO_LOCA: 99, LIG_ID_LOCACAO: 80, LIG_ID_IMOVEL: 99, LIG_ID_PROPRIETARIO: 3 }] : []));
		quando(/From mvto_contrato_adm Where LIG_ID_PROPRIETARIO = :prop/, (r) => (r.cod === 902 ? [{ ID_CONTROLE: 400, ADM: 19, OL: 0, DEFINITIVO: 'S' }] : []));
		const res = resposta();
		await controller.corrigirLigacao(req(), res);
		expect(res.statusCode).toBe(200);
		const padrao = principal.query.mock.calls.find(([s]) => /REGEXP :padrao/.test(s))[1].replacements.padrao;
		expect(padrao).toBe('Ordem: 50([^0-9]|$)');
		const s = sqls();
		expect(s.some((x) => /^Insert into locacao_ct_receb/.test(x))).toBe(true);
		expect(s).toContain('Update mvto_locacoes Set LIG_CODIGO_CT_RECEB = :cod Where ID_CONTROLE = :controle');
		expect(s).toContain('Update mvto_contrato_adm Set LIG_ID_ORDEM_LOCACAO = :codigo Where ID_CONTROLE = :id');
		expect(mockEstado.executados.find((e) => /Set LIG_ID_ORDEM_ADM = :adm, SITUACAO_REPASSE = :sit/.test(e.sql)).repl).toMatchObject({ adm: 19, sit: 'F' });
		expect(res.corpo.mudancas.map((m) => m.acao)).toEqual(['ligação incluída', 'movimento 99 → 11']);
		// A ligação incluída também volta para o movimento (título 901), e o movimento é achado só pelo proprietário do documento
		expect(mockEstado.executados.find((e) => /Set LIG_CODIGO_CT_RECEB = :cod Where ID_CONTROLE/.test(e.sql) && e.repl.cod === 901)).toBeTruthy();
		const busca = principal.query.mock.calls.find(([q]) => /M\.OBSERVACAO LIKE :obs/.test(q))[0];
		expect(busca).toContain('M.LIG_ID_PROPRIETARIO = :prop');
		expect(busca).not.toContain('REPASSAR');
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'CORREÇÃO A PARTIR DO CT_RECEB: RECEBIMENTO COM MOVIMENTO, ORDEM: 50');
	});

	test('403 sem 455.08 nos estornos e na correção', async () => {
		mockPermissoes.delete('455.08');
		for (const acao of ['estornar', 'estornarItem', 'corrigirLigacao']) {
			const res = resposta();
			await controller[acao](req({ body: { tipo: 'parcela', locacao: 1, imovel: 1, parcela: 1 } }), res);
			expect([acao, res.statusCode]).toEqual([acao, 403]);
			expect(res.corpo.message).toContain('Marcar Estornar (455.08)');
		}
		expect(principal.query).not.toHaveBeenCalled();
	});
});
