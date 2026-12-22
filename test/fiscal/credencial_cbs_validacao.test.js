/*
 * Validar integração da CBS (decisão 5) com um banco simulado em memória: ordem dos passos (token, as quatro buscas e
 * depois os dois DARFs), passo PULADO sem nota aguardando o fornecedor, COM_FALHAS, uma por vez por raiz, e o relatório
 * sem token, ClientSecret e URL assinada.
 * Rodar: npx jest test/fiscal/credencial_cbs_validacao
 */
// Apuração CBS contratada (services/fiscal/credito_ibscbs/licenca.js); a falta do contrato tem teste próprio (licenca_cbs.test.js)
process.env.APURACAO_CBS_ATIVO = 'S';
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', chave: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn((t, f) => f('T')), escape: (v) => `'${v}'` }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/credito_ibscbs/configuracao', () => ({
	ler: jest.fn(async (req, base) => ({ base, nome: 'Demo', linha: {} })), paraTela: jest.fn(), credencial: jest.fn(() => ({ id: 'demo-1', segredo: 'SEGREDO-NAO', ambiente: 'PRODUCAO_RESTRITA', chave: 'k', base: '11222333' })),
	iso: (v) => (v instanceof Date ? '2026-12-22 10:00:00' : v || null),
}));
jest.mock('../../services/fiscal/credencial_cbs/teste', () => ({ testar: jest.fn(), registrar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/credito_ibscbs/cliente', () => {
	class ErroReceita extends Error { constructor(m, x = {}) { super(m); this.status = 502; Object.assign(this, x); } }
	return { liberado: jest.fn(() => true), ErroReceita };
});
const pedidoReceita = () => ({ solicitar: jest.fn(), solicitarApi: jest.fn(), verificar: jest.fn(async () => ({})), pedir: jest.fn() });
jest.mock('../../services/fiscal/credito_ibscbs/receita', () => pedidoReceita());
jest.mock('../../services/fiscal/debito_cbs/receita', () => pedidoReceita());
jest.mock('../../services/fiscal/pagamento_cbs/receita', () => pedidoReceita());
jest.mock('../../services/fiscal/darf_cbs/receita', () => pedidoReceita());
jest.mock('../../services/fiscal/darf_cbs/consulta', () => ({ saldoPeriodo: jest.fn(async () => ({ saldo: 150 })) }));
jest.mock('../../services/fiscal/credito_ibscbs/estrutura', () => ({ estrutura: jest.fn(async () => ({ tabelas: true })) }));
jest.mock('../../services/fiscal/debito_cbs/estrutura', () => ({ estrutura: jest.fn(async () => ({ tabelas: true })) }));
jest.mock('../../services/fiscal/pagamento_cbs/estrutura', () => ({ existe: jest.fn(async () => true) }));
jest.mock('../../services/fiscal/darf_cbs/estrutura', () => ({ estrutura: jest.fn(async () => ({ tabelas: true })) }));

const b = require('../../services/fiscal/dfe/banco');
const configuracao = require('../../services/fiscal/credito_ibscbs/configuracao');
const teste = require('../../services/fiscal/credencial_cbs/teste');
const notificacao = require('../../utils/notificacao');
const creditos = require('../../services/fiscal/credito_ibscbs/receita');
const debitos = require('../../services/fiscal/debito_cbs/receita');
const pagamentos = require('../../services/fiscal/pagamento_cbs/receita');
const darf = require('../../services/fiscal/darf_cbs/receita');
const darfConsulta = require('../../services/fiscal/darf_cbs/consulta');
const validacao = require('../../services/fiscal/credencial_cbs/validacao');

const BASE = '11222333';

/** Banco em memória: as duas tabelas da validação e os registros das buscas/DARF (tabela → id → { SITUACAO, MENSAGEM, TIQUETE }). */
function bancoFalso() {
	const db = { validacoes: [], passos: [], registros: {}, nota: 55, ordem: [], comModo: true, medias: [] };
	const passo = (v, p) => db.passos.find((x) => x.VALIDACAO_ID === Number(v) && x.PASSO === p);
	b.consultar.mockImplementation(async (sql, p = {}) => {
		if (/information_schema/.test(sql)) return [{ tabelas: 2, colunas: 3, modo: db.comModo ? 1 : 0 }];
		if (/AVG\(P\.SEGUNDOS\)/.test(sql)) return db.medias;
		if (/AMBIENTE = 'PRODUCAO_RESTRITA' AND SITUACAO = 'CONCLUIDA'/.test(sql)) return db.validacoes.filter((v) => v.CNPJ_BASE === p.base && v.AMBIENTE === 'PRODUCAO_RESTRITA' && v.SITUACAO === 'CONCLUIDA').map((v) => ({ ID: v.ID }));
		if (/FOR UPDATE/.test(sql)) return [];
		if (/FROM \S+cbs_validacao V LEFT JOIN/.test(sql)) {
			const v = db.validacoes.find((x) => x.ID === Number(p.id));
			return v ? [{ ...v, INICIADA: '2026-12-22 10:00:00', CONCLUIDA: v.CONCLUIDA_EM, POR: 'Supervisor Demo' }] : [];
		}
		if (/SITUACAO = 'EM_ANDAMENTO' LIMIT 1/.test(sql) && /cbs_validacao WHERE CNPJ_BASE/.test(sql)) return db.validacoes.filter((v) => v.CNPJ_BASE === p.base && v.SITUACAO === 'EM_ANDAMENTO');
		if (/MAX\(ID\) id FROM \S+cbs_validacao/.test(sql)) return [{ id: db.validacoes.length ? Math.max(...db.validacoes.map((v) => v.ID)) : null }];
		if (/FROM \S+cbs_validacao_passo WHERE VALIDACAO_ID/.test(sql)) {
			return db.passos.filter((x) => x.VALIDACAO_ID === Number(p.id)).map((x) => ({ ...x, MINUTOS: x.MINUTOS || 0, DECORRIDOS: x.DECORRIDOS === undefined ? 9999 : x.DECORRIDOS, TAMANHO: x.RESPOSTA ? x.RESPOSTA.length : 0 }));
		}
		if (/cbs_validacao_passo WHERE TIQUETE/.test(sql)) return db.passos.filter((x) => x.TIQUETE === p.tiquete && x.SITUACAO === 'EM_ANDAMENTO').map((x) => ({ ID: x.ID }));
		if (/TIMESTAMPDIFF\(SECOND, INICIO, NOW\(\)\) s/.test(sql)) { const x = db.passos.find((y) => y.ID === p.id); return [{ s: 42, sem: x.RESPOSTA ? 0 : 1 }]; }
		if (/AGUARDANDO_FORNECEDOR/.test(sql)) return db.nota ? [{ id: db.nota }] : [];
		const t = /FROM \S+\.(credito_ibscbs_consulta|debito_cbs_consulta|cbs_pagamento_consulta|cbs_darf) WHERE ID/.exec(sql);
		if (t) { const r = (db.registros[t[1]] || {})[p.registro]; return r ? [{ ID: p.registro, ...r }] : []; }
		return [];
	});
	b.inserir.mockImplementation(async (sql, p) => {
		if (/INTO \S+cbs_validacao \(/.test(sql)) {
			const id = db.validacoes.length + 1;
			db.validacoes.push({ ID: id, CNPJ_BASE: p.base, AMBIENTE: p.ambiente, ...(/MODO/.test(sql) ? { MODO: p.modo } : {}), SITUACAO: 'EM_ANDAMENTO', INICIADA_POR: p.u });
			return id;
		}
		db.passos.push({ ID: db.passos.length + 1, VALIDACAO_ID: p.id, PASSO: p.passo, SITUACAO: 'PENDENTE' });
		return db.passos.length;
	});
	b.executar.mockImplementation(async (sql, p) => {
		if (/SET SITUACAO = 'EM_ANDAMENTO', INICIO = NOW\(\)/.test(sql)) {
			const x = passo(p.validacao, p.passo);
			if (!x || x.SITUACAO !== 'PENDENTE') return 0;
			x.SITUACAO = 'EM_ANDAMENTO'; db.ordem.push(p.passo); return 1;
		}
		if (/SET SITUACAO = :situacao, FIM = NOW\(\)/.test(sql)) {
			const x = passo(p.validacao, p.passo);
			if (!x || !['PENDENTE', 'EM_ANDAMENTO'].includes(x.SITUACAO)) return 0;
			Object.assign(x, { SITUACAO: p.situacao, MENSAGEM: p.mensagem, HTTP: p.http === null ? x.HTTP : p.http, SEGUNDOS: 42 }); return 1;
		}
		if (/SET REGISTRO_ID = :registro/.test(sql)) { Object.assign(passo(p.validacao, p.passo), { REGISTRO_ID: p.registro, TIQUETE: p.tiquete, ESTIMADO_SEGUNDOS: p.est, MENSAGEM: p.m }); return 1; }
		if (/SET RESPOSTA = :r/.test(sql)) { db.passos.find((x) => x.ID === p.id).RESPOSTA = p.r; return 1; }
		if (/UPDATE \S+cbs_validacao SET SITUACAO/.test(sql)) {
			const v = db.validacoes.find((x) => x.ID === Number(p.id));
			if (v.SITUACAO !== 'EM_ANDAMENTO') return 0;
			Object.assign(v, { SITUACAO: p.situacao, CONCLUIDA_EM: '2026-12-22 10:05:00' }); return 1;
		}
		return 1;
	});
	return db;
}

/** As rotinas das telas criam o registro (tíquete T-<api>) e a conferência o conclui. */
function receitaFalsa(db, { falhaDebitos = false } = {}) {
	let seq = 100;
	const criar = (tabela, api, situacao = 'PENDENTE') => { seq += 1; (db.registros[tabela] = db.registros[tabela] || {})[seq] = { SITUACAO: situacao, MENSAGEM: null, TIQUETE: `T-${api}` }; return { id: seq, segundos: 30 }; };
	creditos.solicitar.mockImplementation(async () => criar('credito_ibscbs_consulta', 'creditos'));
	debitos.solicitar.mockImplementation(async () => {
		if (falhaDebitos) throw new (require('../../services/fiscal/credito_ibscbs/cliente').ErroReceita)('A Receita respondeu com erro 503: Serviço indisponível.', { http: 503 });
		return criar('debito_cbs_consulta', 'debitos');
	});
	pagamentos.solicitarApi.mockImplementation(async (base, api) => criar('cbs_pagamento_consulta', api.toLowerCase()));
	darf.pedir.mockImplementation(async (req, corpo) => criar('cbs_darf', corpo.tipo === 'CONTRIBUINTE' ? 'pcont' : 'rad', 'SOLICITADO'));
	const concluir = (tabela, fim) => async (id) => {
		const r = db.registros[tabela][id];
		// O download passa por cliente.baixar → aoBaixar com a resposta bruta
		await validacao.aoBaixar(r.TIQUETE, JSON.stringify({ tiqueteSolicitacao: r.TIQUETE, access_token: 'TOKEN-NAO', urlAssinada: 'https://s3/x?sig=ASSINATURA-NAO', apuracao: [] }));
		r.SITUACAO = fim;
		return {};
	};
	creditos.verificar.mockImplementation(concluir('credito_ibscbs_consulta', 'CONCLUIDA'));
	debitos.verificar.mockImplementation(concluir('debito_cbs_consulta', 'CONCLUIDA'));
	pagamentos.verificar.mockImplementation(concluir('cbs_pagamento_consulta', 'CONCLUIDA'));
	darf.verificar.mockImplementation(concluir('cbs_darf', 'GERADO'));
}

const supervisor = { userId: 1, supervisor: 'S' };
let db;
beforeEach(() => {
	jest.clearAllMocks();
	db = bancoFalso();
	configuracao.paraTela.mockReturnValue({ base: BASE, ambiente: 'PRODUCAO_RESTRITA', possui_credencial: true });
	teste.testar.mockResolvedValue({ resultado: 'ACEITA', rotulo: 'Aceita pela Receita', mensagem: 'A Receita aceitou o ClientId e o ClientSecret.', http: 200 });
});

const rodar = async () => {
	const { id } = await validacao.iniciar(supervisor, BASE, { segundoPlano: false });
	await validacao.executar(id, { intervaloMs: 0 });
	return id;
};

test('ordem: token, as quatro buscas e só depois os DARFs; tudo certo = CONCLUIDA e aviso a quem iniciou', async () => {
	receitaFalsa(db);
	const id = await rodar();
	expect(db.ordem).toEqual(['token', 'creditos', 'debitos', 'pagamentos', 'recolhimentos', 'darf_pcont', 'darf_rad']);
	expect(db.passos.every((p) => p.SITUACAO === 'OK')).toBe(true);
	expect(db.validacoes[0].SITUACAO).toBe('CONCLUIDA');
	expect(db.passos.find((p) => p.PASSO === 'creditos').MENSAGEM).toMatch(/estimativa da Receita: 30 s/);
	// DARF do período anterior pela rotina do DARF, sem título; RAD da nota aguardando o fornecedor
	expect(darf.pedir).toHaveBeenCalledWith(expect.objectContaining({ supervisor: 'S' }), expect.objectContaining({ tipo: 'CONTRIBUINTE', criar_titulo: false, conferido: true }), expect.anything());
	expect(darf.pedir).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tipo: 'ADQUIRENTE', ids: [55], abater: false, criar_titulo: false }), expect.anything());
	expect(notificacao.criar).toHaveBeenCalledWith(1, expect.objectContaining({ titulo: 'CBS: validação da integração concluída', registroId: id }));
});

test('sem nota aguardando o fornecedor nem saldo no período: DARFs PULADOS com o motivo (ainda CONCLUIDA)', async () => {
	receitaFalsa(db);
	db.nota = null;
	darfConsulta.saldoPeriodo.mockResolvedValueOnce({ saldo: 0 });
	await rodar();
	const rad = db.passos.find((p) => p.PASSO === 'darf_rad');
	expect(rad).toMatchObject({ SITUACAO: 'PULADO', MENSAGEM: expect.stringMatching(/Aguardando o fornecedor/) });
	expect(db.passos.find((p) => p.PASSO === 'darf_pcont')).toMatchObject({ SITUACAO: 'PULADO', MENSAGEM: expect.stringMatching(/não tem saldo devedor/) });
	expect(darf.pedir).not.toHaveBeenCalled();
	expect(db.validacoes[0].SITUACAO).toBe('CONCLUIDA');
});

test('uma busca falha: COM_FALHAS e o aviso diz qual', async () => {
	receitaFalsa(db, { falhaDebitos: true });
	await rodar();
	expect(db.passos.find((p) => p.PASSO === 'debitos')).toMatchObject({ SITUACAO: 'FALHOU', HTTP: 503, MENSAGEM: expect.stringMatching(/503/) });
	expect(db.validacoes[0].SITUACAO).toBe('COM_FALHAS');
	expect(notificacao.criar).toHaveBeenCalledWith(1, expect.objectContaining({ titulo: 'CBS: validação da integração com falhas', mensagem: expect.stringMatching(/Débitos/) }));
});

test('token recusado: os outros passos são PULADOS e nada é pedido', async () => {
	receitaFalsa(db);
	teste.testar.mockResolvedValue({ resultado: 'RECUSADA', rotulo: 'Recusada pela Receita', mensagem: 'A Receita não aceitou.', http: 401 });
	await rodar();
	expect(db.passos.find((p) => p.PASSO === 'token')).toMatchObject({ SITUACAO: 'FALHOU', HTTP: 401 });
	expect(db.passos.filter((p) => p.PASSO !== 'token').every((p) => p.SITUACAO === 'PULADO')).toBe(true);
	expect(creditos.solicitar).not.toHaveBeenCalled();
	expect(db.validacoes[0].SITUACAO).toBe('COM_FALHAS');
});

test('passo que a Receita não conclui em 6 horas falha por tempo', async () => {
	receitaFalsa(db);
	creditos.verificar.mockResolvedValue({});
	const { id } = await validacao.iniciar(supervisor, BASE, { segundoPlano: false });
	await validacao.avancar(id);
	db.passos.find((p) => p.PASSO === 'token').SITUACAO = 'OK';
	await validacao.avancar(id);
	db.passos.find((p) => p.PASSO === 'creditos').MINUTOS = 6 * 60;
	await validacao.avancar(id);
	expect(db.passos.find((p) => p.PASSO === 'creditos')).toMatchObject({ SITUACAO: 'FALHOU', MENSAGEM: expect.stringMatching(/6 horas/) });
});

test('regras de início: produção, sem credencial, desligado e uma por vez', async () => {
	configuracao.paraTela.mockReturnValueOnce({ ambiente: 'PRODUCAO', possui_credencial: true });
	await expect(validacao.iniciar(supervisor, BASE)).rejects.toMatchObject({ status: 422 });
	configuracao.paraTela.mockReturnValueOnce({ ambiente: 'PRODUCAO_RESTRITA', possui_credencial: false });
	await expect(validacao.iniciar(supervisor, BASE)).rejects.toMatchObject({ status: 422 });
	require('../../services/fiscal/credito_ibscbs/cliente').liberado.mockReturnValueOnce(false);
	await expect(validacao.iniciar(supervisor, BASE)).rejects.toMatchObject({ status: 409, desligado: true });
	const { id } = await validacao.iniciar(supervisor, BASE, { segundoPlano: false });
	await expect(validacao.iniciar(supervisor, BASE, { segundoPlano: false })).rejects.toMatchObject({ status: 409, validacao: id });
});

test('relatório: passos com as respostas, sem token, ClientSecret nem URL assinada', async () => {
	receitaFalsa(db);
	const id = await rodar();
	const r = await validacao.relatorio(supervisor, BASE, id);
	const texto = JSON.stringify(r);
	expect(texto).not.toMatch(/TOKEN-NAO|SEGREDO-NAO|ASSINATURA-NAO|https?:\/\//);
	expect(r.passos.map((p) => p.passo)).toEqual(['token', 'creditos', 'debitos', 'pagamentos', 'recolhimentos', 'darf_pcont', 'darf_rad']);
	expect(r.passos.find((p) => p.passo === 'creditos').resposta).toEqual({ tiqueteSolicitacao: 'T-creditos', apuracao: [] });
	await expect(validacao.relatorio(supervisor, '99999999', id)).rejects.toMatchObject({ status: 404 });
	// Última validação para a tela: sem as respostas, com o tamanho
	const u = await validacao.ultima(supervisor, BASE);
	expect(u).toMatchObject({ id, situacao: 'CONCLUIDA', iniciada_por: 'Supervisor Demo' });
	expect(u.passos[1]).toMatchObject({ passo: 'creditos', rotulo: 'Créditos', situacao: 'OK', tamanho: expect.any(Number) });
	expect(u.passos[1].resposta).toBeUndefined();
});

describe('validação em Produção (somente leitura)', () => {
	const restrito = { userId: 2, supervisor: 'N', restrito: true };
	const producao = () => configuracao.paraTela.mockReturnValue({ base: BASE, ambiente: 'PRODUCAO', possui_credencial: true });
	const concluidaNaRestrita = () => db.validacoes.push({ ID: 0, CNPJ_BASE: BASE, AMBIENTE: 'PRODUCAO_RESTRITA', MODO: 'PRODUCAO_RESTRITA', SITUACAO: 'CONCLUIDA' });

	test('token e as quatro buscas, sem os passos de DARF (nem PULADO) e nenhum DARF pedido', async () => {
		receitaFalsa(db);
		producao();
		concluidaNaRestrita();
		const r = await validacao.iniciar(restrito, BASE, { modo: 'PRODUCAO_LEITURA', segundoPlano: false });
		expect(r).toMatchObject({ modo: 'PRODUCAO_LEITURA', ambiente: 'PRODUCAO' });
		expect(db.validacoes.find((v) => v.ID === r.id)).toMatchObject({ MODO: 'PRODUCAO_LEITURA', AMBIENTE: 'PRODUCAO' });
		expect(db.passos.filter((p) => p.VALIDACAO_ID === r.id).map((p) => p.PASSO)).toEqual(['token', 'creditos', 'debitos', 'pagamentos', 'recolhimentos']);
		await validacao.executar(r.id, { intervaloMs: 0 });
		expect(db.ordem).toEqual(['token', 'creditos', 'debitos', 'pagamentos', 'recolhimentos']);
		expect(darf.pedir).not.toHaveBeenCalled();
		expect(darf.verificar).not.toHaveBeenCalled();
		expect(darfConsulta.saldoPeriodo).not.toHaveBeenCalled();
		expect(db.validacoes.find((v) => v.ID === r.id).SITUACAO).toBe('CONCLUIDA');
		expect(notificacao.criar).toHaveBeenCalledWith(2, expect.objectContaining({ mensagem: expect.stringMatching(/Produção da Receita \(somente leitura\)/) }));
		const u = await validacao.ultima(restrito, BASE);
		expect(u).toMatchObject({ modo: 'PRODUCAO_LEITURA', modo_rotulo: 'Produção (somente leitura)' });
		expect(u.passos.map((p) => p.passo)).not.toContain('darf_pcont');
		const rel = await validacao.relatorio(restrito, BASE, r.id);
		expect(rel).toMatchObject({ modo: 'PRODUCAO_LEITURA', validacao: { modo: 'PRODUCAO_LEITURA' } });
	});

	test('nunca DARF fora da produção restrita, mesmo com passos de DARF pendentes numa validação de Produção', async () => {
		receitaFalsa(db);
		producao();
		concluidaNaRestrita();
		const { id } = await validacao.iniciar(restrito, BASE, { modo: 'PRODUCAO_LEITURA', segundoPlano: false });
		// Passos de DARF forçados no banco (não deveriam existir): continuam sem pedido
		db.passos.push({ ID: 500, VALIDACAO_ID: id, PASSO: 'darf_pcont', SITUACAO: 'PENDENTE' }, { ID: 501, VALIDACAO_ID: id, PASSO: 'darf_rad', SITUACAO: 'PENDENTE' });
		await validacao.executar(id, { intervaloMs: 0 });
		expect(darf.pedir).not.toHaveBeenCalled();
		expect(db.passos.find((p) => p.ID === 500)).toMatchObject({ SITUACAO: 'FALHOU', MENSAGEM: expect.stringMatching(/não pede DARF/) });
		// Mesmo marcada como produção restrita, a validação é da Produção (AMBIENTE): nada de DARF
		db.passos.filter((p) => p.ID >= 500).forEach((p) => { p.SITUACAO = 'PENDENTE'; });
		db.validacoes.find((v) => v.ID === id).MODO = 'PRODUCAO_RESTRITA';
		db.validacoes.find((v) => v.ID === id).SITUACAO = 'EM_ANDAMENTO';
		await validacao.avancar(id);
		expect(darf.pedir).not.toHaveBeenCalled();
		expect(db.passos.find((p) => p.ID === 500).SITUACAO).toBe('PENDENTE');
	});

	test('validação na produção restrita: o ambiente mudou para Produção no meio → DARF não pedido (FALHOU)', async () => {
		receitaFalsa(db);
		const { id } = await validacao.iniciar(supervisor, BASE, { segundoPlano: false });
		await validacao.avancar(id);
		db.passos.find((p) => p.PASSO === 'token').SITUACAO = 'OK';
		configuracao.paraTela.mockReturnValue({ base: BASE, ambiente: 'PRODUCAO', possui_credencial: true });
		await validacao.conduzir(id, { intervaloMs: 0 });
		expect(darf.pedir).not.toHaveBeenCalled();
		expect(db.passos.find((p) => p.PASSO === 'darf_pcont')).toMatchObject({ SITUACAO: 'FALHOU', MENSAGEM: expect.stringMatching(/DARF de verdade/) });
	});

	test('regras de início: só Acesso restrito (403), só Produção (422), só depois da restrita concluída (422), sem script (409)', async () => {
		producao();
		await expect(validacao.iniciar(supervisor, BASE, { modo: 'PRODUCAO_LEITURA' })).rejects.toMatchObject({ status: 403, restrito: true });
		await expect(validacao.iniciar(restrito, BASE, { modo: 'PRODUCAO_LEITURA' })).rejects.toMatchObject({ status: 422, sem_restrita: true });
		configuracao.paraTela.mockReturnValueOnce({ base: BASE, ambiente: 'PRODUCAO_RESTRITA', possui_credencial: true });
		await expect(validacao.iniciar(restrito, BASE, { modo: 'PRODUCAO_LEITURA' })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/só com o ambiente Produção/) });
		await expect(validacao.iniciar(restrito, BASE, { modo: 'OUTRO' })).rejects.toMatchObject({ status: 422 });
		// O modo padrão continua só na produção restrita
		await expect(validacao.iniciar(restrito, BASE)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/só na produção restrita/) });
		concluidaNaRestrita();
		expect(db.validacoes.length).toBe(1);
		expect(darf.pedir).not.toHaveBeenCalled();
	});

	test('sem o script_credencial_cbs_2: o modo novo responde 409 sem_script e o padrão segue sem a coluna', async () => {
		let isolado;
		let banco;
		jest.isolateModules(() => {
			banco = require('../../services/fiscal/dfe/banco');
			isolado = require('../../services/fiscal/credencial_cbs/validacao');
		});
		db.comModo = false;
		banco.consultar.mockImplementation(b.consultar.getMockImplementation());
		producao();
		await expect(isolado.iniciar(restrito, BASE, { modo: 'PRODUCAO_LEITURA' })).rejects.toMatchObject({ status: 409, semScript: true });
		configuracao.paraTela.mockReturnValue({ base: BASE, ambiente: 'PRODUCAO_RESTRITA', possui_credencial: true });
		const { id } = await isolado.iniciar(supervisor, BASE, { segundoPlano: false });
		expect(db.validacoes.find((v) => v.ID === id).MODO).toBeUndefined();
		expect(db.passos.filter((p) => p.VALIDACAO_ID === id)).toHaveLength(7);
		expect((await isolado.ultima(supervisor, BASE)).modo).toBe('PRODUCAO_RESTRITA');
	});
});

describe('esperas pelo tEASegundos (decisão 11)', () => {
	const espera = require('../../services/fiscal/credito_ibscbs/espera');

	test.each([[null, 30], [-1, 30], [5, 30], [30, 30], [45, 45], [90.2, 91], [99999, 6 * 3600]])('tEASegundos %s → espera %s s', (t, s) => expect(espera.esperaInicial(t)).toBe(s));

	test('a validação não pergunta a situação antes de max(tEASegundos, 30) s', async () => {
		receitaFalsa(db);
		const { id } = await validacao.iniciar(supervisor, BASE, { segundoPlano: false });
		await validacao.avancar(id);
		db.passos.find((p) => p.PASSO === 'token').SITUACAO = 'OK';
		db.passos.forEach((p) => { p.DECORRIDOS = 10; });
		await validacao.avancar(id);
		expect(creditos.solicitar).toHaveBeenCalled();
		expect(creditos.verificar).not.toHaveBeenCalled();
		db.passos.forEach((p) => { p.DECORRIDOS = 31; });
		await validacao.avancar(id);
		expect(creditos.verificar).toHaveBeenCalled();
	});

	test('estimativa: média das validações anteriores; sem histórico, o tEASegundos', async () => {
		receitaFalsa(db);
		const id = await rodar();
		db.medias = [{ PASSO: 'creditos', MEDIA: '72.4' }];
		const u = await validacao.ultima(supervisor, BASE);
		expect(u.passos.find((p) => p.passo === 'creditos')).toMatchObject({ estimado_segundos: 72, estimado_origem: 'HISTORICO', estimado_receita: 30 });
		expect(u.passos.find((p) => p.passo === 'debitos')).toMatchObject({ estimado_segundos: 30, estimado_origem: 'RECEITA' });
		expect(u.passos.find((p) => p.passo === 'token')).toMatchObject({ estimado_segundos: null, estimado_origem: null });
		expect(id).toBe(1);
	});
});
