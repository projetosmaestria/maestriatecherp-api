/*
 * Novidades (services/geral/novidade.js e controllers/parametro/novidade.js), sem banco: validação dos campos e dos
 * prints (1 a 3), cadastro só de supervisor/acesso restrito (403), 422 com a lista de problemas, novidade da Xkey só
 * para consulta (409), exclusão tudo ou nada, auditoria, modal (pendentes no ar no módulo, ainda não vistas) e a
 * cópia da pasta novidades/ para o banco.
 * Rodar: npx jest test/geral/novidade
 */
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(),
	transaction: jest.fn(async (fn) => fn('T')),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
}));
jest.mock('../../databases/fachada', () => ({ aoAbrirEmpresa: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ porEmpresa: (criar) => { const o = criar(); return () => o; }, banco: (s) => `nv_${s}`, prefixo: () => 'nv', config: () => '0' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));

const publico = require('../../databases/sq_publico');
const auditoria = require('../../utils/auditoria');
const novidade = require('../../services/geral/novidade');
const controller = require('../../controllers/parametro/novidade');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const PNG64 = `data:image/png;base64,${PNG.toString('base64')}`;

let regras = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const sqls = () => publico.query.mock.calls.map(([sql]) => sql);

const REGISTRO = (codigo, extra = {}) => ({
	codigo, titulo: `Novidade ${codigo}`, descricao: 'Texto', modulo: 3, origem: 'M', link_wiki: '', ativo: 'S',
	data_inicio: '2026-12-01', data_fim: '2026-12-31', situacao: 'V', qtd_imagens: 1, qtd_vistos: 0, ...extra,
});
let registros = {};

beforeEach(() => {
	regras = [];
	registros = {};
	jest.clearAllMocks();
	publico.query.mockImplementation(async (sql, opcoes = {}) => {
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return /^\s*INSERT/i.test(sql) ? [55, 1] : [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}, sql) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/FROM novidade n WHERE n\.ID = :codigo/, (r) => (registros[r.codigo] ? [registros[r.codigo]] : []));
	quando(/FROM novidade_imagem WHERE NOVIDADE_ID IN/, (r) => r.ids.flatMap((id) => (registros[id] && registros[id].imgs) || []));
});

const resposta = () => {
	const res = { statusCode: 200, corpo: null, cabecalhos: {} };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	res.set = jest.fn((k, v) => { res.cabecalhos[k] = v; return res; });
	res.type = jest.fn(() => res);
	res.send = jest.fn((c) => { res.corpo = c; return res; });
	return res;
};
const SUPERVISOR = { supervisor: 'S', userId: 7 };
const COMUM = { supervisor: 'N', userId: 8 };
const CORPO = { titulo: 'Conciliação nova', descricao: 'Concilie pelo extrato.', modulo: 3, data_inicio: '2026-12-02', data_fim: '2027-01-01', imagens: [{ nome: 'tela.png', conteudo: PNG64 }] };

describe('campos', () => {
	test('título, descrição e as duas datas obrigatórios; fim antes do início; link sem https; módulo inválido', () => {
		const { problemas } = novidade.lerDados({ titulo: '', descricao: '', data_inicio: '', data_fim: '' });
		expect(problemas).toEqual(expect.arrayContaining([
			'Informe o título da novidade.', 'Descreva a novidade (o que é e como usar).',
			'Informe a data de início (quando a novidade começa a aparecer).', 'Informe a data de fim (último dia em que a novidade aparece).',
		]));
		expect(novidade.lerDados({ ...CORPO, data_inicio: '2027-01-02' }).problemas).toEqual(['A data de fim deve ser igual ou posterior à data de início.']);
		expect(novidade.lerDados({ ...CORPO, link_wiki: 'javascript:alert(1)' }).problemas[0]).toMatch(/https/);
		expect(novidade.lerDados({ ...CORPO, modulo: -1 }).problemas).toEqual(['Módulo inválido.']);
		expect(novidade.lerDados({ ...CORPO, data_fim: '2026-02-30' }).problemas[0]).toMatch(/data de fim/);
	});

	test('datas no formato brasileiro e módulo vazio = todos os módulos', () => {
		const { dados, problemas } = novidade.lerDados({ ...CORPO, data_inicio: '02/12/2026', data_fim: '01/01/2027', modulo: '' });
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ data_inicio: '2026-12-02', data_fim: '2027-01-01', modulo: 0, ativo: 'S' });
	});
});

describe('prints', () => {
	test('de 1 a 3: nenhum, quatro, SVG, arquivo que não é imagem e print de outra novidade', () => {
		expect(novidade.lerImagens([]).problemas).toEqual(['Inclua pelo menos 1 print da novidade.']);
		expect(novidade.lerImagens([1, 2, 3, 4].map((i) => ({ nome: `${i}.png`, conteudo: PNG64 }))).problemas).toContain('Inclua no máximo 3 prints.');
		expect(novidade.lerImagens([{ nome: 'a.svg', conteudo: 'data:image/svg+xml;base64,PHN2Zz4=' }]).problemas[0]).toMatch(/SVG/);
		expect(novidade.lerImagens([{ nome: 'a.png', conteudo: Buffer.from('texto qualquer aqui').toString('base64') }]).problemas[0]).toMatch(/formato não aceito/);
		expect(novidade.lerImagens([{ id: 99 }], [1, 2]).problemas[0]).toMatch(/não pertence/);
	});

	test('mantém os gravados ({ id }) e lê os novos, na ordem da lista', () => {
		const { imagens, problemas } = novidade.lerImagens([{ nome: 'novo.png', conteudo: PNG64 }, { id: 2 }], [1, 2]);
		expect(problemas).toEqual([]);
		expect(imagens[0]).toMatchObject({ nome: 'novo.png', tipo: 'image/png', tamanho: PNG.length });
		expect(imagens[1]).toEqual({ id: 2 });
	});

	test('imagem acima de 2 MB é recusada', () => {
		const grande = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
		expect(novidade.lerImagens([{ nome: 'g.png', conteudo: grande.toString('base64') }]).problemas[0]).toMatch(/até 2 MB/);
	});
});

describe('cadastro: só supervisor e acesso restrito', () => {
	test.each([
		['index', { query: {} }], ['read', { params: { id: '1' } }], ['create', { body: CORPO }],
		['update', { params: { id: '1' }, body: CORPO }], ['delete', { params: { id: '1' } }],
	])('%s sem supervisor responde 403 e não consulta o banco', async (metodo, req) => {
		const res = resposta();
		await controller[metodo]({ ...COMUM, ...req }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Somente um supervisor/);
		expect(sqls().filter((s) => /novidade/.test(s))).toEqual([]);
	});

	test('acesso restrito pode cadastrar', async () => {
		registros[55] = REGISTRO(55);
		const res = resposta();
		await controller.create({ supervisor: 'N', restrito: true, userId: 0, body: CORPO }, res);
		expect(res.statusCode).toBe(201);
	});
});

describe('inclusão e alteração', () => {
	test('422 com todos os problemas juntos e sem gravar nem auditar', async () => {
		const res = resposta();
		await controller.create({ ...SUPERVISOR, body: { ...CORPO, titulo: '', imagens: [] } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe o título da novidade.', 'Inclua pelo menos 1 print da novidade.']);
		expect(sqls().some((s) => /INSERT INTO novidade /.test(s))).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('inclui com origem M, o usuário, os prints na ordem e o log de inclusão', async () => {
		registros[55] = REGISTRO(55, { titulo: 'Conciliação nova', imgs: [{ id: 1, novidade: 55, ordem: 1, nome: 'tela.png', tipo: 'image/png', tamanho: PNG.length }] });
		const res = resposta();
		await controller.create({ ...SUPERVISOR, body: CORPO }, res);
		expect(res.statusCode).toBe(201);
		const insert = publico.query.mock.calls.find(([s]) => /INSERT INTO novidade \(ORIGEM, TITULO/.test(s));
		expect(insert[0]).toMatch(/VALUES \('M'/);
		expect(insert[1].replacements).toMatchObject({ titulo: 'Conciliação nova', modulo: 3, inicio: '2026-12-02', fim: '2027-01-01', usuario: 7 });
		const img = publico.query.mock.calls.find(([s]) => /INSERT INTO novidade_imagem/.test(s));
		expect(img[1].replacements).toMatchObject({ id: 55, ordem: 1, nome: 'tela.png', tipo: 'image/png' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'novidade', acao: 'I', registroId: 55,
			depois: expect.objectContaining({ titulo: 'Conciliação nova', modulo: 'Financeiro', data_inicio: '01/12/2026', imagens: expect.stringMatching(/tela\.png/) }),
		}));
	});

	test('alteração remove os prints tirados da lista, renumera os mantidos e audita antes/depois', async () => {
		registros[9] = REGISTRO(9, { imgs: [{ id: 1, novidade: 9, ordem: 1, nome: 'a.png', tamanho: 10 }, { id: 2, novidade: 9, ordem: 2, nome: 'b.png', tamanho: 10 }] });
		const res = resposta();
		await controller.update({ ...SUPERVISOR, params: { id: '9' }, body: { ...CORPO, imagens: [{ id: 2 }] } }, res);
		expect(res.statusCode).toBe(200);
		const del = publico.query.mock.calls.find(([s]) => /DELETE FROM novidade_imagem WHERE NOVIDADE_ID = :codigo/.test(s));
		expect(del[0]).toMatch(/ID NOT IN \(:mantidas\)/);
		expect(del[1].replacements).toMatchObject({ codigo: 9, mantidas: [2] });
		expect(publico.query.mock.calls.find(([s]) => /UPDATE novidade_imagem SET ORDEM/.test(s))[1].replacements).toMatchObject({ ordem: 1, id: 2, novidade: 9 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', registroId: 9, antes: expect.any(Object), depois: expect.any(Object) }));
	});

	test('novidade da MaestriaTech não pode ser alterada (409)', async () => {
		registros[4] = REGISTRO(4, { origem: 'X' });
		const res = resposta();
		await controller.update({ ...SUPERVISOR, params: { id: '4' }, body: CORPO }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/é da Xkey/);
		expect(sqls().some((s) => /UPDATE novidade SET/.test(s))).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('código inexistente responde 404', async () => {
		const res = resposta();
		await controller.update({ ...SUPERVISOR, params: { id: '77' }, body: CORPO }, res);
		expect(res.statusCode).toBe(404);
	});
});

describe('exclusão', () => {
	test('tudo ou nada: com uma novidade da MaestriaTech nada é excluído (409)', async () => {
		registros[1] = REGISTRO(1);
		registros[2] = REGISTRO(2, { origem: 'X' });
		const res = resposta();
		await controller.delete({ ...SUPERVISOR, params: { id: '1,2' } }, res);
		expect(res.statusCode).toBe(409);
		expect(sqls().some((s) => /^DELETE/.test(s))).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('exclui vistos, prints e a novidade e grava um log E para cada uma', async () => {
		registros[1] = REGISTRO(1);
		registros[3] = REGISTRO(3);
		const res = resposta();
		await controller.delete({ ...SUPERVISOR, params: { id: '1,3' } }, res);
		expect(res.statusCode).toBe(200);
		expect(sqls().filter((s) => /^DELETE/.test(s))).toEqual([
			'DELETE FROM novidade_visualizacao WHERE NOVIDADE_ID IN (:ids)',
			'DELETE FROM novidade_imagem WHERE NOVIDADE_ID IN (:ids)',
			"DELETE FROM novidade WHERE ORIGEM = 'M' AND ID IN (:ids)",
		]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar.mock.calls.map(([, l]) => [l.acao, l.registroId])).toEqual([['E', 1], ['E', 3]]);
	});
});

describe('modal', () => {
	test('pendentes: no ar hoje, do módulo ou de todos, ainda não vistas pelo usuário, com os prints', async () => {
		quando(/NOT EXISTS \(SELECT 1 FROM novidade_visualizacao/, [{ codigo: 5, titulo: 'Nova', descricao: 'x', modulo: 0, data_inicio: '2026-12-01', data_fim: '2026-12-31' }]);
		registros[5] = { imgs: [{ id: 8, novidade: 5, ordem: 1, nome: '1.png', tamanho: 10 }] };
		const res = resposta();
		await controller.pendentes({ ...COMUM, query: { modulo: '3' } }, res);
		const [sql, opcoes] = publico.query.mock.calls.find(([s]) => /NOT EXISTS \(SELECT 1 FROM novidade_visualizacao/.test(s));
		expect(sql).toMatch(/n\.DATA_INICIO <= :hoje AND n\.DATA_FIM >= :hoje AND n\.MODULO IN \(0, :modulo\)/);
		expect(sql).toMatch(/n\.ATIVO = 'S'/);
		expect(opcoes.replacements).toEqual({ hoje: novidade.hoje(), modulo: 3, usuario: 8 });
		expect(res.corpo.data).toEqual([expect.objectContaining({ codigo: 5, modulo_nome: 'Todos os módulos', imagens: [expect.objectContaining({ id: 8 })] })]);
	});

	test('erro ao consultar não atrapalha a tela: lista vazia', async () => {
		quando(/NOT EXISTS \(SELECT 1 FROM novidade_visualizacao/, new Error('Table doesn\'t exist'));
		const espiao = jest.spyOn(console, 'error').mockImplementation(() => {});
		const res = resposta();
		await controller.pendentes({ ...COMUM, query: { modulo: '1' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual({ data: [] });
		espiao.mockRestore();
	});

	test('vistas: grava para o próprio usuário só os códigos válidos', async () => {
		const res = resposta();
		await controller.vistas({ ...COMUM, body: { codigos: [5, '6', 'x', -1, 5] } }, res);
		const [sql, opcoes] = publico.query.mock.calls.find(([s]) => /INSERT IGNORE INTO novidade_visualizacao/.test(s));
		expect(sql).toMatch(/FROM novidade n WHERE n\.ID IN \(:ids\)/);
		expect(opcoes.replacements).toMatchObject({ usuario: 8, ids: [5, 6] });
	});

	test('print: binário com o tipo pelos bytes; 404 quando não existe', async () => {
		quando(/FROM novidade_imagem WHERE ID = :imagem AND NOVIDADE_ID = :novidade/, (r) => (r.imagem === 8 ? [{ nome: '1.png', tipo: '', conteudo: PNG }] : []));
		const res = resposta();
		await controller.imagem({ ...COMUM, params: { id: '5', imagem: '8' } }, res);
		expect(res.type).toHaveBeenCalledWith('image/png');
		expect(res.corpo).toEqual(PNG);
		const res404 = resposta();
		await controller.imagem({ ...COMUM, params: { id: '5', imagem: '9' } }, res404);
		expect(res404.statusCode).toBe(404);
	});
});

describe('novidades da MaestriaTech (pasta novidades/)', () => {
	const ITEM = (chave, versao) => ({
		chave, versao,
		dados: { titulo: 'T', descricao: 'D', link_wiki: '', modulo: 11, data_inicio: '2026-12-02', data_fim: '2027-01-01' },
		imagens: [{ nome: '1.png', tipo: 'image/png', tamanho: PNG.length, conteudo: PNG }],
	});

	test('inclui a nova, não mexe na que não mudou, regrava a que mudou e inativa a que saiu da pasta', async () => {
		quando(/FROM novidade WHERE ORIGEM = 'X'/, [
			{ id: 1, chave: '2026-12-01-igual', versao: 'v1', ativo: 'S' },
			{ id: 2, chave: '2026-12-01-mudou', versao: 'v1', ativo: 'S' },
			{ id: 3, chave: '2026-11-01-saiu', versao: 'v1', ativo: 'S' },
		]);
		await novidade.sincronizarCatalogo([ITEM('2026-12-01-igual', 'v1'), ITEM('2026-12-01-mudou', 'v2'), ITEM('2026-12-02-nova', 'v1')]);
		const chamadas = publico.query.mock.calls;
		const update = chamadas.filter(([s]) => /UPDATE novidade SET TITULO/.test(s));
		expect(update.map(([, o]) => o.replacements.id)).toEqual([2]);
		const insert = chamadas.find(([s]) => /INSERT INTO novidade \(ORIGEM, CHAVE/.test(s));
		expect(insert[0]).toMatch(/VALUES \('X'/);
		expect(insert[1].replacements).toMatchObject({ chave: '2026-12-02-nova', versao: 'v1', modulo: 11 });
		expect(chamadas.filter(([s]) => /INSERT INTO novidade_imagem/.test(s))).toHaveLength(2);
		const inativa = chamadas.find(([s]) => /SET ATIVO = 'N' WHERE ORIGEM = 'X'/.test(s));
		expect(inativa[1].replacements).toEqual({ ids: [3] });
	});

	test('gravação simultânea da mesma novidade (chave repetida) é ignorada', async () => {
		quando(/FROM novidade WHERE ORIGEM = 'X'/, []);
		quando(/INSERT INTO novidade \(ORIGEM, CHAVE/, Object.assign(new Error('Duplicate'), { original: { code: 'ER_DUP_ENTRY' } }));
		await expect(novidade.sincronizarCatalogo([ITEM('2026-12-02-nova', 'v1')])).resolves.toBeUndefined();
	});
});
