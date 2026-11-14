/*
 * Cotação de compra: envio do link ao fornecedor pelo XKEYchat (controllers/compra/cotacao_compra_link.js, whatsapp), sem
 * banco e sem XKEYchat: 403 sem a permissão, 404 cotação não visível, 409 sem o XKEYchat ativo (o front abre o WhatsApp
 * Web), 422 link inválido e celular vazio, fila com origem "cotacao", fornecedor e atendente do comprador, envio
 * registrado (canal X) com auditoria, e o histórico do envio sem o link depois de enviado.
 * Rodar: npx jest test/compra/cotacao_link_xkeychat
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ smtpDaEmpresa: jest.fn() }));
jest.mock('../../controllers/compra/cotacao_compra_acoes', () => ({ interno: { encerrarLinks: jest.fn() } }));
jest.mock('../../controllers/compra/cotacao_compra', () => ({
	interno: {
		exigir: jest.fn(async () => true),
		carregar: jest.fn(),
		visibilidade: jest.fn(async () => ''),
		consultar: jest.fn(async () => []),
		executar: jest.fn(async () => 1),
		agora: () => ({ dataHora: '2026-11-14 10:00:00' }),
		dataHoraBr: (d) => String(d || ''),
		regrasDaEmpresa: jest.fn(async () => ({ mensagem_envio: 'Olá {fornecedor}, responda a cotação {cotacao} da {empresa}: {link}', validade_link_dias: 7 })),
		LOG: { tabela: 'cad_cota', entidade: 'Cotação de compra', rotulos: {} },
	},
}));
jest.mock('../../services/integracao/xkeychat', () => ({
	ativo: jest.fn(async () => true),
	telefone: (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 10 ? `55${d}` : ''; },
}));
jest.mock('../../services/integracao/xkeychat_fila', () => ({ enfileirar: jest.fn(), processarAgora: jest.fn() }));

const auditoria = require('../../utils/auditoria');
const xkeychat = require('../../services/integracao/xkeychat');
const fila = require('../../services/integracao/xkeychat_fila');
const { interno: c } = require('../../controllers/compra/cotacao_compra');
const controller = require('../../controllers/compra/cotacao_compra_link');
const filaReal = jest.requireActual('../../services/integracao/xkeychat_fila');

const LINK = `https://sax.exemplo.com.br/cotacao/${'a'.repeat(80)}`;
const COTACAO = () => ({
	codigo: 12, situacao: 'EA', filial: 1, prazo_resposta: '2026-12-01 17:00', comprador_codigo: 3, empresa: 'Exemplo',
	fornecedores: [{ fornecedor: 40, nome: 'Fornecedor Exemplo', celular: '(44) 99999-1234', orcamento: 0, link: { ativo: true } }],
});

function pedir(req) {
	return new Promise((ok) => {
		const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(d) { ok({ status: this.statusCode, corpo: d }); return this; } };
		Promise.resolve(controller.whatsapp({ userId: 5, params: { id: '12', fornecedor: '40' }, body: { link: LINK }, ...req }, res));
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	c.exigir.mockImplementation(async () => true);
	c.carregar.mockImplementation(async () => COTACAO());
	xkeychat.ativo.mockImplementation(async () => true);
	fila.enfileirar.mockImplementation(async () => [{ id: 77, ids: [77], situacao: 'PENDENTE' }]);
});

test('sem a permissão 029.03: responde 403 e nada vai para a fila', async () => {
	c.exigir.mockImplementation(async (req, res) => { res.status(403).json({ message: 'sem permissão (029.03)' }); return false; });
	const r = await pedir();
	expect(r.status).toBe(403);
	expect(fila.enfileirar).not.toHaveBeenCalled();
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('cotação de empresa não liberada (não visível): 404', async () => {
	c.carregar.mockImplementation(async () => null);
	const r = await pedir();
	expect(r.status).toBe(404);
	expect(fila.enfileirar).not.toHaveBeenCalled();
});

test('sem o XKEYchat ativo na empresa: 409 com sem_xkeychat (o front abre o WhatsApp Web)', async () => {
	xkeychat.ativo.mockImplementation(async () => false);
	const r = await pedir();
	expect(r.status).toBe(409);
	expect(r.corpo.sem_xkeychat).toBe(true);
	expect(fila.enfileirar).not.toHaveBeenCalled();
});

test('link que não é o da cotação: 422', async () => {
	const r = await pedir({ body: { link: 'https://outro.site/qualquer' } });
	expect(r.status).toBe(422);
	expect(fila.enfileirar).not.toHaveBeenCalled();
});

test('fornecedor sem celular válido: 422 dizendo o que corrigir', async () => {
	c.carregar.mockImplementation(async () => { const k = COTACAO(); k.fornecedores[0].celular = ''; return k; });
	const r = await pedir();
	expect(r.status).toBe(422);
	expect(r.corpo.message).toContain('não tem celular válido');
});

test('envia pela fila com o link na mensagem, o fornecedor e o atendente do comprador; registra o envio (X) e audita', async () => {
	const r = await pedir();
	expect(r.status).toBe(200);
	expect(r.corpo).toMatchObject({ envio: 77, para: '5544999991234', xkeychat: true });
	const [itens] = fila.enfileirar.mock.calls[0];
	expect(itens[0]).toMatchObject({
		empresaId: 1, origem: 'cotacao', registroTabela: 'cad_cota', registroId: 12, fornecedorId: 40, telefone: '5544999991234',
		opcoes: { vendedor: 3, ocultar_links: true },
	});
	expect(itens[0].texto).toBe(`Olá Fornecedor Exemplo, responda a cotação 12 da Exemplo: ${LINK}`);
	expect(itens[0].clienteId).toBeUndefined();
	expect(fila.processarAgora).toHaveBeenCalledWith([77]);
	const update = c.executar.mock.calls.find(([sql]) => /UPDATE dp_principal\.cotacao_fornecedor_resposta SET ENVIADO_EM/.test(sql));
	expect(update[1]).toMatchObject({ canal: 'X', para: '5544999991234', codigo: 12, fornecedor: 40 });
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ registroId: 12, acao: 'A' }));
});

test('XKEYchat recusou na entrada da fila: 422 com o motivo e sem registrar o envio', async () => {
	fila.enfileirar.mockImplementation(async () => [{ situacao: 'RECUSADO', motivo: 'Celular inválido ou vazio no cadastro.' }]);
	const r = await pedir();
	expect(r.status).toBe(422);
	expect(r.corpo.message).toBe('Celular inválido ou vazio no cadastro.');
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('histórico do envio: o link pessoal sai do texto depois de enviado', () => {
	expect(filaReal._interno.ocultarLinks(`Responda: ${LINK}\nObrigado`)).toBe('Responda: [link pessoal enviado, oculto por segurança]\nObrigado');
});
