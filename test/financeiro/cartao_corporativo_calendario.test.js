/*
 * Cartões corporativos: calendário da fatura (services/financeiro/cartao_corporativo/calendario.js) e leitura/cruzamento
 * do arquivo da fatura do banco (conferencia.js: OFX de cartão CCSTMTRS e CSV), sem banco.
 * Rodar: npx jest test/financeiro/cartao_corporativo_calendario.test.js
 */
const fs = require('fs');
const path = require('path');
const cal = require('../../services/financeiro/cartao_corporativo/calendario');
const conf = require('../../services/financeiro/cartao_corporativo/conferencia');
const ofx = require('../../services/financeiro/conciliacao/ofx');

const fecha3vence10 = { dia_fechamento: 3, dia_vencimento: 10 };
const fecha25vence5 = { dia_fechamento: 25, dia_vencimento: 5 };

describe('fatura certa pelo dia de fechamento', () => {
	test('vence no mesmo mês do fechamento quando o vencimento é depois do fechamento', () => {
		expect(cal.competenciaDaData(fecha3vence10, '2026-11-03')).toBe('2026-11'); // no dia do fechamento ainda entra
		expect(cal.competenciaDaData(fecha3vence10, '2026-11-04')).toBe('2026-12'); // dia seguinte vai para a próxima
		expect(cal.datasDaFatura(fecha3vence10, '2026-12')).toEqual({ competencia: '2026-12', inicio: '2026-11-04', fechamento: '2026-12-03', vencimento: '2026-12-10' });
	});

	test('vence no mês seguinte quando o vencimento é antes do fechamento', () => {
		expect(cal.competenciaDaData(fecha25vence5, '2026-11-20')).toBe('2026-12');
		expect(cal.competenciaDaData(fecha25vence5, '2026-11-26')).toBe('2027-01');
		expect(cal.datasDaFatura(fecha25vence5, '2027-01')).toEqual({ competencia: '2027-01', inicio: '2026-11-26', fechamento: '2026-12-25', vencimento: '2027-01-05' });
	});

	test('dia que não existe no mês vira o último dia (fecha 31, vence 8)', () => {
		const c = { dia_fechamento: 31, dia_vencimento: 8 };
		expect(cal.datasDaFatura(c, '2027-03')).toEqual({ competencia: '2027-03', inicio: '2027-02-01', fechamento: '2027-02-28', vencimento: '2027-03-08' });
		expect(cal.competenciaDaData(c, '2027-02-28')).toBe('2027-03');
	});
});

describe('compra parcelada', () => {
	test('cada parcela na fatura do mês seguinte e a última fecha os centavos', () => {
		const p = cal.parcelasDaCompra(fecha3vence10, { data: '2026-11-20', valor: 100, parcelas: 3 });
		expect(p.map((x) => x.valor)).toEqual([33.33, 33.33, 33.34]);
		expect(p.map((x) => x.competencia)).toEqual(['2026-12', '2027-01', '2027-02']);
		expect(p.map((x) => x.vencimento)).toEqual(['2026-12-10', '2027-01-10', '2027-02-10']);
		expect(p[2]).toMatchObject({ parcela: 3, parcelas: 3 });
	});
});

describe('arquivo da fatura (conferência)', () => {
	test('OFX de cartão (CCSTMTRS): o leitor reconhece a fatura de cartão e a compra fica positiva', () => {
		const texto = fs.readFileSync(path.join(__dirname, '../../demo/fatura_cartao_exemplo.ofx'), 'latin1');
		expect(ofx.ler(texto).cartao).toBe(true);
		const { formato, transacoes } = conf.lerArquivo({ nome: 'fatura.ofx', conteudo: Buffer.from(texto, 'latin1').toString('base64') });
		expect(formato).toBe('OFX');
		expect(transacoes.find((t) => /POSTO/.test(t.descricao)).valor).toBe(287.6);
		expect(transacoes.find((t) => /ESTORNO/.test(t.descricao)).valor).toBe(-45);
		expect(conf.ehPagamento(transacoes.find((t) => /PAGAMENTO/.test(t.descricao)))).toBe(true);
	});

	test('extrato de conta (STMTRS) continua sem a marca de cartão', () => {
		const texto = fs.readFileSync(path.join(__dirname, '../../demo/extrato_exemplo.ofx'), 'latin1');
		expect(ofx.ler(texto).cartao).toBe(false);
	});

	test('CSV com ";" e vírgula decimal; inverter troca o sinal; sem lançamento: 422', () => {
		const csv = 'Data;Lançamento;Valor\n05/11/2026;POSTO ESTRADA BOA;287,60\n13/11/2026;ESTORNO;-45,00\n05/11/2026;POSTO ESTRADA BOA;287,60\n';
		const linhas = conf.lerCsv(csv);
		expect(linhas.map((l) => l.valor)).toEqual([287.6, -45, 287.6]);
		expect(new Set(linhas.map((l) => l.chave)).size).toBe(3); // duas compras iguais no mesmo dia são duas linhas
		expect(conf.lerCsv(csv, { inverter: true })[0].valor).toBe(-287.6);
		expect(() => conf.lerCsv('Data;Valor\n')).toThrow(expect.objectContaining({ status: 422 }));
	});

	test('cruzamento: mesmo valor e até 3 dias; parcela posterior casa com qualquer data; mostra o que falta de cada lado', () => {
		const itens = [
			{ id: 1, valor: 287.6, data: '2026-11-05', descricao: 'Combustível', parcela: 1 },
			{ id: 2, valor: 320, data: '2026-10-12', descricao: 'Panfletos', parcela: 2 },
			{ id: 3, valor: 318.2, data: '2026-11-08', descricao: 'Energia', parcela: 1 },
			{ id: 4, valor: 50, data: '2026-11-01', descricao: 'Longe', parcela: 1 },
		];
		const linhas = [
			{ id: 10, valor: 287.6, data: '2026-11-07', descricao: 'POSTO' },
			{ id: 11, valor: 320, data: '2026-11-12', descricao: 'IMPRESSAO 02/03' },
			{ id: 12, valor: 32.9, data: '2026-11-14', descricao: 'ANUIDADE' },
			{ id: 13, valor: 50, data: '2026-11-09', descricao: 'LONGE' }, // 8 dias: não casa
			{ id: 14, valor: -696, data: '2026-11-04', descricao: 'PAGAMENTO', situacao: 'I' },
		];
		const r = conf.cruzar(linhas, itens);
		expect(r.pares.map((p) => [p.linha.id, p.item.id])).toEqual([[10, 1], [11, 2]]);
		expect(r.soArquivo.map((l) => l.id)).toEqual([12, 13]);
		expect(r.soSistema.map((i) => i.id)).toEqual([3, 4]);
	});
});
