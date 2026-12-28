/*
 * Parâmetros e Configurações, telas do Supervisor do desktop: eventos de impressão (065.01), eventos de custos e preços
 * (338.01), usuários logados (065.01 e supervisor), grupos de produtos por empresa (076.01), tabelas espelho (715.01) e
 * ativar ou atualizar empresa (315.01 e 315.03). Sem banco (dados fictícios).
 * Rodar: npx jest test/parametro/telas_supervisor.test.js
 */
jest.mock('node-fetch', () => jest.fn());
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn((f) => f({})), escape: (v) => `'${String(v).replace(/'/g, "\\'")}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../services/precos/tabelas', () => ({ configuracao: jest.fn(async () => ({ casas: 4 })) }));
jest.mock('../../services/parametro/empresa', () => {
	class ErroValidacao extends Error { constructor(p) { super(p.join('; ')); this.problemas = p; } }
	return {
		ErroValidacao, liberada: jest.fn(async (req, f) => f === 1), cadastro: jest.fn(), atualizar: jest.fn(async () => {}), TAMANHOS: { bairro: 10 },
		ROTULOS: { razao_social: 'Razão social', cep: 'CEP', bairro: 'Bairro', cidade: 'Cidade', telefone: 'Telefone' },
	};
});

const fetch = require('node-fetch');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const EmpresaService = require('../../services/parametro/empresa');
const impressao = require('../../controllers/parametro/eventos_impressao');
const custos = require('../../controllers/parametro/eventos_custos');
const usuarios = require('../../controllers/parametro/usuarios_logados');
const grupos = require('../../controllers/parametro/empresas_grupos');
const espelho = require('../../controllers/parametro/tabelas_espelho');
const parametrosCliente = require('../../utils/parametros_cliente');
const empresaXkey = require('../../controllers/parametro/empresa_xkey');
const custosSvc = require('../../services/parametro/eventos_custos');
const usuariosSvc = require('../../services/parametro/usuarios_logados');
const espelhoSvc = require('../../services/parametro/tabelas_espelho');

const SUPERVISOR = { userId: 1, supervisor: 'S' };
const COMUM = { userId: 9, supervisor: 'N' };
const pedido = (extra = {}, quem = SUPERVISOR) => ({ query: {}, params: {}, body: {}, ...quem, ...extra });

function resposta() {
	const r = { statusCode: 200 };
	r.status = jest.fn((c) => { r.statusCode = c; return r; });
	r.json = jest.fn((b) => { r.body = b; return r; });
	return r;
}
async function chamar(acao, req) {
	const res = resposta();
	await acao(req, res);
	return res;
}
/** Responde cada consulta pelo primeiro trecho que aparecer no SQL. */
const banco = (respostas) => principal.query.mockImplementation(async (sql) => {
	const achada = Object.entries(respostas).find(([trecho]) => sql.includes(trecho));
	return achada ? (typeof achada[1] === 'function' ? achada[1](sql) : achada[1]) : [];
});
const sqls = () => principal.query.mock.calls.map(([sql]) => sql);

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	principal.query.mockImplementation(async () => []);
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => console.error.mockRestore());

describe('permissões', () => {
	test.each([
		['GET /eventos_impressao', impressao.index, '065.01'], ['GET /eventos_impressao/filtros', impressao.filtros, '065.01'],
		['GET /eventos_custos', custos.index, '338.01'], ['GET /eventos_custos/filtros', custos.filtros, '338.01'], ['GET /eventos_custos/:id', custos.read, '338.01'],
		['GET /usuarios_logados', usuarios.index, '065.01'], ['GET /usuarios_logados/conexoes', usuarios.conexoes, '065.01'],
		['PUT /empresas_grupos/:filial', grupos.update, '076.01'], ['GET /tabelas_espelho', espelho.index, '715.01'], ['POST /tabelas_espelho', espelho.atualizar, '715.01'],
		['GET /empresa_xkey/:filial', empresaXkey.read, '315.01'], ['PUT /empresa_xkey/:filial', empresaXkey.update, '315.03'],
	])('%s responde 403 sem a permissão, sem tocar no banco', async (rota, acao, codigo) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = await chamar(acao, pedido({ params: { id: '1', filial: '1' } }));
		expect(res.statusCode).toBe(403);
		expect(res.body.permissao).toBe(codigo);
		expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 1);
		expect(principal.query).not.toHaveBeenCalled();
	});
	test.each([['DELETE /usuarios_logados', usuarios.limpar], ['DELETE /usuarios_logados/conexoes', usuarios.encerrar]])('%s é só de supervisor ou acesso restrito', async (rota, acao) => {
		const req = { body: { ids: [5] } };
		expect((await chamar(acao, pedido(req, COMUM))).statusCode).toBe(403);
		expect(principal.query).not.toHaveBeenCalled();
		banco({ 'DELETE FROM': [{}, { affectedRows: 0 }] });
		expect((await chamar(acao, pedido(req, { ...COMUM, restrito: true }))).statusCode).toBe(200);
	});
	test('empresa não liberada responde 404', async () => {
		const req = pedido({ params: { filial: '2' }, body: { grupos: [1], campos: ['cep'] } });
		for (const acao of [grupos.read, grupos.update, empresaXkey.read, empresaXkey.update]) expect((await chamar(acao, req)).statusCode).toBe(404);
	});
});

describe('eventos de impressão', () => {
	test('filtros viram parâmetros; curinga digitado vale como texto; período inválido é ignorado', async () => {
		banco({ 'COUNT(*)': [{ total: 1 }] });
		await chamar(impressao.index, pedido({ query: { texto: "50%' OR 1=1", data_inicio: '2026-12-01', data_fim: '2026-13-45', modulo: 'PCP', usuario: '3', limit: '-1' } }));
		const [sql, { replacements }] = principal.query.mock.calls[1];
		expect(sql).not.toContain('OR 1=1');
		expect(sql).toContain('ORDER BY i.ID DESC');
		expect(replacements).toMatchObject({ registro: "50\\%' OR 1=1%", inicio: '2026-12-01 00:00:00', modulo: 'PCP', usuario: 3, limite: 50000 });
		expect(replacements.fim).toBeUndefined();
	});
	test('ordem só pelas colunas conhecidas', async () => {
		banco({ 'COUNT(*)': [{ total: 1 }] });
		await chamar(impressao.index, pedido({ query: { ordem: JSON.stringify([{ campo: 'constructor', ordem: 'asc' }]) } }));
		await chamar(impressao.index, pedido({ query: { ordem: JSON.stringify([{ campo: 'usuario', ordem: 'asc' }]) } }));
		expect(sqls()[1]).toContain('ORDER BY i.ID DESC');
		expect(sqls()[3]).toContain('ORDER BY usuario_nome ASC, i.ID ASC');
	});
	test('base sem a tabela vale como sem eventos; filtro avançado inválido responde 422', async () => {
		principal.query.mockRejectedValue({ original: { errno: 1146 } });
		expect((await chamar(impressao.index, pedido())).body).toEqual({ total: 0, data: [] });
		const res = await chamar(impressao.index, pedido({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 'x' }] }) } }));
		expect(res.statusCode).toBe(422);
	});
});

describe('eventos de custos e preços', () => {
	test('cada palavra procura no produto e na tabela, como no desktop; origem desconhecida é ignorada', async () => {
		banco({ 'COUNT(*)': [{ total: 1 }], 'lp.CUSTO_MEDIO': [{ codigo: 7, origem: 'FE' }] });
		const res = await chamar(custos.index, pedido({ query: { texto: 'argamassa 28', origem: 'XX' } }));
		const [sql, { replacements }] = principal.query.mock.calls[1];
		expect(sql).toContain('(p.DESCRICAO LIKE :t0 OR t.DESCRICAO LIKE :t0) AND (p.DESCRICAO LIKE :t1 OR t.DESCRICAO LIKE :t1 OR lp.PRODUTO = :c1)');
		expect(replacements).toMatchObject({ t0: '%argamassa%', c1: 28 });
		expect(replacements.origem).toBeUndefined();
		expect(res.body.data[0].origem_nome).toBe('Faturamento de entrada');
	});
	test('composição do custo: descontos e créditos abatem; impostos sem crédito e frete somam', () => {
		const c = custosSvc.composicao({ unitario: 100, desconto: 2, cofins: 7.6, pis: 1.65, icms: 12, ipi: 5, frete: 2, seguro: 1, difal: null });
		expect(c.custo_liquido).toBe(98);
		expect(c.custo_aquisicao).toBeCloseTo(84.75, 6);
		expect(c.parcelas.find((p) => p.rotulo === 'Frete e seguro')).toMatchObject({ valor: 3, sinal: 1, percentual: 3 });
		expect(custosSvc.composicao({ unitario: 0, ipi: 5 }).parcelas.every((p) => p.percentual === 0)).toBe(true);
	});
	test('detalhe: anterior do mesmo produto e tabela; custo médio só nas compras e produções', async () => {
		banco({ 'WHERE lp.CODIGO = :codigo': [{ codigo: 9, produto: 3, tabela: 1, origem: 'RA', chave: 0 }], 'lp.CODIGO < :codigo': [{ codigo: 4, origem: 'P' }] });
		const res = await chamar(custos.read, pedido({ params: { id: '9' } }));
		expect(res.body).toMatchObject({ codigo: 9, custo: null, anterior: { codigo: 4, origem_nome: 'Cadastro de produto' } });
		expect(sqls().some((s) => s.includes('historico_custo_produto'))).toBe(false);
		banco({});
		expect((await chamar(custos.read, pedido({ params: { id: '9' } }))).statusCode).toBe(404);
	});
	test('subgrupo do filtro leva o grupo junto e as casas vêm da empresa', async () => {
		banco({ 'subgrupos s': [{ valor: '5:1', texto: 'Cabos flexíveis (Fios e cabos)' }] });
		const { body } = await chamar(custos.filtros, pedido());
		expect(body.casas).toBe(4);
		expect(body.campos.find((c) => c.campo === 'subgrupo').opcoes[0].valor).toBe('5:1');
	});
});

describe('usuários logados', () => {
	test('situação pela última vez visto', () => {
		expect(usuariosSvc.situacao({ segundos: 30, dias: 0 })).toBe('ONLINE');
		expect(usuariosSvc.situacao({ segundos: 31, dias: 0 })).toBe('HOJE');
		expect(usuariosSvc.situacao({ segundos: 90000, dias: 1 })).toBe('ONTEM');
		expect(usuariosSvc.situacao({ segundos: 0, dias: 5 })).toBe('ANTES');
		expect(usuariosSvc.situacao({ segundos: null, dias: null })).toBe('ANTES');
	});
	test('só os bancos da empresa, sem confundir com outro cliente de nome parecido', () => {
		expect(usuariosSvc.bancoDaEmpresa('X_principal', 'x')).toBe(true);
		for (const outro of ['x_sul_principal', 'y_principal', 'xy_principal', 'mysql', null, 'x_']) expect(usuariosSvc.bancoDaEmpresa(outro, 'x')).toBe(false);
	});
	const PROCESSOS = [
		{ id: 1, usuario: 'app', host: '10.0.0.1:5000', banco: 'x_principal', comando: 'Query', tempo: 0, info: 'SELECT 1', propria: 1 },
		{ id: 2, usuario: 'app', host: '10.0.0.1:5001', banco: 'x_publico', comando: 'Sleep', tempo: 3, info: null, propria: 1 },
		{ id: 3, usuario: 'app', host: '10.0.0.50:6000', banco: 'x_principal', comando: 'Query', tempo: 900, info: 'UPDATE a', propria: 1 },
		{ id: 4, usuario: 'app', host: '10.0.0.60:6000', banco: 'outro_principal', comando: 'Sleep', tempo: 5, info: null, propria: 1 },
	];
	test('conexões: marca as da API e só mostra o comando SQL ao supervisor', async () => {
		banco({ PROCESSLIST: PROCESSOS });
		const res = await chamar(usuarios.conexoes, pedido());
		expect(res.body.conexoes.map((c) => [c.id, c.da_api])).toEqual([[1, true], [2, true], [3, false]]);
		expect(res.body.conexoes[2]).toMatchObject({ computador: '10.0.0.50', info: 'UPDATE a' });
		const comum = await chamar(usuarios.conexoes, pedido({}, COMUM));
		expect(comum.body.pode_encerrar).toBe(false);
		expect(comum.body.conexoes.every((c) => c.info === '')).toBe(true);
	});
	test('encerra só o que é da empresa e não é da API, e registra no log', async () => {
		banco({ PROCESSLIST: PROCESSOS });
		const res = await chamar(usuarios.encerrar, pedido({ body: { ids: [2, 3, 4, '3', 'x; DROP'] } }));
		expect(res.body).toEqual({ encerradas: 1, ignoradas: 2 });
		expect(sqls().filter((s) => s.startsWith('KILL'))).toEqual(['KILL 3']);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'conexoes_banco', acao: 'E' }));
	});
	test('conexão que já fechou não é erro nem entra no log; sem ids responde 422', async () => {
		banco({ PROCESSLIST: PROCESSOS, KILL: () => Promise.reject(Object.assign(new Error('Unknown thread id'), { errno: 1094 })) });
		expect((await chamar(usuarios.encerrar, pedido({ body: { ids: [3] } }))).body).toEqual({ encerradas: 0, ignoradas: 1 });
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect((await chamar(usuarios.encerrar, pedido({ body: {} }))).statusCode).toBe(422);
	});
	test('limpar acessos apaga também a última liberação de cada empresa', async () => {
		banco({ 'DELETE FROM empresa_acesso': [{}, { affectedRows: 4 }], 'MAX(ID_REGISTRO)': [{ id: 8 }, { id: 9 }], 'DELETE FROM empresas_liberacao': [{}, { affectedRows: 2 }] });
		expect((await chamar(usuarios.limpar, pedido())).body).toMatchObject({ acessos: 4, liberacoes: 2 });
		expect(principal.query.mock.calls.find(([s]) => s.includes('DELETE FROM empresas_liberacao'))[1].replacements.ids).toEqual([8, 9]);
	});
});

describe('grupos de produtos por empresa', () => {
	const req = (lista) => pedido({ params: { filial: '1' }, body: { grupos: lista } });
	test('troca a lista sem repetir grupo, dentro da transação, e registra no log', async () => {
		banco({ 'FROM empresas WHERE': [{ FILIAL: 1 }], 'FROM x_publico.cad_pgru WHERE': [{ codigo: 1 }, { codigo: 5 }], 'SELECT DISTINCT': [{ codigo: 1, nome: 'Cimento', existente: 1 }] });
		expect((await chamar(grupos.update, req([1, 5, '5']))).statusCode).toBe(200);
		const insercao = principal.query.mock.calls.find(([s]) => s.startsWith('INSERT'));
		expect(insercao[1].replacements).toEqual({ filial: 1, g0: 1, g1: 5 });
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
	test('grupo inexistente, código inválido e corpo sem lista respondem 422 sem apagar nada', async () => {
		banco({ 'FROM empresas WHERE': [{ FILIAL: 1 }], 'FROM x_publico.cad_pgru WHERE': [{ codigo: 1 }] });
		for (const lista of [[1, 999], [1, 'abc'], undefined]) expect((await chamar(grupos.update, req(lista))).statusCode).toBe(422);
		expect(sqls().some((s) => s.startsWith('DELETE'))).toBe(false);
	});
	test.each([
		['Sim: a do login', [{ exigir: 'S' }], { filial: 1 }, 1], ['Sim, mas a do login não está liberada', [{ exigir: 'S' }], { filial: 2 }, 0],
		['Sim, sem empresa ativa', [{ exigir: 'S' }], null, 0], ['Não', [{ exigir: 'N' }], { filial: 1 }, 0], ['parâmetros nunca gravados', [], { filial: 1 }, 0],
	])('empresa inicial com "Exigir a empresa" em %s', async (caso, parametros, login, esperada) => {
		banco({ EXIGIR_EMPRESA: parametros });
		parametrosCliente.empresaDoLogin.mockResolvedValueOnce(login);
		const res = await chamar(grupos.opcoes, pedido());
		expect([res.statusCode, res.body]).toEqual([200, { filial_inicial: esperada }]);
		parametrosCliente.empresaDoLogin.mockReset().mockResolvedValue({ filial: 1 });
	});
	test('erro do banco nas opções responde 500 com mensagem', async () => {
		principal.query.mockRejectedValue(new Error('fora do ar'));
		expect((await chamar(grupos.opcoes, pedido())).statusCode).toBe(500);
	});
	test('empresa que não existe responde 404 (a tabela não tem chave estrangeira)', async () => {
		expect((await chamar(grupos.update, req([1]))).statusCode).toBe(404);
	});
});

describe('tabelas espelho', () => {
	const coluna = (nome, tipo = 'int(10)', x = {}) => ({ nome, tipo, nulo: 'NO', padrao: '0', ...x });
	const TABELA = { origem: 'cad_nf', chave: 'CODIGO' };
	test('definição da coluna: texto escapado, data atual sem aspas, sem auto incremento', () => {
		expect(espelhoSvc.definicao(coluna('OBS', 'varchar(20)', { padrao: "d'água", charset: 'latin1', colacao: 'latin1_swedish_ci', nulo: 'YES' }))).toBe("`OBS` varchar(20) CHARACTER SET latin1 COLLATE latin1_swedish_ci NULL DEFAULT 'd\\'água'");
		expect(espelhoSvc.definicao(coluna('EM', 'timestamp', { padrao: 'CURRENT_TIMESTAMP' }))).toBe('`EM` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP');
		expect(espelhoSvc.definicao(coluna('CODIGO', 'int(10)', { padrao: null }))).toBe('`CODIGO` int(10) NOT NULL');
	});
	test('acrescenta na posição da origem, acerta o tipo, retira a que sobrou e cria a chave', () => {
		const origem = [coluna('CODIGO'), coluna('NOVA'), coluna('VALOR', 'decimal(16,2)')];
		const plano = espelhoSvc.comparar(TABELA, origem, [coluna('codigo'), coluna('VALOR', 'decimal(10,2)'), coluna('VELHA')], false);
		expect(plano.acoes.map((a) => [a.acao, a.coluna])).toEqual([['REMOVER_COLUNA', 'VELHA'], ['ADICIONAR_COLUNA', 'NOVA'], ['ALTERAR_COLUNA', 'VALOR'], ['CRIAR_CHAVE', 'CODIGO']]);
		expect(plano.comandos[0]).toContain("ADD COLUMN `NOVA` int(10) NOT NULL DEFAULT '0' AFTER `CODIGO`");
		expect(plano.comandos).toHaveLength(2);
		expect(espelhoSvc.comparar(TABELA, origem, origem, true)).toEqual({ acoes: [], comandos: [] });
		expect(espelhoSvc.comparar(TABELA, origem, [], false).comandos[0]).toMatch(/^CREATE TABLE `cad_nf_espelho` .*PRIMARY KEY \(`CODIGO`\)\)$/);
	});
	const COLUNAS = [{ tabela: 'cad_nf', ...coluna('CODIGO') }, { tabela: 'cad_nf', ...coluna('NOVA') }, { tabela: 'cad_nf_espelho', ...coluna('CODIGO') }];
	test('a consulta não executa nada nem mostra o SQL', async () => {
		banco({ 'information_schema.COLUMNS': COLUNAS });
		const { body } = await chamar(espelho.index, pedido());
		expect(body.tabelas[0]).toMatchObject({ tabela: 'cad_nf_espelho', situacao: 'PENDENTE' });
		expect(body.tabelas[0].comandos).toBeUndefined();
		expect(body.tabelas[1].situacao).toBe('SEM_ORIGEM');
		expect(sqls().some((s) => /ALTER|CREATE/.test(s))).toBe(false);
	});
	test('erro num comando não impede o outro, volta na resposta e solta a trava', async () => {
		banco({ GET_LOCK: [{ obtida: 1 }], 'information_schema.COLUMNS': COLUNAS, 'ADD PRIMARY KEY': () => Promise.reject({ original: { errno: 1062 }, message: 'dup' }) });
		const res = await chamar(espelho.atualizar, pedido());
		expect(res.body.falhas).toBe(1);
		expect(res.body.resultado[0]).toMatchObject({ executados: 1, erro: expect.stringContaining('códigos repetidos') });
		expect(sqls().some((s) => s.includes('RELEASE_LOCK'))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});
	test('duas execuções ao mesmo tempo: a segunda responde 409', async () => {
		banco({ GET_LOCK: [{ obtida: 0 }] });
		expect((await chamar(espelho.atualizar, pedido())).statusCode).toBe(409);
	});
});

describe('ativar ou atualizar empresa', () => {
	const CADASTRO = { codigo: 1, nome_fantasia: 'Exemplo', cnpj: '11.222.333/0001-81', razao_social: 'Comercial Exemplo Ltda', cep: '87000000', bairro: 'Centro', cidade: 'Maringá', telefone: '(44) 3000-1500' };
	const daXkey = (json, status = 200) => fetch.mockResolvedValue({ ok: status < 400, status, json: async () => json });
	const XKEY = { razao_social: 'Comercial Exemplo Ltda', cep: '87000-000', bairro: 'Parque Industrial', cidade: '', telefone1: '(44) 3033-1000', uf: 'pr' };
	const req = (campos) => pedido({ params: { filial: '1' }, body: { campos } });
	beforeEach(() => EmpresaService.cadastro.mockResolvedValue(CADASTRO));

	test('compara sem contar a máscara, corta no tamanho do campo e não apaga com dado vazio', async () => {
		daXkey(XKEY);
		const { body } = await chamar(empresaXkey.read, req());
		const campo = Object.fromEntries(body.campos.map((c) => [c.campo, c]));
		expect(campo.cep.diferente).toBe(false);
		expect(campo.cidade.diferente).toBe(false);
		expect(campo.bairro).toMatchObject({ xkey: 'Parque Ind', cortado: true, diferente: true });
		expect(campo.nome_fantasia).toBeUndefined();
		expect(fetch.mock.calls[0][0]).toContain('&cnpj=11.222.333%2F0001-81');
	});
	test('grava só os campos marcados, com o valor lido na MaestriaTech, e registra no log', async () => {
		daXkey(XKEY);
		const res = await chamar(empresaXkey.update, pedido({ params: { filial: '1' }, body: { campos: ['telefone', 'senha'], telefone: 'outro' } }));
		expect(EmpresaService.atualizar).toHaveBeenCalledWith(1, { telefone: '(44) 3033-1000' }, { supervisor: true });
		expect(res.body.alterados).toEqual(['Telefone']);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'empresas', acao: 'A', registroId: 1 }));
	});
	test('nada marcado, nada diferente e erro de validação respondem 422', async () => {
		daXkey(XKEY);
		expect((await chamar(empresaXkey.update, req([]))).statusCode).toBe(422);
		expect((await chamar(empresaXkey.update, req(['cep']))).statusCode).toBe(422);
		EmpresaService.atualizar.mockRejectedValueOnce(new EmpresaService.ErroValidacao(['Telefone inválido']));
		expect((await chamar(empresaXkey.update, req(['telefone']))).body.erros).toEqual(['Telefone inválido']);
	});
	test('CNPJ sem cadastro responde 404; MaestriaTech fora do ar responde 502', async () => {
		daXkey({ erro: 'true' });
		expect((await chamar(empresaXkey.read, req())).statusCode).toBe(404);
		daXkey({}, 500);
		expect((await chamar(empresaXkey.read, req())).statusCode).toBe(502);
		fetch.mockRejectedValue(new Error('timeout'));
		expect((await chamar(empresaXkey.read, req())).statusCode).toBe(502);
	});
});
