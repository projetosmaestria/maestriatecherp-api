/*
 * Inutilização de numeração (services/vendas/serie_inutilizacao.js), sem banco e sem rede: faixas livres, travas, pedido ao
 * SysNF, gravação só com a SEFAZ homologando e respostas não conclusivas.
 * Rodar: npx jest test/vendas/serie_inutilizacao
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));
jest.mock('../../services/fiscal/sysnf/parametros', () => ({ ler: jest.fn() }));
jest.mock('../../services/vendas/serie_cadastro', () => {
	class ErroSerie extends Error { constructor(tipo, m, d = {}) { super(m); this.tipo = tipo; this.detalhes = d; } }
	return { ErroSerie, ler: jest.fn() };
});
const principal = require('../../databases/sq_principal');
const parametros = require('../../services/fiscal/sysnf/parametros');
const cadastro = require('../../services/vendas/serie_cadastro');
const inut = require('../../services/vendas/serie_inutilizacao');

const CNPJ = '11222333000181';
const SERIE = { codigo: 7, filial: 1, empresa: '001 - LOJA', nome: 'NF', serie: '1', mod_sintegra: '55', modelo_nome: 'NF-e', origem: 'P', prim_nf: 0, ult_nf: 20 };
const PEDIDO = { inicio: 5, fim: 6, justificativa: 'Números pulados por falha no envio', confirmado: true };
let banco; let insercoes; let chamadas; let respostas;

const http = jest.fn(async (url, op) => {
	const caminho = url.replace('http://127.0.0.1:1', '');
	chamadas.push({ caminho, corpo: op.body ? JSON.parse(op.body) : null });
	const r = caminho.endsWith('/inutilizar') ? respostas.inutilizar : respostas.emitente;
	if (r instanceof Error) throw r;
	return { ok: r.status < 400, status: r.status, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(r.json) };
});
const ctx = () => ({ filialLiberada: async () => true, http, env: {}, agora: new Date('2027-01-01T01:00:00Z') });
const config = (extra = {}) => ({ url: 'http://127.0.0.1:1', token: 't', tokenEmitente: 'e', cnpj: CNPJ, emite: () => true, ...extra });

beforeEach(() => {
	insercoes = []; chamadas = [];
	banco = {
		series: [{ codigo: 7, serie: '1', cnpj: '11.222.333/0001-81' }, { codigo: 8, serie: '001', cnpj: CNPJ }, { codigo: 9, serie: '1', cnpj: '99888777000166' }, { codigo: 10, serie: '2', cnpj: CNPJ }],
		notas: { 7: [1, 2, 3, 4, 8, 20], 8: [9], 9: [5], 10: [6] }, inutilizadas: [{ serie: 8, inicio: 12, fim: 14 }], ambiente: 2, erroInsert: null,
	};
	respostas = {
		emitente: { status: 200, json: { ambiente: 'producao', ambiente_nfe: 'homologacao' } },
		inutilizar: { status: 200, json: { sucesso: true, cStat: '102', protocolo: '141260000000001', id_inutilizacao: `ID4126${CNPJ}55001000000005000000006`, xml: '<ProcInutNFe/>' } },
	};
	parametros.ler.mockResolvedValue(config());
	cadastro.ler.mockResolvedValue({ ...SERIE });
	principal.query.mockImplementation(async (sql, { replacements: r }) => {
		if (/^INSERT INTO num_inut_serie/.test(sql)) { if (banco.erroInsert) throw banco.erroInsert; insercoes.push(r); return [55]; }
		if (/FROM param_nfe/.test(sql)) return banco.ambiente ? [{ ambiente: banco.ambiente }] : [];
		if (/FROM series s JOIN empresas/.test(sql)) return banco.series;
		if (/FROM cad_nf/.test(sql)) return r.codigos.flatMap((c) => banco.notas[c] || []).filter((n) => n >= r.de && n <= r.ate).map((n) => ({ n }));
		const faixas = banco.inutilizadas.filter((i) => !r.codigos || r.codigos.includes(i.serie));
		if (/DATE_FORMAT/.test(sql)) return faixas.map((f, i) => ({ codigo: i + 1, inicio: f.inicio, fim: f.fim, data: '2026-12-01 10:00', protocolo: 1, justificativa: 'x', tem_xml: 1 }));
		if (/FROM num_inut_serie/.test(sql)) return faixas.filter((f) => f.fim >= r.de && f.inicio <= r.ate);
		return [];
	});
});

test('faixas livres: começo, meio, fim e faixas sobrepostas', () => {
	const f = (de, ate, o) => inut.faixasLivres(de, ate, o.map(([inicio, fim]) => ({ inicio, fim }))).map((x) => [x.inicio, x.fim, x.quantidade]);
	expect(f(1, 10, [[3, 3], [5, 8], [6, 7]])).toEqual([[1, 2, 2], [4, 4, 1], [9, 10, 2]]);
	expect(f(1, 3, [])).toEqual([[1, 3, 3]]);
	expect(f(1, 3, [[1, 3]])).toEqual([]);
	expect(f(1, 0, [])).toEqual([]);
});

test('numeração: desconta as notas e as inutilizações da outra série própria com a mesma numeração na SEFAZ', async () => {
	const r = await inut.numeracao(7, ctx());
	expect(r).toMatchObject({ disponivel: true, calculada: true });
	expect(r.livres.map((l) => [l.inicio, l.fim])).toEqual([[15, 19], [10, 11], [5, 7]]);
	expect(r.numeros_livres).toBe(10);
	expect(r.inutilizadas).toHaveLength(1);
});

test('homologada: envia o pedido e grava como o desktop', async () => {
	const r = await inut.inutilizar(7, { ...PEDIDO, justificativa: '  Números pulados\npor falha   no envio ' }, ctx());
	expect(chamadas[1]).toEqual({ caminho: '/api/v1/nfe/inutilizar', corpo: { empresa_cnpj: CNPJ, serie: 1, numero_inicial: 5, numero_final: 6, justificativa: 'Números pulados por falha no envio', ano: 2026 } });
	expect(insercoes[0]).toMatchObject({ filial: 1, serie: 7, inicio: 5, fim: 6, ambiente: 2, protocolo: '141260000000001', xml: '<ProcInutNFe/>', chave: `4126${CNPJ}55001000000005000000006` });
	expect(r.registro.codigo).toBe(55);
});

test('SysNF antigo, sem o XML na resposta: grava e avisa', async () => {
	respostas.inutilizar.json = { sucesso: true, cStat: '102', protocolo: '1' };
	const r = await inut.inutilizar(7, PEDIDO, ctx());
	expect(insercoes[0]).toMatchObject({ xml: null, chave: null });
	expect(r.message).toMatch('não devolveu o XML');
});

test.each([
	['número com faturamento', { inicio: 7, fim: 8 }, /faturamento no SAX com o número 8/],
	['nota da série irmã', { inicio: 9, fim: 9 }, /número 9/],
	['faixa já inutilizada', { inicio: 11, fim: 12 }, /já inutilizada/],
	['acima do último', { inicio: 19, fim: 21 }, /último número usado nesta série é 20/],
	['final menor', { inicio: 6, fim: 5 }, /maior ou igual/],
	['mais de 10.000', { inicio: 1, fim: 10001 }, /10\.000 números por vez/],
	['zero', { inicio: 0, fim: 5 }, /número inicial/],
	['sem confirmar', { confirmado: undefined }, /não pode ser desfeita/],
	['justificativa curta', { justificativa: 'curta        demais' }, /15 a 240/],
])('trava: %s', async (_, extra, mensagem) => {
	await expect(inut.inutilizar(7, { ...PEDIDO, ...extra }, ctx())).rejects.toThrow(mensagem);
	expect(chamadas).toEqual([]);
	expect(insercoes).toEqual([]);
});

test.each([
	['CT-e', { mod_sintegra: '57' }, {}, /use o SAX desktop/],
	['terceiros', { origem: 'T' }, {}, /notas de terceiros/],
	['sem SysNF', {}, { emite: () => false }, /SysNF ativo para NF-e/],
	['endereço real não liberado', {}, { url: 'https://sysnf.exemplo.test' }, /não estão liberadas/],
])('indisponível: %s', async (_, serie, cfg, mensagem) => {
	cadastro.ler.mockResolvedValue({ ...SERIE, ...serie });
	parametros.ler.mockResolvedValue(config(cfg));
	expect((await inut.numeracao(7, ctx())).motivo).toMatch(mensagem);
	await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toThrow(mensagem);
	expect(chamadas).toEqual([]);
});

test('ambiente diferente no SysNF não envia; a NFC-e usa o ambiente dela', async () => {
	banco.ambiente = 1;
	await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toMatchObject({ status: 409, codigo: 'ambiente_divergente' });
	expect(chamadas).toHaveLength(1);
	cadastro.ler.mockResolvedValue({ ...SERIE, mod_sintegra: '65' });
	await inut.inutilizar(7, PEDIDO, ctx());
	expect(chamadas[2].caminho).toBe('/api/v1/nfce/inutilizar');
});

test('modo simulado e retorno sem cStat 102 não gravam', async () => {
	respostas.inutilizar.json = { sucesso: true, cStat: '102', simulado: true };
	await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toMatchObject({ codigo: 'sysnf_simulado' });
	respostas.inutilizar.json = { sucesso: true, cStat: '999' };
	await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toMatchObject({ codigo: 'nao_homologada' });
	expect(insercoes).toEqual([]);
});

test('recusa da SEFAZ mostra o motivo; faixa já inutilizada lá avisa', async () => {
	const recusar = (cStat, erro) => { respostas.inutilizar = { status: 400, json: { sucesso: false, codigo: 'inutilizacao_recusada', erro, cStat } }; };
	recusar('241', '241 - Um número da faixa já foi utilizado');
	await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toMatchObject({ status: 422, cStat: '241', message: expect.stringMatching('241 - Um') });
	recusar('563', '563 - Já existe pedido');
	await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toThrow(/já está inutilizada na SEFAZ/);
	expect(insercoes).toEqual([]);
});

test('sem resposta (rede, 500 ou SysNF sem retorno da SEFAZ): diz que pode ter sido inutilizada', async () => {
	for (const r of [Object.assign(new Error('x'), { type: 'request-timeout' }), { status: 500, json: { erro: 'x' } }, { status: 400, json: { codigo: 'inutilizacao_recusada', erro: 'Timeout' } }]) {
		respostas.inutilizar = r;
		await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toMatchObject({ status: 504, codigo: 'sem_resposta_conclusiva' });
	}
	expect(insercoes).toEqual([]);
});

test('homologada e sem gravar no banco: devolve o protocolo', async () => {
	banco.erroInsert = new Error('falhou');
	jest.spyOn(console, 'error').mockImplementationOnce(() => {});
	await expect(inut.inutilizar(7, PEDIDO, ctx())).rejects.toMatchObject({ status: 500, codigo: 'homologada_sem_gravar', protocolo: '141260000000001', message: expect.stringMatching('141260000000001') });
});
