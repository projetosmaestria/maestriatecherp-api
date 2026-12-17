/**
 * Baixa de título a receber com boleto registrado no banco (chamado 52496): a baixa do boleto é pedida ao banco antes, a
 * baixa do título é simulada primeiro e, se o banco não baixar, o usuário decide.
 * Rodar: npx jest test/financeiro/baixa_boleto_registrado.test.js
 */
jest.mock('../../services/financeiro/cobranca_bancaria/exclusao', () => ({
	analisar: jest.fn(), baixarNoBanco: jest.fn(), baixarDoMotor: jest.fn(async () => {}),
}));
const boletos = require('../../services/financeiro/cobranca_bancaria/exclusao');
const b = require('../../services/financeiro/baixa/banco');
const { baixarComBoleto, situacao } = require('../../services/financeiro/baixa/boleto_registrado');

const X = { codigo: 10, documento: 'PRO.0007215-2', razao: 'tem boleto registrado', motivo: 'tem boleto registrado (baixe antes)' };
const analise = (a) => boletos.analisar.mockResolvedValue({ registrados: [X], motor: [], baixar: [], impedem: [], ...a });
const ordem = [];
const baixar = jest.fn(async ({ simular } = {}) => { ordem.push(simular ? 'simula' : 'baixa'); return simular ? null : { cod_baixa: 7 }; });

beforeEach(() => {
	jest.clearAllMocks();
	ordem.length = 0;
	boletos.baixarNoBanco.mockImplementation(async (l) => { ordem.push('banco'); return { baixados: l.map((x) => x.codigo), falhas: [] }; });
});

test('sem boleto em aberto (ou já baixado no banco): baixa direto', async () => {
	analise({ registrados: [] });
	const r = await baixarComBoleto([10], baixar);
	expect(ordem).toEqual(['baixa']);
	expect(r).toEqual({ cod_baixa: 7, boletos_banco: { pedidos: [], em_aberto: [] } });
});

test('boleto do desktop: simula, pede ao banco e só então baixa o título', async () => {
	analise({ baixar: [X] });
	const r = await baixarComBoleto([10], baixar);
	expect(ordem).toEqual(['simula', 'banco', 'baixa']);
	expect(r.boletos_banco.pedidos).toEqual([10]);
});

test('baixa que não passa nas conferências não mexe no boleto', async () => {
	analise({ baixar: [X] });
	await expect(baixarComBoleto([10], async () => { throw new b.ErroBaixa(422, 'Informe a conta'); })).rejects.toMatchObject({ status: 422 });
	expect(boletos.baixarNoBanco).not.toHaveBeenCalled();
});

test('banco recusou: 409 sem baixar; confirmado, baixa e avisa que o boleto ficou em aberto', async () => {
	analise({ baixar: [X] });
	boletos.baixarNoBanco.mockResolvedValue({ baixados: [], falhas: [{ codigo: 10, documento: X.documento, motivo: 'Título liquidado' }] });
	await expect(baixarComBoleto([10], baixar)).rejects.toMatchObject({ status: 409, detalhes: { boleto_nao_baixado: true, boletos: [{ codigo: 10, motivo: 'Título liquidado' }] } });
	expect(ordem).toEqual(['simula']);
	const r = await baixarComBoleto([10], baixar, { semBanco: true });
	expect(r.boletos_banco).toMatchObject({ pedidos: [], em_aberto: [{ codigo: 10 }] });
});

test('boleto que o MaestriaTech não baixa: pergunta antes de chamar o banco para os outros', async () => {
	analise({ baixar: [{ ...X, codigo: 11 }], impedem: [X] });
	await expect(baixarComBoleto([10, 11], baixar)).rejects.toMatchObject({ status: 409, detalhes: { boleto_nao_baixado: true } });
	expect(boletos.baixarNoBanco).not.toHaveBeenCalled();
});

test('boleto do motor: a varredura roda depois da baixa do título', async () => {
	analise({ motor: [X] });
	const r = await baixarComBoleto([10], baixar);
	expect(boletos.baixarDoMotor).toHaveBeenCalledWith([X]);
	expect(r.boletos_banco.pedidos).toEqual([10]);
});

test('situação para a tela', async () => {
	analise({ baixar: [X], impedem: [{ ...X, codigo: 12 }] });
	const s = await situacao([10, 12]);
	expect(s.get(10)).toEqual({ pelo_saxweb: true, motivo: '' });
	expect(s.get(12)).toEqual({ pelo_saxweb: false, motivo: X.razao });
});
