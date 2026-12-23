/* Serviços na nota de entrada (services/financeiro/nota_entrada_servicos.js e a parte de serviços do pedido de compra): regras puras. */
const s = require('../../services/financeiro/nota_entrada_servicos');
const pedido = require('../../services/compra/pedido_na_nota');

const transacao = { servicos: 'S', produtos: 'N', tribut: 'S', informar_natu_base_credito_sped: 'S', natureza_base_credito_sped: '03', total_nf: 'A' };
const cadastro = new Map([[8, { CODIGO: 8, CUSTO_MEDIO: 1.239, ULT_CUSTO: 0 }]]);
const servico = (x = {}) => ({ servico: 8, quantidade: 2, valor_unitario: 100, desconto: 20, ...x });
const ler = (lista, { retencoes, t = transacao, cliFor = 'F' } = {}) => s.lerServicos({ servicos: lista, retencoes }, { transacao: t, cliFor, cadastro });

describe('serviços do corpo', () => {
	test('serviço certo: bruto, líquido e a natureza da transação', () => {
		const r = ler([servico({ cfop: '1933' })]);
		expect(r.erros).toEqual([]);
		expect(r.liquido).toBe(180);
		expect(r.servicos[0]).toMatchObject({ numero: 1, bruto: 200, desconto: 20, cfop: '1.933', natureza: '03', tributosDigitados: null });
	});
	test('nota sem serviços não muda nada', () => {
		const r = s.lerServicos({ retencoes: { inss: { valor: 50 } } }, { transacao: { servicos: 'N' }, cliFor: 'C', cadastro });
		expect(r).toMatchObject({ erros: [], servicos: [], liquido: 0 });
		expect(s.paraTributos(r)).toEqual({});
	});
	test.each([
		['transação sem serviços', [servico()], { t: { ...transacao, servicos: 'N' } }, /não aceita serviços/],
		['nota de cliente', [servico()], { cliFor: 'C' }, /só entra em nota de fornecedor/],
		['sem serviço', [servico({ servico: '' })], {}, /escolha o serviço/],
		['serviço inexistente', [servico({ servico: 99 })], {}, /99 não existe/],
		['quantidade zero', [servico({ quantidade: 0, desconto: 0 })], {}, /maior que zero/],
		['quantidade com 3 casas', [servico({ quantidade: 1.234 })], {}, /quantidade com mais de 2 casas/],
		['preço com 3 casas', [servico({ valor_unitario: 1.005, desconto: 0 })], {}, /preço unitário com mais de 2 casas/],
		['preço negativo', [servico({ valor_unitario: -1, desconto: 0 })], {}, /preço unitário inválido/],
		['desconto maior que o valor', [servico({ desconto: 201 })], {}, /desconto inválido/],
		['CFOP de saída', [servico({ cfop: '5933' })], {}, /CFOP inválido/],
		['complemento longo', [servico({ complemento: 'x'.repeat(256) })], {}, /até 255/],
		['natureza fora da tabela', [servico({ natureza_credito: '99' })], {}, /natureza da base de crédito inválida/],
		['tributo digitado sem cálculo de tributos', [servico({ tributos: { iss: { aliquota: 3 } } })], { t: { ...transacao, tribut: 'N' } }, /não calcula tributos/],
		['pedido incompleto', [servico({ pedido: { codigo: 10 } })], {}, /item do pedido/],
	])('%s é recusado', (_, lista, opcoes, erro) => expect(ler(lista, opcoes).erros.join(' ')).toMatch(erro));
	test('a natureza informada só vale quando a transação pede', () => {
		expect(ler([servico({ natureza_credito: '07' })]).servicos[0].natureza).toBe('07');
		const t = { ...transacao, informar_natu_base_credito_sped: 'N', natureza_base_credito_sped: null };
		expect(ler([servico({ natureza_credito: '07' })], { t }).servicos[0].natureza).toBe('13');
	});
});

describe('retenções', () => {
	test('só sai do total o que foi marcado; INSS e IRRF digitados', () => {
		const r = ler([servico()], { retencoes: { iss: { subtrair: 'S' }, inss: { valor: '19,8', subtrair: true }, irrf: { valor: 0 } } });
		expect(r.erros).toEqual([]);
		expect(r.retencoes).toMatchObject({ subtrair: { iss: 'S', inss: 'S', irrf: 'N', csll: 'N' }, valores: { inss: 19.8, irrf: 0 } });
		expect(s.cabecalho(r)).toEqual({ TOTAL_SERVICOS: 200, DESC_SERV: 20, VAL_SERV_MANIP: 180, SUBTR_ISSQN: 'S', SUBTR_INSS: 'S', SUBTR_IRRF: 'N', SUBTR_CSLL: 'N' });
	});
	test('sem valor, a alíquota dos parâmetros continua valendo', () => expect(ler([servico()], { retencoes: { inss: { valor: '' } } }).retencoes.valores).toEqual({}));
	test('negativa ou maior que os serviços é recusada', () => {
		expect(ler([servico()], { retencoes: { inss: { valor: -1 } } }).erros.join()).toMatch(/INSS retido inválido/);
		expect(ler([servico()], { retencoes: { inss: { valor: 100 }, irrf: { valor: 81 } } }).erros.join()).toMatch(/somam mais/);
	});
});

test('parcelas seguem o Total da nota da transação', () => {
	const base = { produtosLiquido: 300, servicosLiquido: 180 };
	expect(s.totalParcelas(480, { transacao: { total_nf: 'A' }, ...base })).toBe(480);
	expect(s.totalParcelas(480, { transacao: { total_nf: 'P' }, ...base })).toBe(300);
	expect(s.totalParcelas(480, { transacao: { total_nf: 'S' }, ...base })).toBe(180);
});

describe('serviço do pedido de compra', () => {
	const t = { SERVICOS: 'S', PRODUTOS: 'N' };
	const linha = (x = {}) => ({ ORDEM: 10, SEQUENCIA: 1, SERVICO: 8, TEM_SERVICO: 8, DESCRICAO: 'Manutenção', QUANTIDADE: 3, QTDE_MOV: 0, QTDE_FATURADA: 0, UNITARIO: 100, APROVADO: 'A', ...x });
	const item = (x = {}) => ({ numero: 1, servico: 8, quantidade: 2, unitario: 100, pedido: { codigo: 10, item: 1 }, ...x });
	const conferir = (servicos, { l = linha(), p = {}, tr = t } = {}) => pedido.conferirServicos({
		servicos, pedidos: new Map([[10, { FILIAL: 1, FORNECEDOR: 6, SITUACAO: 'AI', ...p }]]), linhas: new Map([['10:1', l]]), transacao: tr, filial: 1, fornecedor: 6,
	});
	test('baixa em parte, somando as linhas do mesmo serviço', () => {
		const r = conferir([item(), item({ numero: 2, quantidade: 1 })]);
		expect(r.erros).toEqual([]);
		expect(r.baixas).toHaveLength(1);
		expect(r.baixas[0]).toMatchObject({ pedido: 10, item: 1, quantidade: 3 });
	});
	test('acima do saldo é recusado', () => expect(conferir([item()], { l: linha({ QTDE_FATURADA: 2, QTDE_MOV: 2 }) }).erros[0]).toMatch(/passa do saldo/));
	test('preço diferente só avisa', () => {
		const r = conferir([item({ unitario: 110 })]);
		expect(r.erros).toEqual([]);
		expect(r.avisos[0]).toMatch(/preço diferente/);
	});
	test.each([
		['outro fornecedor', { p: { FORNECEDOR: 7 } }, /outro fornecedor/], ['outra empresa', { p: { FILIAL: 2 } }, /outra empresa/],
		['não aprovado', { p: { SITUACAO: 'EA' } }, /não está aprovado/], ['serviço reprovado', { l: linha({ APROVADO: 'R' }) }, /serviço aprovado/], ['outro serviço', { l: linha({ SERVICO: 9 }) }, /não é o do item/],
	])('%s é recusado', (_, opcoes, erro) => expect(conferir([item()], opcoes).erros[0]).toMatch(erro));
	test('por que o serviço ou o produto não vem', () => {
		expect(pedido.motivoServicoFora(linha(), t)).toBe('');
		expect(pedido.motivoServicoFora(linha(), { SERVICOS: 'N' })).toMatch(/não aceita serviços/);
		expect(pedido.motivoServicoFora(linha({ QTDE_FATURADA: 3 }), t)).toMatch(/Já recebido/);
		expect(pedido.motivoFora({}, t)).toMatch(/não aceita produtos/);
	});
});
