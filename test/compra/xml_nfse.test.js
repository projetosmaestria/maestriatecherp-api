/* Importação da NFS-e na nota de entrada (services/compra/xml_nfse): leitura, conferência, impostos e gravação puras. */
jest.mock('../../databases/sq_principal', () => ({ define: jest.fn(() => ({ belongsTo: jest.fn(), hasMany: jest.fn(), hasOne: jest.fn(), prototype: {} })), query: jest.fn() }));
for (const m of ['../../models/parametro/empresa', '../../models/geral/transacoes']) jest.doMock(m, () => ({ findOne: jest.fn() }));
for (const m of ['../../services/precos', '../../services/estoque/movimento', '../../services/compra/pedido_na_nota', '../../services/estoque/unidades', '../../services/vendas/nota_saida_nucleo', '../../utils/filiais_usuario']) jest.doMock(m, () => ({}));
jest.doMock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));
const mockCompletar = jest.fn(async () => []);
jest.doMock('../../services/fiscal/tributacao/ibscbs_digitado', () => ({ ...jest.requireActual('../../services/fiscal/tributacao/ibscbs_digitado'), completar: mockCompletar }));
const { ehNfse, lerNota, ErroXml, aliquotaDoIss, contribuicoesRetidas, itemDaLista } = require('../../services/compra/xml_nfse/leitura');
const conferencia = require('../../services/compra/xml_nfse/conferencia');
const gravacao = require('../../services/compra/xml_nfse/gravacao');
const tributos = require('../../services/compra/xml_nfse/tributos');
const { servicoDigitado } = require('../../services/fiscal/tributacao/digitados');
const { comValorInformado } = require('../../services/fiscal/tributacao/calculo/servico');
const { montar, montarAbrasf } = require('../../demo/xml_nfse_exemplo');
const nfe = require('../../demo/xml_nota_exemplo');

describe('leitura', () => {
	test('reconhece a NFS-e e não confunde com a NF-e', () => {
		expect([montar(), montarAbrasf(), nfe.montar(), '', null].map(ehNfse)).toEqual([true, true, false, false, false]);
		expect(ehNfse('<ns2:CompNfse><ns2:Nfse><ns2:InfNfse>')).toBe(true);
	});
	test('padrão nacional: prestador, valores, retenções e IBS/CBS', () => {
		const n = lerNota(montar());
		expect(n).toMatchObject({
			layout: 'nacional', numero: 25, emissao: '2026-12-18', homologacao: false, destinatario: { documento: '11222333000181' },
			emitente: { documento: '28092334000151', simples: false, endereco: { uf: 'PR', codigo_ibge: '4113700', logradouro: 'Rua dos Montadores' } },
			servico: { codigo: '140101', item: '14.01', nbs: '120013100' }, iss: { aliquota: 3, valor: 72, base: 2400, retido: true }, inss: 264, irrf: 36,
			contribuicoes: { pis: 15.6, cofins: 72, csll: 24 }, valores: { bruto: 2400, retencoes: 483.6, liquido: 1916.4 },
			ibscbs: { digitado: { cst: '000', classificacao: '000001', ibs_estadual: { aliquota: 0.1 }, cbs: { aliquota: 0.9 } } },
		});
		expect(n.chave).toHaveLength(50);
		expect(tributos.diferencaDoLiquido(n)).toBe('');
	});
	test('CSLL com a soma das três contribuições não desconta PIS e COFINS duas vezes', () => {
		const n = lerNota(montar({ csllSomada: true }));
		expect(n.contribuicoes).toEqual({ pis: 15.6, cofins: 72, csll: 24 });
		expect(n.valores.retencoes).toBe(483.6);
	});
	test('ABRASF: número longo, desconto e código de verificação', () => {
		const n = lerNota(montarAbrasf());
		expect(n).toMatchObject({ layout: 'abrasf', numero: 202600000000318, chave: '', codigo_verificacao: 'BL9K-Q2XT', emissao: '2026-12-19', servico: { item: '07.02' }, valores: { servicos: 1850, desconto: 50, bruto: 1800, retencoes: 0, liquido: 1800 }, iss: { aliquota: 3, valor: 54, retido: false } });
		expect(n.emitente).toMatchObject({ razao_social: 'Boa Luz Instalações Elétricas Ltda', nome_fantasia: 'Boa Luz', endereco: { logradouro: 'Avenida das Lâmpadas', numero: '88', uf: 'PR', cep: '86020000', telefone: '4333330022' } });
	});
	test('ABRASF: o líquido diz se PIS, COFINS e CSLL foram retidos', () => {
		const retida = montarAbrasf({ retem: ['pis', 'cofins', 'csll'] });
		expect(lerNota(retida).contribuicoes).toEqual({ pis: 11.7, cofins: 54, csll: 18 });
		expect(lerNota(retida.replace(/(<ValorLiquidoNfse>)[^<]+/, '$11800.00')).contribuicoes).toEqual({ pis: 0, cofins: 0, csll: 0 });
	});
	test.each([
		['cancelada', montarAbrasf({ cancelada: true }), /cancelada/], ['duas notas', `<l>${montar().replace(/<\?.*?\?>/, '')}${montar().replace(/<\?.*?\?>/, '')}</l>`, /mais de uma/],
		['sem valor', montar().replace(/<vServ>[^<]+/, '<vServ>0'), /valor do serviço/], ['cortada', montar().slice(0, 900), /não é um XML válido/], ['vazia', '', /Envie o arquivo/],
	])('recusa %s', (_, xml, mensagem) => {
		expect(() => lerNota(xml)).toThrow(ErroXml);
		expect(() => lerNota(xml)).toThrow(mensagem);
	});
	test('alíquota do ISS em fração ou percentual', () => {
		expect(aliquotaDoIss('0.03', 54, 1800)).toBe(3);
		expect(aliquotaDoIss('3.00', 54, 1800)).toBe(3);
		expect(aliquotaDoIss('0.5', 9, 1800)).toBe(0.5);
		expect(aliquotaDoIss('', 54, 1800)).toBe(3);
		expect(lerNota(montarAbrasf({ fracao: true })).iss.aliquota).toBe(3);
	});
	test('contribuições: 4,65% numa linha só, nada retido e sem o total', () => {
		expect(contribuicoesRetidas({ base: 1000, pis: 0, cofins: 0, csll: 46.5, total: 46.5 })).toEqual({ pis: 6.5, cofins: 30, csll: 10 });
		expect(contribuicoesRetidas({ base: 1000, pis: 6.5, cofins: 30, csll: 0, tipo: '2', total: 0 })).toEqual({ pis: 0, cofins: 0, csll: 0 });
		expect(contribuicoesRetidas({ base: 1000, pis: 6.5, cofins: 30, csll: 10, tipo: '3', total: null })).toEqual({ pis: 6.5, cofins: 30, csll: 10 });
	});
	test('item da lista', () => expect(['010301', '10301', '1.03', '14.01', ''].map(itemDaLista)).toEqual(['01.03', '01.03', '01.03', '14.01', '']));
});

describe('nota já lançada', () => {
	const nota = lerNota(montar());
	const l = (o) => ({ CODIGO: 1, NUMERO_NF: 25, NUMERO_NFSE: 25, COD_VERIFICACAO_NFSE: '', EMISSAO: '2026-12-18', ...o });
	test('mesma chave, ou digitada com o mesmo número e emissão', () => {
		expect(conferencia.qualLancada(nota, [l({ COD_VERIFICACAO_NFSE: nota.chave, EMISSAO: '2026-01-01' })])).toMatchObject({ certa: true });
		expect(conferencia.qualLancada(nota, [l({})])).toMatchObject({ certa: true });
	});
	test('outra chave não é repetição; digitada com outra emissão só avisa', () => {
		expect(conferencia.qualLancada(nota, [l({ COD_VERIFICACAO_NFSE: 'X' })])).toBeNull();
		expect(conferencia.qualLancada(nota, [l({ EMISSAO: '2026-11-18' })])).toMatchObject({ certa: false });
		expect(conferencia.qualLancada(nota, [])).toBeNull();
	});
});

describe('pedido de compra', () => {
	const s = (item, disponivel, unitario) => ({ pedido: 9, item, servico: item, disponivel, unitario });
	test('um serviço: quantidade pelo preço do pedido; senão, o saldo com o preço da nota', () => {
		expect(conferencia.ligarPedido(2400, [s(1, 3, 2400)]).linhas[0]).toMatchObject({ quantidade: 1, unitario: 2400 });
		expect(conferencia.ligarPedido(550, [s(1, 10, 100)]).linhas[0]).toMatchObject({ quantidade: 5.5, unitario: 100 });
		expect(conferencia.ligarPedido(1100, [s(1, 1, 1000)]).linhas[0]).toMatchObject({ quantidade: 1, unitario: 1100 });
	});
	test('vários: entram todos quando somam a nota; senão, a pessoa escolhe', () => {
		expect(conferencia.ligarPedido(300, [s(1, 1, 100), s(2, 2, 100)]).linhas).toHaveLength(2);
		expect(conferencia.ligarPedido(150, [s(1, 1, 100), s(2, 2, 100)])).toEqual({ linhas: null, escolher: true });
		expect(conferencia.ligarPedido(150, [s(1, 1, 100), s(2, 2, 100)], { codigo: 9, item: 2 }).linhas[0]).toMatchObject({ item: 2, quantidade: 1.5 });
		expect(conferencia.ligarPedido(150, [s(1, 0, 100)])).toEqual({ linhas: null, escolher: false });
	});
	test('desconto repartido sem perder centavo; complemento até 255', () => {
		expect(conferencia.repartirDesconto(10, [100, 100, 100])).toEqual([3.33, 3.33, 3.34]);
		expect(conferencia.repartirDesconto(0, [100])).toEqual([0]);
		expect(conferencia.complemento('a'.repeat(300))).toHaveLength(255);
	});
});

describe('impostos', () => {
	test('do XML para o serviço, aceitos pela mesma leitura do que é digitado', async () => {
		const n = lerNota(montar());
		const { tributos: t, avisos } = await tributos.aceitos(n, { tribut: 'S' });
		expect(servicoDigitado(t).erros).toEqual([]);
		expect(t.iss).toEqual({ aliquota: 3, reter: 'S', valor: 72 });
		expect(t.pis_cofins).toMatchObject({ aliquota_pis: 0.65, aliquota_cofins: 3, aliquota_csll: 1, reter: 'S' });
		expect(avisos).toHaveLength(1);
		expect(tributos.retencoes(n)).toEqual({ iss: { subtrair: 'S' }, inss: { valor: 264, subtrair: 'S' }, irrf: { valor: 36, subtrair: 'S' }, csll: { subtrair: 'S' } });
	});
	test('sem retenção de PIS/COFINS vale a regra fiscal; transação sem tributos só leva o IBS/CBS', async () => {
		const t = (await tributos.aceitos(lerNota(montar({ retem: [] })), { tribut: 'S' })).tributos;
		expect(t.pis_cofins).toBeUndefined();
		expect(t.iss.reter).toBe('N');
		expect(Object.keys((await tributos.aceitos(lerNota(montar()), { tribut: 'N' })).tributos)).toEqual(['ibscbs']);
	});
	test('classificação que não está na tabela: grupo sai com aviso', async () => {
		mockCompletar.mockResolvedValueOnce(['IBS/CBS: a classificação tributária 000001 não existe']);
		const r = await tributos.aceitos(lerNota(montar()), { tribut: 'S' });
		expect(r.tributos.ibscbs).toBeUndefined();
		expect(r.avisos[0]).toMatch(/vale a regra fiscal: a classificação/);
	});
	test('valor do XML vale só na diferença do arredondamento da alíquota', () => {
		expect(comValorInformado(10000, 2.79, 279.06)).toBe(279.06);
		expect(comValorInformado(5000, 2.79, 279.06)).toBe(139.5);
		expect(comValorInformado(10000, 2.79, undefined)).toBe(279);
	});
	test('líquido que não fecha avisa', () => expect(tributos.diferencaDoLiquido(lerNota(montar({}).replace(/<vLiq>[^<]+/, '<vLiq>1900.00')))).toMatch(/confira as retenções/));
});

describe('gravação', () => {
	const n = lerNota(montar());
	test('total dos serviços e aviso do líquido', () => {
		expect(gravacao.problemaDoTotal(n, [{ quantidade: 1, valor_unitario: 1400 }, { quantidade: 2, valor_unitario: 500 }])).toBe('');
		expect(gravacao.problemaDoTotal(n, [{ quantidade: 1, valor_unitario: 2300 }])).toMatch(/somam/);
		expect(gravacao.avisoDoTotal(n, 1916.4)).toBe('');
		expect(gravacao.avisoDoTotal(n, 2400)).toMatch(/valor líquido/);
	});
	test('sem NFS-e no corpo não faz nada', async () => expect(await gravacao.preparar({})).toBeNull());
	test('transação', () => {
		expect(conferencia.problemaDaTransacao({ ent_sai: 'E', servicos: 'S', cli_for: 'F' })).toBe('');
		expect(conferencia.problemaDaTransacao({ ent_sai: 'E', servicos: 'N' })).toMatch(/não aceita serviços/);
		expect(conferencia.problemaDaTransacao({ ent_sai: 'S', servicos: 'S' })).toMatch(/não é de entrada/);
	});
});
