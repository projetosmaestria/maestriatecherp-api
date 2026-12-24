/*
 * GET /apontamento/barras/:codBarras — com o parâmetro "Entrada automática na operação" ligado, a leitura lança a
 * entrada da operação (Apontamento direto e aplicativo). Com ?somente_localizar=1 (PPCP > Etiquetas) a mesma consulta
 * não abre transação, não lança a entrada nem grava auditoria. Serviço e banco simulados.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(async () => [[], []]) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => [[], []]) }));
jest.mock('../../models/compra/fornecedor', () => ({}));
jest.mock('../../services/usuario', () => ({ celulaTrabalho: jest.fn() }));
jest.mock('../../services/ppcp/etapa_celula', () => ({ etapaDaCelula: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../services/ppcp/apontamento', () => ({
	ErroApontamento: class ErroApontamento extends Error {},
	contexto: jest.fn(),
	parametros: jest.fn(async () => ({ entradaAutomatica: true })),
	emTransacao: jest.fn(async (fn) => fn({ id: 't' })),
	entradaAutomatica: jest.fn(async () => ({ id: 77, codBarrasEntrada: '1109000000001E1' })),
	registrarAuditoria: jest.fn(async () => {}),
}));

const servico = require('../../services/ppcp/apontamento');
const { buscarPorCodigoBarras } = require('../../controllers/ppcp/apontamento');

const COD = '1109000000001';

async function ler(query) {
	const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.corpo = b; return this; } };
	await buscarPorCodigoBarras({ params: { codBarras: COD }, userId: 9, ...(query ? { query } : {}) }, res);
	return res;
}

beforeEach(() => {
	jest.clearAllMocks();
	servico.contexto.mockResolvedValue({ ID_REGISTRO: 11, COD_BARRAS: COD, PRODUCAO: 1109, PRODUTO: 0, SITUACAO: 'NAO INICIADO', OP_SITUACAO: 'A' });
});

test('somente_localizar=1 devolve a ordem da operação sem gravar nada', async () => {
	const res = await ler({ somente_localizar: '1' });
	expect(res.statusCode).toBe(200);
	expect(res.corpo.data).toMatchObject({ cod_barras: COD, producao_id: 1109 });
	expect(servico.emTransacao).not.toHaveBeenCalled();
	expect(servico.entradaAutomatica).not.toHaveBeenCalled();
	expect(servico.registrarAuditoria).not.toHaveBeenCalled();
});

test.each([['sem o parâmetro', undefined], ['com outro valor', { somente_localizar: '0' }]])('%s, a leitura continua lançando a entrada automática', async (nome, query) => {
	const res = await ler(query);
	expect(res.corpo.data.producao_id).toBe(1109);
	expect(servico.entradaAutomatica).toHaveBeenCalledTimes(1);
	expect(servico.registrarAuditoria).toHaveBeenCalledTimes(1);
});

test('operação que não existe responde 404 também com somente_localizar', async () => {
	servico.contexto.mockResolvedValue(null);
	expect((await ler({ somente_localizar: '1' })).statusCode).toBe(404);
});
