/*
 * Cliente cadastrado a partir de um lead do CRM (POST /cliente com `lead`; controllers/geral/cliente.js, decisão 14 dos
 * leads), sem banco: exige a 191.07 só quando vem o lead (403 com o caminho do 191), lead fora da visibilidade 404 e
 * lead já convertido 409, antes de gravar qualquer coisa. Dados fictícios.
 * Rodar: npx jest test/crm/lead_cliente
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: jest.fn(() => ({})) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), define: jest.fn(() => ({})), transaction: jest.fn(async (fn) => fn({})) }));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/projuris_campo', () => ({ permitido: async () => () => true }));
const mockCriar = jest.fn();
jest.mock('../../services/geral/cliente', () => ({ create: (...a) => mockCriar(...a) }));
jest.mock('../../models/geral/cliente', () => ({}));
jest.mock('../../models/geral/cliente_contato', () => ({}));
jest.mock('../../models/geral/cliente_subregiao', () => ({}));
jest.mock('../../controllers/geral/cliente_cadastro', () => ({ ROTULOS: {} }));
jest.mock('../../services/integracao/xkeychat_vinculos', () => ({}));
jest.mock('../../controllers/financeiro/contas_receber', () => ({ acessoRecebimentos: jest.fn(), condicaoAcesso: jest.fn(() => '') }));
const mockConferir = jest.fn();
jest.mock('../../controllers/crm/lead', () => ({ conferirConversao: (...a) => mockConferir(...a), marcarConvertido: jest.fn() }));

const cliente = require('../../controllers/geral/cliente');

const resposta = () => {
	const r = { statusCode: 200, corpo: null };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	r.send = (c) => { r.corpo = c; return r; };
	return r;
};
const req = (body) => ({ userId: 5, tipo: 'F', supervisor: 'N', query: {}, params: {}, body });

beforeEach(() => {
	jest.clearAllMocks();
	mockPermissoes.clear();
	['001.02', '191.07'].forEach((c) => mockPermissoes.add(c));
});

test('com lead e sem a 191.07: 403 com o caminho do 191 e nada gravado', async () => {
	mockPermissoes.delete('191.07');
	const res = resposta();
	await cliente.create(req({ lead: 20, nome: 'Construtora Exemplo' }), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.message).toContain('191.07');
	expect(res.corpo.message).toContain('191 - CRM Lista de Leads');
	expect(mockConferir).not.toHaveBeenCalled();
	expect(mockCriar).not.toHaveBeenCalled();
});

test('lead já convertido: 409; lead que o usuário não vê: 404 — o cliente não é criado', async () => {
	mockConferir.mockResolvedValueOnce({ status: 409, message: 'O lead 20 já foi convertido em cliente (200 - Cliente).' });
	let res = resposta();
	await cliente.create(req({ lead: 20, nome: 'Construtora Exemplo' }), res);
	expect(res.statusCode).toBe(409);
	expect(mockConferir).toHaveBeenCalledWith(expect.anything(), 20);
	mockConferir.mockResolvedValueOnce({ status: 404, message: 'Lead não encontrado.' });
	res = resposta();
	await cliente.create(req({ lead: 21, nome: 'Outra' }), res);
	expect(res.statusCode).toBe(404);
	expect(mockCriar).not.toHaveBeenCalled();
});

test('sem lead: a 191.07 nem é consultada', async () => {
	mockPermissoes.delete('191.07');
	const res = resposta();
	await cliente.create(req({ nome: '' }), res).catch(() => {});
	expect(require('../../utils/helper.util').verificarPermissao).not.toHaveBeenCalledWith('191.07', expect.anything());
	expect(mockConferir).not.toHaveBeenCalled();
});
