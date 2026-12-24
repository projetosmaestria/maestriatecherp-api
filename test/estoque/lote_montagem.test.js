/*
 * Lotes de montagem (Compras e Estoque > Lotes de montagem), sem banco:
 *   - visibilidade pela empresa do setor de origem (lote sem setor visível a todos);
 *   - criar numa única transação (cabeçalho, produtos, composição da engenharia × quantidade, separação automática pelo
 *     SEPAR_AUTO_PROD, responsáveis), 422 com a lista dos problemas, data de abertura só com a 063.11;
 *   - alterar só aberto (409), item com produção não muda (422);
 *   - excluir tudo ou nada (409 com os bloqueados, nada apagado), filhos apagados na transação, lotes/séries pela rotina;
 *   - reabrir só finalizado, sem estornar o estoque; com faturamento do desktop, 409;
 *   - finalizar movimenta só o que falta produzir (produção parcial do desktop) e fecha sem movimento quando tudo foi
 *     produzido;
 *   - catálogos de colunas e do filtro avançado (todos os campos compilam).
 * Rodar: npx jest test/estoque/lote_montagem
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({
	movimentarVarios: jest.fn(async (lista) => lista.map(() => ({ lotes: [] }))),
	concluirLotesMontagem: jest.fn(async () => {}),
	apagarLotesMontagem: jest.fn(async () => {}),
	responderErro: jest.fn(() => false),
}));
jest.mock('../../services/vendas/criar_montagem', () => {
	class ErroTroca extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
	return { ErroTroca, trocar: jest.fn(async () => []), concluir: jest.fn(async () => []) };
});
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true),
}));

const estoque = require('../../services/estoque/movimento');
const criarMontagem = require('../../services/vendas/criar_montagem');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/compra/lote_montagem');
const catalogo = require('../../controllers/compra/lote_montagem_filtros');
const { compilar } = require('../../utils/filtro_avancado');

const { bloqueioExclusao, condicaoVisivel } = controller._teste;

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

/* ------------------------------------------------------------------ banco falso */

const PRODUTOS = {
	147: { codigo: 147, descricao: 'Quadro montado', referencia: '', ativo: 'S', controla_lote: 'N', custo_medio: 100, unidade: 'UN', fracionavel: 'N' },
	15: { codigo: 15, descricao: 'Disjuntor', referencia: '', ativo: 'S', controla_lote: 'N', custo_medio: 10, unidade: 'UN', fracionavel: 'S' },
	16: { codigo: 16, descricao: 'Caixa', referencia: '', ativo: 'S', controla_lote: 'S', custo_medio: 20, unidade: 'UN', fracionavel: 'S' },
	99: { codigo: 99, descricao: 'Inativo', referencia: '', ativo: 'N', controla_lote: 'N', custo_medio: 0, unidade: 'UN', fracionavel: 'S' },
};

/**
 * Estado: lotes { codigo: { cab, produtos, comp, resp, lotesSeries } }. Grava inserts/updates/deletes em st.exec.
 */
function banco({ lotes = {}, separarAuto = 'N', casas = 2, setorFilial = 1, setorAtivo = 'S' } = {}) {
	const st = { exec: [], proximo: 50 };
	const query = jest.fn(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		const r = opcoes.replacements || {};
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) {
			st.exec.push({ sql: s, r });
			if (/^INSERT INTO `teste_principal`\.cad_lote/.test(s)) return [++st.proximo];
			return [{}];
		}
		if (/FROM `teste_principal`\.cad_lote l LEFT JOIN/.test(s) && /l\.CODIGO = :codigo/.test(s)) {
			const l = lotes[r.codigo];
			return l ? [{ codigo: r.codigo, origem: 1, setor_nome: 'Depósito', filial: 1, situacao: 'A', data_abertura: '2026-11-10', hora_abertura: '08:00', data_fechamento: null, fatur_entrada: 0, fatur_saida: 0, itens: l.produtos.length, qtde_total: 0, qtde_produzida: 0, ...l.cab }] : [];
		}
		if (/FROM `teste_principal`\.pro_lote pl WHERE pl\.LOTE = :c/.test(s)) return (lotes[r.c] || { produtos: [] }).produtos;
		if (/FROM `teste_principal`\.comp_lote cl WHERE cl\.LOTE = :c/.test(s)) return (lotes[r.c] || { comp: [] }).comp || [];
		if (/FROM `teste_principal`\.resp_lote r LEFT JOIN/.test(s)) return (lotes[r.c] || { resp: [] }).resp || [];
		if (/lotes_series_comp_lote WHERE LOTE = :c UNION ALL/.test(s)) return (lotes[r.c] || {}).lotesSeries || [];
		if (/FROM `teste_publico`\.cad_prod p WHERE p\.CODIGO IN \(:lista\)/.test(s)) return r.lista.filter((c) => PRODUTOS[c]).map((c) => PRODUTOS[c]);
		if (/FROM `teste_publico`\.com_prod c WHERE c\.PRODUTO IN/.test(s)) return r.lista.includes(147) ? [{ produto: 147, seq: 1, subproduto: 15, quantidade: 2 }, { produto: 147, seq: 2, subproduto: 16, quantidade: 1 }] : [];
		if (/FROM `teste_principal`\.setores WHERE CODIGO = :setor/.test(s)) return r.setor === 404 ? [] : [{ codigo: r.setor, nome: 'Depósito', filial: setorFilial, ativo: setorAtivo }];
		if (/FROM `teste_principal`\.empresas WHERE FILIAL = :filial/.test(s)) return [{ casas, separar: separarAuto }];
		if (/FROM `teste_principal`\.cad_orca WHERE CODIGO IN/.test(s)) return r.lista.filter((x) => x !== 404).map((x) => ({ CODIGO: x }));
		if (/FROM `teste_publico`\.cad_vend WHERE CODIGO IN/.test(s)) return r.lista.map((x) => ({ CODIGO: x }));
		if (/IFNULL\(MAX\(ITEM\), 0\) n FROM `teste_principal`\.pro_lote/.test(s)) return [{ n: Math.max(0, ...((lotes[r.codigo] || { produtos: [] }).produtos.map((p) => p.item))) }];
		if (/SELECT SITUACAO FROM `teste_principal`\.cad_lote WHERE CODIGO = :codigo FOR UPDATE/.test(s)) return [{ SITUACAO: (lotes[r.codigo] && lotes[r.codigo].cab && lotes[r.codigo].cab.situacao) || 'A' }];
		if (/SUM\(PRODUZIDO\), 0\) t FROM `teste_principal`\.pro_lote/.test(s)) return [{ t: (lotes[r.codigo] || { produtos: [] }).produtos.reduce((t, p) => t + Number(p.produzido || 0), 0) }];
		// efetivar
		if (/SELECT CODIGO, SITUACAO, ORIGEM FROM `teste_principal`\.cad_lote/.test(s)) return [{ CODIGO: r.codigo, SITUACAO: lotes[r.codigo].cab.situacao || 'A', ORIGEM: 1 }];
		if (/SELECT ITEM, PRODUTO, QTDE, PRODUZIDO(?:, PEDIDO, CRIAR_MONTAGEM)? FROM `teste_principal`\.pro_lote/.test(s)) return lotes[r.codigo].produtos.map((p) => ({ ITEM: p.item, PRODUTO: p.produto, QTDE: p.qtde, PRODUZIDO: p.produzido, PEDIDO: p.pedido, CRIAR_MONTAGEM: p.criar_montagem || 'N' }));
		if (/FROM `teste_principal`\.lotes_series_comp_lote WHERE LOTE = :codigo AND QTDE_SEPARADA > 0/.test(s)) return [];
		if (/SELECT SEQ, SUBPRODUTO, QUANTIDADE, IFNULL\(QTDE_MONTADA, 0\) QTDE_MONTADA FROM `teste_principal`\.comp_lote/.test(s)) {
			return (lotes[r.codigo].comp || []).filter((c) => c.item === r.item).map((c) => ({ SEQ: c.seq, SUBPRODUTO: c.subproduto, QUANTIDADE: c.quantidade, QTDE_MONTADA: c.montada }));
		}
		if (/CONTR_LOTE_SERIE FROM `teste_publico`\.cad_prod WHERE CODIGO = :produto/.test(s)) return [{ DESCRICAO: 'x', CONTR_LOTE_SERIE: 'N' }];
		if (/FROM `teste_publico`\.unid_prod WHERE PRODUTO = :produto/.test(s)) return [{ ITEM: 1, SIGLA: 'UN', FATOR_QTDE: 1, FATOR_VAL: 1 }];
		throw new Error(`consulta inesperada: ${s.slice(0, 160)}`);
	});
	principal.query.mockImplementation(query);
	principal.transaction.mockImplementation(async (fn) => fn({ id: 'tx' }));
	return st;
}

const req = (extra = {}) => ({ userId: 7, params: {}, query: {}, body: {}, ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.permitidas.mockImplementation(async () => null);
	filiais.liberada.mockImplementation(async () => true);
	estoque.movimentarVarios.mockImplementation(async (lista) => lista.map(() => ({ lotes: [] })));
});

describe('visibilidade (empresa do setor de origem)', () => {
	test('supervisor vê todos; sem empresa liberada, só os lotes sem setor; com empresas, as liberadas ou sem setor', async () => {
		expect(await condicaoVisivel({})).toBe('');
		filiais.permitidas.mockResolvedValueOnce([]);
		expect(await condicaoVisivel({})).toBe(' AND l.ORIGEM = 0');
		filiais.permitidas.mockResolvedValueOnce([1, 3]);
		expect(await condicaoVisivel({})).toBe(' AND (l.ORIGEM = 0 OR s.FILIAL IN (1,3))');
	});

	test('lote de setor de empresa não liberada: 404 na leitura', async () => {
		banco();
		filiais.permitidas.mockResolvedValue([2]);
		const res = resposta();
		await controller.detalhe(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(404);
		const sql = principal.query.mock.calls[0][0];
		expect(sql).toMatch(/l\.ORIGEM = 0 OR s\.FILIAL IN \(2\)/);
	});
});

describe('criar', () => {
	test('uma transação: cabeçalho aberto, produtos, composição da engenharia × quantidade, separação automática e responsáveis', async () => {
		const st = banco({ separarAuto: 'S' });
		const res = resposta();
		await controller.criar(req({ body: { setor: 2, responsaveis: [3, 3, 5], produtos: [{ produto: 147, quantidade: 3, pedido: 80, observacao: 'Obra' }] } }), res);
		expect(res.statusCode).toBe(201);
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		const cab = st.exec.find((e) => /INSERT INTO `teste_principal`\.cad_lote/.test(e.sql));
		expect(cab.sql).toMatch(/'A', :setor/);
		expect(cab.r).toMatchObject({ usuario: 7, setor: 2 });
		const prod = st.exec.find((e) => /INSERT INTO `teste_principal`\.pro_lote/.test(e.sql));
		expect(prod.r).toMatchObject({ item: 1, produto: 147, qtde: 3, pedido: 80, obs: 'Obra' });
		const comp = st.exec.filter((e) => /INSERT INTO `teste_principal`\.comp_lote/.test(e.sql)).map((e) => e.r);
		// 15 não controla lote: nasce separado; 16 controla: não
		expect(comp).toEqual([
			expect.objectContaining({ seq: 1, sub: 15, qtd: 6, sep: 6 }),
			expect.objectContaining({ seq: 2, sub: 16, qtd: 3, sep: 0 }),
		]);
		const resp = st.exec.filter((e) => /INSERT INTO `teste_principal`\.resp_lote/.test(e.sql)).map((e) => e.r.r);
		expect(resp).toEqual([3, 5]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_lote', acao: 'I', registroId: 51 }));
	});

	test('422 com todos os problemas, sem gravar nada', async () => {
		const st = banco({ casas: 2 });
		const res = resposta();
		await controller.criar(req({ body: { setor: 0, produtos: [{ produto: 99, quantidade: 1 }, { produto: 15, quantidade: 1.555 }, { produto: 147, quantidade: 1.5 }, { produto: 147, quantidade: 1, pedido: 404 }] } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas).toEqual(expect.arrayContaining([
			'Escolha o setor de origem.',
			expect.stringMatching(/Inativo\): o produto está inativo/),
			expect.stringMatching(/no máximo 2 casas/),
			expect.stringMatching(/não é fracionável/),
			'O pedido 404 não existe.',
		]));
		expect(st.exec).toHaveLength(0);
		expect(principal.transaction).not.toHaveBeenCalled();
	});

	test('setor de empresa não liberada: 403; data de abertura sem a 063.11: 403', async () => {
		banco();
		filiais.liberada.mockResolvedValueOnce(false);
		let res = resposta();
		await controller.criar(req({ body: { setor: 2, produtos: [{ produto: 147, quantidade: 1 }] } }), res);
		expect(res.statusCode).toBe(403);

		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '063.11');
		res = resposta();
		await controller.criar(req({ body: { setor: 2, data_abertura: '2020-01-01', produtos: [{ produto: 147, quantidade: 1 }] } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/063 - Lotes de montagem.*063\.11/);
	});

	test('sem a 063.02: 403 com o caminho Venda e Faturamento > Montagem', async () => {
		banco();
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.criar(req({ body: {} }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Aba Venda e Faturamento &gt; Montagem &gt; 063 - Lotes de montagem &gt; Novo \(063\.02\)/);
	});
});

const loteAberto = (extra = {}) => ({
	cab: { situacao: 'A' },
	produtos: [{ item: 1, produto: 147, qtde: 2, produzido: 0, pedido: 0, sequencia: 0, observacao: '' }],
	comp: [{ item: 1, seq: 1, subproduto: 15, quantidade: 4, separada: 0, montada: 0 }],
	resp: [{ codigo: 3, nome: 'Rafael' }],
	...extra,
});

describe('alterar', () => {
	test('lote finalizado: 409', async () => {
		banco({ lotes: { 5: loteAberto({ cab: { situacao: 'F' } }) } });
		const res = resposta();
		await controller.alterar(req({ params: { id: 5 }, body: { setor: 1, produtos: [{ item: 1, produto: 147, quantidade: 2 }] } }), res);
		expect(res.statusCode).toBe(409);
	});

	test('item com produção não muda a quantidade (422) e não sai do lote', async () => {
		banco({ lotes: { 5: loteAberto({ produtos: [{ item: 1, produto: 147, qtde: 2, produzido: 1, pedido: 0, sequencia: 0, observacao: '' }] }) } });
		let res = resposta();
		await controller.alterar(req({ params: { id: 5 }, body: { setor: 1, produtos: [{ item: 1, produto: 147, quantidade: 3 }] } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/já tem produção/);
		res = resposta();
		await controller.alterar(req({ params: { id: 5 }, body: { setor: 1, produtos: [{ produto: 15, quantidade: 1 }] } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas.join(' ')).toMatch(/não pode sair do lote/);
	});

	test('troca a quantidade: composição recalculada pela engenharia, responsáveis regravados e auditoria com antes/depois', async () => {
		const st = banco({ lotes: { 5: loteAberto() } });
		const res = resposta();
		await controller.alterar(req({ params: { id: 5 }, body: { setor: 1, responsaveis: [6], produtos: [{ item: 1, produto: 147, quantidade: 5 }] } }), res);
		expect(res.statusCode).toBe(200);
		expect(st.exec.find((e) => /UPDATE `teste_principal`\.pro_lote SET PRODUTO/.test(e.sql)).r).toMatchObject({ item: 1, qtde: 5 });
		expect(st.exec.filter((e) => /INSERT INTO `teste_principal`\.comp_lote/.test(e.sql)).map((e) => [e.r.sub, e.r.qtd])).toEqual([[15, 10], [16, 5]]);
		expect(st.exec.find((e) => /INSERT INTO `teste_principal`\.resp_lote/.test(e.sql)).r.r).toBe(6);
		expect(st.exec.find((e) => /UPDATE `teste_principal`\.cad_lote SET DATA_ABERTURA/.test(e.sql)).r.muda).toBe(0);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', antes: expect.any(Object), depois: expect.any(Object) }));
	});
});

describe('excluir', () => {
	test('regra do desktop: finalizado ou com produção não exclui', () => {
		expect(bloqueioExclusao({ situacao: 'F', produtos: [] })).toMatch(/finalizado/);
		expect(bloqueioExclusao({ situacao: 'A', produtos: [{ produzido: 2 }] })).toMatch(/produzidos \(2\)/);
		expect(bloqueioExclusao({ situacao: 'A', produtos: [{ produzido: 0 }] })).toBe('');
	});

	test('tudo ou nada: um bloqueado = 409 com a lista e nada apagado', async () => {
		const st = banco({ lotes: { 5: loteAberto(), 6: loteAberto({ cab: { situacao: 'F' } }) } });
		const res = resposta();
		await controller.excluir(req({ params: { id: '5,6' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.bloqueados).toEqual([expect.stringMatching(/^Lote 6 .*finalizado/)]);
		expect(st.exec).toHaveLength(0);
		expect(estoque.apagarLotesMontagem).not.toHaveBeenCalled();
	});

	test('sem bloqueio: apaga lotes/séries pela rotina, composição, produtos, responsáveis e o lote, com log E', async () => {
		const st = banco({ lotes: { 5: loteAberto() } });
		const res = resposta();
		await controller.excluir(req({ params: { id: '5' } }), res);
		expect(res.statusCode).toBe(200);
		expect(estoque.apagarLotesMontagem).toHaveBeenCalledWith({ lote: 5 }, { transaction: { id: 'tx' } });
		expect(st.exec.map((e) => e.sql.match(/DELETE FROM `teste_principal`\.(\w+)/)[1])).toEqual(['comp_lote', 'pro_lote', 'resp_lote', 'cad_lote']);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 5 }));
	});

	test('sem a 063.04: 403', async () => {
		banco({ lotes: { 5: loteAberto() } });
		helper.verificarPermissao.mockImplementation(async (c) => c !== '063.04');
		const res = resposta();
		await controller.excluir(req({ params: { id: '5' } }), res);
		expect(res.statusCode).toBe(403);
	});
});

describe('reabrir', () => {
	test('só finalizado (409); com faturamento do desktop (409); reabre sem mexer no estoque', async () => {
		let st = banco({ lotes: { 5: loteAberto() } });
		let res = resposta();
		await controller.reabrir(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(409);

		banco({ lotes: { 5: loteAberto({ cab: { situacao: 'F', fatur_saida: 12 } }) } });
		res = resposta();
		await controller.reabrir(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/SAX desktop/);

		st = banco({ lotes: { 5: loteAberto({ cab: { situacao: 'F', data_fechamento: '2026-11-15' } }) } });
		res = resposta();
		await controller.reabrir(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(200);
		expect(st.exec.map((e) => e.sql)).toEqual([expect.stringMatching(/SET SITUACAO = 'A', DATA_FECHAMENTO = 0, HORA_FECHAMENTO = 0/)]);
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ descricao: 'reabertura do lote 5' }));
	});
});

describe('finalizar (efetivar)', () => {
	test('produção parcial do desktop: entra só o que falta e baixa só o que falta montar', async () => {
		banco({ lotes: { 5: loteAberto({
			produtos: [{ item: 1, produto: 147, qtde: 5, produzido: 2, pedido: 0, sequencia: 0, observacao: '' }],
			comp: [{ item: 1, seq: 1, subproduto: 15, quantidade: 10, separada: 0, montada: 4 }],
		}) } });
		const res = resposta();
		await controller.efetivar(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(200);
		const [movs] = estoque.movimentarVarios.mock.calls[0];
		expect(movs.map((m) => [m.tipo, m.entSai, m.produto, m.quantidade])).toEqual([['P', 'E', 147, 3], ['PU', 'S', 15, 6]]);
		expect(movs[0]).toMatchObject({ chave: 5, setor: 1, colunas: { LOTE_MONTAGEM_ID: 5 } });
	});

	test('"Criar Montagem": troca os itens do pedido antes do estoque, na mesma transação; recusada, nada se move; já produzido, segue', async () => {
		const produtos = [{ item: 1, produto: 147, qtde: 5, produzido: 0, pedido: 900, sequencia: 1, observacao: '', criar_montagem: 'S' }];
		const lote = { produtos, comp: [{ item: 1, seq: 1, subproduto: 15, quantidade: 10, separada: 0, montada: 0 }] };
		banco({ lotes: { 5: loteAberto(lote) } });
		criarMontagem.trocar.mockRejectedValueOnce(new criarMontagem.ErroTroca(422, 'Confirme', { codigo: 'confirmar_montagem', confirmacoes: [{ chave: '900:10.00' }] }));
		let res = resposta();
		await controller.efetivar(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo).toMatchObject({ success: false, codigo: 'confirmar_montagem' });
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();

		criarMontagem.trocar.mockResolvedValueOnce([{ pedido: 900 }]);
		criarMontagem.concluir.mockResolvedValueOnce(['Pedido 900: 1 item trocado']);
		res = resposta();
		await controller.efetivar(req({ params: { id: 5 }, body: { confirmacoes: ['900:10.00'] } }), res);
		expect(res.statusCode).toBe(200);
		expect(criarMontagem.trocar).toHaveBeenLastCalledWith(expect.anything(), { lote: 5, itens: [{ item: 1, produto: 147, quantidade: 5, pedido: 900 }], confirmacoes: ['900:10.00'] }, { transaction: { id: 'tx' } });
		expect(res.corpo).toMatchObject({ pedidos_trocados: [900], avisos: ['Pedido 900: 1 item trocado'] });

		// A composição são os itens do pedido: não muda na finalização
		res = resposta();
		await controller.efetivar(req({ params: { id: 5 }, body: { composicao: [{ item: 1, subproduto: 15, quantidade: 3 }] } }), res);
		expect(res.statusCode).toBe(422);
		criarMontagem.trocar.mockClear();

		banco({ lotes: { 5: loteAberto({ produtos: [{ ...produtos[0], produzido: 5 }], comp: [{ item: 1, seq: 1, subproduto: 15, quantidade: 10, separada: 0, montada: 10 }] }) } });
		const feito = resposta();
		await controller.efetivar(req({ params: { id: 5 } }), feito);
		expect(feito.statusCode).toBe(200);
		expect(criarMontagem.trocar).not.toHaveBeenCalled();
	});

	test('tudo já produzido (lote reaberto): fecha sem movimento', async () => {
		const st = banco({ lotes: { 5: loteAberto({
			produtos: [{ item: 1, produto: 147, qtde: 2, produzido: 2, pedido: 0, sequencia: 0, observacao: '' }],
			comp: [{ item: 1, seq: 1, subproduto: 15, quantidade: 4, separada: 0, montada: 4 }],
		}) } });
		const res = resposta();
		await controller.efetivar(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(200);
		expect(estoque.movimentarVarios).not.toHaveBeenCalled();
		expect(res.corpo.message).toMatch(/nenhum movimento/);
		expect(st.exec.some((e) => /SET SITUACAO = 'F'/.test(e.sql))).toBe(true);
	});

	test('sem a 063.07: 403 com o caminho', async () => {
		banco({ lotes: { 5: loteAberto() } });
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.efetivar(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Finalizar lote \(063\.07\)/);
	});
});

describe('composição do item do pedido (comp_orca), vinda da Necessidade de montagem', () => {
	/** banco() do lote + o item 80/2 (produto 147) com comp_orca: 12 do 15 e 4 do 16 para o item de 4 unidades. */
	function comPedido(opcoes) {
		const st = banco(opcoes);
		const base = principal.query.getMockImplementation();
		principal.query.mockImplementation(async (sql, o = {}) => {
			const s = sql.replace(/\s+/g, ' ').trim();
			if (/SELECT po\.ORCAMENTO pedido, po\.SEQUENCIA sequencia, po\.PRODUTO produto FROM `teste_principal`\.pro_orca po/.test(s)) return [{ pedido: 80, sequencia: 2, produto: 147 }, { pedido: 80, sequencia: 3, produto: 15 }];
			if (/FROM `teste_principal`\.comp_orca co JOIN/.test(s)) return [{ pedido: 80, sequencia: 2, seq: 1, subproduto: 15, quantidade: 12, total_item: 4 }, { pedido: 80, sequencia: 2, seq: 2, subproduto: 16, quantidade: 4, total_item: 4 }];
			return base(sql, o);
		});
		return st;
	}

	test('sem composição informada: comp_orca por unidade × quantidade, com a separação automática', async () => {
		const st = comPedido({ separarAuto: 'S' });
		const res = resposta();
		await controller.criar(req({ body: { setor: 2, produtos: [{ produto: 147, quantidade: 2, pedido: 80, sequencia: 2 }] } }), res);
		expect(res.statusCode).toBe(201);
		const prod = st.exec.find((e) => /INSERT INTO `teste_principal`\.pro_lote/.test(e.sql));
		expect(prod.r).toMatchObject({ pedido: 80, seq: 2, produto: 147, qtde: 2 });
		const comp = st.exec.filter((e) => /INSERT INTO `teste_principal`\.comp_lote/.test(e.sql)).map((e) => e.r);
		expect(comp).toEqual([
			expect.objectContaining({ seq: 1, sub: 15, qtd: 6, sep: 6 }), // 12 ÷ 4 × 2
			expect.objectContaining({ seq: 2, sub: 16, qtd: 2, sep: 0 }), // controla lote: não nasce separado
		]);
	});

	test('item do pedido inexistente ou de outro produto: 422', async () => {
		comPedido();
		const res = resposta();
		await controller.criar(req({ body: { setor: 2, produtos: [{ produto: 147, quantidade: 1, pedido: 80, sequencia: 9 }, { produto: 147, quantidade: 1, pedido: 80, sequencia: 3 }] } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas).toEqual(expect.arrayContaining([
			expect.stringMatching(/o pedido 80 não tem o item 9/),
			expect.stringMatching(/o item 3 do pedido 80 é de outro produto \(15\)/),
		]));
	});

	test('pedido sem sequência: a engenharia (como antes)', async () => {
		const st = comPedido();
		await controller.criar(req({ body: { setor: 2, produtos: [{ produto: 147, quantidade: 1, pedido: 80 }] } }), resposta());
		const comp = st.exec.filter((e) => /INSERT INTO `teste_principal`\.comp_lote/.test(e.sql)).map((e) => [e.r.sub, e.r.qtd]);
		expect(comp).toEqual([[15, 2], [16, 1]]);
	});
});

describe('catálogos', () => {
	test('colunas: fixa e padrão da decisão; cada coluna tem dado ou sql', () => {
		const c = catalogo.colunas();
		expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['codigo', 'abertura', 'finalizacao', 'situacao', 'setor', 'usuario', 'produtos']);
		expect(c.codigo.fixa).toBe(true);
		for (const [k, v] of Object.entries(c)) expect(v.dado || v.sql).toBeTruthy(), expect(k).toMatch(/^[a-z_]+$/);
	});

	test('filtro avançado: todos os campos compilam e os atalhos são válidos', () => {
		const campos = catalogo.campos();
		const valor = (v) => (v.tipo === 'lista' ? (v.valorTexto ? ['A'] : [1]) : v.tipo === 'numero' ? 1 : v.tipo === 'texto' ? 'x' : v.tipo === 'data' ? '2026-11-01' : undefined);
		const op = (v) => ({ lista: 'em', numero: 'igual', texto: 'contem', data: 'depois', sn: 'sim' }[v.tipo]);
		for (const [campo, v] of Object.entries(campos)) {
			const { sql } = compilar({ op: 'E', itens: [{ campo, operador: op(v), valor: valor(v) }] }, campos);
			expect(sql).toBeTruthy();
		}
		const atalhos = catalogo.atalhos(new Date(2026, 10, 18));
		expect(atalhos.map((a) => a.nome)).toEqual(['Abertos', 'Finalizados no mês', 'Com produção parcial']);
		expect(atalhos[1].definicao.itens[1].valor).toEqual(['2026-11-01', '2026-11-18']);
		atalhos.forEach((a) => expect(compilar(a.definicao, campos).sql).toBeTruthy());
	});
});
