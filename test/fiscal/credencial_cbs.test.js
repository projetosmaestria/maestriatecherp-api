/*
 * Credencial real da CBS (etapa 0, docs/fiscal/credencial_cbs.md) — regras, "Testar credencial" contra o simulador da
 * Receita (aceita, recusada, sem resposta e busca desligada), teste ao gravar, confirmação da produção e aviso da validade.
 * Rodar: npx jest test/fiscal/credencial_cbs.test
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', chave: () => 'teste', porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(async () => 1), inserir: jest.fn(), emTransacao: jest.fn((t, f) => f('T')), escape: (v) => `'${v}'` }));
jest.mock('../../services/fiscal/painel_cbs/credencial', () => ({ aoObterToken: jest.fn(async () => false), limpar: jest.fn(async () => 0) }));
jest.mock('../../services/fiscal/credito_ibscbs/configuracao', () => ({
	ler: jest.fn(), paraTela: jest.fn(), credencial: jest.fn(), gravar: jest.fn(), iso: (v) => v || null,
}));
jest.mock('../../services/fiscal/credencial_cbs/validacao', () => ({ resumos: jest.fn(async () => new Map()), aoBaixar: jest.fn(async () => false) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/debito_cbs/avisos', () => ({ usuariosComPermissao: jest.fn(async () => [7]) }));
jest.mock('../../services/fiscal/painel_cbs/formato_novo', () => ({ supervisores: jest.fn(async () => [1, 7]) }));

const b = require('../../services/fiscal/dfe/banco');
const painel = require('../../services/fiscal/painel_cbs/credencial');
const configuracao = require('../../services/fiscal/credito_ibscbs/configuracao');
const notificacao = require('../../utils/notificacao');
const cliente = require('../../services/fiscal/credito_ibscbs/cliente');
const regras = require('../../services/fiscal/credencial_cbs/regras');
const teste = require('../../services/fiscal/credencial_cbs/teste');
const gravacao = require('../../services/fiscal/credencial_cbs/gravacao');
const validade = require('../../services/fiscal/credencial_cbs/validade');
const simulada = require('../../demo/receita_cbs_simulada');

const BASE = '11222333';
const comScript = () => b.consultar.mockImplementation(async (sql) => (/information_schema/.test(sql) ? [{ tabelas: 2, colunas: 3 }] : []));
const tela = (extra = {}) => ({ base: BASE, nome: 'Demo', possui_credencial: true, ambiente: 'PRODUCAO_RESTRITA', ambiente_rotulo: 'Produção restrita', agendado: false, ...extra });

let servidor; let env; let modo = '';
beforeAll((pronto) => {
	servidor = simulada.criar({ dados: () => ({ simular: modo ? { token_fora: modo === 'token_fora' } : undefined }) });
	servidor.listen(0, '127.0.0.1', () => { env = { CBS_URL_API: `http://127.0.0.1:${servidor.address().port}`, APURACAO_CBS_ATIVO: 'S' }; pronto(); });
});
afterAll((pronto) => { servidor.close(() => pronto()); });
beforeEach(() => {
	jest.clearAllMocks();
	modo = '';
	comScript();
	configuracao.ler.mockResolvedValue({ base: BASE, nome: 'Demo', linha: { CLIENT_ID: 'x', CLIENT_SECRET: 'y', CREDENCIAL_TESTE: 'ACEITA', CREDENCIAL_TESTADA_EM: '2026-12-20 10:00:00' } });
	configuracao.paraTela.mockImplementation(() => tela());
	configuracao.credencial.mockReturnValue({ id: 'demo-1', segredo: 'segredo-demo', ambiente: 'PRODUCAO_RESTRITA', chave: `c${Math.random()}`, base: BASE });
	configuracao.gravar.mockImplementation(async (req, base, dados, aoGravar) => {
		if (aoGravar) await aoGravar('T', { ambienteAntes: 'PRODUCAO_RESTRITA', ambiente: dados.ambiente || 'PRODUCAO_RESTRITA', credencialTrocada: !!dados.client_id });
		return { antes: tela(), depois: tela(), credencialTrocada: !!dados.client_id };
	});
});

describe('regras', () => {
	test.each([
		[null, 'ACEITA'], [{ credencial: true, http: 401, message: 'recusou' }, 'RECUSADA'], [{ desligado: true, message: 'x' }, 'SEM_RESPOSTA'],
		[{ rede: true, message: 'Não foi possível conectar' }, 'SEM_RESPOSTA'], [{ http: 503, message: 'erro 503' }, 'SEM_RESPOSTA'],
	])('classificar %j → %s', (erro, esperado) => expect(regras.classificar(erro).resultado).toBe(esperado));

	test('situação final: em andamento, concluída (OK e PULADO) e com falhas', () => {
		expect(regras.situacaoFinal([{ situacao: 'OK' }, { situacao: 'EM_ANDAMENTO' }])).toBeNull();
		expect(regras.situacaoFinal([{ situacao: 'OK' }, { situacao: 'PULADO' }])).toBe('CONCLUIDA');
		expect(regras.situacaoFinal([{ situacao: 'OK' }, { situacao: 'FALHOU' }])).toBe('COM_FALHAS');
	});

	test('a resposta guardada sai sem token, segredo e URL assinada', () => {
		const bruto = JSON.stringify({
			access_token: 'TOKEN-SECRETO', client_secret: 'SEGREDO', urlAssinada: 'https://s3.receita/arq?X-Amz-Signature=ASSINATURA', ni: BASE,
			darf: { linkDarfPDF: 'https://api.receita/pdf/1?sig=ASSINATURA', numeroDocumento: '07123' }, apuracao: [{ pa: '12/2026' }],
		});
		const limpo = regras.limparResposta(bruto);
		expect(limpo).not.toMatch(/TOKEN-SECRETO|SEGREDO|ASSINATURA|https?:/);
		expect(JSON.parse(limpo)).toMatchObject({ ni: BASE, darf: { linkDarfPDF: '[endereço omitido]', numeroDocumento: '07123' }, apuracao: [{ pa: '12/2026' }] });
		expect(regras.limparResposta('nao json https://x.y/z?a=1 access_token=abc')).not.toMatch(/https|abc/);
	});

	test('resposta acima de 4 MB é cortada', () => {
		expect(regras.limparResposta(JSON.stringify({ a: 'x'.repeat(5 * 1024 * 1024) })).length).toBe(regras.MAX_RESPOSTA);
	});

	test.each([
		['2026-12-30', null, '2026-12-22', true], ['2027-01-10', null, '2026-12-22', false], ['2026-12-30', '2026-12-30', '2026-12-22', false],
		['2026-12-20', '2026-06-01', '2026-12-22', true], [null, null, '2026-12-22', false],
	])('aviso da validade %s (avisada %s, hoje %s) → %s', (v, avisada, hoje, esperado) => expect(regras.avisarValidade({ validade: v, avisada, hoje })).toBe(esperado));

	test('validade da credencial só quando a resposta do token traz', () => {
		expect(cliente.validadeDaCredencial({ access_token: 'x', expires_in: 3600 })).toBeNull();
		expect(cliente.validadeDaCredencial({ client_secret_expires_at: Date.UTC(2027, 5, 30, 12) / 1000 })).toBe('2027-06-30');
		expect(cliente.validadeDaCredencial({ client_secret_expires_at: 0 })).toBeNull();
	});
});

describe('Testar credencial (simulador)', () => {
	test('aceita: força o pedido do token mesmo com um guardado', async () => {
		const c = { id: 'demo-1', segredo: 'segredo-demo', chave: 'mesma', base: BASE };
		const buscar = jest.fn((...a) => fetch(...a));
		await teste.testar(c, { env, buscar });
		const r = await teste.testar(c, { env, buscar });
		expect(r).toMatchObject({ resultado: 'ACEITA', rotulo: 'Aceita pela Receita' });
		expect(buscar).toHaveBeenCalledTimes(2);
	});

	test('recusada: mensagem sem o segredo', async () => {
		const r = await teste.testar({ id: 'demo-1', segredo: 'segredo-errado' }, { env });
		expect(r.resultado).toBe('RECUSADA');
		expect(r.mensagem).not.toMatch(/segredo-errado|demo-1/);
	});

	test('sem resposta: Receita fora do ar (token_fora → 503)', async () => {
		modo = 'token_fora';
		expect(await teste.testar({ id: 'demo-1', segredo: 'segredo-demo' }, { env })).toMatchObject({ resultado: 'SEM_RESPOSTA', mensagem: expect.stringMatching(/erro 503/) });
	});

	test('busca desligada no servidor: sem resposta e nada sai da máquina', async () => {
		const buscar = jest.fn();
		expect(await teste.testar({ id: 'demo-1', segredo: 'segredo-demo' }, { env: {}, buscar })).toMatchObject({ resultado: 'SEM_RESPOSTA', mensagem: expect.stringMatching(/desligada/) });
		expect(buscar).not.toHaveBeenCalled();
	});

	test('com o corpo: testa sem gravar e sem mexer na recusa gravada', async () => {
		const r = await teste.testarRaiz({ userId: 9 }, BASE, { client_id: 'demo-novo', client_secret: 'segredo-errado' }, { env });
		expect(r).toMatchObject({ gravada: false, resultado: { resultado: 'RECUSADA' } });
		expect(b.executar).not.toHaveBeenCalled();
		expect(painel.aoObterToken).toHaveBeenCalledWith(expect.not.objectContaining({ base: expect.anything() }), expect.anything());
	});

	test('com o corpo incompleto: 422', async () => {
		await expect(teste.testarRaiz({}, BASE, { client_id: 'demo-novo' }, { env })).rejects.toMatchObject({ status: 422 });
	});

	test('a gravada: grava o resultado e passa pela recusa do painel', async () => {
		const r = await teste.testarRaiz({ userId: 9 }, BASE, {}, { env });
		expect(r).toMatchObject({ gravada: true, resultado: { resultado: 'ACEITA' }, antes: { resultado: 'ACEITA' } });
		expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/CREDENCIAL_TESTE = :resultado/), expect.objectContaining({ base: BASE, resultado: 'ACEITA' }), null);
		expect(painel.aoObterToken).toHaveBeenCalledWith(expect.objectContaining({ base: BASE }));
	});

	test('sem o script: 409 sem_script e nada é testado', async () => {
		let isolado;
		let banco;
		jest.isolateModules(() => {
			banco = require('../../services/fiscal/dfe/banco');
			isolado = require('../../services/fiscal/credencial_cbs/teste');
		});
		banco.consultar.mockResolvedValue([{ tabelas: 0, colunas: 0 }]);
		await expect(isolado.testarRaiz({}, BASE, {}, { env })).rejects.toMatchObject({ status: 409, semScript: true });
	});
});

describe('gravar com o teste e a confirmação da produção', () => {
	const req = { userId: 9 };
	test('credencial recusada: 422 e nada é gravado', async () => {
		await expect(gravacao.gravar(req, BASE, { client_id: 'demo-novo', client_secret: 'segredo-errado' }, { env })).rejects.toMatchObject({ status: 422, teste: { resultado: 'RECUSADA' } });
		expect(configuracao.gravar).not.toHaveBeenCalled();
	});

	test('sem resposta: grava, registra o teste e devolve o aviso', async () => {
		modo = 'token_fora';
		const r = await gravacao.gravar(req, BASE, { client_id: 'demo-novo', client_secret: 'segredo-demo' }, { env });
		expect(configuracao.gravar).toHaveBeenCalled();
		expect(r.aviso).toMatch(/^Não foi possível confirmar a credencial com a Receita agora: /);
		expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/CREDENCIAL_TESTE = :resultado/), expect.objectContaining({ resultado: 'SEM_RESPOSTA' }), 'T');
		expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/CREDENCIAL_VALIDADE = NULL/), expect.anything(), 'T');
	});

	test('aceita: grava sem aviso', async () => {
		const r = await gravacao.gravar(req, BASE, { client_id: 'demo-novo', client_secret: 'segredo-demo' }, { env });
		expect(r).toMatchObject({ aviso: null, teste: { resultado: 'ACEITA' } });
	});

	test('sem o contrato da Apuração CBS: grava sem testar (nada vai à Receita) e avisa', async () => {
		const r = await gravacao.gravar(req, BASE, { client_id: 'demo-novo', client_secret: 'segredo-errado' }, { env: { ...env, APURACAO_CBS_ATIVO: 'N' } });
		expect(configuracao.gravar).toHaveBeenCalled();
		expect(r).toMatchObject({ teste: null, aviso: expect.stringMatching(/^A credencial foi gravada sem teste: A Apuração assistida da CBS não está contratada para o CNPJ 11\.222\.333/) });
		expect(b.executar).not.toHaveBeenCalledWith(expect.stringMatching(/CREDENCIAL_TESTE = :resultado/), expect.anything(), 'T');
	});

	test('produção sem confirmar: 422 com confirmar_producao e o aviso, sem gravar', async () => {
		const e = await gravacao.gravar(req, BASE, { ambiente: 'PRODUCAO' }, { env }).catch((x) => x);
		expect(e).toMatchObject({ status: 422, confirmar_producao: true });
		expect(e.message).toMatch(/beta/);
		expect(e.message).toMatch(/não substitui a apuração fiscal nem a contestação formal/);
		expect(configuracao.gravar).not.toHaveBeenCalled();
	});

	test('produção confirmada: grava quem e quando confirmou', async () => {
		const r = await gravacao.gravar(req, BASE, { ambiente: 'PRODUCAO', confirmar_producao: true }, { env });
		expect(r.producaoConfirmada).toBe(true);
		expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/PRODUCAO_CONFIRMADA_EM = NOW\(\)/), { base: BASE, u: 9 }, 'T');
	});

	test('voltar para a produção restrita não pede confirmação', async () => {
		configuracao.paraTela.mockImplementation(() => tela({ ambiente: 'PRODUCAO' }));
		await expect(gravacao.gravar(req, BASE, { ambiente: 'PRODUCAO_RESTRITA' }, { env })).resolves.toMatchObject({ producaoConfirmada: false });
	});
});

describe('aviso da validade', () => {
	test('avisa quem configura e os supervisores uma vez por validade', async () => {
		b.consultar.mockImplementation(async (sql) => (/information_schema/.test(sql) ? [{ tabelas: 2, colunas: 3 }]
			: [{ base: BASE, validade: '2026-12-30', avisada: null }, { base: '99888777', validade: '2027-03-01', avisada: null }]));
		expect(await validade.avisar({ hoje: '2026-12-22' })).toBe(1);
		expect(notificacao.criar).toHaveBeenCalledTimes(2);
		expect(notificacao.criar).toHaveBeenCalledWith(7, expect.objectContaining({ titulo: 'CBS: a credencial da Receita vai vencer', mensagem: expect.stringMatching(/30\/12\/2026/) }));
		b.executar.mockResolvedValueOnce(0);
		notificacao.criar.mockClear();
		expect(await validade.avisar({ hoje: '2026-12-22' })).toBe(0);
		expect(notificacao.criar).not.toHaveBeenCalled();
	});
});
