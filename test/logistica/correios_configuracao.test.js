/*
 * Configuração dos Correios da empresa e contrato do cliente: controllers + serviços contra o simulador, com o banco simulado.
 * Garante permissão, empresa liberada, validação, senha que nunca sai (resposta e log), token descartado ao mudar o acesso e
 * um só contrato ativo por cliente.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
delete process.env.CORREIOS_LIBERADO;

const mock = { empresa: null, transportadoras: [], embalagens: [], contratos: [], comandos: [], permissoes: true, filiais: null, cliente: { codigo: 7, nome: 'MARIA' } };
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin',
	consultar: jest.fn(async (sql, r = {}) => {
		if (/SELECT \* FROM pri\.empresas/.test(sql)) return mock.empresa ? [mock.empresa] : [];
		if (/FROM pri\.empresa_transportadora_correios/.test(sql)) return mock.transportadoras;
		if (/FROM pri\.embalagens_correios_empresa/.test(sql)) return mock.embalagens;
		if (/FROM pri\.integracao_cliente_correio_api/.test(sql)) return mock.contratos;
		if (/FROM pub\.cad_forn/.test(sql)) return r.novas.filter((c) => c < 1000).map((c) => ({ c }));
		if (/FROM pub\.projeto_atividades WHERE ID_ATIVIDADE = :a/.test(sql)) return r.a === 4 && r.p === 3 ? [{ ok: 1 }] : [];
		if (/WHERE (CODIGO|ID_PROJETO|ID_ATIVIDADE) = :c/.test(sql)) return r.c < 1000 ? [{ nome: `NOME ${r.c}`, ativo: 'S' }] : [];
		if (/SELECT FILIAL f/.test(sql)) return r.f < 10 ? [{ f: r.f }] : [];
		if (/SELECT FILIAL codigo/.test(sql)) return [{ codigo: 1, nome: 'MATRIZ' }, { codigo: 2, nome: 'FILIAL' }];
		return [];
	}),
	executar: jest.fn(async (sql, r) => { mock.comandos.push({ sql: sql.replace(/\s+/g, ' '), r }); return 1; }),
	inserir: jest.fn(async (sql, r) => { mock.comandos.push({ sql: sql.replace(/\s+/g, ' '), r }); return 50; }),
	emTransacao: jest.fn(async (t, f) => f({})),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (c) => mock.permissoes === true || mock.permissoes.includes(c)) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => mock.filiais), liberada: jest.fn(async (req, f) => mock.filiais === null || mock.filiais.includes(f)) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/parametro/integracoes', () => ({ registrarAtivacao: jest.fn(async () => true) }));
jest.mock('../../controllers/geral/cliente_acoes', () => ({ clienteDaAcao: jest.fn(async () => mock.cliente) }));

const simulador = require('../../demo/correios_simulado');
const auditoria = require('../../utils/auditoria');
const integracoes = require('../../controllers/parametro/integracoes');
const acoes = require('../../controllers/geral/cliente_acoes');
const empresa = require('../../controllers/parametro/integracao_correios');
const cliente = require('../../controllers/geral/cliente_correios');

const sim = simulador.criar();
beforeAll(async () => { process.env.CORREIOS_URL = `http://127.0.0.1:${await sim.ouvir(0)}`; });
afterAll(() => sim.fechar());
const ACESSO = { usuario: simulador.USUARIO, senha: simulador.SENHA, cartao: '0000000001' };
beforeEach(() => {
	sim.reiniciar(); jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(mock, {
		transportadoras: [{ codigo: 19, nome: 'CORREIOS', servico: '03298', adicional: '000', declarar: 'N' }],
		embalagens: [{ id: 1, tipo: '002', altura: '16.00', largura: '24.00', comprimento: '32.00', diametro: '0.00', padrao: 'S' }], contratos: [], comandos: [], permissoes: true, filiais: null,
		cliente: { codigo: 7, nome: 'MARIA' },
		empresa: {
			FILIAL: 1, CNPJ: '11.222.333/0001-81', RAZAO_SOCIAL: 'LOJA', CEP: '87013-000', CORREIO_ATIVO: 1, ID_CORREIO_API: ACESSO.usuario, SENHA_CORREIO_API: ACESSO.senha, CORREIO_NUMERO_CARTAO_POSTAGEM: ACESSO.cartao,
			CORREIO_NUMERO_CONTRATO: simulador.CONTRATO, CORREIO_NOME_REMETENTE: 'Loja', CORREIO_LOGRADOURO_REMETENTE: 'Rua A', CORREIO_NUMERO_REMETENTE: '1', CORREIO_BAIRRO_REMETENTE: 'Centro',
			CORREIO_CIDADE_REMETENTE: 'Maringá', CORREIO_ESTADO_REMETENTE: 'PR', CORREIO_CEP_ORIGEM: '87013000', GERAR_PLP_AUTOMATICA_CORREIOS: 'N', INFORMAR_DIAMETRO_CORREIO_API: 'N',
		},
	});
});

async function chamar(controller, metodo, body = {}, id = '1') {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[metodo]({ params: { id }, body, userId: 5, headers: {} }, res);
	return res;
}
const comando = (trecho) => mock.comandos.find((c) => c.sql.includes(trecho));
const semSenha = (x) => expect(JSON.stringify(x)).not.toContain(simulador.SENHA);

describe('empresa', () => {
	test.each([['obter', '1014.01'], ['salvar', '1014.03'], ['testar', '1014.06'], ['servicos', '1014.06']])('%s: 403 sem permissão, 404 empresa não liberada', async (m, codigo) => {
		mock.permissoes = ['001.01'];
		const r = await chamar(empresa, m);
		expect(r.statusCode).toBe(403); expect(r.corpo.message).toContain(codigo);
		mock.permissoes = true; mock.filiais = [2];
		expect((await chamar(empresa, m)).statusCode).toBe(404);
		expect((await chamar(empresa, m, {}, '1 OR 1=1')).statusCode).toBe(404);
		expect(mock.comandos).toHaveLength(0);
	});

	test('na transição, a 315 também abre e altera', async () => {
		mock.permissoes = ['315.01', '315.03'];
		expect((await chamar(empresa, 'obter')).statusCode).toBe(200);
		expect((await chamar(empresa, 'salvar', {})).statusCode).toBe(200);
	});

	test('a senha não volta e o que falta vira aviso', async () => {
		const r = await chamar(empresa, 'obter');
		semSenha(r.corpo);
		expect(r.corpo).toMatchObject({ ativo: 'S', acesso_configurado: true, avisos: [], remetente: { cep: '87013000' } });
		expect(r.corpo.servicos).toEqual(expect.arrayContaining([{ codigo: '03298', descricao: 'PAC' }, { codigo: '03220', descricao: 'SEDEX' }]));
		Object.assign(mock.empresa, { SENHA_CORREIO_API: '', CORREIO_CEP_ORIGEM: '' }); mock.transportadoras = [];
		const { avisos } = (await chamar(empresa, 'obter')).corpo;
		expect(avisos.join(' ')).toMatch(/a senha.*Remetente incompleto: CEP.*Nenhuma transportadora/);
	});

	test('grava, sem mexer no que não veio; o log não leva a senha', async () => {
		const r = await chamar(empresa, 'salvar', { plp_automatica: 'S' });
		expect(r.statusCode).toBe(200);
		expect(mock.comandos).toHaveLength(1);
		expect(mock.comandos[0].r).toMatchObject({ ativo: 1, senha: ACESSO.senha, nome: 'Loja', plp: 'S', diametro: 'N' });
		expect(mock.comandos[0].sql).not.toContain('TOKEN_CORREIO_API');
		expect(mock.comandos[0].sql).not.toMatch(/LOGISTICA_REVERSA|DIRETORIA|IMPRESSORA/);
		expect(integracoes.registrarAtivacao).toHaveBeenCalledWith(expect.anything(), 1, 'correios');
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		semSenha(auditoria.registrar.mock.calls[0][1]); semSenha(r.corpo);
	});

	test('mudar o acesso descarta o token guardado', async () => {
		await chamar(empresa, 'salvar', { senha: 'outra-senha' });
		expect(mock.comandos[0].sql).toContain("TOKEN_CORREIO_API = ''");
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.depois.senha).toBe('alterada'); expect(JSON.stringify(log)).not.toContain('outra-senha');
	});

	test('422 com todos os problemas de uma vez e nada gravado', async () => {
		mock.empresa.SENHA_CORREIO_API = '';
		const r = await chamar(empresa, 'salvar', {
			ativo: 'S', cartao: 'abc', remetente: { cep: '123', uf: 'XX' }, transportadoras: [{ transportadora: 19, servico: '' }, { transportadora: 19, servico: '03220' }, { transportadora: 5000, servico: '03220', adicional: '999' }],
			embalagens: [{ tipo: '002', altura: 1, largura: 2, padrao: 'S' }, { tipo: '001', padrao: 'S' }, { tipo: '001' }],
		});
		expect(r.statusCode).toBe(422); expect(mock.comandos).toHaveLength(0);
		const t = r.corpo.campos.join('\n');
		for (const trecho of ['Cartão de postagem', 'informe a senha', 'CEP do remetente', 'UF do remetente', 'informe o código do serviço', 'repetida', '5000 não encontrada', 'adicional inválido', 'informe comprimento', 'só uma como padrão', 'mesmas medidas']) expect(t).toContain(trecho);
	});

	test('transportadoras e embalagens: só o que mudou é tirado ou incluído', async () => {
		await chamar(empresa, 'salvar', { transportadoras: [{ transportadora: 20, servico: '03220', adicional: '019', declarar: 'S' }], embalagens: [{ tipo: '002', altura: '16', largura: 24, comprimento: '32,00' }, { tipo: '003', comprimento: 60, diametro: 12, padrao: 'S' }] });
		expect(comando('DELETE FROM pri.empresa_transportadora_correios').r.ficam).toEqual([20]);
		expect(comando('INSERT INTO pri.empresa_transportadora_correios').r).toMatchObject({ transportadora: 20, servico: '03220', adicional: '019', declarar: 'S', empresa: 1 });
		expect(comando('DELETE FROM pri.embalagens_correios_empresa')).toBeUndefined();
		expect(comando('UPDATE pri.embalagens_correios_empresa').r).toEqual({ id: 1, padrao: 'N' });
		expect(comando('INSERT INTO pri.embalagens_correios_empresa').r).toMatchObject({ tipo: '003', padrao: 'S' });
	});

	test('testar só pede o acesso: não cria etiqueta, não grava, não devolve o token', async () => {
		const r = await chamar(empresa, 'testar');
		expect(r.corpo.ok).toBe(true); expect(r.corpo.token).toBeUndefined();
		expect(sim.chamadas()).toEqual(['POST /token/v1/autentica/cartaopostagem']); expect(mock.comandos).toHaveLength(0);
		const errado = (await chamar(empresa, 'testar', { senha: 'errada-123' })).corpo;
		expect(errado).toMatchObject({ ok: false, motivo: expect.stringContaining('recusaram o acesso') }); expect(JSON.stringify(errado)).not.toContain('errada-123');
	});

	test('servidor não liberado: avisa sem chamar os Correios', async () => {
		const url = process.env.CORREIOS_URL;
		process.env.CORREIOS_URL = 'https://api.correios.com.br';
		try { expect((await chamar(empresa, 'testar')).corpo).toMatchObject({ ok: false, nao_liberado: true }); } finally { process.env.CORREIOS_URL = url; }
	});

	test('serviços do contrato', async () => {
		const r = await chamar(empresa, 'servicos');
		expect(r.corpo.servicos).toEqual(expect.arrayContaining([{ codigo: '03298', descricao: 'PAC CONTRATO AG' }]));
		expect((await chamar(empresa, 'servicos', { contrato: '1' })).corpo).toMatchObject({ ok: false, motivo: expect.stringContaining('Contrato não encontrado') });
		expect((await chamar(empresa, 'servicos', { contrato: '' })).corpo).toMatchObject({ ok: false, motivo: 'Informe o número do contrato.' });
	});
});

describe('contrato do cliente', () => {
	const NOVO = { ...ACESSO, ativo: 'S', remetente: { nome: 'Maria', cep: '90010-150', logradouro: 'Rua B', numero: '2', bairro: 'Centro', cidade: 'Porto Alegre', uf: 'rs' } };
	const GRAVADO = { ID: 3, CLIENTE_ID: 7, ATIVO: 'S', ID_CORREIO_API: ACESSO.usuario, SENHA_CORREIO_API: ACESSO.senha, CARTAO_POSTAGEM: ACESSO.cartao, GERAR_CONTA_RECEBER: 'N', EMPRESA_NOTA_FISCAL_CONTA_RECEBER: 'N', EMPRESA_CONTA_RECEBER_ID: 2, DIAS_VENCIMENTO_CONTA_RECEBER: 7 };

	test('exige 433.110 e para quando o acesso é negado', async () => {
		acoes.clienteDaAcao.mockResolvedValue(null);
		for (const m of ['obter', 'salvar', 'testar']) await chamar(cliente, m);
		expect(acoes.clienteDaAcao.mock.calls.every(([, , p]) => p.codigo === '433.110')).toBe(true);
		expect(mock.comandos).toHaveLength(0);
		acoes.clienteDaAcao.mockImplementation(async () => mock.cliente);
	});

	test('sem contrato devolve os valores iniciais; empresas só as liberadas', async () => {
		mock.filiais = [2];
		expect((await chamar(cliente, 'obter')).corpo).toMatchObject({ configurado: false, ativo: 'S', dias: 1, empresa: 0, empresas: [{ codigo: 2 }] });
	});

	test('inclui com o título do frete', async () => {
		const r = await chamar(cliente, 'salvar', { ...NOVO, gerar: 'S', acrescimo: '10,5', dias: '7', tipo: 2, plano: 5, projeto: 3, atividade: 4 });
		expect(r.statusCode).toBe(200); semSenha(r.corpo); semSenha(auditoria.registrar.mock.calls[0][1]);
		expect(comando('INSERT INTO pri.integracao_cliente_correio_api').r).toMatchObject({ cliente: 7, ESTADO_REMETENTE: 'RS', CEP_REMETENTE: '90010150', PERCENTUAL_SPREAD: 10.5, DIAS_VENCIMENTO_CONTA_RECEBER: 7, TIPO_RECEBIMENTO_ID: 2, CENTRO_CUSTO_ID: null, EMPRESA_NOTA_FISCAL_CONTA_RECEBER: 'S', TOKEN_CORREIO_API: '' });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ acao: 'I', registroId: 7 });
	});

	test('422: acesso, título sem tipo e plano, atividade de outro projeto, empresa não liberada', async () => {
		mock.filiais = [1];
		const r = await chamar(cliente, 'salvar', { ativo: 'S', gerar: 'S', acrescimo: -1, dias: 1.5, projeto: 9, atividade: 4, empresa: 2, centro: 5000 });
		expect(r.statusCode).toBe(422); expect(mock.comandos).toHaveLength(0);
		const t = r.corpo.campos.join('\n');
		for (const trecho of ['Informe o usuário', 'Acréscimo', 'Dias para o vencimento', 'não é do projeto', 'não liberada para você', 'Centro de custo: código 5000', 'o tipo de recebimento', 'o plano financeiro']) expect(t).toContain(trecho);
	});

	test('altera o existente, mantém a empresa que o usuário não vê e desativa o contrato repetido', async () => {
		mock.contratos = [GRAVADO, { ...GRAVADO, ID: 4 }, { ...GRAVADO, ID: 5, ATIVO: 'N' }];
		mock.filiais = [1];
		const r = await chamar(cliente, 'salvar', { dias: 10 });
		expect(r.statusCode).toBe(200); expect(r.corpo.message).toContain('Outro contrato ativo');
		expect(comando('SET ID_CORREIO_API').r).toMatchObject({ id: 3, DIAS_VENCIMENTO_CONTA_RECEBER: 10, EMPRESA_CONTA_RECEBER_ID: 2 });
		expect(comando('SET ID_CORREIO_API').sql).not.toContain('TOKEN_CORREIO_API');
		expect(comando("SET ATIVO = 'N'").r).toEqual({ repetidos: [4] });
		expect(comando('INSERT')).toBeUndefined();
	});

	test('testa o acesso do contrato', async () => {
		mock.contratos = [GRAVADO];
		expect((await chamar(cliente, 'testar')).corpo).toMatchObject({ ok: true });
	});
});
