/*
 * Testes dos Parâmetros da API (services/geral/parametros_api e controllers/geral/parametros_api.js), sem banco:
 * token como o desktop, situações de pedido, pedido da tela, colunas, listagem mascarada, gravação com listas e
 * faturamento, conferências (token repetido, códigos inexistentes, transação/série), exclusão com as filhas,
 * proteção do parâmetro 1, permissões 470 e logs sem o token.
 * Rodar: npx jest test/geral/parametros_api
 */
jest.mock('../../services/geral/parametros_api/banco', () => ({
	consultar: jest.fn(), executar: jest.fn(async () => 1), inserir: jest.fn(async () => 9),
	emTransacao: jest.fn(async (rotina) => rotina({ id: 't' })),
	PRI: () => 'dp_principal', PUB: () => 'dp_publico', banco: (n) => (n === 'publico' ? 'dp_publico' : 'dp_principal'),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `dp_${n}`, prefixo: () => 'dp',
}));
jest.mock('../../utils/auditoria', () => ({
	registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}), usuarioDaAuditoria: jest.fn(async () => ({ nome: 'Ana', apelido: 'ANA' })),
}));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => false) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../services/geral/confirmar_senha', () => {
	class ErroSenha extends Error { constructor(status, m) { super(m); this.status = status; } }
	return { ErroSenha, confirmar: jest.fn(async () => {}) };
});

const b = require('../../services/geral/parametros_api/banco');
const c = require('../../services/geral/parametros_api/catalogo');
const regras = require('../../services/geral/parametros_api/regras');
const servico = require('../../services/geral/parametros_api');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/geral/parametros_api');
const integracao = require('../../services/geral/token_integracao');
const segredo = require('../../services/geral/parametros_api/segredo');
const senhas = require('../../services/geral/confirmar_senha');
const notificacao = require('../../utils/notificacao');
const { temColuna } = require('../../services/ppcp/roteiro');

const TOKEN = `${'A'.repeat(25)}.${'b1'.repeat(12)}c`;

/** Respostas do banco por trecho do SQL (a primeira regra que casar). */
function banco(regrasSql) {
	b.consultar.mockImplementation(async (sql, rep) => {
		for (const [trecho, resposta] of regrasSql) if (sql.includes(trecho)) return typeof resposta === 'function' ? resposta(rep, sql) : resposta;
		return [];
	});
}

const resposta = () => {
	const res = { statusCode: 200 };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((corpo) => { res.corpo = corpo; return res; });
	res.type = jest.fn(() => res);
	res.send = jest.fn((texto) => { res.corpo = JSON.parse(texto); return res; });
	return res;
};

beforeEach(() => {
	jest.clearAllMocks();
	process.env.SECRET = 'segredo-de-teste';
	temColuna.mockResolvedValue(false);
	senhas.confirmar.mockResolvedValue(undefined);
	helper.verificarPermissao.mockResolvedValue(true);
	b.executar.mockResolvedValue(1);
	b.inserir.mockResolvedValue(9);
});

describe('catálogo', () => {
	test('34 recursos e 136 colunas de permissão (para a conversão), tabelas filhas da exclusão e padrões do desktop', () => {
		expect(c.PREFIXOS).toHaveLength(34);
		expect(new Set(c.PREFIXOS).size).toBe(34);
		expect(c.COLUNAS_PERMISSAO).toHaveLength(136);
		expect(c.COLUNAS_PERMISSAO).toContain('RASTREIO_NOTA_FISCAL_DELETE');
		expect(c.TABELAS_FILHAS).toHaveLength(9);
		expect(c.TABELAS_FILHAS).toEqual(expect.arrayContaining(['parametro_api_sax_empresas', 'parametro_api_sax_pedido_compra', 'parametro_api_sax_setor']));
		expect(c.PADROES_DESKTOP).toMatchObject({ FILA_ATIVA: 'N', SITUACOES_PEDIDO_VENDA: '"AI"' });
	});
});

describe('regras', () => {
	test('token novo com 51 caracteres no formato do desktop, sempre diferente', () => {
		const t = regras.novoToken();
		expect(t).toHaveLength(51);
		expect(regras.TOKEN_VALIDO.test(t)).toBe(true);
		expect(regras.novoToken()).not.toBe(t);
	});

	test('token mascarado', () => {
		expect(regras.mascararToken(TOKEN)).toBe('AAAAAA…1b1c');
		expect(regras.mascararToken('')).toBe('');
	});

	test('pedido mínimo de um novo: gera token e mantém a descrição como digitada', () => {
		const { dados, problemas } = regras.normalizar({ descricao: ' Loja virtual ' }, { novo: true });
		expect(problemas).toEqual([]);
		expect(dados.descricao).toBe('Loja virtual');
		expect(dados.tipo).toBe('APLICACAO');
		expect(dados.token).toHaveLength(51);
		expect(dados).toMatchObject({ ativo: 'S' });
		expect(dados.senha).toBeUndefined();
		expect(dados.usuario).toBeUndefined();
		expect(dados.empresa_demander).toBeUndefined();
		expect(dados).not.toHaveProperty('permissoes');
		expect(dados).not.toHaveProperty('permitir');
	});

	test('integração: exige o usuário, não recebe token digitado e valida segurança', () => {
		const { dados, problemas } = regras.normalizar({
			descricao: 'Loja', tipo: 'INTEGRACAO', token: TOKEN, validade: '31/12/2026', limite_minuto: '0', ips_permitidos: '10.0.0.1, 10.0.0.0/33, 2804::1',
		}, { novo: true });
		expect(dados.token).toBeUndefined();
		expect(problemas).toEqual(expect.arrayContaining([
			'Escolha o usuário de integração do token (ou crie um).', 'Validade: informe uma data válida.',
			expect.stringMatching(/Limite por minuto: informe um número inteiro de 1 a 10000/), expect.stringMatching(/não reconhecido\(s\) 10\.0\.0\.0\/33/),
		]));
		const ok = regras.normalizar({ descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7, validade: '2026-12-31', limite_minuto: 60, ips_permitidos: '10.0.0.1;10.0.0.1 200.1.2.0/24', direto_ate: '2027-01-31' }, { novo: true });
		expect(ok.problemas).toEqual([]);
		expect(ok.dados).toMatchObject({ colaborador_id: 7, validade: '2026-12-31', limite_minuto: 60, ips_permitidos: '10.0.0.1, 200.1.2.0/24', direto_ate: '2027-01-31' });
		// Ao alterar, o tipo é o gravado (não muda pela tela)
		expect(regras.normalizar({ descricao: 'X', tipo: 'APLICACAO', colaborador_id: 7 }, { novo: false, tipoAtual: 'INTEGRACAO' }).dados.tipo).toBe('INTEGRACAO');
	});

	test('problemas: descrição, token e empresa da Demander inválidos', () => {
		const { problemas } = regras.normalizar({ token: 'curto', empresa_demander: 'x' }, { novo: true });
		expect(problemas).toEqual(['Informe a descrição.', expect.stringMatching(/51 caracteres/), 'Empresa dos pedidos da Demander: código inválido.']);
	});

	test('senha: vazia mantém, preenchida troca, limpar apaga', () => {
		const base = { descricao: 'X' };
		expect(regras.normalizar({ ...base, senha: '  ' }, { novo: false }).dados.senha).toBeUndefined();
		expect(regras.normalizar({ ...base, senha: 'nova' }, { novo: false }).dados.senha).toBe('nova');
		expect(regras.normalizar({ ...base, senha: 'x', limpar_senha: 'S' }, { novo: false }).dados.senha).toBeNull();
	});

	test('colunas: nada do que só a API do desktop usava, mesmo vindo no pedido; usuário e senha só quando vêm', () => {
		const antigo = { fila_ativa: 'S', pedido_fila: 'SAX', situacoes_venda: ['AI', 'EA'], identificacao: 'CODIGO', faturamento: [{ empresa: 1 }], listas: { setores_fila: [1] }, permissoes: { PRODUTO: { GET: true } } };
		const { dados, problemas } = regras.normalizar({ descricao: 'X', ...antigo }, { novo: false, tipoAtual: 'APLICACAO' });
		expect(problemas).toEqual([]);
		expect(regras.paraColunas(dados)).toEqual({
			DESCRICAO: 'X', ATIVO: 'S', COLABORADOR_ID: null, VALIDADE: null, ACEITA_TOKEN_DIRETO_ATE: null, LIMITE_MINUTO: null, IPS_PERMITIDOS: null,
		});
		const comAcesso = regras.normalizar({ descricao: 'X', usuario: 'demander', senha: 's', empresa_demander: 0 }, { novo: false }).dados;
		expect(regras.paraColunas(comAcesso)).toMatchObject({ USERNAME: 'demander', PASSWORD: 's' });
		expect(comAcesso.empresa_demander).toBe(0);
		expect(regras.paraColunas(regras.normalizar({ descricao: 'X', usuario: ' ' }, { novo: false }).dados).USERNAME).toBeNull();
	});

	test('linha do banco para a tela, sem a senha nem o token completo', () => {
		const d = regras.deColunas({ ID: 2, DESCRICAO: 'APP', TOKEN, PASSWORD: 'segredo', TIPO: 'APLICACAO' });
		expect(d).toMatchObject({ id: 2, tipo: 'APLICACAO', possui_senha: true, mascarado: 'AAAAAA…1b1c', pode_mostrar: true });
		expect(JSON.stringify(d)).not.toContain('segredo');
		expect(JSON.stringify(d)).not.toContain(TOKEN);
		const i = regras.deColunas({ ID: 3, TOKEN: null, TOKEN_PREFIXO: 'Ab12Cd34', TIPO: 'INTEGRACAO', COLABORADOR_ID: 7, VALIDADE: new Date(2026, 11, 31) });
		expect(i).toMatchObject({ mascarado: 'Ab12Cd34…', pode_mostrar: false, colaborador_id: 7, validade: '2026-12-31' });
	});

	test('nomes dos campos não são apagados pelo filtro de credenciais (só o token)', () => {
		const { ehCredencial } = require('../../utils/credenciais');
		const d = regras.deColunas({ ID: 3, TIPO: 'INTEGRACAO' });
		expect(Object.keys(d).filter(ehCredencial)).toEqual([]);
	});

	test('log e resumo não levam o token', () => {
		expect(regras.textoLog(2, 'APP')).toBe('PARAMETRO MaestriaTech API 2/APP');
		const { dados } = regras.normalizar({ descricao: 'X', tipo: 'INTEGRACAO', colaborador_id: 7, validade: '2026-12-31' }, { novo: true });
		const r = regras.resumo(dados);
		expect(JSON.stringify(r)).not.toContain(TOKEN);
		expect(r).toMatchObject({ tipo: 'Integração', colaborador: 7, validade: '31/12/2026' });
	});
});

describe('consulta', () => {
	test('listagem filtra por texto/ativo/tipo e mascara o token', async () => {
		banco([['COUNT(*)', [{ total: 1 }]], ['FROM dp_principal.parametro_api_sax p', [{ ID: 1, DESCRICAO: 'E-COMMERCE', TOKEN, ATIVO: 'S', TIPO: 'APLICACAO' }]]]);
		const r = await servico.listar({ texto: 'loja', ativo: 'S', tipo: 'APLICACAO', limit: 500 });
		expect(r.total).toBe(1);
		expect(r.data[0]).toMatchObject({ id: 1, descricao: 'E-COMMERCE', tipo: 'APLICACAO', mascarado: 'AAAAAA…1b1c', ativo: 'S', principal: true });
		expect(JSON.stringify(r)).not.toContain(TOKEN);
		const [sql, rep] = b.consultar.mock.calls[2];
		expect(sql).toMatch(/LIMIT 100 OFFSET 0/);
		expect(sql).toMatch(/TOKEN_HASH = SHA2\(:exato, 256\)/);
		expect(rep).toEqual({ exato: 'loja', parte: '%loja%', ativo: 'S', tipo: 'APLICACAO' });
	});

	test('listagem: filtro avançado, ordem e só o total; coluna que saiu é ignorada', async () => {
		banco([['ORDER BY', [{ ID: 5, TIPO: 'INTEGRACAO', TOKEN_PREFIXO: 'Ab12Cd34' }]], ['COUNT(*)', [{ total: 3 }]]]);
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['INTEGRACAO'] }] });
		expect(await servico.listar({ avancado, somente_total: '1' })).toEqual({ total: 3 });
		const r = await servico.listar({ avancado, colunas: 'codigo,faturamento,fila_ativa', ordem: JSON.stringify([{ campo: 'validade', ordem: 'desc' }]) });
		expect(r.data[0]).toMatchObject({ mascarado: 'Ab12Cd34…' });
		const sql = b.consultar.mock.calls[b.consultar.mock.calls.length - 1][0];
		expect(sql).toMatch(/ORDER BY p\.VALIDADE DESC, p\.ID/);
		expect(sql).not.toMatch(/faturamento|FILA_ATIVA/);
		await expect(servico.listar({ avancado: '{"op":"E","itens":[{"campo":"senha","operador":"igual","valor":"x"}]}' })).rejects.toThrow();
	});

	const DEMANDER = ['integracao_demander', [{ codigo: 1, nome: 'LOJA' }, { codigo: 3, nome: 'FILIAL' }]];
	const filtros = require('../../services/geral/parametros_api/filtros');

	test('usuário da Demander: coluna e filtro só com a integração ativa em empresa liberada', async () => {
		const temUsuario = async (req) => (await filtros.catalogo(req)).campos.some((x) => x.campo === 'usuario');
		banco([]);
		expect(await temUsuario({ supervisor: 'S' })).toBe(false);
		banco([DEMANDER]);
		expect(await temUsuario({ supervisor: 'S' })).toBe(true);
		expect(await temUsuario({ userId: 2, _filiaisPermitidas: [2] })).toBe(false);
		expect((await filtros.permitido({ supervisor: 'S' }))('usuario', filtros.colunas().usuario)).toBe(true);
	});

	test('opções: empresas da Demander liberadas ao usuário; base sem a integração: nenhuma', async () => {
		banco([DEMANDER]);
		expect((await servico.opcoes({ userId: 2, _filiaisPermitidas: [3] })).demander).toEqual({ empresas: [{ codigo: 3, nome: 'FILIAL' }] });
		b.consultar.mockRejectedValue(new Error("Table 'x.integracao_demander' doesn't exist"));
		expect((await servico.opcoes(null)).demander).toEqual({ empresas: [] });
	});

	test('um parâmetro: empresas null = todas, ou as da lista', async () => {
		banco([['WHERE ID = :id', [{ ID: 2, PERMITIR_TODAS_EMPRESAS: 'S' }]]]);
		expect((await servico.ler(2)).empresas).toBeNull();
		banco([['parametro_api_sax_empresas', [{ codigo: 1 }, { codigo: 3 }]], ['WHERE ID = :id', [{ ID: 2, PERMITIR_TODAS_EMPRESAS: 'N' }]]]);
		expect((await servico.ler(2)).empresas).toEqual([1, 3]);
	});
});

describe('gravação', () => {
	const cadastros = (extra = []) => banco([...extra, ['TOKEN_HASH = :h OR TOKEN = :token', []], ['integracao_demander', [{ codigo: 1, nome: 'LOJA' }]]]);
	const pedido = (mais = {}) => ({ descricao: 'Loja', token: TOKEN, ...mais });

	test('novo: insere o principal com o hash e os padrões do desktop, sem mexer nas listas', async () => {
		cadastros();
		const r = await servico.salvar(0, pedido());
		expect(b.emTransacao).toHaveBeenCalled();
		expect(r).toMatchObject({ id: 9, novo: true, logs: [['1', 'PARAMETRO MaestriaTech API 9/Loja']] });
		expect(r.token).toBeUndefined();
		const [sqlIns, cols] = b.inserir.mock.calls[0];
		expect(sqlIns).toMatch(/INSERT INTO dp_principal.parametro_api_sax \(/);
		expect(cols).toMatchObject({ TOKEN, TIPO: 'APLICACAO', DESCRICAO: 'Loja', TOKEN_HASH: integracao.hash(TOKEN), TOKEN_PREFIXO: TOKEN.slice(0, 8), ...c.PADROES_DESKTOP });
		expect(cols).not.toHaveProperty('PERMITIR_TODAS_EMPRESAS');
		expect(b.executar).not.toHaveBeenCalled();
		expect(JSON.stringify(r.depois)).not.toContain(TOKEN);
	});

	test('empresa da Demander: uma só, todas (0) e recusa a que não tem a integração', async () => {
		cadastros();
		const r = await servico.salvar(0, pedido({ usuario: 'demander', senha: 's', empresa_demander: 1 }));
		const chamadas = () => b.executar.mock.calls.map(([s, rep]) => [s, rep]);
		expect(chamadas()[0]).toEqual([expect.stringMatching(/SET PERMITIR_TODAS_EMPRESAS/), { id: 9, todas: 'N' }]);
		expect(chamadas()[2]).toEqual([expect.stringMatching(/INSERT INTO dp_principal.parametro_api_sax_empresas/), { id: 9, empresa: 1 }]);
		expect(r.depois).toMatchObject({ usuario: 'demander', empresas: '1' });
		b.executar.mockClear();
		expect((await servico.salvar(0, pedido({ empresa_demander: 0 }))).depois.empresas).toBe('Todas');
		expect(chamadas()).toHaveLength(2);
		b.inserir.mockClear();
		await expect(servico.salvar(0, pedido({ empresa_demander: 8 }))).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/empresa 8 não tem a integração Demander ativa/) });
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('novo de integração: confere o usuário, gera o token e, sem a coluna TOKEN_CIFRADO, grava só o hash', async () => {
		cadastros([['FROM dp_publico.cad_vend WHERE CODIGO', [{ CODIGO: 7, INTEGRACAO: 'S' }]]]);
		const r = await servico.salvar(0, { descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7 });
		expect(regras.TOKEN_VALIDO.test(r.token)).toBe(true);
		const [, cols] = b.inserir.mock.calls[0];
		expect(cols).toMatchObject({ TIPO: 'INTEGRACAO', TOKEN: null, TOKEN_HASH: integracao.hash(r.token), COLABORADOR_ID: 7 });
	});

	test('novo de integração com colaborador comum: 422', async () => {
		cadastros([['FROM dp_publico.cad_vend WHERE CODIGO', [{ CODIGO: 7, INTEGRACAO: 'N' }]]]);
		const erro = await servico.salvar(0, { descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7 }).catch((e) => e);
		expect(erro.status).toBe(422);
		expect(erro.message).toMatch(/não é um usuário de integração/);
	});

	test('alterar: trava, atualiza sem mexer na senha nem no token e registra o antes', async () => {
		cadastros([['FROM dp_principal.parametro_api_sax WHERE ID = :id FOR UPDATE', [{ ID: 2, DESCRICAO: 'APP', TOKEN, PASSWORD: 'x', USERNAME: 'demander', PERMITIR_TODAS_EMPRESAS: 'S', TIPO: 'APLICACAO' }]]]);
		const r = await servico.salvar(2, pedido({ fila_ativa: 'N', faturamento: [] }));
		expect(b.executar).toHaveBeenCalledTimes(1);
		const [sqlUp, rep] = b.executar.mock.calls[0];
		expect(sqlUp).not.toMatch(/FILA|SITUACOES|IDENTIFICACAO|USERNAME|EMPRESAS/);
		expect(sqlUp).toMatch(/WHERE ID = :ID_ATUAL/);
		expect(sqlUp).not.toMatch(/PASSWORD/);
		expect(sqlUp).not.toMatch(/ TOKEN = |TOKEN_HASH/);
		expect(rep.ID_ATUAL).toBe(2);
		expect(r).toMatchObject({ id: 2, novo: false, senha_alterada: false, logs: [['2', 'PARAMETRO MaestriaTech API 2/Loja']] });
		expect(r.antes.descricao).toBe('APP');
		expect(r.depois).toMatchObject({ usuario: r.antes.usuario, empresas: r.antes.empresas });
	});

	test('alterar um inexistente: 404', async () => {
		cadastros();
		await expect(servico.salvar(5, pedido())).rejects.toMatchObject({ status: 404 });
	});

	test('token usado por outro parâmetro: 409 e nada gravado', async () => {
		cadastros([['TOKEN_HASH = :h OR TOKEN = :token', [{ ID: 1 }]]]);
		await expect(servico.salvar(0, pedido())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/parâmetro 1/) });
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('excluir apaga as filhas que existem na base (inclusive a antiga de setores) e o principal', async () => {
		banco([['FOR UPDATE', [{ ID: 4, DESCRICAO: 'APP', TOKEN }]], ['information_schema.TABLES', c.TABELAS_FILHAS.filter((t) => t !== 'parametro_api_sax_centro_custo').map((nome) => ({ nome }))]]);
		const r = await servico.excluir(4);
		const sqls = b.executar.mock.calls.map(([s]) => s);
		expect(sqls).toHaveLength(c.TABELAS_FILHAS.length);
		expect(sqls).toContain('DELETE FROM dp_principal.parametro_api_sax_setor WHERE PARAMETRO_API_SAX_ID = :id');
		expect(sqls.some((s) => s.includes('centro_custo'))).toBe(false);
		expect(sqls[sqls.length - 1]).toBe('DELETE FROM dp_principal.parametro_api_sax WHERE ID = :id');
		expect(r.logs).toEqual([['3', 'PARAMETRO MaestriaTech API 4/APP']]);
	});

	test('novo token de integração: o anterior vale 7 dias e o novo fica só com o hash', async () => {
		banco([['FOR UPDATE', [{ ID: 5, DESCRICAO: 'Loja', TIPO: 'INTEGRACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{ TOKEN_ANTERIOR_ATE: '2026-12-17 10:00:00' }]]]);
		const r = await servico.gerarNovoToken(5);
		expect(regras.TOKEN_VALIDO.test(r.token)).toBe(true);
		const [sql, rep] = b.executar.mock.calls[0];
		expect(sql).toMatch(/INTERVAL 7 DAY/);
		expect(rep).toMatchObject({ TOKEN: null, TOKEN_HASH: integracao.hash(r.token), anterior: 'velho', id: 5 });
		expect(r.anterior_ate).toBe('2026-12-17 10:00:00');
	});

	test('novo token de aplicação: troca o texto na hora, sem prazo do anterior', async () => {
		banco([['FOR UPDATE', [{ ID: 2, DESCRICAO: 'APP', TIPO: 'APLICACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{ TOKEN_ANTERIOR_ATE: null }]]]);
		const r = await servico.gerarNovoToken(2);
		const [, rep] = b.executar.mock.calls[0];
		expect(rep).toMatchObject({ TOKEN: r.token, anterior: null });
	});

	test('ver token: o guardado em texto sai; o cifrado, 409', async () => {
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ID: 2, DESCRICAO: 'APP', TOKEN }]]]);
		expect((await servico.lerToken(2)).token).toBe(TOKEN);
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ID: 3, DESCRICAO: 'Loja', TOKEN: null }]]]);
		await expect(servico.lerToken(3)).rejects.toMatchObject({ status: 409 });
	});

	test('com a coluna TOKEN_CIFRADO: o token de integração é guardado cifrado e volta em lerToken', async () => {
		temColuna.mockResolvedValue(true);
		banco([['FOR UPDATE', [{ ID: 5, DESCRICAO: 'Loja', TIPO: 'INTEGRACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{}]]]);
		const r = await servico.gerarNovoToken(5);
		const [sql, rep] = b.executar.mock.calls[0];
		expect(sql).toMatch(/TOKEN_CIFRADO = :TOKEN_CIFRADO/);
		expect(rep.TOKEN).toBeNull();
		expect(rep.TOKEN_CIFRADO).not.toContain(r.token);
		expect(rep.TOKEN_CIFRADO.length).toBeLessThanOrEqual(255);
		expect(r.ver_depois).toBe(true);

		const linha = { ID: 5, DESCRICAO: 'Loja', TOKEN: null, TOKEN_CIFRADO: rep.TOKEN_CIFRADO, TOKEN_HASH: rep.TOKEN_HASH };
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO, TOKEN_CIFRADO', [linha]]]);
		expect((await servico.lerToken(5)).token).toBe(r.token);
		// Token trocado depois (hash diferente) ou SECRET trocado: não mostra
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ...linha, TOKEN_HASH: 'outro' }]]]);
		await expect(servico.lerToken(5)).rejects.toMatchObject({ status: 409 });
		process.env.SECRET = 'outro-segredo';
		expect(segredo.decifrar(rep.TOKEN_CIFRADO, rep.TOKEN_HASH)).toBeNull();
	});

	test('com a coluna: token de aplicação continua em texto e sem cifra; incluir integração grava cifrado', async () => {
		temColuna.mockResolvedValue(true);
		banco([['FOR UPDATE', [{ ID: 2, DESCRICAO: 'APP', TIPO: 'APLICACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{}]]]);
		await servico.gerarNovoToken(2);
		expect(b.executar.mock.calls[0][1].TOKEN_CIFRADO).toBeNull();
		cadastros([['FROM dp_publico.cad_vend WHERE CODIGO', [{ CODIGO: 7, INTEGRACAO: 'S' }]]]);
		const r = await servico.salvar(0, { descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7 });
		const [sql, cols] = b.inserir.mock.calls[0];
		expect(sql).toMatch(/TOKEN_CIFRADO/);
		expect(segredo.decifrar(cols.TOKEN_CIFRADO, cols.TOKEN_HASH)).toBe(r.token);
	});

	test('converter: cria o usuário com as permissões que quem converte pode dar e as filiais do token', async () => {
		const linha = { ID: 4, DESCRICAO: 'Loja', TIPO: 'APLICACAO', PERMITIR_TODAS_EMPRESAS: 'N', CLIENTE_GET: 'S', CLIENTE_POST: 'S', FORNECEDOR_GET: 'S' };
		banco([['FOR UPDATE', [linha]], ['FROM dp_principal.parametro_api_sax_empresas', [{ f: 1 }, { f: 3 }]]]);
		b.inserir.mockResolvedValue(50);
		const r = await servico.converter(4, { nome: 'Integração loja' }, {
			podeConceder: async (codigo) => codigo !== '001.02', filiaisDeQuemConverte: [1], supervisor: false,
		});
		expect(r).toMatchObject({ colaborador: 50, criado: true, concedidas: ['001.01', '002.01'], nao_concedidas: ['001.02'], filiais: [1], supervisor: false });
		const [sqlColab, repColab] = b.inserir.mock.calls[0];
		expect(sqlColab).toMatch(/INSERT INTO dp_publico.cad_vend/);
		expect(sqlColab).toMatch(/'S', 'N', 'N', 'N', 'S'/);
		expect(repColab.nome).toBe('Integração loja');
		const sqls = b.executar.mock.calls.map(([s, rep]) => [s, rep]);
		expect(sqls.find(([s]) => s.includes('INSERT IGNORE INTO dp_principal.permissoes'))[1].codigos).toEqual(['001.01', '002.01']);
		expect(sqls.find(([s]) => s.includes('usuario_filial'))[1]).toMatchObject({ colaborador: 50, f0: 1 });
		expect(sqls.find(([s]) => s.includes("SET TIPO = 'INTEGRACAO'"))[1]).toMatchObject({ colaborador: 50, id: 4 });
	});

	test('converter: token com tudo marcado vira supervisor só se quem converte é supervisor; o 1 não converte', async () => {
		const tudo = Object.fromEntries(c.COLUNAS_PERMISSAO.map((k) => [k, 'S']));
		banco([['FOR UPDATE', [{ ID: 4, DESCRICAO: 'Loja', TIPO: 'APLICACAO', ...tudo }]], ['FROM dp_principal.empresas', [{ f: 1 }]]]);
		const r = await servico.converter(4, {}, { podeConceder: async () => true, filiaisDeQuemConverte: null, supervisor: true });
		expect(r.supervisor).toBe(true);
		expect(b.executar.mock.calls.some(([s]) => s.includes("SET SUPERVISOR = 'S'"))).toBe(true);
		banco([['FOR UPDATE', [{ ID: 1, TIPO: 'APLICACAO' }]]]);
		await expect(servico.converter(1, {}, { podeConceder: async () => true, supervisor: true })).rejects.toMatchObject({ status: 409 });
	});

	test('o parâmetro 1 (MaestriaTech e aplicativo) não é excluído', async () => {
		banco([['FOR UPDATE', [{ ID: 1, DESCRICAO: 'E-COMMERCE', TOKEN }]]]);
		await expect(servico.excluir(1)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/SAX Web e pelo aplicativo/) });
		expect(b.executar).not.toHaveBeenCalled();
	});
});

describe('controller', () => {
	test('sem a permissão: 403 com o caminho e a função', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.excluir({ params: { id: '4' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '470.04', message: expect.stringMatching(/470 - API SAX &gt; Marcar Excluir \(470\.04\)/) });
	});

	test('token: gera sem gravar (resposta fora do filtro de credenciais)', async () => {
		const res = resposta();
		await controller.token({ userId: 1 }, res);
		expect(res.corpo.token).toHaveLength(51);
		expect(res.type).toHaveBeenCalledWith('json');
		expect(b.inserir).not.toHaveBeenCalled();
	});

	const comToken = () => banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ID: 2, DESCRICAO: 'Loja', TOKEN }]], ["SUPERVISOR = 'S'", [{ CODIGO: 1 }, { CODIGO: 8 }]]]);
	const nadaFeito = () => {
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(notificacao.criar).not.toHaveBeenCalled();
	};

	test.each([
		['quem não é supervisor, mesmo com a 470.05', { supervisor: 'N' }],
		['supervisor acessando como outro colaborador', { supervisor: 'S', acessadoPor: { codigo: 3 } }],
		['token de integração de um usuário supervisor', { supervisor: 'S', integracao: { id: 5 } }],
	])('ver token: 403 para %s', async (_, quem) => {
		comToken();
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, body: { senha: 'x' }, ...quem }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.token).toBeUndefined();
		expect(senhas.confirmar).not.toHaveBeenCalled();
		nadaFeito();
	});

	test('ver token: senha errada 422, sem token, histórico nem aviso', async () => {
		comToken();
		senhas.confirmar.mockRejectedValue(new senhas.ErroSenha(422, 'Senha incorreta.'));
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, supervisor: 'S', body: { senha: 'x' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo).toEqual({ message: 'Senha incorreta.', campo: 'senha' });
		nadaFeito();
	});

	test('ver token: supervisor com a senha recebe o token; fica no histórico e avisa todos os supervisores', async () => {
		comToken();
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, supervisor: 'S', body: { senha: 'certa' } }, res);
		expect(senhas.confirmar).toHaveBeenCalledWith(expect.anything(), 'certa');
		expect(res.corpo).toEqual({ token: TOKEN });
		const reg = auditoria.registrar.mock.calls[0][1];
		expect(reg).toMatchObject({ tabela: 'parametro_api_sax', registroId: 2, acao: 'A', depois: { token: 'visualizado por Ana' } });
		expect(notificacao.criar.mock.calls.map(([u]) => u)).toEqual([1, 8]);
		expect(JSON.stringify([auditoria.registrar.mock.calls[0][1], notificacao.criar.mock.calls])).not.toContain(TOKEN);
	});

	test('ver token: acesso restrito identificado pelo e-mail; falha no sino não impede', async () => {
		comToken();
		notificacao.criar.mockRejectedValueOnce(new Error('sem tabela'));
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, supervisor: 'S', restrito: true, restritoUsuario: 'suporte@exemplo.com', body: { senha: 'x' } }, res);
		erro.mockRestore();
		expect(res.corpo.token).toBe(TOKEN);
		expect(auditoria.registrar.mock.calls[0][1].depois.token).toBe('visualizado por Acesso restrito (suporte@exemplo.com)');
	});

	test('o formulário recebe se pode ver o token (campos que passam pelo filtro de credenciais)', async () => {
		const { semCredenciais } = require('../../utils/credenciais');
		banco([['SELECT * FROM dp_principal.parametro_api_sax', [{ ID: 2, DESCRICAO: 'APP', TOKEN }]]]);
		for (const [quem, pode] of [[{ supervisor: 'S' }, true], [{ supervisor: 'N' }, false]]) {
			const res = resposta();
			await controller.ver({ params: { id: '2' }, userId: 1, ...quem }, res);
			expect(semCredenciais(res.corpo)).toMatchObject({ pode_mostrar: true, pode_ver: pode });
			expect(JSON.stringify(res.corpo)).not.toContain(TOKEN);
		}
		const res = resposta();
		await controller.opcoes({ userId: 1 }, res);
		expect(semCredenciais(res.corpo)).toHaveProperty('ver_depois', false);
	});

	test('gerar token exige 470.05', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '470.05');
		const res2 = resposta();
		await controller.novoToken({ params: { id: '2' }, userId: 1 }, res2);
		expect(res2.statusCode).toBe(403);
	});

	test('incluir: 201, auditoria sem a senha em claro e log do desktop', async () => {
		banco([['TOKEN_HASH = :h OR TOKEN = :token', []]]);
		const res = resposta();
		await controller.novo({ body: { descricao: 'Loja', token: TOKEN, senha: 'segredo' }, userId: 1 }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toEqual({ message: 'Parâmetro da API cadastrado com sucesso!', id: 9 });
		const reg = auditoria.registrar.mock.calls[0][1];
		expect(reg).toMatchObject({ tabela: 'parametro_api_sax', registroId: 9, acao: 'I' });
		expect(reg.depois.senha).toBe('alterada');
		expect(JSON.stringify(reg)).not.toContain('segredo');
		expect(JSON.stringify(reg)).not.toContain(TOKEN);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'PARAMETRO MaestriaTech API 9/Loja');
	});

	test('erros de validação viram 422 com a lista; id inválido, 404', async () => {
		const res = resposta();
		await controller.novo({ body: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Informe a descrição.');
		const res2 = resposta();
		await controller.ver({ params: { id: 'abc' }, userId: 1 }, res2);
		expect(res2.statusCode).toBe(404);
	});

	test('erro inesperado do banco: 500 sem detalhes', async () => {
		b.consultar.mockRejectedValue(new Error('conexão caiu'));
		const res = resposta();
		const log = jest.spyOn(console, 'error').mockImplementation(() => {});
		await controller.index({ query: {}, userId: 1 }, res);
		log.mockRestore();
		expect(res.statusCode).toBe(500);
		expect(res.corpo).toEqual({ message: 'Erro ao carregar os parâmetros da API.' });
	});
});
