/*
 * Endereçamento (Compras > Estoque > Endereços, Áreas e Setores de endereçamento; controllers/enderecamento):
 * permissões 1039/1040/1041 (403), validação com a lista completa (422), empresa derivada (área ← setor de estoque,
 * setor ← área, endereço ← setor), combinação incoerente (422), unicidade sem diferenciar maiúsculas, empresa não
 * liberada (404), exclusão tudo ou nada (409), produtos do endereço em transação com mínimo/máximo decimais, "área
 * exige mínimo e máximo" e endereço principal, reposição (um pendente por produto e endereço, quem pediu/finalizou),
 * auditoria, listagem (filtro Ativo S/N e A/I, total, filtro avançado, colunas) e os catálogos COLUNAS/CAMPOS.
 * Sem banco: services/enderecamento/banco.js é trocado por um banco falso que responde por padrão de SQL.
 * Rodar: npx jest test/estoque/enderecamento.test.js
 */

jest.mock('../../services/enderecamento/banco', () => {
	const estado = { regras: [], gravacoes: [] };
	const responder = (sql, repl) => {
		const r = estado.regras.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
	};
	return {
		estado,
		PRI: () => '`t_principal`',
		PUB: () => '`t_publico`',
		consultar: jest.fn(async (sql, repl, t) => responder(sql, repl || {}, t)),
		executar: jest.fn(async (sql, repl, t) => { estado.gravacoes.push({ sql, repl: repl || {}, t }); return [undefined, 1]; }),
		inserir: jest.fn(async (sql, repl, t) => { estado.gravacoes.push({ sql, repl: repl || {}, t }); return 100; }),
		transacao: jest.fn(async (fn) => fn({ transacao: true })),
		escapar: (v) => (typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`),
	};
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
// Usuário com a empresa 1 liberada (registro da empresa 2 responde 404)
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
	where: jest.fn(async () => ({})),
}));

const banco = require('../../services/enderecamento/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { compilar } = require('../../utils/filtro_avancado');
const area = require('../../controllers/enderecamento/enderecamento_area');
const setor = require('../../controllers/enderecamento/enderecamento_setor');
const endereco = require('../../controllers/enderecamento/enderecamento');
const vinculo = require('../../controllers/enderecamento/vinculo_prod_enderecamento');
const reposicao = require('../../controllers/enderecamento/vinculo_prod_ender_requisicao');
const filtrosArea = require('../../controllers/enderecamento/enderecamento_area_filtros');
const filtrosSetor = require('../../controllers/enderecamento/enderecamento_setor_filtros');
const filtrosEndereco = require('../../controllers/enderecamento/enderecamento_filtros');
const { mensagem } = require('../../middlewares/permissao_enderecamento');

// ---- apoio ----
const quando = (padrao, resposta) => banco.estado.regras.unshift([padrao, resposta]);
const gravados = (padrao) => banco.estado.gravacoes.filter((g) => padrao.test(g.sql));
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (codigo) => helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
const nadaGravado = () => {
	expect(banco.inserir).not.toHaveBeenCalled();
	expect(banco.executar).not.toHaveBeenCalled();
	expect(auditoria.registrar).not.toHaveBeenCalled();
};

// Linhas como o banco devolve (dados fictícios)
const linhaArea = (x = {}) => ({ codigo: 10, descricao: 'Porta-paletes', exige_qtd_min_max: 'N', filial_id: 1, setor_id: 2, ativo: 'S', setor_nome: 'Depósito', empresa_nome: 'Exemplo', qtd_setores: 0, qtd_enderecos: 0, ...x });
const linhaSetor = (x = {}) => ({ codigo: 20, descricao: 'Rua A', area_id: 10, filial_id: 1, ativo: 'S', area_descricao: 'Porta-paletes', area_ativo: 'S', exige_qtd_min_max: 'N', area_filial_id: 1, setor_estoque_id: 2, setor_estoque_nome: 'Depósito', empresa_nome: 'Exemplo', qtd_enderecos: 0, ...x });
const linhaEndereco = (x = {}) => ({
	codigo: 30, nome: 'A1-1', seta: null, ativo: 1, data_cadastro: null, filial_id: 1, area_id: 10, setor_id: 20, area_descricao: 'Porta-paletes', area_ativo: 'S',
	exige_qtd_min_max: 'N', area_filial_id: 1, setor_estoque_id: 2, setor_estoque_nome: 'Depósito', setor_descricao: 'Rua A', setor_ativo: 'S', setor_area_id: 10,
	setor_filial_id: 1, empresa_nome: 'Exemplo', qtd_produtos: 0, reposicoes_pendentes: 0, ...x,
});

beforeEach(() => {
	jest.clearAllMocks();
	banco.estado.regras = [];
	banco.estado.gravacoes = [];
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.liberada.mockImplementation(async (req, filial) => Number(filial) === 1);
});

// =====================================================================================================
describe('permissões (403 com o caminho; nada é gravado)', () => {
	test.each([
		['área: incluir', area.create, '1040.02', { body: { descricao: 'X', setor_id: 2 } }],
		['área: alterar', area.update, '1040.03', { params: { id: '10' }, body: { descricao: 'X' } }],
		['área: excluir', area.delete, '1040.04', { params: { id: '10' } }],
		['setor: incluir', setor.create, '1041.02', { body: { descricao: 'X', area_id: 10 } }],
		['setor: alterar', setor.update, '1041.03', { params: { id: '20' }, body: {} }],
		['setor: excluir', setor.delete, '1041.04', { params: { id: '20' } }],
		['endereço: incluir', endereco.create, '1039.02', { body: { nome: 'A1', id_setor: 20 } }],
		['endereço: alterar', endereco.update, '1039.03', { params: { id: '30' }, body: {} }],
		['endereço: excluir', endereco.delete, '1039.04', { params: { id: '30' } }],
		['produtos do endereço', vinculo.sync, '1039.06', { body: { enderecamento_id: 30, produtos: [] } }],
		['endereço principal', vinculo.principal, '1039.06', { body: { enderecamento_id: 30, produto_id: 1 } }],
		['retirar os produtos', vinculo.deleteByEnderecamento, '1039.06', { params: { id: '30' } }],
		['pedir reposição', reposicao.create, '1039.07', { body: { enderecamento_id: 30, produto_id: 1 } }],
		['finalizar reposição', reposicao.finish, '1039.07', { params: { id: '1' } }],
	])('%s sem a permissão', async (_nome, fn, codigo, req) => {
		negar(codigo);
		const r = await pedir(fn, req);
		expect(r.statusCode).toBe(403);
		expect(r.corpo.message).toContain(`(${codigo})`);
		expect(r.corpo.message).toContain('Aba Venda e Faturamento &gt; Estoque');
		expect(r.corpo.erro).toContain(codigo); // o aplicativo mostra body['erro']
		expect(banco.consultar).not.toHaveBeenCalled();
		nadaGravado();
	});

	test('mensagem cita o item da árvore de permissões', () => {
		expect(mensagem('1040.02')).toContain('1040 - Áreas de endereçamento &gt; Marcar Novo (1040.02)');
		expect(mensagem('1039.07')).toContain('1039 - Endereços &gt; Marcar Reposição (1039.07)');
	});

	test('a consulta (GET) não é barrada: aplicativo e buscas de outras telas', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		for (const fn of [area.index, setor.index, endereco.index, reposicao.index]) expect((await pedir(fn)).statusCode).toBe(200);
	});
});

// =====================================================================================================
describe('áreas de endereçamento', () => {
	const setorEstoque = (x = {}) => quando(/FROM `t_principal`\.setores WHERE CODIGO = :setorId/, [{ codigo: 2, filial: 1, ativo: 'S', nome: 'Depósito', ...x }]);

	test('422 com a lista completa: sem descrição e sem setor de estoque', async () => {
		const r = await pedir(area.create, { body: { descricao: '  ' } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['Informe a descrição da área', 'Informe o setor de estoque da área']);
		nadaGravado();
	});

	test('setor de estoque que não existe: 422', async () => {
		const r = await pedir(area.create, { body: { descricao: 'Porta-paletes', setor_id: 999 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toContain('O setor de estoque 999 não existe');
		nadaGravado();
	});

	test('empresa derivada do setor de estoque: grava a empresa do setor, sem precisar mandar', async () => {
		setorEstoque();
		quando(/WHERE a\.codigo = :codigo/, [linhaArea({ codigo: 100 })]);
		const r = await pedir(area.create, { body: { descricao: 'Porta-paletes', setor_id: 2, exige_qtd_min_max: 'S' } });
		expect(r.statusCode).toBe(200);
		const [ins] = gravados(/INSERT INTO `t_principal`\.enderecamento_area/);
		expect(ins.repl).toMatchObject({ descricao: 'Porta-paletes', setor_id: 2, filial_id: 1, exige_qtd_min_max: 'S', ativo: 'S' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'enderecamento_area', acao: 'I', registroId: 100 }));
	});

	test('empresa informada diferente da do setor de estoque: 422 (combinação incoerente)', async () => {
		setorEstoque();
		const r = await pedir(area.create, { body: { descricao: 'Porta-paletes', setor_id: 2, filial_id: 4 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/empresa informada \(4\) não é a do setor de estoque/);
		nadaGravado();
	});

	test('setor de estoque de empresa não liberada ou inativo: 422', async () => {
		setorEstoque({ filial: 2, ativo: 'N' });
		const r = await pedir(area.create, { body: { descricao: 'Porta-paletes', setor_id: 2 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros.join(' ')).toMatch(/está inativo/);
		expect(r.corpo.erros.join(' ')).toMatch(/não está liberada para você/);
	});

	test('descrição repetida no setor de estoque, sem diferenciar maiúsculas: 422', async () => {
		setorEstoque();
		quando(/FROM `t_principal`\.enderecamento_area WHERE setor_id = :setorId AND UPPER\(TRIM\(descricao\)\) = UPPER\(:descricao\)/, [{ codigo: 11 }]);
		const r = await pedir(area.create, { body: { descricao: 'PORTA-PALETES', setor_id: 2 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Já existe uma área "PORTA-PALETES" neste setor de estoque \(código 11\)/);
		nadaGravado();
	});

	test('área de empresa não liberada: 404 ao ler, alterar e excluir', async () => {
		quando(/WHERE a\.codigo = :codigo/, [linhaArea({ filial_id: 2 })]);
		expect((await pedir(area.show, { params: { id: '10' } })).statusCode).toBe(404);
		expect((await pedir(area.update, { params: { id: '10' }, body: { descricao: 'X' } })).statusCode).toBe(404);
		expect((await pedir(area.delete, { params: { id: '10' } })).statusCode).toBe(404);
		nadaGravado();
	});

	test('trocar o setor de estoque de área com endereços: 422', async () => {
		quando(/WHERE a\.codigo = :codigo/, [linhaArea({ qtd_enderecos: 3 })]);
		quando(/FROM `t_principal`\.setores WHERE CODIGO = :setorId/, [{ codigo: 5, filial: 1, ativo: 'S', nome: 'Loja' }]);
		const r = await pedir(area.update, { params: { id: '10' }, body: { setor_id: 5 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/já tem 3 endereço\(s\): o setor de estoque não pode ser trocado/);
		nadaGravado();
	});

	test('alterar lê o antes, grava em transação e registra A; inativar avisa que os filhos continuam ativos', async () => {
		let lido = 0;
		quando(/WHERE a\.codigo = :codigo/, () => [lido++ === 0 ? linhaArea() : linhaArea({ ativo: 'N' })]);
		setorEstoque();
		quando(/ativo = 'S'\) setores/, [{ setores: 2, enderecos: 5 }]);
		const r = await pedir(area.update, { params: { id: '10' }, body: { ativo: 'N' } });
		expect(r.statusCode).toBe(200);
		expect(banco.transacao).toHaveBeenCalled();
		expect(gravados(/UPDATE `t_principal`\.enderecamento_area/)[0].t).toEqual({ transacao: true });
		expect(gravados(/UPDATE `t_principal`\.enderecamento_setor/)).toHaveLength(0); // empresa não mudou
		expect(gravados(/UPDATE `t_principal`\.enderecamento SET/)).toHaveLength(0); // não inativa os endereços
		expect(r.corpo.avisos[0]).toMatch(/2 setor\(es\) e 5 endereço\(s\) desta área continuam ativos/);
		const [, log] = auditoria.registrar.mock.calls[0];
		expect(log).toMatchObject({ tabela: 'enderecamento_area', acao: 'A', registroId: 10 });
		expect(log.antes.ativo).toBe('Ativa');
		expect(log.depois.ativo).toBe('Inativa');
	});

	test('excluir em lote é tudo ou nada: uma área com setores impede todas (409 dizendo o que usa)', async () => {
		quando(/WHERE a\.codigo = :codigo/, (repl) => [repl.codigo === 11 ? linhaArea({ codigo: 11, descricao: 'Piso', qtd_setores: 2, qtd_enderecos: 7 }) : linhaArea()]);
		const r = await pedir(area.delete, { params: { id: '10,11' } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/Nenhuma área foi excluída/);
		expect(r.corpo.bloqueados).toEqual(['Piso (11): 2 setor(es) de endereçamento, 7 endereço(s)']);
		nadaGravado();
	});

	test('excluir sem uso: apaga e registra E depois', async () => {
		quando(/WHERE a\.codigo = :codigo/, [linhaArea()]);
		const r = await pedir(area.delete, { params: { id: '10' } });
		expect(r.statusCode).toBe(200);
		expect(gravados(/DELETE FROM `t_principal`\.enderecamento_area WHERE codigo IN/)[0].repl.codigos).toEqual([10]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'enderecamento_area', acao: 'E', registroId: 10 }));
	});
});

// =====================================================================================================
describe('setores de endereçamento', () => {
	const areaDoSetor = (x = {}) => quando(/FROM `t_principal`\.enderecamento_area WHERE codigo = :areaId/, (repl) => (repl.areaId === 10 ? [{ codigo: 10, descricao: 'Porta-paletes', filial_id: 1, ativo: 'S', ...x }] : []));

	test('empresa derivada da área e 422 quando a empresa informada é outra', async () => {
		areaDoSetor();
		quando(/WHERE st\.codigo = :codigo/, [linhaSetor({ codigo: 100 })]);
		const ok = await pedir(setor.create, { body: { descricao: 'Rua A', area_id: 10 } });
		expect(ok.statusCode).toBe(200);
		expect(gravados(/INSERT INTO `t_principal`\.enderecamento_setor/)[0].repl).toMatchObject({ area_id: 10, filial_id: 1, ativo: 'S' });
		jest.clearAllMocks(); banco.estado.gravacoes = [];
		const r = await pedir(setor.create, { body: { descricao: 'Rua A', area_id: 10, filial_id: 3 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/empresa informada \(3\) não é a da área/);
		nadaGravado();
	});

	test('setor nasce ativo quando não informado; área inativa ou inexistente: 422', async () => {
		areaDoSetor({ ativo: 'N' });
		const r = await pedir(setor.create, { body: { descricao: 'Rua A', area_id: 10 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toContain('A área Porta-paletes está inativa');
		const r2 = await pedir(setor.create, { body: { descricao: 'Rua A', area_id: 77 } });
		expect(r2.corpo.erros).toContain('A área 77 não existe');
	});

	test('descrição repetida na área (sem diferenciar maiúsculas): 422', async () => {
		areaDoSetor();
		quando(/FROM `t_principal`\.enderecamento_setor WHERE area_id = :areaId AND UPPER\(TRIM\(descricao\)\) = UPPER\(:descricao\)/, [{ codigo: 21 }]);
		const r = await pedir(setor.create, { body: { descricao: 'rua a', area_id: 10 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Já existe um setor "rua a" nesta área/);
	});

	test('setor com endereços não é excluído (409) e o de empresa não liberada responde 404', async () => {
		quando(/WHERE st\.codigo = :codigo/, [linhaSetor({ qtd_enderecos: 4 })]);
		const r = await pedir(setor.delete, { params: { id: '20' } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.message).toMatch(/Rua A \(20\): 4 endereço\(s\)/);
		quando(/WHERE st\.codigo = :codigo/, [linhaSetor({ filial_id: 2 })]);
		expect((await pedir(setor.show, { params: { id: '20' } })).statusCode).toBe(404);
		nadaGravado();
	});
});

// =====================================================================================================
describe('endereços', () => {
	const setorEnd = (x = {}) => quando(/FROM `t_principal`\.enderecamento_setor st LEFT JOIN `t_principal`\.enderecamento_area a ON a\.codigo = st\.area_id WHERE st\.codigo = :setorId/,
		[{ codigo: 20, descricao: 'Rua A', ativo: 'S', area_id: 10, area_descricao: 'Porta-paletes', area_ativo: 'S', filial_id: 1, ...x }]);

	test('área e empresa vêm do setor; o aplicativo pode mandar os três (coerentes)', async () => {
		setorEnd();
		quando(/WHERE e\.codigo = :codigo/, [linhaEndereco({ codigo: 100 })]);
		const r = await pedir(endereco.create, { body: { nome: 'A1-1', id_setor: 20, id_area: 10, id_filial: 1, ativo: true, seta: 'cd' } });
		expect(r.statusCode).toBe(200);
		expect(gravados(/INSERT INTO `t_principal`\.enderecamento /)[0].repl).toMatchObject({ nome: 'A1-1', id_setor: 20, id_area: 10, id_filial: 1, seta: 'CD', ativo: 1 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'enderecamento', acao: 'I', registroId: 100 }));
		// Formato de sempre: empresa, área e setor como objetos (o aplicativo lê assim)
		expect(r.corpo.data.id_area).toMatchObject({ codigo: 10, descricao: 'Porta-paletes', setor: { codigo: 2, nome: 'Depósito' } });
		expect(r.corpo.data.id_filial).toMatchObject({ codigo: 1 });
		expect(r.corpo.data.ativo).toBe(true);
	});

	test('área ou empresa que não são as do setor: 422 com os dois problemas; seta inválida também', async () => {
		setorEnd();
		const r = await pedir(endereco.create, { body: { nome: 'A1-1', id_setor: { codigo: 20 }, id_area: 11, id_filial: 2, seta: 'X' } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toHaveLength(3);
		expect(r.corpo.erros.join(' | ')).toMatch(/Seta inválida.*área informada \(11\).*empresa informada \(2\)/);
		nadaGravado();
	});

	test('sem setor e sem nome: 422 com a lista completa', async () => {
		const r = await pedir(endereco.create, { body: {} });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['Informe o nome do endereço', 'Informe o setor de endereçamento']);
	});

	test('nome repetido na mesma empresa, sem diferenciar maiúsculas: 422', async () => {
		setorEnd();
		quando(/FROM `t_principal`\.enderecamento WHERE id_filial = :filial AND UPPER\(TRIM\(nome\)\) = UPPER\(:nome\)/, (repl) => (repl.filial === 1 ? [{ codigo: 31 }] : []));
		const r = await pedir(endereco.create, { body: { nome: 'a1-1 ', id_setor: 20 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Já existe o endereço "a1-1" nesta empresa \(código 31\)/);
		nadaGravado();
	});

	test('endereço de empresa não liberada: 404 ao ler, alterar e excluir', async () => {
		quando(/WHERE e\.codigo = :codigo/, [linhaEndereco({ filial_id: 2 })]);
		for (const [fn, req] of [[endereco.show, {}], [endereco.update, { body: { nome: 'X' } }], [endereco.delete, {}]]) {
			expect((await pedir(fn, { params: { id: '30' }, ...req })).statusCode).toBe(404);
		}
		nadaGravado();
	});

	test('mudar com produtos para área de outro setor de estoque ou de outra empresa: 422', async () => {
		quando(/WHERE e\.codigo = :codigo/, [linhaEndereco({ qtd_produtos: 2 })]);
		for (const x of [{ setor_estoque_id: 3 }, { setor_estoque_id: 2, filial_id: 4 }, { setor_estoque_id: null }]) {
			setorEnd({ codigo: 40, area_id: 11, area_descricao: 'Piso', ...x });
			const r = await pedir(endereco.update, { params: { id: '30' }, body: { id_setor: 40 } });
			expect(r.statusCode).toBe(422);
			expect(r.corpo.message).toMatch(/2 produto\(s\) vinculado\(s\): só pode mudar para uma área do mesmo setor de estoque e da mesma empresa/);
		}
		nadaGravado();
	});

	test('mudar com produtos para outra área do mesmo setor de estoque e empresa (Pega → Excedente): grava', async () => {
		quando(/WHERE e\.codigo = :codigo/, [linhaEndereco({ qtd_produtos: 2 })]);
		setorEnd({ codigo: 40, area_id: 11, area_descricao: 'Excedente', setor_estoque_id: 2, exige: 'N' });
		const r = await pedir(endereco.update, { params: { id: '30' }, body: { id_setor: 40 } });
		expect(r.statusCode).toBe(200);
		expect(gravados(/UPDATE `t_principal`\.enderecamento SET/)[0].repl).toMatchObject({ id_setor: 40, id_area: 11, id_filial: 1 });
	});

	test('área nova que exige mínimo e máximo: 422 com os produtos sem os dois', async () => {
		quando(/WHERE e\.codigo = :codigo/, [linhaEndereco({ qtd_produtos: 2 })]);
		setorEnd({ codigo: 40, area_id: 11, area_descricao: 'Pega', setor_estoque_id: 2, exige: 'S' });
		quando(/NOT \(v\.qtd_minima > 0 AND v\.qtd_maxima > 0\)/, (repl) => (repl.codigo === 30 ? [{ produto_id: 882, descricao: 'BOTÃO VIDRO' }] : []));
		const r = await pedir(endereco.update, { params: { id: '30' }, body: { id_setor: 40 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['Produto 882 - BOTÃO VIDRO: a área Pega exige quantidade mínima e máxima (preencha nos produtos do endereço antes de mudar de área)']);
		nadaGravado();
	});

	test('excluir em lote: produto ou reposição em um impede todos (409)', async () => {
		quando(/WHERE e\.codigo = :codigo/, (repl) => [repl.codigo === 31 ? linhaEndereco({ codigo: 31, nome: 'A1-2', qtd_produtos: 1 }) : linhaEndereco()]);
		quando(/FROM `t_principal`\.vinculo_prod_ender_requisicao WHERE enderecamento_id IN/, [{ e: 30, qtd: 2 }]);
		const r = await pedir(endereco.delete, { params: { id: '30,31' } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.bloqueados).toEqual(['A1-1 (30): 2 pedido(s) de reposição', 'A1-2 (31): 1 produto(s) vinculado(s)']);
		nadaGravado();
	});

	describe('listagem', () => {
		beforeEach(() => quando(/SELECT COUNT\(\*\) total/, [{ total: 42 }]));
		const sqlDaPagina = () => banco.consultar.mock.calls.map(([s]) => s).find((s) => /^SELECT e\.codigo/.test(s));

		test('total é o da consulta inteira (não o tamanho da página), com a condição de filiais', async () => {
			quando(/^SELECT e\.codigo/, [linhaEndereco()]);
			const r = await pedir(endereco.index, { query: { limit: '10', offset: '20' } });
			expect(r.corpo.total).toBe(42);
			expect(r.corpo.data).toHaveLength(1);
			expect(sqlDaPagina()).toMatch(/AND e\.id_filial IN \(1\)/);
			expect(sqlDaPagina()).toMatch(/LIMIT 10 OFFSET 20$/);
		});

		test.each([['S', 'e.ativo = 1'], ['A', 'e.ativo = 1'], ['true', 'e.ativo = 1'], ['N', 'e.ativo = 0'], ['I', 'e.ativo = 0'], ['0', 'e.ativo = 0']])(
			'filtro Ativo %s vira %s', async (valor, sql) => {
				await pedir(endereco.index, { query: { ativo: valor } });
				expect(sqlDaPagina()).toContain(sql);
			});

		test('situacao=A (telas antigas) também filtra; vazio lista todos', async () => {
			await pedir(endereco.index, { query: { situacao: 'A' } });
			expect(sqlDaPagina()).toContain('e.ativo = 1');
			jest.clearAllMocks();
			await pedir(endereco.index, { query: { ativo: '' } });
			expect(sqlDaPagina()).not.toMatch(/e\.ativo = [01]/);
		});

		test('QR Code: código exato e só endereço ativo', async () => {
			await pedir(endereco.index, { query: { codigo_qr: '30' } });
			expect(sqlDaPagina()).toMatch(/\(e\.codigo = :qrCodigo OR TRIM\(e\.nome\) = :qr\) AND e\.ativo = 1/);
		});

		test('somente_total, filtro avançado inválido (422) e colunas escolhidas (col_<chave>)', async () => {
			const t = await pedir(endereco.index, { query: { somente_total: '1' } });
			expect(t.corpo).toEqual({ total: 42 });
			const ruim = await pedir(endereco.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: '1' }] }) } });
			expect(ruim.statusCode).toBe(422);
			expect(ruim.corpo.erros[0]).toMatch(/Campo de filtro desconhecido/);
			jest.clearAllMocks();
			await pedir(endereco.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'reposicao_pendente', operador: 'sim' }] }), colunas: 'nome,data_cadastro,xpto' } });
			expect(sqlDaPagina()).toMatch(/r\.situacao = 'P'\) > 0, 'S', 'N'\) = 'S'\)/);
			expect(sqlDaPagina()).toMatch(/`col_data_cadastro`/);
			expect(sqlDaPagina()).not.toMatch(/xpto/);
		});

		test('setor_id (nome antigo) continua sendo o setor de estoque; id_setor é o de endereçamento', async () => {
			await pedir(endereco.index, { query: { setor_id: '2', id_setor: '20' } });
			expect(sqlDaPagina()).toMatch(/e\.id_setor = :setor/);
			expect(sqlDaPagina()).toMatch(/a\.setor_id = :setorEstoque/);
		});
	});
});

// =====================================================================================================
describe('produtos do endereço (vínculo)', () => {
	const enderecoVinc = (x = {}) => quando(/WHERE e\.codigo = :codigo$/, [{ codigo: 30, nome: 'A1-1', ativo: 1, id_filial: 1, id_area: 10, setor_estoque_id: 2, exige: 'N', ...x }]);
	const atuais = (lista) => quando(/WHERE v\.enderecamento_id = :codigo ORDER BY/, lista.map((v) => ({ codigo: 500 + v.produto_id, enderecamento_id: 30, qtd_minima: 0, qtd_maxima: 0, principal: 'N', produto_descricao: `Produto ${v.produto_id}`, endereco_nome: 'A1-1', endereco_ativo: 1, id_filial: 1, ...v })));
	const produtos = (lista) => quando(/FROM `t_publico`\.cad_prod WHERE CODIGO IN/, lista.map((c) => ({ codigo: c, descricao: `Produto ${c}`, ativo: c === 9 ? 'N' : 'S' })));

	test('422 com a lista completa: exige mín./máx., mínimo maior que o máximo, repetido, inexistente e inativo', async () => {
		enderecoVinc({ exige: 'S' });
		atuais([]);
		produtos([1, 2, 9]);
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [
			{ produto_id: 1, qtd_minima: 0, qtd_maxima: 0 }, { produto_id: 2, qtd_minima: '5,5', qtd_maxima: '2' }, { produto_id: 2 },
			{ produto_id: 7, qtd_minima: 1, qtd_maxima: 2 }, { produto_id: 9, qtd_minima: 1, qtd_maxima: 2 },
		] } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual([
			'Produto 1: a área deste endereço exige quantidade mínima e máxima',
			'Produto 2: a quantidade mínima (5,5) é maior que a máxima (2)',
			'Produto 2: aparece mais de uma vez',
			'Produto 7: não existe',
			'Produto 9 (Produto 9): está inativo',
		]);
		nadaGravado();
	});

	test('grava em transação, só o que mudou, com mínimo e máximo decimais; sem endereço ativo no setor, o LOCAL_PRODUTO fica', async () => {
		enderecoVinc({ exige: 'S' });
		atuais([{ produto_id: 1, qtd_minima: 2, qtd_maxima: 10 }, { produto_id: 3 }, { produto_id: 4, qtd_minima: 1, qtd_maxima: 1 }]);
		produtos([1, 2, 4]);
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [
			{ produto_id: 1, qtd_minima: 2, qtd_maxima: 10 }, // igual: nada a gravar
			{ produto_id: 2, qtd_minima: '2,5', qtd_maxima: 12.75 }, // novo
			{ produto_id: 4 }, // sem mín./máx. enviados: mantém o gravado (a regra da área só vale para o que muda)
		] } });
		expect(r.statusCode).toBe(200);
		expect(banco.transacao).toHaveBeenCalledTimes(1);
		const escritas = banco.estado.gravacoes;
		expect(escritas.every((g) => g.t && g.t.transacao)).toBe(true);
		expect(gravados(/DELETE FROM `t_principal`\.vinculo_prod_enderecamento WHERE enderecamento_id = :e AND produto_id IN/)[0].repl.p).toEqual([3]);
		expect(gravados(/INSERT INTO `t_principal`\.vinculo_prod_enderecamento/).map((g) => g.repl)).toEqual([expect.objectContaining({ produto: 2, min: 2.5, max: 12.75, principal: 'N' })]);
		expect(gravados(/UPDATE `t_principal`\.vinculo_prod_enderecamento SET qtd_minima/)).toHaveLength(0);
		// o banco falso não devolve endereço ativo no setor: o texto digitado no desktop fica (test/estoque/enderecamento_local_produto.test.js)
		expect(escritas.some((g) => /prod_setor|LOCAL_PRODUTO/i.test(g.sql))).toBe(false);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'vinculo_prod_enderecamento', acao: 'A', registroId: 30 }));
	});

	test('endereço principal: marcar desmarca o do mesmo produto nos outros endereços do mesmo setor de estoque', async () => {
		enderecoVinc();
		atuais([{ produto_id: 1 }]);
		produtos([1]);
		quando(/v\.principal = 'S' AND v\.enderecamento_id <> :endereco AND a\.setor_id = :setor/, (repl) => {
			expect(repl).toMatchObject({ produto: 1, endereco: 30, setor: 2, filial: 1 });
			return [{ codigo: 777, enderecamento_id: 31, nome: 'A1-2' }];
		});
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [{ produto_id: 1, principal: true }] } });
		expect(r.statusCode).toBe(200);
		expect(gravados(/SET qtd_minima = :min, qtd_maxima = :max, principal = :principal/)[0].repl).toMatchObject({ principal: 'S' });
		expect(gravados(/SET principal = 'N' WHERE codigo IN/)[0].repl.c).toEqual([777]);
		expect(r.corpo.avisos).toEqual(['O produto 1 deixou de ser principal no endereço A1-2.']);
		// log no endereço que perdeu a marcação também
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'vinculo_prod_enderecamento', registroId: 31 }));
	});

	test('principal em endereço sem setor de estoque: 422', async () => {
		enderecoVinc({ setor_estoque_id: null });
		atuais([]);
		produtos([1]);
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [{ produto_id: 1, principal: 'S' }] } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/não tem setor de estoque/);
	});

	test('produto com reposição pendente não sai do endereço: 409 e nada é gravado', async () => {
		enderecoVinc();
		atuais([{ produto_id: 1 }, { produto_id: 2 }]);
		produtos([1]);
		quando(/situacao = 'P' AND produto_id IN \(:p\)/, [{ produto_id: 2, qtd: 1 }]);
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [{ produto_id: 1 }] } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.bloqueados).toEqual(['Produto 2: 1 pedido(s) de reposição pendente(s)']);
		nadaGravado();
	});

	test('endereço de empresa não liberada: 404 (listar e gravar)', async () => {
		enderecoVinc({ id_filial: 2 });
		expect((await pedir(vinculo.index, { query: { enderecamento_id: '30' } })).statusCode).toBe(404);
		expect((await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [] } })).statusCode).toBe(404);
		nadaGravado();
	});

	test('lista no formato de sempre (array, produto como objeto, quantidades em número)', async () => {
		enderecoVinc();
		quando(/AND v\.enderecamento_id = :endereco/, [{ codigo: 501, enderecamento_id: 30, produto_id: 1, qtd_minima: '2.5000', qtd_maxima: '10.0000', principal: 'S', produto_descricao: 'Cimento', endereco_nome: 'A1-1', endereco_ativo: 1, id_filial: 1 }]);
		const r = await pedir(vinculo.index, { query: { enderecamento_id: '30' } });
		expect(Array.isArray(r.corpo)).toBe(true);
		expect(r.corpo[0]).toMatchObject({ produto_id: 1, qtd_minima: 2.5, qtd_maxima: 10, principal: 'S', produto: { codigo: 1, descricao: 'Cimento' } });
	});
});

// =====================================================================================================
describe('reposição', () => {
	const enderecoRep = (x = {}) => quando(/SELECT codigo, nome, ativo, id_filial FROM `t_principal`\.enderecamento WHERE codigo = :e/, [{ codigo: 30, nome: 'A1-1', ativo: 1, id_filial: 1, ...x }]);
	const vinculado = () => quando(/FROM `t_principal`\.vinculo_prod_enderecamento WHERE enderecamento_id = :e AND produto_id = :p/, [{ codigo: 501 }]);
	const linha = (x = {}) => ({ id: 1, enderecamento_id: 30, produto_id: 1, situacao: 'P', usuario_pedido_id: 3, usuario_pedido: 'Rafael', endereco_nome: 'A1-1', endereco_ativo: 1, id_filial: 1, produto_descricao: 'Cimento', ...x });

	test('pede: grava quem pediu, em transação com o endereço travado; registra I', async () => {
		enderecoRep();
		vinculado();
		quando(/WHERE r\.id = :id/, [linha({ id: 100 })]);
		const r = await pedir(reposicao.create, { body: { enderecamento_id: 30, produto_id: 1 } });
		expect(r.statusCode).toBe(200);
		expect(r.corpo).toMatchObject({ success: true, id: 100 });
		expect(r.corpo.erro).toBeUndefined(); // o aplicativo trata body['erro'] como falha
		expect(banco.consultar.mock.calls.some(([s, , t]) => /FOR UPDATE/.test(s) && t && t.transacao)).toBe(true);
		expect(gravados(/INSERT INTO `t_principal`\.vinculo_prod_ender_requisicao/)[0].repl).toMatchObject({ e: 30, p: 1, u: 3 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'vinculo_prod_ender_requisicao', acao: 'I', registroId: 100 }));
	});

	test('um pendente por produto e endereço: 409 com `erro`', async () => {
		enderecoRep();
		vinculado();
		quando(/AND situacao = 'P' LIMIT 1/, [{ id: 7 }]);
		const r = await pedir(reposicao.create, { body: { enderecamento_id: 30, produto_id: 1 } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.erro).toMatch(/já tem um pedido de reposição pendente no endereço A1-1 \(pedido 7\)/);
		expect(banco.inserir).not.toHaveBeenCalled();
	});

	test('produto fora do endereço e endereço inativo: 422 com os dois problemas; empresa não liberada: 404', async () => {
		enderecoRep({ ativo: 0 });
		const r = await pedir(reposicao.create, { body: { enderecamento_id: 30, produto_id: 9 } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['O endereço A1-1 está inativo', 'O produto 9 não está no endereço A1-1']);
		enderecoRep({ id_filial: 2 });
		expect((await pedir(reposicao.create, { body: { enderecamento_id: 30, produto_id: 1 } })).statusCode).toBe(404);
		nadaGravado();
	});

	test('finalizar grava quem finalizou; já finalizado responde 409', async () => {
		let lido = 0;
		quando(/WHERE r\.id = :id/, () => [lido++ === 0 ? linha() : linha({ situacao: 'F', usuario_finalizacao_id: 3, usuario_finalizacao: 'Rafael' })]);
		const r = await pedir(reposicao.finish, { params: { id: '1' } });
		expect(r.statusCode).toBe(200);
		expect(gravados(/SET situacao = 'F', usuario_finalizacao_id = :u, data_finalizacao = NOW\(\)/)[0].repl).toMatchObject({ id: 1, u: 3 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', registroId: 1 }));
		jest.clearAllMocks(); banco.estado.gravacoes = [];
		quando(/WHERE r\.id = :id/, [linha({ situacao: 'F', usuario_finalizacao: 'Rafael' })]);
		const de_novo = await pedir(reposicao.finish, { params: { id: '1' } });
		expect(de_novo.statusCode).toBe(409);
		nadaGravado();
	});

	test('lista pendentes por padrão, com a condição de filiais', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY r\.id DESC/, [linha()]);
		const r = await pedir(reposicao.index);
		expect(r.corpo.total).toBe(1);
		const sql = banco.consultar.mock.calls.map(([s]) => s).find((s) => /ORDER BY r\.id DESC/.test(s));
		expect(sql).toMatch(/r\.situacao = :situacao/);
		expect(sql).toMatch(/AND e\.id_filial IN \(1\)/);
		expect(r.corpo.data[0]).toMatchObject({ enderecamento: { nome: 'A1-1' }, produto: { descricao: 'Cimento' }, usuario_pedido: 'Rafael' });
	});
});

// =====================================================================================================
describe('catálogos de colunas e do filtro avançado', () => {
	test.each([
		['endereços', filtrosEndereco],
		['áreas', filtrosArea],
		['setores', filtrosSetor],
	])('%s: colunas padrão, fixa e cada campo compila', (_nome, f) => {
		const colunas = f.colunas();
		const campos = f.campos();
		expect(Object.values(colunas).filter((c) => c.fixa)).toHaveLength(1);
		expect(Object.values(colunas).filter((c) => c.padrao).length).toBeGreaterThanOrEqual(4);
		for (const [chave, c] of Object.entries(colunas)) expect(c.dado || c.sql).toBeTruthy();
		for (const [chave, c] of Object.entries(campos)) {
			const op = { texto: 'contem', numero: 'igual', data: 'antes', lista: 'em', sn: 'sim' }[c.tipo];
			const valor = { texto: 'x', numero: '1', data: '2026-01-01', lista: c.valorTexto ? ['C'] : ['1'], sn: undefined }[c.tipo];
			expect(() => compilar({ op: 'E', itens: [{ campo: chave, operador: op, valor }] }, campos)).not.toThrow();
		}
	});

	test('telas registradas em grid_preferencia e filtro_salvo', () => {
		const fs = require('fs');
		const path = require('path');
		for (const arquivo of ['grid_preferencia.js', 'filtro_salvo.js']) {
			const texto = fs.readFileSync(path.join(__dirname, '../../controllers/geral', arquivo), 'utf8');
			for (const tela of ['enderecos', 'areas_enderecamento', 'setores_enderecamento']) expect(texto).toMatch(new RegExp(`\\n\\t${tela}: \\(\\) =>`));
		}
	});

	test('o setor de estoque confere os endereços pela área (enderecamento.id_setor é o setor de endereçamento)', () => {
		const texto = require('fs').readFileSync(require('path').join(__dirname, '../../controllers/compra/setor.js'), 'utf8');
		expect(texto).not.toMatch(/enderecamento WHERE id_setor = :codigo/);
		expect(texto).toMatch(/enderecamento e JOIN \$\{PRINCIPAL\}\.enderecamento_area a ON a\.codigo = e\.id_area WHERE a\.setor_id = :codigo/);
	});

	test('os models não rodam mais sync({ alter: true })', () => {
		const fs = require('fs');
		const path = require('path');
		const pasta = path.join(__dirname, '../../models/enderecamento');
		for (const arquivo of fs.readdirSync(pasta)) expect(fs.readFileSync(path.join(pasta, arquivo), 'utf8')).not.toMatch(/\.sync\(/);
	});
});
