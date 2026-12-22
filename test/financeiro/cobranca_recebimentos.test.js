/*
 * Cobrança em Recebimentos: permissões alternativas (113.01, 102.20 e 033.20), situação dos boletos, formas de pagamento
 * do comprovante e histórico da impressão. Sem banco.
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), define: () => ({}) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', multiEmpresa: () => false, banco: (b) => `x_${b}` }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../models/financeiro/contas_receber', () => ({ findAll: jest.fn() }));
jest.mock('../../controllers/financeiro/contas_receber', () => ({ acessoRecebimentos: jest.fn(), tituloLiberado: jest.fn() }));
jest.mock('../../controllers/financeiro/cobranca_filtros', () => ({ EM_REMESSA: '0' }));
jest.mock('../../services/financeiro/baixa/banco', () => ({
	...jest.requireActual('../../services/financeiro/baixa/banco'), consultar: jest.fn(), FIN: () => 'x_financeiro',
}));

const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const ContasReceber = require('../../models/financeiro/contas_receber');
const receber = require('../../controllers/financeiro/contas_receber');
const cobranca = require('../../controllers/financeiro/cobranca');
const { situacaoBoleto } = require('../../controllers/financeiro/cobranca_acoes')._interno;
const { formas } = require('../../services/financeiro/baixa/comprovante');
const historico = require('../../services/financeiro/cobranca/historico');

const resposta = () => { const r = {}; r.status = jest.fn(() => r); r.json = jest.fn(() => r); return r; };
const permissoes = (...lista) => helper.verificarPermissao.mockImplementation(async (c) => lista.includes(c));

beforeEach(() => jest.clearAllMocks());

describe('permissões', () => {
	test('a 102.20 imprime e envia, mas não abre a tela de Cobranças', async () => {
		permissoes('102.20');
		const req = { userId: 4 };
		expect(await cobranca.exigir(req, resposta(), cobranca.PERMISSAO.imprimir)).toBe(true);
		expect(req._cobrancaPorRecebimentos).toBe(true);
		const res = resposta();
		expect(await cobranca.exigir({ userId: 4 }, res, cobranca.PERMISSAO.acessar)).toBe(false);
		expect(res.status).toHaveBeenCalledWith(403);
	});

	test('a 033.20 sozinha envia, mas não imprime; o aviso traz os dois caminhos', async () => {
		permissoes('033.20');
		expect(await cobranca.exigir({}, resposta(), cobranca.PERMISSAO.enviar)).toBe(true);
		const res = resposta();
		expect(await cobranca.exigir({}, res, cobranca.PERMISSAO.imprimir)).toBe(false);
		expect(res.json.mock.calls[0][0].message).toMatch(/113\.01[\s\S]*102\.20/);
	});

	test('sem a 113.01, título fora da visibilidade de Recebimentos responde 404', async () => {
		ContasReceber.findAll.mockResolvedValue([{ codigo: 1, filial: 1 }, { codigo: 2, filial: 1 }]);
		receber.acessoRecebimentos.mockResolvedValue({});
		receber.tituloLiberado.mockImplementation((a, t) => t.codigo === 1);
		const res = resposta();
		expect(await cobranca.titulosDaSelecao({ _cobrancaPorRecebimentos: true }, res, [1, 2])).toBeNull();
		expect(res.status).toHaveBeenCalledWith(404);
		expect(await cobranca.titulosDaSelecao({}, resposta(), [2, 1])).toEqual([{ codigo: 2, filial: 1 }, { codigo: 1, filial: 1 }]);
	});
});

describe('situação do boleto', () => {
	const titulo = { codigo: 5, valor: 1250, vencimento: '2026-12-10', acrescimo: 0, desconto: 0 };
	const regra = { juros: 0.033, multa: 2, carencia: 1, tipo_juros: 'S' };
	test('vencido: valor registrado no boleto e valor atualizado à parte', () => {
		const s = situacaoBoleto({ ...titulo, linha_digitavel: '' }, { valor: 1250 }, regra, '2026-12-22');
		expect(s).toMatchObject({ vencido: true, dias_atraso: 12, juros: 4.54, multa: 25, valor_boleto: 1250, valor_atualizado: 1279.54 });
		expect(s.motivo).toMatch(/ainda não foi gerado/);
	});
	test('a vencer: sem juros nem multa', () => {
		expect(situacaoBoleto(titulo, null, regra, '2026-12-10')).toMatchObject({ vencido: false, juros: 0, multa: 0, valor_atualizado: 1250, valor_boleto: null });
	});
});

describe('formas de pagamento do comprovante', () => {
	const vazio = { caixa: [], conta: [], cheques: [], cartoes: [], creditos: [] };
	test('no caixa, o Pix que também entra na conta conta uma vez e o troco aparece', () => {
		const r = formas({ ...vazio, caixa: [{ tipo: 'C', especie: 'D', valor: 600 }, { tipo: 'C', especie: 'X', valor: 400 }, { tipo: 'D', especie: 'S', valor: 29.77 }], conta: [{ tipo: 'C', valor: 400, conta: 'Banco' }] }, 970.23);
		expect(r.formas.map((f) => [f.forma, f.valor])).toEqual([['Dinheiro', 600], ['Pix', 400]]);
		expect(r.troco).toBe(29.77);
	});
	test('dinheiro gravado já sem o troco volta ao valor entregue', () => {
		const r = formas({ ...vazio, caixa: [{ tipo: 'C', especie: 'D', valor: 90 }, { tipo: 'D', especie: 'S', valor: 10 }] }, 90);
		expect(r).toMatchObject({ formas: [{ forma: 'Dinheiro', valor: 100 }], troco: 10 });
	});
	test('sem caixa: conta, cheque, cartão e crédito, com o detalhe de cada um', () => {
		const r = formas({ caixa: [], conta: [{ tipo: 'C', valor: 50, conta: 'Banco A' }], cheques: [{ valor: 30, numero: '101', vencimento: '2027-01-05' }], cartoes: [{ valor: 20, nome: 'Visa' }], creditos: [{ tipo: 'D', valor: 10 }] }, 110);
		expect(r.formas).toEqual([
			{ forma: 'Dinheiro ou depósito em conta', valor: 50, detalhe: 'Banco A' }, { forma: 'Cartão', valor: 20, detalhe: 'Visa' },
			{ forma: 'Cheque', valor: 30, detalhe: 'nº 101 para 05/01/2027' }, { forma: 'Crédito do cliente', valor: 10, detalhe: '' },
		]);
	});
});

describe('histórico da impressão', () => {
	const titulos = [{ codigo: 1, filial: 1, cliente: 7, valor: 10 }, { codigo: 2, filial: 2, cliente: 8, valor: 20 }];
	const banco = (status) => db.query.mockImplementation(async (sql, o) => {
		if (/HISTORICO_COBRANCA_AUTOMATICO/.test(sql)) return [{ v: o.replacements.f === 1 ? 'S' : 'N' }];
		if (/STATUS_HISTORICO_IMPRIME_BOLETO/.test(sql)) return status ? [{ d: status }] : [];
		return [1];
	});
	const gravou = (tabela) => db.query.mock.calls.filter(([sql]) => sql.includes(`INSERT INTO ${tabela}`)).length;
	test('só a empresa com o histórico automático grava; sem status, nada no histórico do cliente', async () => {
		banco('');
		expect(await historico.impressao({ userId: 4 }, titulos)).toBe(1);
		expect(gravou('x_financeiro.hist_cob')).toBe(1);
		expect(gravou('x_publico.cad_clie_auditoria')).toBe(0);
	});
	test('com o status configurado grava também o contato do cliente', async () => {
		banco('Boleto impresso');
		await historico.impressao({ userId: 4 }, titulos);
		expect(gravou('x_publico.cad_clie_auditoria')).toBe(1);
	});
});
