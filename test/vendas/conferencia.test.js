/*
 * Conferência do SAX Separação pela API (/conferencia): trava (duas aberturas, vencida, retomada, celular × Windows),
 * 409 de concorrência, gravação idempotente, permissões, filial, às cegas e a observação dos volumes. Sem banco: o
 * SQL vai para um banco simulado em memória (só as consultas que o serviço usa).
 * Rodar: npx jest test/vendas/conferencia
 */

const banco = {};
let agora = 0; // relógio do banco simulado (ms)

function novoBanco() {
	agora = Date.UTC(2026, 10, 17, 15, 0, 0);
	Object.assign(banco, {
		empresas: { 1: { FILIAL: 1, NOME_FANTASIA: 'Demo', SETOR_PADRAO_SEPAR_PED: 0, STATUS_PEDIDO_SEPAR_FINALIZADA: 7, ESTOQUE_ZERADO: 'N', DECIMAL_PROD_QTDE_VENDAS: 2, ATIVO: 'S' } },
		empresaParametros: { 1: { habilitar_separacao_caixa: 'N', nomenclatura_caixa: 'Carrinho', conferencia_aceita_digitacao: 'S', conferencia_cega: 'N' } },
		statusConferencia: [],
		cadOrca: { 100: { CODIGO: 100, TIPO: '1', SITUACAO: 'AI', SIT_SEPAR: 'N', SETOR: 0, FILIAL: 1, CLIENTE: 5, STATUS: 3, OBSERVACOES: 'Frágil', OBSERVACOES2: '', INFO_ENTREGA: '', CLIENTE_NOME: 'Cliente Demo', STATUS_NOME: 'Liberado' } },
		proOrca: {
			100: [
				{ SEQUENCIA: 1, PRODUTO: 10, UNIDADE: 'UN', FATOR_QTDE: 1, QUANTIDADE: 2, QTDE_SEPARADA: 0, QTDE_MOV: 0, QTDE_FATURADA: 0, NUM_FABRICANTE: '789001', NUM_ORIGINAL: '', OUTRO_COD: '', DESCRICAO: 'Parafuso', CONTR_LOTE_SERIE: 'N', ATIVO: 'S' },
				{ SEQUENCIA: 2, PRODUTO: 11, UNIDADE: 'UN', FATOR_QTDE: 1, QUANTIDADE: 3, QTDE_SEPARADA: 1, QTDE_MOV: 0, QTDE_FATURADA: 0, NUM_FABRICANTE: '789002', NUM_ORIGINAL: '', OUTRO_COD: '', DESCRICAO: 'Porca', CONTR_LOTE_SERIE: 'N', ATIVO: 'S' },
			],
		},
		estoque: { 10: 100, 11: 100 },
		travas: {},
		sessoes: {},
		proxSessao: 500,
		autorizacoes: {},
		diferencas: [],
		logs: [],
		volumes: [],
		gravados: { cadOrca: [], proOrca: [] },
		gl: null, // GET_LOCK de estação antiga
	});
}

const dt = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const travaLinha = (t) => (t ? [{ ...t, INICIO: dt(t.INICIO), ULTIMO_SINAL: dt(t.ULTIMO_SINAL), VALIDADE: dt(t.VALIDADE), VALIDA: t.VALIDADE > agora ? 1 : 0 }] : []);

function mockRotear(sql, r = {}, tipo) {
	const s = String(sql).replace(/\s+/g, ' ');
	const insert = (id) => (tipo === 'INSERT' ? [id, 1] : [{ insertId: id, affectedRows: 1 }, { insertId: id, affectedRows: 1 }]);
	const ok = (n = 1) => [{ affectedRows: n }, { affectedRows: n }];
	// trava
	if (/FROM demo_principal\.separacao_trava WHERE ORCAMENTO IN/.test(s)) return Object.values(banco.travas).filter((t) => r.lista.includes(t.ORCAMENTO) && t.VALIDADE > agora).map((t) => travaLinha(t)[0]);
	if (/^SELECT .*FROM demo_principal\.separacao_trava WHERE ORCAMENTO = :p/.test(s)) return travaLinha(banco.travas[r.p]);
	if (/^SELECT .*FROM demo_principal\.separacao_trava WHERE SESSAO_ID = :s/.test(s)) return travaLinha(Object.values(banco.travas).find((t) => t.SESSAO_ID === r.s));
	if (/^DELETE FROM demo_principal\.separacao_trava WHERE ORCAMENTO/.test(s)) { delete banco.travas[r.p]; return ok(); }
	if (/^DELETE FROM demo_principal\.separacao_trava WHERE SESSAO_ID/.test(s)) { for (const k of Object.keys(banco.travas)) if (banco.travas[k].SESSAO_ID === r.s) delete banco.travas[k]; return ok(); }
	if (/^INSERT INTO demo_principal\.separacao_trava/.test(s)) {
		if (banco.travas[r.pedido]) throw new Error('Duplicate entry');
		banco.travas[r.pedido] = { ORCAMENTO: r.pedido, SESSAO_ID: r.sessao, CHAVE: r.chave, EMPRESA_ID: r.empresa, USUARIO_ID: r.usuario, APELIDO: r.apelido, ESTACAO: r.estacao, INICIO: agora, ULTIMO_SINAL: agora, VALIDADE: agora + r.validade * 1000, DADOS: r.dados };
		return ok();
	}
	if (/^UPDATE demo_principal\.separacao_trava SET ULTIMO_SINAL/.test(s)) { const t = Object.values(banco.travas).find((x) => x.SESSAO_ID === r.s); t.ULTIMO_SINAL = agora; t.VALIDADE = agora + r.v * 1000; return ok(); }
	if (/^UPDATE demo_principal\.separacao_trava SET DADOS/.test(s)) { Object.values(banco.travas).find((x) => x.SESSAO_ID === r.s).DADOS = r.d; return ok(); }
	// sessões
	if (/^INSERT INTO demo_xlog\.separacao_sessao/.test(s)) { const id = banco.proxSessao++; banco.sessoes[id] = { ID: id, ORCAMENTO: r.p, EMPRESA_ID: r.empresa, USUARIO_ID: r.usuario, APELIDO: r.apelido, ESTACAO: r.estacao, RESULTADO: 'A', LEITURAS: 0, OCORRENCIAS: 0 }; return insert(id); }
	if (/^UPDATE demo_xlog\.separacao_sessao SET RESULTADO = 'C'/.test(s)) { Object.values(banco.sessoes).filter((x) => x.ORCAMENTO === r.p && x.RESULTADO === 'A').forEach((x) => { x.RESULTADO = 'C'; }); return ok(); }
	if (/^UPDATE demo_xlog\.separacao_sessao SET FIM = NOW\(\), RESULTADO = :res/.test(s)) { Object.assign(banco.sessoes[r.id], { RESULTADO: r.res, ID_GRAVACAO: r.g, RESPOSTA: r.r, LEITURAS: r.l }); return ok(); }
	if (/^UPDATE demo_xlog\.separacao_sessao SET FIM = NOW\(\), RESULTADO = 'C'/.test(s)) { banco.sessoes[r.id].RESULTADO = 'C'; return ok(); }
	if (/^UPDATE demo_xlog\.separacao_sessao SET LEITURAS/.test(s)) { Object.assign(banco.sessoes[r.id], { LEITURAS: r.l, OCORRENCIAS: r.o }); return ok(); }
	if (/SELECT ID_GRAVACAO, RESPOSTA FROM demo_xlog\.separacao_sessao/.test(s)) return banco.sessoes[r.id] ? [banco.sessoes[r.id]] : [];
	if (/FROM demo_xlog\.separacao_sessao WHERE ID = :id AND TIPO_PEDIDO/.test(s)) return banco.sessoes[r.id] ? [banco.sessoes[r.id]] : [];
	if (/FROM demo_xlog\.separacao_sessao/.test(s)) return [];
	// autorizações e diferenças
	if (/^INSERT INTO demo_xlog\.conferencia_autorizacao/.test(s)) { banco.autorizacoes[r.jti] = { ...r, USADA: null }; return ok(); }
	if (/^UPDATE demo_xlog\.conferencia_autorizacao/.test(s)) { const a = banco.autorizacoes[r.jti]; if (!a || a.USADA) return ok(0); a.USADA = agora; return ok(); }
	if (/^INSERT INTO demo_xlog\.conferencia_diferenca/.test(s)) { banco.diferencas.push({ ...r }); return ok(); }
	if (/^INSERT INTO demo_xlog\.log /.test(s)) { banco.logs.push(r.historico); return ok(); }
	if (/^\s*INSERT INTO demo_xlog\.log_status/.test(s)) { banco.logs.push(`STATUS ${r.st ?? r.status}`); banco.historicosStatus = [...(banco.historicosStatus || []), r.historico]; return ok(); }
	// rotina única da troca de status (services/vendas/status_pedido.js)
	if (/SELECT STATUS AS status FROM demo_principal\.cad_orca WHERE CODIGO = :c FOR UPDATE/.test(s)) return banco.cadOrca[r.c] ? [{ status: banco.cadOrca[r.c].STATUS || 0 }] : [];
	if (/^\s*UPDATE demo_principal\.cad_orca SET STATUS = :s WHERE CODIGO = :c/.test(s)) { if (banco.cadOrca[r.c]) banco.cadOrca[r.c].STATUS = r.s; return ok(); }
	if (/SELECT TRIM\(DESCRICAO\) AS d FROM demo_publico\.cad_status/.test(s)) return [{ d: `Status ${r.c}` }];
	// empresa e parâmetros
	if (/FROM demo_principal\.parametros LIMIT 1/.test(s)) return [{ SEPAR_SUPERIOR: 'N', SEPARACAO_ESTOQUE_CODIGO_BARRA: 'N', PERMITE_DIGITACAO_SEPARACAO: 'S' }];
	if (/FROM demo_principal\.empresas WHERE FILIAL = :f/.test(s)) return banco.empresas[r.f] ? [banco.empresas[r.f]] : [];
	if (/FROM demo_principal\.empresa_parametros WHERE empresa_id/.test(s)) return banco.empresaParametros[r.f] ? [banco.empresaParametros[r.f]] : [];
	if (/integracao_datafrete/.test(s)) return [{ CARACTERISTICA_UNIDADEMEDIDA: 'CENTIMETRO' }];
	if (/empresa_param_status_conferencia/.test(s)) return banco.statusConferencia.map((x) => ({ status_id: x }));
	if (/FROM demo_publico\.cad_vend WHERE CODIGO/.test(s)) return [{ APELIDO: { 2: 'Carla', 3: 'Bruno', 9: 'Supervisor' }[r.id] || `U${r.id}`, NOME: '' }];
	if (/FROM demo_principal\.setores/.test(s)) return [{ NOME: 'Expedição' }];
	// pedido
	if (/SELECT CODIGO FROM demo_principal\.cad_orca WHERE CODIGO = :p FOR UPDATE/.test(s)) return banco.cadOrca[r.p] ? [{ CODIGO: r.p }] : [];
	if (/FROM demo_principal\.cad_orca o LEFT JOIN demo_publico\.cad_clie cl ON cl\.CODIGO = o\.CLIENTE LEFT JOIN demo_publico\.cad_status st ON st\.CODIGO = o\.STATUS WHERE o\.CODIGO/.test(s)) return banco.cadOrca[r.p] ? [banco.cadOrca[r.p]] : [];
	if (/SELECT SITUACAO, SIT_SEPAR, STATUS, SETOR FROM demo_principal\.cad_orca/.test(s)) return banco.cadOrca[r.p] ? [banco.cadOrca[r.p]] : [];
	if (/FROM demo_principal\.cad_orca o/.test(s)) return []; // lista (outros pedidos do cliente)
	if (/FROM demo_principal\.cad_comp/.test(s)) return [];
	if (/IS_USED_LOCK/.test(s)) return [{ conexao: banco.gl }];
	if (/FROM demo_principal\.pro_orca PD/.test(s)) return banco.proOrca[r.p].map((x) => ({ ...x }));
	if (/SELECT SEQUENCIA, QUANTIDADE, QTDE_MOV, QTDE_SEPARADA FROM demo_principal\.pro_orca/.test(s)) return banco.proOrca[r.p].map((x) => ({ ...x }));
	if (/^UPDATE demo_principal\.cad_orca SET SIT_SEPAR/.test(s)) { banco.gravados.cadOrca.push({ ...r }); banco.cadOrca[r.p].SIT_SEPAR = r.sit; return ok(); }
	if (/^UPDATE demo_principal\.cad_orca/.test(s)) return ok();
	if (/^UPDATE demo_principal\.pro_orca SET QTDE_SEPARADA/.test(s)) { banco.gravados.proOrca.push({ s: r.s, v: r.v / 100000 }); return ok(); }
	// estoque e códigos
	if (/FROM demo_principal\.prod_setor/.test(s)) return [{ ESTOQUE: banco.estoque[r.p] }];
	if (/FROM demo_publico\.unid_prod WHERE PRODUTO = :p AND PADR_SAI/.test(s)) return [];
	if (/cad_prod_referencia|FROM demo_publico\.unid_prod/.test(s)) return [];
	// volumes
	if (/SELECT MIN\(ID\) AS ID FROM demo_principal\.cotacao_frete_pedido/.test(s)) return [{ ID: null }];
	if (/^INSERT INTO demo_principal\.cotacao_frete_pedido/.test(s)) return insert(70);
	if (/^DELETE FROM demo_principal\.item_cotacao_frete_pedido/.test(s)) return ok();
	if (/^INSERT INTO demo_principal\.item_cotacao_frete_pedido/.test(s)) { banco.volumes.push({ ...r }); return ok(); }
	if (/etiqueta_modelo/.test(s)) return [];
	// Nextop (separação de pedidos com leitor)
	if (/FROM demo_principal\.integracao_nextop/.test(s)) return banco.nextop ? [banco.nextop] : [];
	if (/SELECT TRIM\(NOME\) NOME, TRIM\(CPF\) CPF FROM demo_publico\.cad_clie/.test(s)) return [{ NOME: 'Cliente Exemplo', CPF: '123.456.789-09' }];
	if (/SELECT SEQUENCIA, UNITARIO FROM demo_principal\.pro_orca/.test(s)) return (banco.proOrca[r.p] || []).map((i, n) => ({ SEQUENCIA: i.SEQUENCIA, UNITARIO: 10.5 + n }));
	throw new Error(`SQL não simulado: ${s.slice(0, 160)}`);
}

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, o = {}) => mockRotear(sql, o.replacements || {}, o.type)),
	transaction: jest.fn(async () => ({ commit: jest.fn(async () => {}), rollback: jest.fn(async () => {}) })),
}));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo', multiEmpresa: () => false }));
const mockPermissoes = {};
jest.mock('../../utils/helper.util', () => ({
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	verificarPermissao: jest.fn(async (p, u) => !!(mockPermissoes[u] || []).includes(p)),
}));
const mockFiliais = { valor: null };
jest.mock('../../utils/filiais_usuario', () => ({
	liberada: jest.fn(async (req, f) => mockFiliais.valor === null || mockFiliais.valor.includes(Number(f))),
	condicao: jest.fn(async () => ''),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
const mockCelular = { separando: null };
jest.mock('../../services/vendas/movimento_pro_orca', () => ({
	separacaoNoAplicativo: jest.fn(async () => mockCelular.separando),
	anotarObservacao: jest.fn(async () => {}),
	dataHoraBr: (d) => {
		const z = (n) => String(n).padStart(2, '0');
		return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} ${z(d.getHours())}:${z(d.getMinutes())}`;
	},
}));
jest.mock('../../services/vendas/caixa_padrao', () => ({
	ativas: jest.fn(async () => [{ id: 4, empresa_id: 1, codigo: '7', nome: 'Nº 7', comprimento: 57, largura: 40, altura: 30, tara: 0.4, descricao: 'Nº 7 (57 × 40 × 30 cm)' }]),
}));
jest.mock('../../services/vendas/colaborador_acesso', () => ({ verificarLogin: jest.fn() }));

process.env.SECRET = 'segredo-de-teste';
const movimento = require('../../services/vendas/movimento_pro_orca');
const acesso = require('../../services/vendas/colaborador_acesso');
const auditoria = require('../../utils/auditoria');
const conferencia = require('../../services/vendas/conferencia');

const req = (usuario = 2, estacao = 'ESTACAO-1', extra = {}) => ({ userId: usuario, supervisor: 'N', restrito: false, headers: { 'x-estacao': estacao, 'x-versao-app': '2.0.0' }, ...extra });
const abrir = (r, corpo = {}) => conferencia.abrir(r, { empresa: 1, pedido: 100, ...corpo });
const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('esperava erro'); };

beforeEach(() => {
	novoBanco();
	jest.clearAllMocks();
	mockCelular.separando = null;
	mockFiliais.valor = null;
	for (const k of Object.keys(mockPermissoes)) delete mockPermissoes[k];
	mockPermissoes[2] = ['019.35', '433.113'];
	mockPermissoes[3] = ['019.35'];
	mockPermissoes[9] = ['580.02', '580.04'];
});

describe('permissões e filial', () => {
	test('sem 019.35: 403 com o caminho da permissão', async () => {
		mockPermissoes[2] = [];
		const e = await erro(abrir(req()));
		expect(e.status).toBe(403);
		expect(e.codigo).toBe('sem_permissao');
		expect(e.message).toMatch(/Configurar Permissões.*019\.35/);
	});
	test('empresa não liberada ao usuário: 403 e nada é aberto', async () => {
		mockFiliais.valor = [2];
		const e = await erro(abrir(req()));
		expect(e.status).toBe(403);
		expect(e.codigo).toBe('filial_nao_liberada');
		expect(Object.keys(banco.travas)).toHaveLength(0);
	});
	test('contexto devolve os parâmetros da digitação e às cegas e a 580.05', async () => {
		mockPermissoes[2].push('580.05');
		banco.empresaParametros[1].conferencia_aceita_digitacao = 'N';
		const ctx = await conferencia.contexto(req(), 1);
		expect(ctx.empresa.conferencia_aceita_digitacao).toBe(false);
		expect(ctx.empresa.conferencia_cega).toBe(false);
		expect(ctx.permissoes['580.05']).toBe(true);
		expect(ctx.pode_digitar_codigo).toBe(true);
		expect(ctx.caixas_padrao[0]).toMatchObject({ id: 4, nome: 'Nº 7', comprimento: 57 });
		expect(ctx.trava).toEqual({ sinal_s: 30, validade_s: 120 });
	});
	test('fora dos status: 422 na lista; no F4 sem a 580.04, 403 autorizável; com autorização de outro usuário, abre', async () => {
		banco.statusConferencia = [1];
		expect((await erro(abrir(req()))).codigo).toBe('fora_dos_status');
		const e = await erro(abrir(req(), { somente_status: false }));
		expect(e.status).toBe(403);
		expect(e.dados.autorizavel).toBe(true);
		acesso.verificarLogin.mockResolvedValue({ ok: true, codigo: 9 });
		const aut = await conferencia.autorizar(req(), { usuario: 'super', senha: 'x', permissao: '580.04', pedido: 100 });
		const r = await abrir(req(), { somente_status: false, autorizacao: aut.autorizacao });
		expect(r.autorizado_por).toBe('Supervisor');
		expect(banco.logs.some((l) => /FORA DOS STATUS.*autorizado por Supervisor/.test(l))).toBe(true);
		// uso único
		await conferencia.cancelar(req(), r.sessao_id, { chave: r.trava.chave });
		expect((await erro(abrir(req(), { somente_status: false, autorizacao: aut.autorizacao }))).codigo).toBe('autorizacao_invalida');
	});
	test('autorização: a 580.05 não é autorizável e quem autoriza precisa da permissão', async () => {
		expect((await erro(conferencia.autorizar(req(), { usuario: 'a', senha: 'b', permissao: '580.05', pedido: 100 }))).status).toBe(422);
		acesso.verificarLogin.mockResolvedValue({ ok: true, codigo: 3 });
		expect((await erro(conferencia.autorizar(req(), { usuario: 'bruno', senha: 'b', permissao: '580.02', pedido: 100 }))).status).toBe(403);
		acesso.verificarLogin.mockResolvedValue({ ok: false, mensagem: 'Usuário ou senha inválidos.' });
		expect((await erro(conferencia.autorizar(req(), { usuario: 'x', senha: 'y', permissao: '580.02', pedido: 100 }))).status).toBe(401);
	});
});

describe('Nextop na separação de pedidos', () => {
	test('sem a integração ou sem o envio da separação: nextop null', async () => {
		expect((await abrir(req())).nextop).toBeNull();
	});
	test('integração ligada sem o envio da separação de pedidos: nextop null', async () => {
		banco.nextop = { ID: 1, ATIVO: 'S', SERVIDOR: '192.168.0.10', PORTA: 8090, INTEGRAR_PEDIDO: 'N', CAIXA_PEDIDO_ID: 0 };
		expect((await abrir(req())).nextop).toBeNull();
	});
	test('com o envio da separação: caixa dos pedidos, cliente e preços por sequência', async () => {
		banco.nextop = { ID: 1, ATIVO: 'S', SERVIDOR: '192.168.0.10', PORTA: 8091, INTEGRAR_PEDIDO: 'S', CAIXA_PEDIDO_ID: 9 };
		const r = await abrir(req());
		expect(r.nextop).toEqual({
			ativo: true, servidor: '192.168.0.10', porta: 8091, caixa: 9,
			cliente_documento: '12345678909', cliente_nome: 'Cliente Exemplo', precos: { 1: 10.5, 2: 11.5 },
		});
	});
});

describe('trava (um operador por pedido)', () => {
	test('abre com a trava, devolve itens e códigos e os tempos do sinal', async () => {
		const r = await abrir(req());
		expect(r.trava).toMatchObject({ sinal_s: 30, validade_s: 120 });
		expect(r.itens.map((i) => i.qtde_separada)).toEqual([0, 1]);
		expect(r.itens[0]).toMatchObject({ num_fabricante: '789001', referencias: [], embalagens: [] });
		expect(r.pedido.observacoes).toEqual([{ titulo: 'Observação (1)', texto: 'Frágil' }]);
		expect(banco.travas[100]).toMatchObject({ SESSAO_ID: r.sessao_id, USUARIO_ID: 2, ESTACAO: 'ESTACAO-1' });
		expect(banco.sessoes[r.sessao_id].RESULTADO).toBe('A');
	});
	test('duas aberturas: a segunda estação recebe 409 em_uso com quem está conferindo', async () => {
		await abrir(req());
		const e = await erro(abrir(req(3, 'ESTACAO-2')));
		expect(e.status).toBe(409);
		expect(e.codigo).toBe('em_uso');
		expect(e.dados).toMatchObject({ por: 'Carla', estacao: 'ESTACAO-1' });
	});
	test('trava vencida (sem sinal por mais de 120 s) pode ser tomada; a estação antiga perde a trava', async () => {
		const a = await abrir(req());
		agora += 121 * 1000;
		const b = await abrir(req(3, 'ESTACAO-2'));
		expect(banco.travas[100].SESSAO_ID).toBe(b.sessao_id);
		expect(banco.sessoes[a.sessao_id].RESULTADO).toBe('C');
		const e = await erro(conferencia.sinal(req(), a.sessao_id, { chave: a.trava.chave }));
		expect(e.codigo).toBe('trava_perdida');
		const g = await erro(conferencia.gravar(req(), a.sessao_id, { chave: a.trava.chave, id_gravacao: 'g1', itens: [] }));
		expect(g.codigo).toBe('trava_perdida');
	});
	test('sinal renova; vencida e ninguém abriu: o sinal retoma a trava', async () => {
		const a = await abrir(req());
		agora += 60 * 1000;
		await conferencia.sinal(req(), a.sessao_id, { chave: a.trava.chave, leituras: 4 });
		expect(banco.travas[100].VALIDADE).toBe(agora + 120000);
		expect(banco.sessoes[a.sessao_id].LEITURAS).toBe(4);
		agora += 300 * 1000;
		const s = await conferencia.sinal(req(), a.sessao_id, { chave: a.trava.chave });
		expect(s.retomada).toBe(true);
		expect(banco.travas[100].VALIDADE).toBeGreaterThan(agora);
	});
	test('chave errada: 409 trava_perdida', async () => {
		const a = await abrir(req());
		expect((await erro(conferencia.sinal(req(), a.sessao_id, { chave: 'outra' }))).codigo).toBe('trava_perdida');
	});
	test('mesma estação e mesmo usuário reabrem (programa fechado e aberto de novo)', async () => {
		const a = await abrir(req());
		const b = await abrir(req());
		expect(b.retomada).toBe(true);
		expect(banco.travas[100].SESSAO_ID).toBe(b.sessao_id);
		expect(banco.sessoes[a.sessao_id].RESULTADO).toBe('C');
	});
	test('celular separando o pedido: a conferência recebe 409 em_uso (origem APLICATIVO)', async () => {
		mockCelular.separando = { origem: 'APLICATIVO', usuario_id: 3, nome: 'Bruno', desde: new Date(2026, 10, 17, 14, 0) };
		const e = await erro(abrir(req()));
		expect(e.status).toBe(409);
		expect(e.dados.origem).toBe('APLICATIVO');
		expect(e.message).toMatch(/aplicativo de celular por Bruno/);
		expect(movimento.separacaoNoAplicativo).toHaveBeenCalledWith(expect.anything(), 100, 0);
	});
	test('estação com a versão antiga (GET_LOCK): 409 em_uso', async () => {
		banco.gl = 77;
		expect((await erro(abrir(req()))).dados.origem).toBe('SAX_SEPARACAO_ANTIGO');
	});
	test('cancelar solta a trava e repetir não dá erro', async () => {
		const a = await abrir(req());
		expect(await conferencia.cancelar(req(), a.sessao_id, { chave: a.trava.chave })).toEqual({ cancelada: true });
		expect(banco.travas[100]).toBeUndefined();
		expect(banco.sessoes[a.sessao_id].RESULTADO).toBe('C');
		expect((await conferencia.cancelar(req(), a.sessao_id, { chave: a.trava.chave })).cancelada).toBe(false);
	});
	test('supervisor libera trava presa; outro usuário não', async () => {
		await abrir(req());
		expect((await erro(conferencia.liberarTrava(req(3), 100))).status).toBe(403);
		const r = await conferencia.liberarTrava({ ...req(9), supervisor: 'S' }, 100);
		expect(r.liberada).toBe(true);
		expect(banco.travas[100]).toBeUndefined();
	});
});

describe('gravação', () => {
	const gravar = (r, a, corpo = {}) => conferencia.gravar(r, a.sessao_id, { chave: a.trava.chave, id_gravacao: 'g-1', ...corpo });

	test('completa: grava SIT_SEPAR I, quantidades, status, logs, auditoria e solta a trava', async () => {
		const a = await abrir(req());
		const r = await gravar(req(), a, { itens: [{ sequencia: 1, qtde_separada: 2 }, { sequencia: 2, qtde_separada: 3 }] });
		expect(r).toMatchObject({ sit_separ: 'I', completa: true, status_alterado: true, status: 7, volumes: null });
		expect(banco.gravados.proOrca).toEqual([{ s: 1, v: 2 }, { s: 2, v: 3 }]);
		expect(banco.logs.some((l) => /SEPARAÇÃO DO CONTRATO\/DEVOLUÇÃO\/PEDIDO DE VENDA - Cód\.: 100/.test(l))).toBe(true);
		expect(banco.travas[100]).toBeUndefined();
		expect(banco.sessoes[a.sessao_id].RESULTADO).toBe('I');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_orca', registroId: 100, antes: expect.objectContaining({ sit_separ: 'Não separado' }), depois: expect.objectContaining({ sit_separ: 'Separado', status: 7 }) }));
	});
	test('idempotente: repetir o mesmo id_gravacao devolve o resultado sem gravar de novo', async () => {
		const a = await abrir(req());
		const corpo = { itens: [{ sequencia: 1, qtde_separada: 1 }] };
		const r1 = await gravar(req(), a, corpo);
		const gravacoes = banco.gravados.proOrca.length;
		const r2 = await gravar(req(), a, corpo);
		expect(r2).toEqual({ ...r1, repetida: true });
		expect(banco.gravados.proOrca.length).toBe(gravacoes);
		expect((await erro(gravar(req(), a, { ...corpo, id_gravacao: 'outra' }))).codigo).toBe('trava_perdida');
	});
	test('item alterado por fora desde a abertura: 409 alterado_por_fora e nada é gravado', async () => {
		const a = await abrir(req());
		banco.proOrca[100][1].QUANTIDADE = 5;
		const e = await erro(gravar(req(), a, { itens: [{ sequencia: 1, qtde_separada: 2 }] }));
		expect(e.status).toBe(409);
		expect(e.codigo).toBe('alterado_por_fora');
		expect(e.dados.itens).toEqual([{ sequencia: 2, descricao: 'Porca', motivo: 'alterado' }]);
		expect(banco.gravados.proOrca).toHaveLength(0);
		expect(banco.travas[100]).toBeDefined();
	});
	test('pedido cancelado enquanto era conferido: 409', async () => {
		const a = await abrir(req());
		banco.cadOrca[100].SITUACAO = 'CA';
		expect((await erro(gravar(req(), a, {}))).codigo).toBe('alterado_por_fora');
	});
	test('422: acima do vendido e item que não é do pedido', async () => {
		const a = await abrir(req());
		const e = await erro(gravar(req(), a, { itens: [{ sequencia: 1, qtde_separada: 5 }, { sequencia: 9, qtde_separada: 1 }] }));
		expect(e.status).toBe(422);
		expect(e.dados.problemas.join(';')).toMatch(/item 9: não é do pedido/);
		expect(e.dados.problemas.join(';')).toMatch(/passa do vendido/);
	});
	test('encerrar sem tudo exige 580.02 (autorizável) e aceita a autorização uma vez', async () => {
		const a = await abrir(req());
		const e = await erro(gravar(req(), a, { modo: 'encerrar', itens: [{ sequencia: 1, qtde_separada: 1 }] }));
		expect(e.status).toBe(403);
		expect(e.dados).toMatchObject({ permissao: '580.02', autorizavel: true });
		acesso.verificarLogin.mockResolvedValue({ ok: true, codigo: 9 });
		const aut = await conferencia.autorizar(req(), { usuario: 'super', senha: 'x', permissao: '580.02', sessao_id: a.sessao_id });
		const r = await gravar(req(), a, { modo: 'encerrar', itens: [{ sequencia: 1, qtde_separada: 1 }], autorizacoes: { '580.02': aut.autorizacao } });
		expect(r).toMatchObject({ sit_separ: 'I', encerrada_incompleta: true, autorizado_por: 'Supervisor' });
		expect(banco.logs.some((l) => /ENCERRADA SEM SEPARAR.*autorizado por Supervisor/.test(l))).toBe(true);
	});
	test('autorização de outra sessão não vale', async () => {
		const a = await abrir(req());
		acesso.verificarLogin.mockResolvedValue({ ok: true, codigo: 9 });
		const aut = await conferencia.autorizar(req(), { usuario: 'super', senha: 'x', permissao: '580.02', sessao_id: 999 });
		const e = await erro(gravar(req(), a, { modo: 'encerrar', itens: [{ sequencia: 1, qtde_separada: 1 }], autorizacoes: { '580.02': aut.autorizacao } }));
		expect(e.codigo).toBe('autorizacao_invalida');
	});
	test('sem estoque: sem 019.20 não grava; com ela pede a confirmação', async () => {
		banco.estoque[10] = 0;
		const a = await abrir(req());
		const corpo = { itens: [{ sequencia: 1, qtde_separada: 2 }] };
		const e1 = await erro(gravar(req(), a, corpo));
		expect(e1.codigo).toBe('sem_estoque');
		expect(e1.dados.pode_gravar).toBe(false);
		mockPermissoes[2].push('019.20');
		const e2 = await erro(gravar(req(), a, corpo));
		expect(e2.dados).toMatchObject({ pode_gravar: true, precisa_confirmar: true });
		const r = await gravar(req(), a, { ...corpo, confirmar_sem_estoque: true });
		expect(r.sit_separ).toBe('P');
	});
	test('volumes exigem 433.113', async () => {
		mockPermissoes[2] = ['019.35'];
		const a = await abrir(req());
		const e = await erro(gravar(req(), a, { itens: [{ sequencia: 1, qtde_separada: 2 }, { sequencia: 2, qtde_separada: 3 }], volumes: [{ peso: 1, largura: 1, altura: 1, comprimento: 1 }] }));
		expect(e.status).toBe(403);
		expect(e.dados.permissao).toBe('433.113');
	});
	test('volumes: caixa padronizada preenche as medidas, grava CAIXA_PADRAO_ID e anota no histórico do pedido', async () => {
		const a = await abrir(req());
		const r = await gravar(req(), a, {
			itens: [{ sequencia: 1, qtde_separada: 2 }, { sequencia: 2, qtde_separada: 3 }],
			volumes: [{ peso: 12.5, caixa_padrao_id: 4 }, { peso: 3, largura: 20, altura: 10, comprimento: 30 }],
		});
		expect(r.volumes).toBe(2);
		expect(banco.volumes[0]).toMatchObject({ item: 1, peso: 12.5, l: 40, a: 30, c: 57, caixa: 4 });
		expect(banco.volumes[1]).toMatchObject({ caixa: null });
		const [, pedido, usuario, texto, , limite] = movimento.anotarObservacao.mock.calls[0];
		expect([pedido, usuario, limite]).toEqual([100, 2, 600]);
		expect(texto).toMatch(/^Volumes conferidos por Carla em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}: 2 volumes — 1\) Nº 7, 12,5 kg, 57×40×30 cm; 2\) 3 kg, 30×20×10 cm$/);
		expect(r.observacao_volumes).toBe(texto);
	});
	test('volume sem peso: 422', async () => {
		const a = await abrir(req());
		const e = await erro(gravar(req(), a, { itens: [{ sequencia: 1, qtde_separada: 2 }, { sequencia: 2, qtde_separada: 3 }], volumes: [{ largura: 1, altura: 1, comprimento: 1 }] }));
		expect(e.status).toBe(422);
		expect(e.message).toMatch(/volume 1: Peso/);
	});
});

describe('conferência às cegas', () => {
	beforeEach(() => { banco.empresaParametros[1].conferencia_cega = 'S'; });

	test('a abertura não devolve as quantidades já separadas', async () => {
		const a = await abrir(req());
		expect(a.cega).toBe(true);
		expect(a.itens.every((i) => i.qtde_separada === null)).toBe(true);
	});
	test('com diferença: 409 diferenca_cega e registra o que o conferente viu (N); finalizando, grava (S)', async () => {
		const a = await abrir(req());
		const corpo = { itens: [{ sequencia: 1, qtde_separada: 2 }, { sequencia: 2, qtde_separada: 1 }] };
		const e = await erro(conferencia.gravar(req(), a.sessao_id, { chave: a.trava.chave, id_gravacao: 'c1', ...corpo }));
		expect(e.codigo).toBe('diferenca_cega');
		expect(e.dados.diferencas).toEqual([{ sequencia: 2, produto: 11, descricao: 'Porca', unidade: 'UN', esperado: 3, lido: 1, diferenca: -2 }]);
		expect(banco.diferencas).toHaveLength(1);
		expect(banco.diferencas[0]).toMatchObject({ pedido: 100, seq: 2, esperado: 3, lido: 1, dif: -2, fin: 'N', estacao: 'ESTACAO-1' });
		const r = await conferencia.gravar(req(), a.sessao_id, { chave: a.trava.chave, id_gravacao: 'c1', ...corpo, finalizar_com_diferenca: true });
		expect(r.diferencas_gravadas).toBe(1);
		expect(banco.diferencas[1]).toMatchObject({ fin: 'S' });
		expect(r.sit_separ).toBe('P');
	});
	test('lido acima do vendido é diferença (409, não 422); finalizando, grava até o vendido', async () => {
		const a = await abrir(req());
		const corpo = { itens: [{ sequencia: 1, qtde_separada: 2 }, { sequencia: 2, qtde_separada: 5 }] };
		const e = await erro(conferencia.gravar(req(), a.sessao_id, { chave: a.trava.chave, id_gravacao: 'c4', ...corpo }));
		expect(e.codigo).toBe('diferenca_cega');
		expect(e.dados.diferencas).toEqual([{ sequencia: 2, produto: 11, descricao: 'Porca', unidade: 'UN', esperado: 3, lido: 5, diferenca: 2 }]);
		const r = await conferencia.gravar(req(), a.sessao_id, { chave: a.trava.chave, id_gravacao: 'c4', ...corpo, finalizar_com_diferenca: true });
		expect(r.diferencas_gravadas).toBe(1);
		expect(r.sit_separ).toBe('I');
	});
	test('sem diferença grava direto; item não enviado conta como zero lido', async () => {
		const a = await abrir(req());
		const r = await conferencia.gravar(req(), a.sessao_id, { chave: a.trava.chave, id_gravacao: 'c2', itens: [{ sequencia: 1, qtde_separada: 2 }, { sequencia: 2, qtde_separada: 3 }] });
		expect(r.diferencas_gravadas).toBe(0);
		const b = await abrir(req());
		const e = await erro(conferencia.gravar(req(), b.sessao_id, { chave: b.trava.chave, id_gravacao: 'c3', itens: [{ sequencia: 1, qtde_separada: 2 }] }));
		expect(e.dados.diferencas[0]).toMatchObject({ sequencia: 2, lido: 0 });
	});
});
