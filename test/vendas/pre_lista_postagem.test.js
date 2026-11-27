/*
 * Testes da Pré-Lista de Postagem de Objetos (services/vendas/pre_lista_postagem): filtros, situação, conferência das
 * etiquetas e as gravações com o banco simulado. Leitura e gravação também foram testadas nos bancos reais
 * (gravação só em transação desfeita).
 * Rodar: npx jest test/vendas/pre_lista_postagem
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/pre_lista_postagem/regras');

describe('filtros e situação', () => {
	test('período padrão de 30 dias, sem período e situações', () => {
		expect(regras.normalizarFiltros({}, '2026-11-27')).toMatchObject({ de: '2026-10-28', ate: '' });
		expect(regras.normalizarFiltros({ sem_periodo: 'S' }, '2026-11-27').de).toBe('');
		expect(regras.normalizarFiltros({ situacoes: 'aberta,x' }, '2026-11-27').situacoes).toEqual(['ABERTA']);
	});
	test('busca por número, código de rastreio e nota; datas do fechamento e situação', () => {
		const { where, params } = regras.condicoes(regras.normalizarFiltros({ texto: '123', fechamento_de: '2026-11-01', situacoes: 'ABERTA', sem_periodo: 'S' }, '2026-11-27'));
		expect(where).toMatch(/plp\.ID = :numero OR plp\.ID IN \(SELECT i\.PRE_LISTA_POSTAGEM_OBJETOS_ID/);
		expect(where).toMatch(/cr\.COD_RASTREIO LIKE :texto OR CONCAT\(s\.NOME, '\/', nf\.NUMERO_NF\) LIKE :texto OR nf\.NUMERO_NF = :numero/);
		expect(where).toMatch(/IFNULL\(plp\.ID_FECHAMENTO_PLP, 0\) = 0 AND plp\.DATA_FECHAMENTO IS NULL/);
		expect(params).toMatchObject({ numero: 123, texto: '%123%', fechamentoDe: '2026-11-01 00:00:00' });
		expect(regras.condicoes(regras.normalizarFiltros({ texto: 'OJ123BR' }, '2026-11-27')).where).not.toMatch(/:numero/);
	});
	test('situação: aberta, fechada e com XML', () => {
		expect(regras.situacao({})).toBe('ABERTA');
		expect(regras.situacao({ id_fechamento: 99 })).toBe('FECHADA');
		expect(regras.situacao({ id_fechamento: 99, data_retorno: '2026-11-01 10:00' })).toBe('XML');
	});
	test('conferência das etiquetas: da lista ou disponíveis', () => {
		expect(regras.conferirEtiquetas([5, '6', 7, 7, 'x'], { daLista: [5], disponiveis: [6] })).toEqual({ validas: [5, 6], recusadas: [7] });
	});
});

describe('gravação', () => {
	let gravacao;
	let b;
	let estado;
	beforeEach(() => {
		jest.resetModules();
		jest.doMock('../../services/vendas/pre_lista_postagem/consulta', () => ({
			CONDICAO_DISPONIVEL: () => '1 = 1',
			ler: jest.fn(async (id) => ({ id: Number(id), pode_alterar: estado.aberta, situacao: estado.aberta ? 'ABERTA' : 'FECHADA' })),
			etiquetasDaLista: jest.fn(async () => estado.daLista.map((id) => ({ id, codigo: `OJ${id}BR` }))),
		}));
		b = require('../../services/financeiro/baixa/banco');
		estado = { aberta: true, daLista: [1, 2], livres: [3, 4], sql: [] };
		jest.spyOn(b, 'consultar').mockImplementation(async (sql, p) => (/FOR UPDATE/.test(sql) ? (p.novas || p.ids).filter((i) => estado.livres.includes(i)).map((id) => ({ id, codigo: `OJ${id}BR` })) : []));
		jest.spyOn(b, 'executar').mockImplementation(async (sql, p) => { estado.sql.push({ sql, p }); return 1; });
		jest.spyOn(b, 'inserir').mockImplementation(async () => 77);
		jest.spyOn(b, 'emTransacao').mockImplementation((tr, fn) => fn('TR'));
		gravacao = require('../../services/vendas/pre_lista_postagem/gravacao');
	});

	test('nova: insere a pré-lista e as etiquetas disponíveis', async () => {
		estado.daLista = [];
		const r = await gravacao.salvar(null, [3, 4], {});
		expect(r.id).toBe(77);
		expect(estado.sql.filter((x) => /INSERT INTO principal\.item_pre_lista/.test(x.sql)).map((x) => x.p)).toEqual([{ id: 77, e: 3 }, { id: 77, e: 4 }]);
	});

	test('alterar: tira as desmarcadas e inclui as novas', async () => {
		const r = await gravacao.salvar(9, [2, 3], {});
		expect(r).toMatchObject({ sair: [1], entrar: [3] });
		expect(estado.sql.some((x) => /DELETE FROM principal\.item_pre_lista_postagem_objetos WHERE PRE_LISTA_POSTAGEM_OBJETOS_ID = :id AND CODIGO_RASTREAMENTO_ID IN/.test(x.sql) && x.p.sair.join() === '1')).toBe(true);
	});

	test('recusas: fechada, etiqueta de outra pré-lista e nenhuma marcada', async () => {
		await expect(gravacao.salvar(9, [99], {})).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/99/) });
		await expect(gravacao.salvar(9, [], {})).rejects.toMatchObject({ status: 422 });
		estado.aberta = false;
		await expect(gravacao.salvar(9, [1], {})).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/fechada/) });
		await expect(gravacao.excluir(9, {})).rejects.toMatchObject({ status: 409 });
	});

	test('excluir a aberta apaga os itens e a pré-lista', async () => {
		const r = await gravacao.excluir(9, {});
		expect(r.itens).toHaveLength(2);
		expect(estado.sql.map((x) => x.sql)).toEqual([expect.stringMatching(/DELETE FROM principal\.item_pre_lista/), expect.stringMatching(/DELETE FROM principal\.pre_lista_postagem_objetos WHERE ID/)]);
	});

	test('retirar da integração: só disponíveis', async () => {
		await expect(gravacao.retirarDaIntegracao([3, 9], {})).rejects.toMatchObject({ status: 409 });
		const r = await gravacao.retirarDaIntegracao([3, 4], {});
		expect(r.etiquetas.map((e) => e.codigo)).toEqual(['OJ3BR', 'OJ4BR']);
		expect(estado.sql.some((x) => /SET INTEGRACAO_CORREIOS = 'N'/.test(x.sql))).toBe(true);
		await expect(gravacao.retirarDaIntegracao([], {})).rejects.toMatchObject({ status: 422 });
	});
});
