/*
 * Solicitação de aprovação do orçamento (controllers/vendas/pedido_venda_aprovacao.js), sem banco: permissões do desktop
 * (017.81 / 017.82), parâmetro da empresa obrigatório (422), só orçamento/OS em aberto (409), já aguardando ou não
 * aguardando (409), troca de status pela rotina única, data da solicitação, histórico em hist_orc com o texto do
 * desktop, auditoria e avisos no sino (aprovadores ao solicitar, vendedor ao cancelar).
 */
const mockConsultas = [];
let mockRespostas = [];
const mockResponder = (sql) => {
	const r = mockRespostas.find(([re]) => re.test(sql));
	return r ? r[1] : [];
};
jest.mock('../../databases/sq_principal', () => ({ transaction: jest.fn(async (rotina) => rotina('T')) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../services/vendas/status_pedido', () => ({
	trocar: jest.fn(async (t, { para }) => ({ mudou: true, de: para ? 0 : 3, para, descricao: para ? 'Aguardando aprovação' : 'Nenhum', descricao_anterior: para ? 'Nenhum' : 'Aguardando aprovação' })),
}));
let mockStatusEmpresa = 3;
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({
	empresa: jest.fn(async () => ({ STATUS_SOLICITACAO_APROVACAO_ID: mockStatusEmpresa })),
}));

let mockPermitidas = [];
let mockRegistro = null;
jest.mock('../../controllers/vendas/pedido_venda_acoes', () => ({
	interno: {
		registroDaRota: jest.fn(async (req, res) => {
			if (!mockRegistro) { res.status(404).json({ message: 'Registro de venda não encontrado.' }); return null; }
			return mockRegistro;
		}),
		nomeRegistro: (r) => `orçamento ${r.codigo}`,
	},
}));
jest.mock('../../controllers/vendas/pedido_venda', () => {
	const caminho = { caminho: 'Caminho' };
	return {
		interno: {
			PERMISSAO: { novo: caminho },
			SITUACOES: { EA: 'Em aberto', AI: 'Aprovado' },
			LOG: { tabela: 'cad_orca', rotulos: {} },
			consultar: jest.fn(async (sql, replacements) => { mockConsultas.push({ sql, replacements }); return mockResponder(sql); }),
			executar: jest.fn(async (sql, replacements) => { mockConsultas.push({ sql, replacements }); return []; }),
			pode: jest.fn(async (p) => mockPermitidas.includes(p.codigo)),
			semPermissao: (res, acao, p) => res.status(403).json({ message: `Você não tem permissão para ${acao}.`, codigo: p.codigo }),
			entidade: () => 'Orçamento de venda',
			agora: () => ({ data: '2026-12-19', hora: '10:30:00' }),
			paraLatin1: (t) => String(t),
			dataBr: (d) => String(d || '').split('-').reverse().join('/'),
			apelidoUsuario: async () => ({ apelido: 'ANA', nome: 'Ana Souza' }),
			ehContrato: (r) => String(r.tipo) === '4',
		},
	};
});

const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const statusPedido = require('../../services/vendas/status_pedido');
const aprovacao = require('../../controllers/vendas/pedido_venda_aprovacao');

const resposta = () => {
	const res = { headersSent: false };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((b) => { res.body = b; res.statusCode = res.statusCode || 200; return res; });
	return res;
};
const requisicao = (body = {}) => ({ params: { id: '50' }, body, userId: 1 });
const sqls = (re) => mockConsultas.filter((c) => re.test(c.sql));

beforeEach(() => {
	jest.clearAllMocks();
	mockConsultas.length = 0;
	mockRespostas = [];
	mockPermitidas = ['017.81', '017.82'];
	mockStatusEmpresa = 3;
	mockRegistro = { codigo: 50, tipo: '1', situacao: 'EA', status: 0, filial: 1, vendedor: 5 };
});

describe('Solicitar aprovação (POST /pedidos_venda/:id/solicitar_aprovacao)', () => {
	test('sem 017.81 responde 403 e não grava', async () => {
		mockPermitidas = [];
		const res = resposta();
		await aprovacao.solicitar(requisicao(), res);
		expect(res.statusCode).toBe(403);
		expect(res.body.codigo).toBe('017.81');
		expect(statusPedido.trocar).not.toHaveBeenCalled();
	});

	test('sem o status no parâmetro da empresa responde 422 com o caminho', async () => {
		mockStatusEmpresa = 0;
		const res = resposta();
		await aprovacao.solicitar(requisicao(), res);
		expect(res.statusCode).toBe(422);
		expect(res.body.message).toMatch(/Parâmetros da empresa/);
		expect(statusPedido.trocar).not.toHaveBeenCalled();
	});

	test('pedido ou registro já aguardando aprovação respondem 409', async () => {
		mockRegistro.situacao = 'AI';
		let res = resposta();
		await aprovacao.solicitar(requisicao(), res);
		expect(res.statusCode).toBe(409);
		mockRegistro.situacao = 'EA';
		mockRegistro.status = 3;
		res = resposta();
		await aprovacao.solicitar(requisicao(), res);
		expect(res.statusCode).toBe(409);
		expect(res.body.message).toMatch(/já está aguardando aprovação/);
		expect(statusPedido.trocar).not.toHaveBeenCalled();
	});

	test('descrição acima de 500 caracteres responde 422', async () => {
		const res = resposta();
		await aprovacao.solicitar(requisicao({ descricao: 'x'.repeat(501) }), res);
		expect(res.statusCode).toBe(422);
	});

	test('troca o status, grava a data e o histórico do desktop e avisa os aprovadores', async () => {
		mockRespostas = [[/AVISAR_SOLICITACAO_APROVACAO/, [{ codigo: 9 }, { codigo: 12 }]], [/cad_clie/, [{ cliente: 'Cliente Exemplo', total: 1500 }]]];
		const res = resposta();
		await aprovacao.solicitar(requisicao({ descricao: 'Desconto de 12%' }), res);
		expect(res.statusCode).toBe(200);
		expect(statusPedido.trocar).toHaveBeenCalledWith('T', expect.objectContaining({ codigo: 50, para: 3, origem: 'solicitação de aprovação' }));
		expect(sqls(/DATA_SOLICITACAO_APROVACAO = :data/)[0].replacements.data).toBe('2026-12-19 10:30:00');
		const hist = sqls(/INSERT INTO x_principal\.hist_orc/)[0].replacements;
		expect(hist.texto).toBe('PEDIDO/ORÇAMENTO ENVIADO PARA SOLICITAÇÃO DE APROVAÇÃO.\r\nDesconto de 12%');
		// aprovadores: o vendedor do registro na lista do aprovador ou lista vazia; quem pediu fica de fora
		expect(sqls(/AVISAR_SOLICITACAO_APROVACAO/)[0].replacements).toEqual({ quem: 1, vendedor: 5 });
		expect(notificacao.criar).toHaveBeenCalledTimes(2);
		expect(notificacao.criar).toHaveBeenCalledWith(9, expect.objectContaining({ titulo: 'Orçamento 50 aguardando aprovação', link: 'sales/details_view/50' }));
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
		expect(res.body.aprovadores_avisados).toBe(2);
	});
});

describe('Cancelar solicitação de aprovação (DELETE /pedidos_venda/:id/solicitar_aprovacao)', () => {
	test('sem 017.82 responde 403', async () => {
		mockPermitidas = ['017.81'];
		mockRegistro.status = 3;
		const res = resposta();
		await aprovacao.cancelar(requisicao(), res);
		expect(res.statusCode).toBe(403);
		expect(res.body.codigo).toBe('017.82');
	});

	test('registro fora do status de solicitação responde 409', async () => {
		const res = resposta();
		await aprovacao.cancelar(requisicao(), res);
		expect(res.statusCode).toBe(409);
		expect(statusPedido.trocar).not.toHaveBeenCalled();
	});

	test('volta para sem status, limpa a data, grava o histórico e avisa o vendedor', async () => {
		mockRegistro.status = 3;
		const res = resposta();
		await aprovacao.cancelar(requisicao({ motivo: 'Cliente desistiu do desconto' }), res);
		expect(res.statusCode).toBe(200);
		expect(statusPedido.trocar).toHaveBeenCalledWith('T', expect.objectContaining({ para: 0 }));
		expect(sqls(/DATA_SOLICITACAO_APROVACAO = :data/)[0].replacements.data).toBeNull();
		expect(sqls(/hist_orc/)[0].replacements.texto).toBe('CANCELAMENTO DA SOLICITAÇÃO DE APROVAÇÃO DO PEDIDO/ORÇAMENTO.\r\nCliente desistiu do desconto');
		expect(notificacao.criar).toHaveBeenCalledWith(5, expect.objectContaining({ titulo: 'Solicitação de aprovação do orçamento 50 cancelada' }));
	});

	test('quem cancela sendo o próprio vendedor não recebe aviso', async () => {
		mockRegistro.status = 3;
		mockRegistro.vendedor = 1;
		const res = resposta();
		await aprovacao.cancelar(requisicao(), res);
		expect(res.statusCode).toBe(200);
		expect(notificacao.criar).not.toHaveBeenCalled();
	});
});

describe('aguardando()', () => {
	test('só orçamento/OS em aberto no status da empresa', async () => {
		expect(await aprovacao.aguardando({ situacao: 'EA', tipo: '1', status: 3, filial: 1 })).toBe(true);
		expect(await aprovacao.aguardando({ situacao: 'EA', tipo: '1', status: 2, filial: 1 })).toBe(false);
		expect(await aprovacao.aguardando({ situacao: 'AI', tipo: '1', status: 3, filial: 1 })).toBe(false);
		expect(await aprovacao.aguardando({ situacao: 'EA', tipo: '4', status: 3, filial: 1 })).toBe(false);
		mockStatusEmpresa = 0;
		expect(await aprovacao.aguardando({ situacao: 'EA', tipo: '1', status: 0, filial: 1 })).toBe(false);
	});
});
