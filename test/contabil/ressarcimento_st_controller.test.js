process.env.MULTI_EMPRESA = 'N'; // os catálogos montam o nome dos bancos


jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../services/contabil/ressarcimento_st', () => {
	class ErroRessarcimento extends Error { constructor(tipo, m) { super(m); this.tipo = tipo; } }
	return { ErroRessarcimento, apurar: jest.fn(), informar: jest.fn(), guia: jest.fn(), fechar: jest.fn(), reabrir: jest.fn(), avisosDaApuracao: jest.fn() };
});
jest.mock('../../services/contabil/ressarcimento_st/consulta', () => ({ listar: jest.fn(), ler: jest.fn(), avisos: jest.fn(), itens: jest.fn(), compras: jest.fn(), contaGrafica: jest.fn(), opcoes: jest.fn() }));
jest.mock('../../services/contabil/ressarcimento_st/adrc', () => ({ listar: jest.fn(), conferir: jest.fn(), gerar: jest.fn(), informar: jest.fn(), ler: jest.fn() }));

const helper = require('../../utils/helper.util');
const servico = require('../../services/contabil/ressarcimento_st');
const adrc = require('../../services/contabil/ressarcimento_st/adrc');
const consulta = require('../../services/contabil/ressarcimento_st/consulta');
const controller = require('../../controllers/contabil/ressarcimento_st');
const filtros = require('../../controllers/contabil/ressarcimento_st_filtros');

const chamar = async (acao, req = {}) => {
	const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[acao]({ userId: 7, params: {}, query: {}, body: {}, ...req }, res);
	return res;
};
beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test.each([
	['index', '1066.01'], ['filtros', '1066.01'], ['opcoes', '1066.01'], ['read', '1066.01'], ['avisos', '1066.01'], ['itens', '1066.01'], ['compras', '1066.01'], ['contaGrafica', '1066.01'],
	['apurar', '1066.02'], ['informar', '1066.02'], ['fechar', '1066.03'], ['reabrir', '1066.03'],
	['arquivos', '1066.01'], ['baixarArquivo', '1066.01'], ['guia', '1066.02'], ['informarArquivo', '1066.03'], ['conferirArquivo', '1066.02'], ['gerarArquivo', '1066.02'],
])('%s exige %s', async (acao, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const res = await chamar(acao);
	expect(helper.verificarPermissao).toHaveBeenCalledWith(codigo, 7);
	expect(res.codigo).toBe(403);
	expect(res.corpo.permissao).toBe(codigo);
	expect(res.corpo.message).toContain('1066 - Ressarcimento de ST');
	[...Object.values(consulta), ...Object.values(adrc), servico.apurar, servico.informar, servico.guia, servico.fechar, servico.reabrir].forEach((f) => expect(f).not.toHaveBeenCalled());
});

test.each([['invalido', 422], ['nao_encontrado', 404], ['em_uso', 409]])('erro %s responde %i com a mensagem', async (tipo, status) => {
	servico.fechar.mockRejectedValue(new servico.ErroRessarcimento(tipo, 'motivo'));
	expect(await chamar('fechar')).toMatchObject({ codigo: status, corpo: { message: 'motivo' } });
});

test('arquivo com problemas responde 422 com a lista de erros', async () => {
	const erros = [{ linha: 3, registro: '1110', regra: 'E05-10', mensagem: 'chave' }];
	adrc.gerar.mockRejectedValue(Object.assign(new servico.ErroRessarcimento('invalido', 'há 1 problema'), { erros }));
	expect(await chamar('gerarArquivo')).toMatchObject({ codigo: 422, corpo: { message: 'há 1 problema', erros } });
});

test('erro inesperado responde 500 sem o detalhe', async () => {
	const log = jest.spyOn(console, 'error').mockImplementation(() => {});
	consulta.listar.mockRejectedValue(new Error('SELECT secreto'));
	const res = await chamar('index');
	expect(res.codigo).toBe(500);
	expect(JSON.stringify(res.corpo)).not.toContain('secreto');
	log.mockRestore();
});

test('apurar resume o resultado', async () => {
	servico.apurar.mockResolvedValue({ id: 3, ano: 2026, mes: 4, itens: [{}, {}], ITENS: 1, PENDENTES: 1, VALOR_TOTAL: 10.5, avisos: ['a'] });
	const { corpo } = await chamar('apurar', { body: { filial: 1 } });
	expect(corpo).toMatchObject({ codigo: 3, itens: 1, pendentes: 1, valor_total: 10.5, avisos: ['a'] });
	expect(corpo.message).toMatch(/^04\/2026 apurado: R\$\s10,50 a recuperar em 1 item\(ns\) e 1 com pendência\.$/);
	servico.apurar.mockResolvedValue({ id: 3, ano: 2026, mes: 4, itens: [], ITENS: 0, PENDENTES: 0, VALOR_TOTAL: 0, avisos: [] });
	expect((await chamar('apurar')).corpo.message).toBe('04/2026 apurado: Nenhuma saída com direito a ressarcimento.');
});

test('catálogos: toda coluna padrão tem rótulo e todo campo tem SQL', () => {
	const colunas = Object.values(filtros.colunas());
	expect(colunas.some((c) => c.padrao)).toBe(true);
	colunas.forEach((c) => expect(c.rotulo).toBeTruthy());
	Object.values(filtros.campos()).forEach((c) => { expect(c.rotulo).toBeTruthy(); expect(c.sql || c.expressao).toBeTruthy(); });
});

test('protocolo gravado libera o fechamento; outra situação só confirma', async () => {
	adrc.informar.mockResolvedValueOnce({ situacao: 'VALIDADO', protocolo: 'P1' }).mockResolvedValueOnce({ situacao: 'REJEITADO' });
	const req = { params: { id: '3', arquivo: '8' }, body: { situacao: 'VALIDADO', protocolo: 'P1' } };
	expect((await chamar('informarArquivo', req)).corpo).toMatchObject({ protocolo: 'P1', message: expect.stringContaining('já pode ser fechado') });
	expect(adrc.informar).toHaveBeenCalledWith(expect.anything(), '3', '8', req.body);
	expect((await chamar('informarArquivo', req)).corpo.message).toBe('Situação do arquivo gravada.');
});

test('baixar entrega um .zip com o texto do arquivo', async () => {
	const { PassThrough } = require('stream');
	const zlib = require('zlib');
	const texto = Buffer.from('0000|110|Comércio\r\n', 'utf8');
	adrc.ler.mockResolvedValue({ nome: 'ADRCST_1_112026_5', texto });
	const res = Object.assign(new PassThrough(), { cabecalhos: {}, setHeader(k, v) { this.cabecalhos[k] = v; } });
	const partes = [];
	res.on('data', (p) => partes.push(p));
	const fim = new Promise((ok) => { res.on('end', ok); });
	await controller.baixarArquivo({ userId: 7, params: { id: 3, arquivo: 5 } }, res);
	await fim;
	const zip = Buffer.concat(partes);
	expect(adrc.ler).toHaveBeenCalledWith(expect.anything(), 3, 5);
	expect(res.cabecalhos).toEqual({ 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="ADRCST_1_112026_5.zip"' });
	expect(zip.toString('latin1')).toContain('ADRCST_1_112026_5.txt');
	const inicio = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28); // cabeçalho do primeiro arquivo do zip
	expect(zlib.inflateRawSync(zip.subarray(inicio))).toEqual(texto);
});
