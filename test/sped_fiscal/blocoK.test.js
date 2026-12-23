/*
 * SPED Fiscal, bloco K (services/sped_fiscal/blocoK.js), sem banco: K010, K100, K200, K220, K230, K235 e K280, mês sem apurar ou aberto, parâmetro
 * desligado, tipo do item mudado e a trava da transmissão.
 * Rodar: npx jest test/sped_fiscal/blocoK
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn() }));

const b = require('../../services/fiscal/dfe/banco');
const blocoK = require('../../services/sped_fiscal/blocoK');
const { Referencias } = require('../../services/sped_fiscal/referencias');
const { Escritor } = require('../../services/sped_fiscal/escritor');
const leiaute = require('../../services/sped_fiscal/leiaute');

const saldo = (x = {}) => ({ produto: 10, tipo_estoque: 'PROPRIO', participante: '', quantidade: '12.500', ...x });
const ESTOQUE = {
	apuracao: { id: 3, situacao: 'FECHADA', origem: 'MOVIMENTOS', leiaute: 'SALDOS', fechada_em: '2026-12-05 10:00:00' },
	saldos: [saldo(), saldo({ produto: 11, quantidade: '-3.000' }), saldo({ produto: 12, tipo_estoque: 'PROPRIO_COM_TERCEIROS', participante: 'F9', quantidade: '4.000' }), saldo({ produto: 13, tipo_estoque: 'DE_TERCEIROS', participante: 'C7', quantidade: '1.000' })],
	correcoes: [{ data: '2026-10-31', ...saldo(), informada: '8.000', atual: '10.500' }, { data: '2026-10-31', ...saldo({ produto: 12 }), informada: '8.000', atual: '0.000' }],
};
const gerar = async (x = {}) => {
	const ref = new Referencias();
	const r = await blocoK.montar({ filial: 1, dtIni: '2026-11-01', dtFin: '2026-11-30', empresa: { REGIME_TRIBUT: 'N' }, parametros: { blocoK: 'SALDOS' }, estoque: ESTOQUE, ...x }, ref);
	return { ...r, ref };
};
const linhas = (registros) => {
	const e = new Escritor(leiaute.doArquivo('020'));
	e.bloco('0', [{ REG: '0000' }]);
	e.bloco('K', registros);
	const r = e.finalizar();
	return { erros: r.erros.filter((x) => x.reg[0] === 'K'), k: r.texto.split('\r\n').filter((l) => l.startsWith('|K')) };
};

test('arquivo com saldos próprios, com terceiros, de terceiros e correções', async () => {
	const r = await gerar();
	const { erros, k } = linhas(r.registros);
	expect(erros).toEqual([]);
	expect(k).toEqual([
		'|K001|0|', '|K010|2|', '|K100|01112026|30112026|',
		'|K200|30112026|P10|12,500|0||', '|K200|30112026|P12|4,000|1|F9|', '|K200|30112026|P13|1,000|2|C7|',
		'|K280|31102026|P10|2,500||0||', '|K280|31102026|P12||8,000|0||', '|K990|9|',
	]);
	expect(r.resumo).toEqual({ apuracao: 3, fechadaEm: '2026-12-05 10:00:00', leiaute: 'SALDOS', saldos: 3, negativos: 1, terceiros: 2, correcoes: 2, producoes: 0, consumos: 0, reclassificacoes: 0 });
	expect([...r.ref.itens.keys()]).toEqual(['P10', 'P12', 'P13']);
	expect([...r.ref.participantes.keys()]).toEqual(['F9', 'C7']);
	expect(r.avisos.map((a) => a.mensagem).join()).toMatch(/1 saldo\(s\) negativo/);
});

const PRODUCAO = {
	producoes: [
		{ id: 1, documento: '70', produto: 20, inicio: '2026-10-28', fim: '2026-11-10', quantidade: '8.000000', consumos: [{ data: '2026-11-08', produto: 10, quantidade: '1.123457' }, { data: '2026-11-10', produto: 14, quantidade: '4.000000' }] },
		{ id: 2, documento: 'LM6', produto: 21, inicio: '2026-11-12', fim: null, quantidade: '2.000000', consumos: [] },
	],
	reclassificacoes: [{ data: '2026-11-18', origem: 20, destino: 22, qtd_origem: '2.000000', qtd_destino: '1.500000' }],
};
const comProducao = (leiaute) => ({ parametros: { blocoK: leiaute }, estoque: { ...ESTOQUE, ...PRODUCAO, saldos: [saldo()], correcoes: ESTOQUE.correcoes.slice(0, 1), apuracao: { ...ESTOQUE.apuracao, leiaute, fora: 3 } } });

test('leiaute completo: reclassificação, produção e consumo, na ordem do arquivo', async () => {
	const r = await gerar(comProducao('COMPLETO'));
	const { erros, k } = linhas(r.registros);
	expect(erros).toEqual([]);
	expect(k.slice(1)).toEqual([
		'|K010|1|', '|K100|01112026|30112026|', '|K200|30112026|P10|12,500|0||', '|K220|18112026|P20|P22|2,000000|1,500000|',
		'|K230|28102026|10112026|70|P20|8,000000|', '|K235|08112026|P10|1,123457||', '|K235|10112026|P14|4,000000||', '|K230|12112026||LM6|P21|2,000000|',
		'|K280|31102026|P10|2,500||0||', '|K990|11|',
	]);
	expect(r.resumo).toMatchObject({ leiaute: 'COMPLETO', producoes: 2, consumos: 2, reclassificacoes: 1 });
	expect([...r.ref.itens.keys()].sort()).toEqual(['P10', 'P14', 'P20', 'P21', 'P22']);
	expect(r.avisos.map((a) => a.mensagem).join()).toMatch(/3 ordem\(ns\)/);
});
test('leiaute simplificado: sem o consumo', async () => {
	const r = await gerar(comProducao('SIMPLIFICADO'));
	expect(r.registros.map((x) => x.REG)).toEqual(['K010', 'K100', 'K200', 'K220', 'K230', 'K230', 'K280']);
	expect(r.registros[0].IND_TP_LEIAUTE).toBe('0');
	expect(r.ref.itens.has('P14')).toBe(false);
});
test('tipo que serve para o saldo, mas não para a produção, bloqueia', async () => {
	const { registros } = await gerar(comProducao('COMPLETO'));
	const de = (c, t) => ({ REG: '0200', COD_ITEM: c, TIPO_ITEM: t });
	expect(blocoK.conferirTipos(registros, { registros: [de('P10', '01'), de('P14', '06'), de('P20', '04'), de('P21', '00'), de('P22', '05')] }).map((x) => x.chave)).toEqual([expect.stringContaining('produto 14'), expect.stringContaining('produto 21')]);
});

test.each([
	['parâmetro desligado', { parametros: { blocoK: 'NAO_GERA' } }], ['base sem a coluna', { parametros: { blocoK: '' } }], ['opção desmarcada', { opcoes: { gerarBlocoK: false } }],
])('%s: nada sai, nem lê o banco', async (nome, x) => {
	expect(await gerar({ estoque: undefined, ...x })).toMatchObject({ registros: [], avisos: [], bloqueios: [], resumo: null });
	expect(b.consultar).not.toHaveBeenCalled();
});

test('Simples Nacional: avisa e não gera', async () => {
	const r = await gerar({ empresa: { REGIME_TRIBUT: 'SE' } });
	expect(r.registros).toEqual([]);
	expect(r.avisos).toHaveLength(1);
});

test.each([
	['não foi apurado', { estoque: { apuracao: null, saldos: [], correcoes: [] } }],
	['está aberto', { estoque: { ...ESTOQUE, apuracao: { ...ESTOQUE.apuracao, situacao: 'ABERTA' } } }],
	['apurado no leiaute só os saldos', { parametros: { blocoK: 'COMPLETO' } }],
	['não é válido', { parametros: { blocoK: 'OUTRO' } }],
])('bloqueia: %s', async (parte, x) => {
	const r = await gerar(x);
	expect(r.registros).toEqual([]);
	expect(r.bloqueios[0].mensagem).toContain(parte);
});

test('mês sem saldo sai só com o período', async () => {
	const r = await gerar({ estoque: { ...ESTOQUE, saldos: [], correcoes: [] } });
	expect(r.registros.map((x) => x.REG)).toEqual(['K010', 'K100']);
	expect(r.avisos).toHaveLength(1);
});

test('tipo do item mudado depois da apuração bloqueia', async () => {
	const { registros } = await gerar();
	const b0 = { registros: [{ REG: '0200', COD_ITEM: 'P10', TIPO_ITEM: '07' }, { REG: '0200', COD_ITEM: 'P12', TIPO_ITEM: '01' }, { REG: '0200', COD_ITEM: 'P99', TIPO_ITEM: '07' }] };
	expect(blocoK.conferirTipos(registros, b0)).toEqual([expect.objectContaining({ reg: 'K200', chave: 'produto 10: Material de uso e consumo' })]);
});

test.each([
	[[{ situacao: 'FECHADA', fechada_em: '2026-12-05 10:00:00' }], false], [[{ situacao: 'FECHADA', fechada_em: '2026-12-06 09:00:00' }], true], [[{ situacao: 'ABERTA', fechada_em: null }], true], [[], true],
])('estoque %j mudou depois do arquivo: %s', async (linhasBanco, mudou) => {
	b.consultar.mockResolvedValue(linhasBanco);
	expect(await blocoK.mudouDepois({ apuracao: 3, fechadaEm: '2026-12-05 10:00:00' })).toBe(mudou);
});
