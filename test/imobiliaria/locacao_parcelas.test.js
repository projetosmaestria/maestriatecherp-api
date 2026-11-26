/*
 * Testes da alteração das parcelas do contrato de locação (services/imobiliaria/locacao_parcelas.js), sem banco:
 * parcelas faturadas/canceladas e alteradas por outra pessoa (409), vencimento na vigência, número até o total do imóvel,
 * valor bruto (zero aceito, 449.12), desconto, tipo de recebimento ativo, números repetidos com confirmação e o UPDATE
 * condicionado aos valores lidos.
 * Rodar: npx jest test/imobiliaria/locacao_parcelas
 */
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	transaction: jest.fn(async (fn) => fn('trx')),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0' }));
jest.mock('../../services/imobiliaria/locacao', () => {
	class ErroLocacao extends Error {
		constructor(tipo, mensagem, detalhes = {}) { super(mensagem); this.tipo = tipo; this.detalhes = detalhes; }
	}
	return { ErroLocacao, codigoReal: (v) => Number(v), ler: jest.fn(), parcelasDe: jest.fn() };
});

const principal = require('../../databases/sq_principal');
const locacoes = require('../../services/imobiliaria/locacao');
const parcelas = require('../../services/imobiliaria/locacao_parcelas');

const parcela = (controle, numero, extra = {}) => ({
	controle, parcela: numero, imovel: 12, tipo_imovel: 'B', imovel_nome: 'Loja 12', valor_bruto: 1000, valor_desconto: 0, valor: 1000,
	vencimento: `2026-${String(numero).padStart(2, '0')}-10`, dia_semana: 'terça-feira', situacao: 'A', tipo_recebimento: 5, alterou_vencimento: 'N', ...extra,
});
let lista;
const original = (p) => ({ parcela: p.parcela, tipo_recebimento: p.tipo_recebimento, valor_bruto: p.valor_bruto, valor_desconto: p.valor_desconto, vencimento: p.vencimento });
const pedido = (controle, mudancas) => { const p = lista.find((x) => x.controle === controle); return { controle, ...original(p), ...mudancas, original: original(p) }; };
const erro = async (corpo, opcoes = {}) => {
	try { await parcelas.alterar(7, corpo, opcoes); } catch (e) { return e; }
	return null;
};

beforeEach(() => {
	jest.clearAllMocks();
	lista = [parcela(1, 1), parcela(2, 2), parcela(3, 3, { situacao: 'F' }), parcela(4, 4, { situacao: 'C' }), parcela(5, 1, { imovel: 30, imovel_nome: 'Loja 30' })];
	locacoes.ler.mockResolvedValue({ codigo: 'X7', numero: 7, vigencia_inicial: '2026-01-01', vigencia_final: '2026-12-31' });
	locacoes.parcelasDe.mockImplementation(async () => lista.map((p) => ({ ...p })));
	principal.query.mockImplementation(async (sql) => (/^SELECT CODIGO/.test(sql.trim()) ? [{ codigo: 5 }, { codigo: 8 }] : [{ affectedRows: 1 }]));
});

test('desconto e vencimento: valor = bruto - desconto, vencimento alterado e dia da semana refeito', async () => {
	const r = await parcelas.alterar(7, { parcelas: [pedido(2, { valor_desconto: '150,50', vencimento: '2026-02-15' })] });
	expect(r.alteradas).toBe(1);
	const update = principal.query.mock.calls.find(([sql]) => /UPDATE locacao_parcelas/.test(sql))[1].replacements;
	expect(update).toMatchObject({ desconto: 150.5, valor: 849.5, vencimento: '2026-02-15', dia: 'domingo', alterou: 'S', controle: 2, parcelaAntes: 2, vencimentoAntes: '2026-02-10' });
	expect(r.antes.p2).toBe('vencimento 10/02/2026 · desconto 0,00 · valor 1.000,00');
	expect(r.depois.p2).toBe('vencimento 15/02/2026 · desconto 150,50 · valor 849,50');
	expect(r.rotulos.p2).toBe('Parcela 2 (Loja 12)');
});

test('parcela faturada ou cancelada e parcela alterada por outra pessoa: 409 sem gravar', async () => {
	const e = await erro({ parcelas: [pedido(3, { valor_desconto: 10 }), pedido(4, { valor_desconto: 10 }), { ...pedido(1, { valor_desconto: 10 }), original: { ...original(lista[0]), valor_desconto: 5 } }] });
	expect(e.tipo).toBe('em_uso');
	expect(e.detalhes.erros).toEqual([
		'Parcela 3 (Loja 12): já foi faturada.',
		'Parcela 4 (Loja 12): foi cancelada.',
		'Parcela 1 (Loja 12): foi alterada por outra pessoa depois que a tela foi aberta.',
	]);
	expect(principal.query.mock.calls.some(([sql]) => /UPDATE/.test(sql))).toBe(false);
});

test('validações: vencimento, número, bruto, desconto e tipo de recebimento numa resposta só', async () => {
	const e = await erro({ parcelas: [
		pedido(1, { vencimento: '' }),
		pedido(2, { vencimento: '2027-01-10', parcela: 5 }),
		pedido(5, { valor_desconto: 2000, tipo_recebimento: 9 }),
	] }, { podeAlterarValor: true });
	expect(e.tipo).toBe('invalido');
	expect(e.detalhes.erros).toEqual([
		'Parcela 1 (Loja 12): informe o vencimento.',
		'Parcela 2 (Loja 12): o número deve ser de 1 a 4 (parcelas deste imóvel).',
		'Parcela 2 (Loja 12): o vencimento 10/01/2027 está fora da vigência do contrato (01/01/2026 a 31/12/2026).',
		'Parcela 1 (Loja 30): o desconto (2.000,00) não pode ser maior que o valor bruto (1.000,00).',
		'O tipo de recebimento 9 não existe ou está inativo.',
	]);
});

test('valor bruto: exige 449.12, aceita zero e recusa negativo', async () => {
	expect((await erro({ parcelas: [pedido(1, { valor_bruto: 1200 })] })).tipo).toBe('sem_permissao');
	const negativo = await erro({ parcelas: [pedido(1, { valor_bruto: -1 })] }, { podeAlterarValor: true });
	expect(negativo.detalhes.erros).toEqual(['Parcela 1 (Loja 12): o valor bruto não pode ser vazio nem negativo.']);
	const r = await parcelas.alterar(7, { parcelas: [pedido(1, { valor_bruto: 0 })] }, { podeAlterarValor: true });
	expect(r.alteradas).toBe(1);
	expect(principal.query.mock.calls.find(([sql]) => /UPDATE locacao_parcelas/.test(sql))[1].replacements).toMatchObject({ bruto: 0, valor: 0, alterou: 'N' });
});

test('números repetidos no mesmo imóvel pedem confirmação; outro imóvel e canceladas não contam', async () => {
	const e = await erro({ parcelas: [pedido(2, { parcela: 1 })] });
	expect(e.detalhes).toMatchObject({ confirmar: true, repetidas: ['Parcela 1 do imóvel Loja 12'] });
	const r = await parcelas.alterar(7, { parcelas: [pedido(2, { parcela: 1 })], confirmar_repetidas: 'S' });
	expect(r.alteradas).toBe(1);
	// parcela 4 é cancelada: trocar a 2 para 4 não repete
	expect((await parcelas.alterar(7, { parcelas: [pedido(2, { parcela: 4 })] })).alteradas).toBe(1);
});

test('sem mudança, nada é gravado; UPDATE que não acha a parcela como foi lida desfaz tudo (409)', async () => {
	expect((await erro({ parcelas: [pedido(1, {})] })).message).toBe('Nenhuma parcela foi alterada.');
	principal.query.mockImplementation(async () => [{ affectedRows: 0 }]);
	expect((await erro({ parcelas: [pedido(1, { valor_desconto: 1 })] })).tipo).toBe('em_uso');
});
