jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../services/contabil/cordilheira', () => {
	class ErroLote extends Error { constructor(tipo, m, detalhes) { super(m); this.tipo = tipo; this.detalhes = detalhes; } }
	return { ErroLote, previa: jest.fn(), gerar: jest.fn(), refazer: jest.fn(), encerrar: jest.fn(), reabrir: jest.fn(), excluir: jest.fn(), arquivo: jest.fn(), arquivos: jest.fn() };
});
jest.mock('../../services/contabil/cordilheira/consulta', () => ({ listar: jest.fn(), ler: jest.fn(), lancamentos: jest.fn(), contas: jest.fn(), opcoes: jest.fn() }));

const { PassThrough } = require('stream');
const helper = require('../../utils/helper.util');
const servico = require('../../services/contabil/cordilheira');
const consulta = require('../../services/contabil/cordilheira/consulta');
const controller = require('../../controllers/contabil/cordilheira');

const chamar = async (acao, req = {}) => {
	const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[acao]({ userId: 7, params: {}, query: {}, body: {}, ...req }, res);
	return res;
};
/** Resposta de arquivo: { cabecalhos, conteudo }. */
const baixar = async (acao, req) => {
	const partes = [];
	const res = Object.assign(new PassThrough(), { cabecalhos: {}, setHeader(k, v) { this.cabecalhos[k] = v; }, send(b) { this.end(b); } });
	res.on('data', (p) => partes.push(p));
	const fim = new Promise((ok) => { res.on('end', ok); });
	await controller[acao]({ userId: 7, params: {}, query: {}, ...req }, res);
	await fim;
	return { cabecalhos: res.cabecalhos, conteudo: Buffer.concat(partes) };
};
beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test.each([
	...['index', 'filtros', 'opcoes', 'read', 'lancamentos', 'contas', 'arquivo', 'arquivos'].map((a) => [a, '1070.01']),
	['previa', '1070.02'], ['gerar', '1070.02'], ['refazer', '1070.02'], ['delete', '1070.03'], ['encerrar', '1070.04'], ['reabrir', '1070.05'],
])('%s exige %s', async (acao, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const res = await chamar(acao);
	expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 7);
	expect(res).toMatchObject({ codigo: 403, corpo: { permissao: codigo, message: expect.stringContaining('1070 - Exportação contábil (Cordilheira)') } });
	const { ErroLote, ...acoes } = servico;
	[...Object.values(consulta), ...Object.values(acoes)].forEach((f) => expect(f).not.toHaveBeenCalled());
});

test.each([['invalido', 422], ['nao_encontrado', 404], ['em_uso', 409], ['encerrado', 409]])('erro %s responde %i com a mensagem e os detalhes', async (tipo, status) => {
	const pendencias = [{ cadastro: 'plano_contabil', codigo: 10 }];
	servico.gerar.mockRejectedValue(new servico.ErroLote(tipo, 'motivo', { pendencias }));
	expect(await chamar('gerar')).toMatchObject({ codigo: status, corpo: { message: 'motivo', pendencias } });
});

test('erro inesperado responde 500 sem o detalhe', async () => {
	const log = jest.spyOn(console, 'error').mockImplementation(() => {});
	consulta.listar.mockRejectedValue(new Error('SELECT secreto'));
	const res = await chamar('index');
	expect(res.codigo).toBe(500);
	expect(JSON.stringify(res.corpo)).not.toContain('secreto');
	log.mockRestore();
});

test('mensagens de quem gera, gera de novo e exclui', async () => {
	servico.gerar.mockResolvedValueOnce({ lotes: [{ lote: 7, qtd_lancamentos: 1, total: 10.5 }] }).mockResolvedValueOnce({ lotes: [{ lote: 7, qtd_lancamentos: 1, total: 0.1 }, { lote: 8, qtd_lancamentos: 2, total: 0.2 }] });
	const um = await chamar('gerar');
	expect(um.codigo).toBe(201);
	expect(um.corpo.message).toMatch(/^Lote 7 gerado: 1 lançamento, R\$\s10,50\.$/);
	expect((await chamar('gerar')).corpo.message).toMatch(/^2 lotes gerados: 3 lançamentos, R\$\s0,30\.$/);
	servico.excluir.mockResolvedValue([{ lote: 7 }]);
	expect((await chamar('delete', { params: { id: '7' } })).corpo.message).toMatch(/^Lote 7 excluído\./);
});

test('o arquivo sai com os bytes gravados', async () => {
	const conteudo = Buffer.from([0x48, 0xc7, 0x0d, 0x0a]); // Ç em Windows-1252
	servico.arquivo.mockResolvedValue({ nome: 'LOTD00077.TXT', conteudo });
	const r = await baixar('arquivo', { params: { id: '77' } });
	expect(r.conteudo).toEqual(conteudo);
	expect(r.cabecalhos).toEqual({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="LOTD00077.TXT"' });
});

test('vários lotes saem num .zip, um arquivo por lote', async () => {
	servico.arquivos.mockResolvedValue([77, 78]);
	servico.arquivo.mockImplementation(async (req, id) => ({ nome: `LOTD000${id}.TXT`, conteudo: Buffer.from(`lote ${id}`) }));
	const r = await baixar('arquivos', { query: { lotes: '78,77' } });
	expect(r.cabecalhos).toEqual({ 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="cordilheira_lotes_77_a_78.zip"' });
	expect(r.conteudo.subarray(0, 2).toString()).toBe('PK');
	['LOTD00077.TXT', 'LOTD00078.TXT'].forEach((n) => expect(r.conteudo.toString('latin1')).toContain(n));
});

test('lote sem arquivo: a mensagem sai antes de começar o zip', async () => {
	servico.arquivos.mockRejectedValue(new servico.ErroLote('em_uso', 'sem arquivo: 77'));
	expect(await chamar('arquivos')).toMatchObject({ codigo: 409, corpo: { message: 'sem arquivo: 77' } });
});
