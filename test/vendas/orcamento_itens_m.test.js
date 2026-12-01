/*
 * Orçamento de venda, itens M (29/11/2026): contas sem banco de
 *  - anexos (services/vendas/anexos_venda.js): arquivos aceitos, limites, tamanho pelo max_allowed_packet, nome e tipo;
 *  - "Atualizar custos e valores" (services/vendas/atualizacao_valores.js): preço novo, desconto mantido ou limitado ao
 *    mínimo, 017.14, manter o preço (017.61), padronizado e sem preço, custos, parâmetros NUNCA/SEMPRE/PERGUNTAR e
 *    parcelas na proporção do novo total;
 *  - custo do item (services/vendas/custo_item_venda.js): índice e fator da unidade.
 * Rodar: npx jest test/vendas/orcamento_itens_m.test.js
 */

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));

const anexos = require('../../services/vendas/anexos_venda');
const atualizacao = require('../../services/vendas/atualizacao_valores');
const custoItem = require('../../services/vendas/custo_item_venda');

const b64 = (texto) => Buffer.from(texto).toString('base64');

describe('anexos do orçamento', () => {
	test('aceita PDF e imagem, grava a extensão como o desktop e a descrição com até 50 caracteres', () => {
		const r = anexos.lerArquivos([
			{ nome: 'Planta.pdf', conteudo: `data:application/pdf;base64,${b64('%PDF-1.4 teste')}` },
			{ nome: 'foto.JPEG', descricao: 'x'.repeat(80), conteudo: b64('jpg') },
		]);
		expect(r.erros).toEqual([]);
		expect(r.arquivos.map((a) => a.tipo)).toEqual(['.PDF', '.JPG']);
		expect(r.arquivos[0].descricao).toBe('Planta');
		expect(r.arquivos[1].descricao).toHaveLength(50);
	});

	test('recusa tipo desconhecido, arquivo vazio, acima do limite e quantidade demais', () => {
		expect(anexos.lerArquivos([{ nome: 'virus.exe', conteudo: b64('x') }]).erros[0]).toMatch(/não é de um tipo aceito/);
		expect(anexos.lerArquivos([{ nome: 'a.pdf', conteudo: '' }]).erros[0]).toMatch(/vazio/);
		expect(anexos.lerArquivos([{ nome: 'a.pdf', conteudo: b64('12345') }], { maxBytes: 3 }).erros[0]).toMatch(/limite/);
		expect(anexos.lerArquivos(Array(6).fill({ nome: 'a.pdf', conteudo: b64('1') })).erros[0]).toMatch(/até 5 arquivos/);
		expect(anexos.lerArquivos([{ nome: 'a.pdf', conteudo: b64('1') }], { existentes: 20 }).erros[0]).toMatch(/até 20 anexos/);
		expect(anexos.lerArquivos([]).erros[0]).toMatch(/pelo menos um/);
	});

	test('tamanho máximo segue o max_allowed_packet (o arquivo vai em hexadecimal no INSERT)', () => {
		expect(anexos.tamanhoMaximo(0)).toBe(anexos.MAX_ARQUIVO);
		expect(anexos.tamanhoMaximo(256 * 1024 * 1024)).toBe(anexos.MAX_ARQUIVO);
		const quatroMb = anexos.tamanhoMaximo(4 * 1024 * 1024);
		expect(quatroMb).toBeLessThan(2 * 1024 * 1024);
		expect(quatroMb * 2.1).toBeLessThan(4 * 1024 * 1024);
	});

	test('nome para baixar e tipo do conteúdo', () => {
		expect(anexos.nomeArquivo('Planta: obra', '.PDF')).toBe('Planta_ obra.pdf');
		expect(anexos.nomeArquivo('foto.jpg', '.JPG')).toBe('foto.jpg');
		expect(anexos.mimeDe('.DOC', Buffer.from('%PDF'))).toBe('application/pdf');
		expect(anexos.mimeDe('.XLSX', null)).toMatch(/spreadsheetml/);
	});
});

describe('atualizar custos e valores', () => {
	const preco = (unitario, minimo, extra = {}) => ({ unitario, minimo_unitario: minimo, desconto_perc: 0, sem_preco: false, ...extra });
	const base = { quantidade: 10, unitario: 10, desconto: 5, custo_medio: 4, ult_custo: 4.5 };

	test('leva ao preço do cliente e mantém o % de desconto quando cabe no mínimo', () => {
		const r = atualizacao.novoItem({ atual: base, preco: preco(11, 9), custo: null, precos: true, custos: false });
		expect(r.unitario).toBe(11);
		expect(r.desconto_perc).toBe(5);
		expect(r.desconto).toBe(5.5);
		expect(r.total).toBe(104.5);
		expect(r.muda_preco).toBe(true);
		expect(r.pode_manter).toBe(true);
	});

	test('desconto que passa do novo mínimo vai ao máximo permitido; com 017.14 fica', () => {
		const atual = { ...base, desconto: 20 }; // 20%
		const r = atualizacao.novoItem({ atual, preco: preco(10.5, 9.45), precos: true, custos: false });
		expect(r.desconto_perc).toBeCloseTo(10, 1);
		expect(r.total).toBeGreaterThanOrEqual(94.5);
		expect(r.avisos.join(' ')).toMatch(/passava do mínimo/);
		const livre = atualizacao.novoItem({ atual, preco: preco(10.5, 9.45), precos: true, custos: false, semMinimo: true });
		expect(livre.desconto_perc).toBe(20);
	});

	test('o desconto automático do preço novo é o piso', () => {
		const r = atualizacao.novoItem({ atual: { ...base, desconto: 0 }, preco: preco(12, 10, { desconto_perc: 4 }), precos: true, custos: false });
		expect(r.desconto_perc).toBe(4);
	});

	test('manter o preço, padronizado, sem preço na tabela e preços desligados não mudam o unitário', () => {
		expect(atualizacao.novoItem({ atual: base, preco: preco(11, 9), precos: true, manter: true }).unitario).toBe(10);
		expect(atualizacao.novoItem({ atual: { ...base, padronizado: true }, preco: preco(11, 9), precos: true }).avisos[0]).toMatch(/padronizado/);
		expect(atualizacao.novoItem({ atual: base, preco: { sem_preco: true }, precos: true }).unitario).toBe(10);
		const nada = atualizacao.novoItem({ atual: base, preco: preco(11, 9), precos: false, custos: false });
		expect(nada.muda_preco).toBe(false);
		expect(nada.desconto).toBe(5);
	});

	test('custos do cadastro quando pedidos', () => {
		const r = atualizacao.novoItem({ atual: base, preco: preco(10, 9), custo: { custo_medio: 5, ult_custo: 6 }, precos: true, custos: true });
		expect(r.muda_custo).toBe(true);
		expect(r.custo_medio).toBe(5);
		expect(atualizacao.novoItem({ atual: base, preco: preco(10, 9), custo: { custo_medio: 5, ult_custo: 6 }, precos: true, custos: false }).custo_medio).toBe(4);
	});

	test('parâmetros da empresa: NUNCA, SEMPRE e PERGUNTAR', () => {
		expect(atualizacao.regraParametro('')).toBe('SEMPRE');
		expect(atualizacao.regraParametro('perguntar')).toBe('PERGUNTAR');
		expect(atualizacao.decidir('NUNCA', true)).toBe(false);
		expect(atualizacao.decidir('SEMPRE', false)).toBe(true);
		expect(atualizacao.decidir('PERGUNTAR', undefined)).toBe(true);
		expect(atualizacao.decidir('PERGUNTAR', 'N')).toBe(false);
	});

	test('parcelas na proporção do novo total, centavos na última', () => {
		const p = atualizacao.parcelasProporcionais([
			{ parcela: 1, valor: 100, vencimento: '2026-12-01' }, { parcela: 2, valor: 100, vencimento: '2027-01-01' }, { parcela: 3, valor: 100, vencimento: '2027-02-01' },
		], 310);
		expect(p.mudou).toBe(true);
		expect(p.map((x) => x.valor)).toEqual([103.33, 103.33, 103.34]);
		expect(p[2].vencimento).toBe('2027-02-01');
		expect(atualizacao.parcelasProporcionais([{ parcela: 1, valor: 50 }], 50).mudou).toBe(false);
	});
});

describe('custo do item', () => {
	test('índice no indexado e fator da unidade', () => {
		expect(custoItem.custoDoItem({ custo_medio: 2, ult_custo: 3, indexado: true }, { indice: 5.4, fatorQtde: 10 })).toEqual({ custo_medio: 108, ult_custo: 162 });
		expect(custoItem.custoDoItem({ custo_medio: 2, ult_custo: 3, indexado: false }, { indice: 5.4 })).toEqual({ custo_medio: 2, ult_custo: 3 });
		expect(custoItem.custoDoItem(null)).toEqual({ custo_medio: 0, ult_custo: 0 });
	});
});
