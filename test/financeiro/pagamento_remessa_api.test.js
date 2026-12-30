// Pagamentos pela API do Sicoob: o que o controller exige (permissão, filial, campos) e as travas de "Conferir no banco",
// que impedem o pagamento em dobro. Sem banco de dados: acesso e cliente do Sicoob simulados.
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(), condicao: jest.fn(async () => '') }));
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'` }));
jest.mock('../../controllers/financeiro/pagamento_remessa_filtros', () => ({}));
jest.mock('../../services/financeiro/baixa/banco', () => ({
	FIN: () => 'x_financeiro', r2: (v) => Math.round(Number(v) * 100) / 100, agora: () => ({ data: '2026-12-30', hora: '10:00:00' }), dataValida: (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : null),
	consultar: jest.fn(), executar: jest.fn(async () => 1), emTransacao: (t, f) => f({}), comTravaCodBaixa: (f) => f(),
}));
jest.mock('../../services/financeiro/remessa_pagamento/convenio_api', () => ({ cliente: jest.fn(), anotar: jest.fn(async () => {}), instalada: async () => true }));
jest.mock('../../services/financeiro/remessa_pagamento/index', () => {
	const { ErroRemessa } = require('../../services/financeiro/remessa_pagamento/erro');
	return {
		ErroRemessa, PREFIXO_API: 'API-', limiteConferir: () => '2026-12-30 09:58:00', resumoVazio: () => ({ agendados: [], pagos: [], recusados: [], cancelados: [], erros: [], baixas: [] }),
		lerConvenio: jest.fn(async () => ({ id: 1, canal: 'API', ativo: 'S', conta_nome: 'Sicoob' })), empresaDoConvenio: async () => ({ dados: {} }), aplicarSituacao: jest.fn(async () => {}),
		usuariosRemessa: async () => [], avisar: async () => {}, lerRemessa: jest.fn(), remessaDoItem: jest.fn(),
	};
});

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const b = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/financeiro/remessa_pagamento/index');
const convenioApi = require('../../services/financeiro/remessa_pagamento/convenio_api');
const { ErroBanco } = require('../../services/financeiro/remessa_pagamento/sicoob_api');
const envio = require('../../services/financeiro/remessa_pagamento/envio_api');
const controller = require('../../controllers/financeiro/pagamento_remessa');

const chamar = async (acao, { params = { id: 7 }, body = {} } = {}) => {
	const res = { codigo: 200, status(s) { this.codigo = s; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[acao]({ userId: 5, params, body, query: {}, headers: {} }, res);
	return res;
};
beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	filiais.liberada.mockResolvedValue(true);
	servico.lerRemessa.mockResolvedValue({ id: 7, filial: 1, canal_api: true, situacao: 'G', situacao_nome: 'Aguardando liberação', convenio_id: 1 });
	servico.remessaDoItem.mockResolvedValue([7]);
});

describe('controller', () => {
	test.each([['enviar', '1024.03'], ['consultar', '1024.04'], ['conferir', '1024.04'], ['testarConvenio', '1024.06']])('%s sem a permissão %s: 403 com o caminho', async (acao, codigo) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
		const r = await chamar(acao, { body: { pago: 'N' } });
		expect(r.codigo).toBe(403);
		expect(r.corpo.permissao).toBe(codigo);
		expect(r.corpo.message).toMatch(/1024 - Pagamentos por remessa/);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test.each(['enviar', 'consultar', 'conferir'])('%s de filial não liberada: 404', async (acao) => {
		filiais.liberada.mockResolvedValue(false);
		expect((await chamar(acao, { body: { pago: 'N' } })).codigo).toBe(404);
	});
	test('conferir sem dizer se pagou: 422', async () => {
		expect((await chamar('conferir')).codigo).toBe(422);
	});
	test('enviar antes de liberar o lote, ou remessa por arquivo: 409', async () => {
		expect((await chamar('enviar')).codigo).toBe(409);
		servico.lerRemessa.mockResolvedValue({ id: 7, filial: 1, canal_api: false, situacao: 'L' });
		expect((await chamar('enviar')).codigo).toBe(409);
		expect((await chamar('consultar')).codigo).toBe(409);
	});
});

describe('conferir no banco', () => {
	const linha = (extra = {}) => ({ id: 30, codigo: 900, remessa: 7, convenio: 1, forma: 'TED', valor: 50, dados: '{}', situacao: 'EN', data: '2026-12-30', chave: 'k', lote: '', id_banco: '', assinatura: 'N', atualizado_em: '2026-12-30 09:00:00', ...extra });
	/** Estado do item: a consulta do banco que grava ID_BANCO aparece na releitura. */
	const preparar = (item, consultarTed) => {
		b.consultar.mockImplementation(async (sql) => (/FOR UPDATE/.test(sql) ? [{ ...item, seu: 'P900' }] : /AS atual FROM/.test(sql) ? [{ assinatura: 'N', atual: 30 }] : [{ ...item }]));
		b.executar.mockImplementation(async (sql, r) => { if (/SET SITUACAO = :sit/.test(sql)) { item.situacao = r.sit; if (r.id_banco) item.id_banco = r.id_banco; } return 1; });
		const api = { consultarTed: jest.fn(consultarTed) };
		convenioApi.cliente.mockResolvedValue(api);
		return api;
	};
	const pendente = async () => ({ situacao: 'EN', assinatura: true, idBanco: '', mensagem: 'Aguardando a assinatura', valorInformado: 0 });
	const erro = (tipo, status, mensagem) => async () => { throw new ErroBanco(tipo, mensagem, { status }); };

	test('envio de menos de 2 minutos: 409, sem perguntar ao banco', async () => {
		const api = preparar(linha({ atualizado_em: '2026-12-30 09:59:30' }), pendente);
		await expect(envio.resolver(30, { pago: false })).rejects.toMatchObject({ status: 409 });
		expect(api.consultarTed).not.toHaveBeenCalled();
	});
	test('"não pago" com a TED no banco, à espera de assinatura e sem número: 409, e deixa de ser "sem resposta"', async () => {
		const item = linha(); preparar(item, pendente);
		await expect(envio.resolver(30, { pago: false })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/acabou de responder/) });
		expect(item).toMatchObject({ situacao: 'EN', id_banco: '30' });
	});
	test.each([['tempo esgotado', erro('SEM_RESPOSTA', 503, 'indisponível')], ['erro que não diz que não existe', erro('RECUSADO', 400, 'Parâmetro inválido')]])('"não pago" com a consulta sem certeza (%s): 409', async (_, f) => {
		const item = linha(); preparar(item, f);
		await expect(envio.resolver(30, { pago: false })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/ainda não confirmou/) });
		expect(item.situacao).toBe('EN');
	});
	test('"não pago" sem conexão com o banco: não libera', async () => {
		const item = linha(); preparar(item, erro('NAO_ENVIADO', 0, 'sem conexão'));
		await expect(envio.resolver(30, { pago: false })).rejects.toMatchObject({ status: 502 });
		expect(item.situacao).toBe('EN');
	});
	test('"não pago" com o banco dizendo que não existe: libera novo envio', async () => {
		const item = linha(); preparar(item, erro('RECUSADO', 404, 'Transferência não encontrada.'));
		await envio.resolver(30, { pago: false });
		expect(item.situacao).toBe('ER');
	});
	test('pago exige data até hoje', async () => {
		preparar(linha(), pendente);
		await expect(envio.resolver(30, { pago: true })).rejects.toMatchObject({ status: 422 });
		await expect(envio.resolver(30, { pago: true, data: '2026-12-31' })).rejects.toMatchObject({ status: 422 });
	});
});
