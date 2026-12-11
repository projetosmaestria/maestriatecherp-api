/*
 * Corretor de lotes/séries (Compras > Estoque > Corretor de lotes/séries), sem banco:
 *   - apuração: saldo do lote no setor = entradas − saídas dos movimentos de lote (todos os tipos, inclusive a
 *     transferência com a linha antiga sem setor), na unidade do setor; lote sem movimento fica como está (3a);
 *   - rotina: corrigirSaldosLotes define o saldo (cria a linha que falta, recusa lote de outro produto e grava o log);
 *     vincularLotesMovimento liga o lote ao movimento sem lote e ajusta o saldo do lote (8a), com as validações da rotina;
 *   - controller: permissões 379 (403 com o caminho), produto obrigatório e com controle (422), setor de empresa não
 *     liberada (403), correção só das linhas marcadas que ainda diferem, 409 quando nada difere, auditoria registrada.
 * Rodar: npx jest test/estoque/corretor_lotes
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));

const principal = require('../../databases/sq_principal');
const estoque = require('../../services/estoque/movimento');
const corretor = require('../../services/estoque/corretor_lotes');

const limpar = (sql) => sql.replace(/\s+/g, ' ').replace(/`/g, '').trim();

/* ------------------------------------------------------------------ apuração */

describe('apuração dos saldos', () => {
	// Produto 50 (controla lote). Setor 1 com unidade fator 1; setor 2 sem unidade. Lotes 1 (A1), 2 (B2), 3 (sem movimento).
	function bancoApuracao({ movs, atuais }) {
		principal.query.mockImplementation(async (sql, opcoes = {}) => {
			const s = limpar(sql);
			const r = opcoes.replacements || {};
			if (/FROM teste_principal\.mvto_produtos m JOIN teste_principal\.mvto_lotes_series l/.test(s)) {
				expect(s).toMatch(/IFNULL\(m\.CANCELADA, 'N'\) <> 'S'/);
				expect(s).toMatch(/l\.SETOR IS NULL OR l\.SETOR = 0/);
				return movs;
			}
			if (/FROM teste_principal\.prod_setor ps LEFT JOIN teste_publico\.unid_prod u/.test(s)) {
				return r.setores.map((setor) => ({ setor, saldo: setor === 1 ? 6 : 2, fator: 1, padr_ent: 'S', padr_sai: 'S', sigla: 'UN' }));
			}
			if (/FROM teste_principal\.lote_serie_setor lss JOIN teste_publico\.lotes_series ls/.test(s)) return atuais.filter((a) => r.setores.includes(a.setor));
			if (/FROM teste_publico\.lotes_series WHERE PRODUTO = :produto/.test(s)) {
				return [{ codigo: 1, lote: 'A1', serie: '', validade: '2027-01-31' }, { codigo: 2, lote: 'B2', serie: '', validade: '0000-00-00' }, { codigo: 3, lote: 'C3', serie: '', validade: null }];
			}
			if (/FROM teste_principal\.setores WHERE CODIGO IN/.test(s)) return [{ codigo: 1, nome: 'Loja', filial: 1 }, { codigo: 2, nome: 'Depósito', filial: 1 }].filter((x) => r.setores.includes(x.codigo));
			throw new Error(`consulta inesperada: ${s.slice(0, 140)}`);
		});
	}
	const mov = (mvto, setor, entSai, quantidade, lote, qtdLote, fator = 1) => ({ mvto, setor, ent_sai: entSai, quantidade, fator, lote_serie: lote, qtd_lote: qtdLote });

	test('entradas − saídas por setor (transferência incluída), lote sem movimento marcado e não corrigido', async () => {
		bancoApuracao({
			movs: [
				mov(1, 1, 'E', 10, 1, 10), // nota de entrada: 10 do A1 no setor 1
				mov(2, 1, 'S', 3, 1, 3), // nota de saída: 3 do A1
				mov(3, 1, 'S', 2, 1, 2), // transferência: sai 2 do setor 1 (linha antiga sem setor vale para as duas pontas)
				mov(4, 2, 'E', 2, 1, 2), // ... e entra 2 no setor 2
				mov(5, 1, 'E', 4, 2, 4), // entrada de 4 do B2
				mov(6, 1, 'S', 4, 2, 4), // saída de 4 do B2
			],
			atuais: [{ setor: 1, lote_serie: 1, estoque: 9 }, { setor: 1, lote_serie: 2, estoque: 0 }, { setor: 1, lote_serie: 3, estoque: 1 }],
		});
		const r = await corretor.apurar({ produto: 50, setores: [1, 2] });
		const linha = (setor, lote) => r.linhas.find((l) => l.setor === setor && l.lote_serie === lote);
		expect(linha(1, 1)).toMatchObject({ atual: 9, calculado: 5, diferenca: -4, situacao: 'corrigir', lote: 'A1', validade: '2027-01-31' });
		expect(linha(2, 1)).toMatchObject({ atual: 0, calculado: 2, diferenca: 2, situacao: 'corrigir', existe: false });
		expect(linha(1, 2)).toBeUndefined(); // zerado e calculado zero: nada a mostrar
		expect(linha(1, 3)).toMatchObject({ atual: 1, calculado: 1, diferenca: 0, situacao: 'sem_movimento' });
		expect(r.totais).toEqual({ corrigir: 2, sem_movimento: 1, ok: 0 });
		expect(r.setores.find((s) => s.setor === 1)).toMatchObject({ saldo_produto: 6, soma_atual: 10, soma_depois: 6, diferenca_depois: 0 });
	});

	test('quantidade do lote repartida pela unidade do movimento (caixa com 12 → 24 unidades)', async () => {
		bancoApuracao({ movs: [mov(1, 1, 'E', 24, 1, 1, 12), mov(1, 1, 'E', 24, 2, 1, 12)], atuais: [] });
		const r = await corretor.apurar({ produto: 50, setores: [1] });
		// 2 caixas (24 na base) com fator 12 e a unidade do setor fator 1: a mesma quantidade que a rotina aplica no setor,
		// repartida meio a meio entre os dois lotes do movimento
		const soma = r.linhas.reduce((t, l) => t + l.calculado, 0);
		const esperado = estoque.quantidadeNoSetor({ quantidade: 2, fatorMovimento: 12, entSai: 'E', linha: { existe: true, fatorUnidade: 1, padrEnt: 'S', padrSai: 'S' } });
		expect(Math.round(soma * 1e6) / 1e6).toBe(esperado);
		expect(r.linhas.map((l) => l.calculado)).toEqual([esperado / 2, esperado / 2]);
	});

	test('sem setores liberados: nada a apurar', async () => {
		principal.query.mockReset();
		expect(await corretor.apurar({ produto: 50, setores: [] })).toMatchObject({ linhas: [] });
		expect(principal.query).not.toHaveBeenCalled();
	});
});

/* ------------------------------------------------------------------ rotina */

function bancoRotina({ controla = 'S', tipo = 'L', mvto = null, mvl = 0, logGravar = false } = {}) {
	const st = {
		lotes: [{ CODIGO: 1, PRODUTO: 50, LOTE: 'A1', SERIE: '', DATA_VALID: '0000-00-00', ATIVO: 'S' }, { CODIGO: 2, PRODUTO: 50, LOTE: '', SERIE: 'S-9', DATA_VALID: '0000-00-00', ATIVO: 'S' }, { CODIGO: 7, PRODUTO: 77, LOTE: 'X', SERIE: '', DATA_VALID: null, ATIVO: 'S' }],
		saldo: new Map([['1:1', 5]]), mvl: [], logs: [], inserts: [],
	};
	const query = jest.fn(async (sql, opcoes = {}) => {
		const r = opcoes.replacements || {};
		const s = limpar(sql);
		if (/log_estoque LIMIT 0/.test(s)) return [];
		if (/INSERT INTO teste_xlog\.log_estoque/.test(s)) { st.logs.push(r); return []; }
		if (/FROM teste_xlog\.log_estoque WHERE MVTO_CODIGO/.test(s)) return logGravar ? [{ ID: 1 }] : [];
		if (/SELECT CODIGO FROM teste_publico\.lotes_series WHERE CODIGO IN \(:ids\) AND PRODUTO = :produto/.test(s)) return st.lotes.filter((l) => r.ids.includes(l.CODIGO) && l.PRODUTO === r.produto);
		if (/SELECT CODIGO, ESTOQUE FROM teste_principal\.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE = :lote FOR UPDATE/.test(s)) {
			return st.saldo.has(`${r.setor}:${r.lote}`) ? [{ CODIGO: `${r.setor}:${r.lote}`, ESTOQUE: st.saldo.get(`${r.setor}:${r.lote}`) }] : [];
		}
		if (/UPDATE teste_principal\.lote_serie_setor SET ESTOQUE = :saldo/.test(s)) { st.saldo.set(r.codigo, r.saldo); return []; }
		if (/SELECT CODIGO FROM teste_principal\.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE = :lote FOR UPDATE/.test(s)) return st.saldo.has(`${r.setor}:${r.lote}`) ? [{ CODIGO: `${r.setor}:${r.lote}` }] : [];
		if (/UPDATE teste_principal\.lote_serie_setor SET ESTOQUE = ESTOQUE \+ :diferenca/.test(s)) { st.saldo.set(r.codigo, Math.round((st.saldo.get(r.codigo) + r.diferenca) * 1e7) / 1e7); return []; }
		if (/INSERT INTO teste_principal\.lote_serie_setor/.test(s)) { st.inserts.push(r); st.saldo.set(`${r.setor}:${r.lote}`, r.saldo ?? r.diferenca); return []; }
		if (/INSERT INTO teste_principal\.mvto_lotes_series/.test(s)) { st.mvl.push({ ...r }); return []; }
		if (/SELECT ID_UNID_PROD FROM teste_principal\.prod_setor/.test(s)) return [{ ID_UNID_PROD: 10 }];
		if (/SELECT ESTOQUE FROM teste_principal\.prod_setor/.test(s)) return [{ ESTOQUE: 8 }];
		if (/FROM teste_principal\.prod_setor WHERE PRODUTO = :produto AND SETOR = :setor/.test(s)) return [{ CODIGO: 900, ESTOQUE: 8, ID_UNID_PROD: 10, FATOR_QTDE: 1 }];
		if (/FROM teste_publico\.unid_prod WHERE CODIGO = :id/.test(s)) return [{ CODIGO: 10, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S' }];
		if (/FROM teste_principal\.mvto_produtos WHERE CODIGO = :codigo FOR UPDATE/.test(s)) return mvto ? [mvto] : [];
		if (/SELECT COUNT\(\*\) qtd FROM teste_principal\.mvto_lotes_series/.test(s)) return [{ qtd: mvl }];
		if (/CONTR_LOTE_SERIE, TRIM\(DESCRICAO\) DESCRICAO FROM teste_publico\.cad_prod/.test(s)) return [{ CODIGO: r.produto, CONTR_LOTE_SERIE: controla, DESCRICAO: 'TINTA' }];
		if (/FROM teste_principal\.parametros/.test(s)) return [{ CONTR_LOTE_SERIE: tipo, EXIGIR_PRAZO_VALIDADE_LOTE_MONT: 'N' }];
		if (/FROM teste_publico\.lotes_series WHERE CODIGO = :id/.test(s)) return st.lotes.filter((l) => l.CODIGO === r.id);
		if (/SUM\(lss\.ESTOQUE\) saldo FROM teste_publico\.lotes_series/.test(s)) {
			return st.lotes.filter((l) => l.PRODUTO === r.produto && r.series.includes(l.SERIE) && l.SERIE)
				.map((l) => ({ CODIGO: l.CODIGO, SERIE: l.SERIE, saldo: [...st.saldo].filter(([k]) => k.endsWith(`:${l.CODIGO}`)).reduce((t, [, v]) => t + v, 0) }))
				.filter((x) => x.saldo > 0);
		}
		if (/SELECT LOTE_SERIE, ESTOQUE FROM teste_principal\.lote_serie_setor WHERE SETOR = :setor AND LOTE_SERIE IN/.test(s)) {
			return r.ids.filter((id) => st.saldo.has(`${r.setor}:${id}`)).map((id) => ({ LOTE_SERIE: id, ESTOQUE: st.saldo.get(`${r.setor}:${id}`) }));
		}
		throw new Error(`consulta inesperada: ${s.slice(0, 160)}`);
	});
	return { opcoes: { transaction: { sequelize: { query } } }, st };
}

describe('rotina: corrigirSaldosLotes', () => {
	test('define o saldo, cria a linha que falta, pula a que já está certa e grava o log por setor', async () => {
		const b = bancoRotina();
		const r = await estoque.corrigirSaldosLotes({ produto: 50, linhas: [{ setor: 1, loteSerie: 1, saldo: 3 }, { setor: 2, loteSerie: 1, saldo: 2 }, { setor: 1, loteSerie: 2, saldo: 0 }] }, b.opcoes);
		expect(r).toEqual([{ setor: 1, lote_serie: 1, antes: 5, depois: 3 }, { setor: 2, lote_serie: 1, antes: 0, depois: 2 }]);
		expect(b.st.saldo.get('1:1')).toBe(3);
		expect(b.st.saldo.get('2:1')).toBe(2);
		expect(b.st.inserts[0]).toMatchObject({ setor: 2, produto: 50, lote: 1, unid: 10, saldo: 2 });
		expect(b.st.logs).toHaveLength(2);
		expect(b.st.logs[0]).toMatchObject({ operacao: 'DEFINIR_SALDO', docTipo: 'CORRETOR_LOTES', mvto: null, antes: 8, depois: 8 });
		expect(JSON.parse(b.st.logs[0].lotes)[0]).toMatchObject({ lote_serie: 1, antes: 5, depois: 3, quantidade: -2 });
	});
	test('lote de outro produto: 422 sem gravar', async () => {
		const b = bancoRotina();
		await expect(estoque.corrigirSaldosLotes({ produto: 50, linhas: [{ setor: 1, loteSerie: 7, saldo: 1 }] }, b.opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/não é do produto 50/) });
		expect(b.st.logs).toHaveLength(0);
	});
});

describe('rotina: vincularLotesMovimento', () => {
	const saida = { CODIGO: 300, CHAVE_MVTO: 80, ITEM: 1, TIPO: 'F', ENT_SAI: 'S', PRODUTO: 50, SETOR: 1, QUANTIDADE: 4, FATOR_QTDE: 1 };
	test('saída: grava o lote no movimento (TIPO, setor e sentido) e tira do saldo do lote', async () => {
		const b = bancoRotina({ mvto: saida });
		const r = await estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ loteSerie: 1, quantidade: 4 }] }, b.opcoes);
		expect(b.st.mvl).toEqual([expect.objectContaining({ chave: 80, item: 1, tipo: 'F', lote: 1, quantidade: 4, setor: 1, entSai: 'S' })]);
		expect(b.st.saldo.get('1:1')).toBe(1);
		expect(r).toMatchObject({ movimento: 300, ent_sai: 'S', quantidade: 4 });
		expect(b.st.logs[0]).toMatchObject({ operacao: 'DEFINIR_SALDO', docTipo: 'CORRETOR_LOTES', docChave: '300', mvto: null });
	});
	test('saída maior que o saldo do lote no setor: 422', async () => {
		const b = bancoRotina({ mvto: { ...saida, QUANTIDADE: 9 } });
		await expect(estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ loteSerie: 1, quantidade: 9 }] }, b.opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/tem saldo 5 no setor 1/) });
		expect(b.st.mvl).toHaveLength(0);
	});
	test('soma diferente da quantidade do movimento: 422', async () => {
		const b = bancoRotina({ mvto: saida });
		await expect(estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ loteSerie: 1, quantidade: 3 }] }, b.opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/soma dos lotes \(3\)/) });
	});
	test('entrada de série: vale 1 e entra no saldo do setor', async () => {
		const b = bancoRotina({ tipo: 'S', mvto: { ...saida, ENT_SAI: 'E', QUANTIDADE: 1 } });
		await estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ loteSerie: 2, quantidade: 1 }] }, b.opcoes);
		expect(b.st.saldo.get('1:2')).toBe(1);
	});
	test('movimento que já tem lote: 409; gravado pelo MaestriaTech: 422; sem setor: 422; inexistente: 404', async () => {
		await expect(estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ loteSerie: 1, quantidade: 4 }] }, bancoRotina({ mvto: saida, mvl: 1 }).opcoes)).rejects.toMatchObject({ status: 409 });
		await expect(estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ loteSerie: 1, quantidade: 4 }] }, bancoRotina({ mvto: saida, logGravar: true }).opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/gravado pelo SAX Web/) });
		await expect(estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ loteSerie: 1, quantidade: 4 }] }, bancoRotina({ mvto: { ...saida, SETOR: 0 } }).opcoes)).rejects.toMatchObject({ status: 422 });
		await expect(estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [] }, bancoRotina().opcoes)).rejects.toMatchObject({ status: 404 });
	});
	test('lote sem código (nome digitado): 422, o corretor só liga lotes cadastrados', async () => {
		await expect(estoque.vincularLotesMovimento({ codigoMvto: 300, lotes: [{ lote: 'NOVO', quantidade: 4 }] }, bancoRotina({ mvto: saida }).opcoes)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/já cadastrados/) });
	});
});

/* ------------------------------------------------------------------ controller */

describe('controller', () => {
	let controller;
	const SETORES = [{ codigo: 1, nome: 'Loja', filial: 1, ativo: 'S' }, { codigo: 2, nome: 'Filial 2', filial: 2, ativo: 'S' }];
	let liberadas = [1, 2];
	let apurado;

	function resposta() {
		const res = { statusCode: 200, corpo: null };
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (c) => { res.corpo = c; return res; };
		return res;
	}

	beforeAll(() => {
		jest.resetModules();
		jest.doMock('../../services/estoque/corretor_lotes', () => {
			const real = jest.requireActual('../../services/estoque/corretor_lotes');
			return { ...real, apurar: jest.fn(async () => apurado), movimentosSemLote: jest.fn(async () => ({ total: 0, data: [] })), tipoControle: jest.fn(async () => 'L'), produtoDoCorretor: jest.fn() };
		});
		jest.doMock('../../services/estoque/movimento', () => ({ ...jest.requireActual('../../services/estoque/movimento'), corrigirSaldosLotes: jest.fn(), vincularLotesMovimento: jest.fn() }));
	});

	let servico;
	let rotina;
	let principalC;
	let helperC;
	let auditoriaC;
	let filiaisC;
	beforeEach(() => {
		controller = require('../../controllers/compra/corretor_lotes');
		servico = require('../../services/estoque/corretor_lotes');
		rotina = require('../../services/estoque/movimento');
		principalC = require('../../databases/sq_principal');
		helperC = require('../../utils/helper.util');
		auditoriaC = require('../../utils/auditoria');
		filiaisC = require('../../utils/filiais_usuario');
		jest.clearAllMocks();
		liberadas = [1];
		filiaisC.condicao.mockImplementation(async () => ' AND s.FILIAL IN (1)');
		helperC.verificarPermissao.mockImplementation(async () => true);
		servico.produtoDoCorretor.mockImplementation(async (c) => (c === 50 ? { codigo: 50, descricao: 'Tinta', controla: true } : (c === 60 ? { codigo: 60, descricao: 'Areia', controla: false } : null)));
		principalC.transaction.mockImplementation(async (fn) => fn({ sequelize: {} }));
		principalC.query.mockImplementation(async (sql, opcoes = {}) => {
			const s = limpar(sql);
			const r = opcoes.replacements || {};
			if (/FROM teste_principal\.setores s WHERE s\.CODIGO > 0/.test(s)) return SETORES.filter((x) => liberadas.includes(x.filial));
			if (/FROM teste_principal\.setores WHERE CODIGO = :setor/.test(s)) return SETORES.filter((x) => x.codigo === r.setor).map((x) => ({ CODIGO: x.codigo, NOME: x.nome, FILIAL: x.filial }));
			if (/FROM teste_principal\.empresas/.test(s)) return [{ codigo: 1, nome: 'Matriz' }];
			if (/FROM teste_principal\.mvto_produtos WHERE CODIGO = :codigo/.test(s)) return r.codigo === 300 ? [{ CODIGO: 300, PRODUTO: 50, SETOR: 1, TIPO: 'F', ENT_SAI: 'S' }] : [];
			if (/FROM teste_publico\.lotes_series WHERE CODIGO IN/.test(s)) return [{ lote_serie: 1, lote: 'A1', serie: '' }];
			throw new Error(`consulta inesperada: ${s.slice(0, 140)}`);
		});
		apurado = {
			linhas: [
				{ setor: 1, setor_nome: 'Loja', lote_serie: 1, lote: 'A1', serie: '', atual: 9, calculado: 5, diferenca: -4, situacao: 'corrigir' },
				{ setor: 1, setor_nome: 'Loja', lote_serie: 2, lote: 'B2', serie: '', atual: 3, calculado: 3, diferenca: 0, situacao: 'ok' },
				{ setor: 1, setor_nome: 'Loja', lote_serie: 3, lote: 'C3', serie: '', atual: 1, calculado: 1, diferenca: 0, situacao: 'sem_movimento' },
			],
			setores: [], totais: { corrigir: 1, ok: 1, sem_movimento: 1 },
		};
	});

	test('sem 379.01: 403 com o caminho da permissão', async () => {
		helperC.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await controller.saldos({ query: { produto: 50 } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/379 - Corretor de estoque &gt; 379\.01 - Acessar/);
	});
	test('produto obrigatório, inexistente e sem controle de lote: 422', async () => {
		for (const [produto, msg] of [[0, /Escolha o produto/], [99, /não existe/], [60, /não controla lote\/série/]]) {
			const res = resposta();
			await controller.saldos({ query: { produto } }, res);
			expect(res.statusCode).toBe(422);
			expect(res.corpo.message).toMatch(msg);
		}
	});
	test('setor de empresa não liberada: 403', async () => {
		const res = resposta();
		await controller.saldos({ query: { produto: 50, setor: 2 } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Liberação de filial/);
	});
	test('prévia: só os setores liberados vão para a apuração', async () => {
		const res = resposta();
		await controller.saldos({ query: { produto: 50 } }, res);
		expect(res.statusCode).toBe(200);
		expect(servico.apurar).toHaveBeenCalledWith({ produto: 50, setores: [1] });
		expect(res.corpo).toMatchObject({ produto: { codigo: 50 }, totais: { corrigir: 1 } });
	});
	test('corrigir sem 379.02: 403', async () => {
		helperC.verificarPermissao.mockImplementation(async (codigo) => codigo !== '379.02');
		const res = resposta();
		await controller.corrigirSaldos({ body: { produto: 50, linhas: [{ setor: 1, lote_serie: 1 }] } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/379\.02 - Efetuar correção/);
		expect(rotina.corrigirSaldosLotes).not.toHaveBeenCalled();
	});
	test('corrigir: só as marcadas que ainda diferem, com o saldo apurado na transação, e a auditoria', async () => {
		rotina.corrigirSaldosLotes.mockImplementation(async ({ linhas }) => linhas.map((l) => ({ setor: l.setor, lote_serie: l.loteSerie, antes: 9, depois: l.saldo })));
		const res = resposta();
		await controller.corrigirSaldos({ body: { produto: 50, linhas: [{ setor: 1, lote_serie: 1 }, { setor: 1, lote_serie: 2 }, { setor: 1, lote_serie: 3 }], observacao: 'ajuste anual' } }, res);
		expect(res.statusCode).toBe(201);
		expect(rotina.corrigirSaldosLotes.mock.calls[0][0]).toEqual({ produto: 50, linhas: [{ setor: 1, loteSerie: 1, saldo: 5 }] });
		expect(servico.apurar.mock.calls[0][0]).toMatchObject({ produto: 50, setores: [1], transaction: expect.anything() });
		expect(res.corpo).toMatchObject({ sem_mudanca: 2 });
		expect(auditoriaC.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'corretor_lotes', registroId: 50, acao: 'A', antes: { s1_l1: 9 }, depois: { s1_l1: 5, observacao: 'ajuste anual' },
			rotulos: expect.objectContaining({ s1_l1: 'lote A1 no setor 1 - Loja' }),
		}));
	});
	test('corrigir: nada difere mais (mudou desde a prévia): 409 sem auditoria', async () => {
		const res = resposta();
		await controller.corrigirSaldos({ body: { produto: 50, linhas: [{ setor: 1, lote_serie: 2 }] } }, res);
		expect(res.statusCode).toBe(409);
		expect(rotina.corrigirSaldosLotes).not.toHaveBeenCalled();
		expect(auditoriaC.registrar).not.toHaveBeenCalled();
	});
	test('corrigir sem linhas marcadas: 422', async () => {
		const res = resposta();
		await controller.corrigirSaldos({ body: { produto: 50, linhas: [] } }, res);
		expect(res.statusCode).toBe(422);
	});
	test('ligar lote: chama a rotina na transação e registra a auditoria; erro da rotina vira a resposta dela', async () => {
		rotina.vincularLotesMovimento.mockImplementation(async () => ({ movimento: 300, produto: 50, setor: 1, ent_sai: 'S', tipo: 'F', quantidade: 4, lotes: [{ lote_serie: 1, quantidade: 4, quantidade_setor: -4 }], avisos: [] }));
		const res = resposta();
		await controller.vincular({ params: { codigo: '300' }, body: { lotes: [{ lote_serie: 1, quantidade: 4 }] } }, res);
		expect(res.statusCode).toBe(201);
		expect(rotina.vincularLotesMovimento.mock.calls[0][0]).toEqual({ codigoMvto: 300, lotes: [{ loteSerie: 1, quantidade: 4 }] });
		expect(auditoriaC.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'corretor_lotes', registroId: 50, depois: expect.objectContaining({ lotes: 'lote A1: 4' }) }));

		const { ErroEstoque } = require('../../services/estoque/erro');
		rotina.vincularLotesMovimento.mockImplementation(async () => { throw new ErroEstoque(422, 'soma diferente'); });
		const res2 = resposta();
		await controller.vincular({ params: { codigo: '300' }, body: { lotes: [{ lote_serie: 1, quantidade: 3 }] } }, res2);
		expect(res2.statusCode).toBe(422);
		const res3 = resposta();
		await controller.vincular({ params: { codigo: '301' }, body: {} }, res3);
		expect(res3.statusCode).toBe(404);
	});
});

