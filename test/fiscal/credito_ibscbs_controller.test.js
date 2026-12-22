/*
 * Créditos de CBS/IBS — parte HTTP com os serviços simulados: 403 com o caminho da permissão, auditoria (sem o segredo
 * da credencial), busca de outra empresa → 404 e validação do arquivo.
 * Rodar: npx jest test/fiscal/credito_ibscbs_controller
 */
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/credito_ibscbs', () => {
	class ErroCredito extends Error { constructor(status, m) { super(m); this.status = status; } }
	return {
		estrutura: { ErroCredito, exigir: jest.fn(async () => ({})) },
		consulta: { marcarSemDireito: jest.fn(), lerDocumentos: jest.fn() },
		configuracao: { ler: jest.fn(async (req, base) => ({ base })), gravar: jest.fn() },
		receita: { pertence: jest.fn(), verificar: jest.fn(async () => ({ situacao: 'CONCLUIDA' })), solicitar: jest.fn() },
		oficial: { importarIbs: jest.fn(async () => ({ documentos: 1, novosNaLista: 0 })) },
	};
});
// Credencial da CBS (teste ao gravar e confirmação da produção): aqui só repassa para a configuração (testes próprios em credencial_cbs*.test.js)
jest.mock('../../services/fiscal/credencial_cbs', () => ({
	gravacao: { gravar: jest.fn((...a) => require('../../services/fiscal/credito_ibscbs').configuracao.gravar(...a)) },
	tela: { completar: jest.fn(async (l) => l) }, teste: { limpar: jest.fn(async () => 0) },
}));
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const creditos = require('../../services/fiscal/credito_ibscbs');
const ctrl = require('../../controllers/fiscal/credito_ibscbs');

const chamar = async (rotina, req = {}) => {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await ctrl[rotina]({ userId: 9, query: {}, params: {}, body: {}, ...req }, res);
	return res;
};
beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test.each([['index', '1052.01'], ['read', '1052.01'], ['estado', '1052.01'], ['buscas', '1052.01'], ['sincronizar', '1052.01'], ['reler', '1052.01'], ['verificar', '1052.01'], ['buscar', '1052.02'], ['importar', '1052.03'],
	['semDireito', '1052.04'], ['configuracoes', '1052.06'], ['gravarConfiguracao', '1052.06'], ['removerCredencial', '1052.06']])('%s exige %s', async (rotina, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	const r = await chamar(rotina);
	expect(r.statusCode).toBe(403);
	expect(r.corpo).toMatchObject({ permissao: codigo, message: expect.stringContaining('1052 - Créditos de CBS/IBS') });
});

test('marcar sem direito registra cada documento na auditoria', async () => {
	creditos.consulta.marcarSemDireito.mockResolvedValue({ motivo: 'Uso dos sócios', mudam: [{ id: 3, modelo_rotulo: 'NF-e', numero: '10', emitente: 'A', sem_direito_manual: false, sem_direito_motivo: '' }] });
	const r = await chamar('semDireito', { body: { ids: [3], marcar: true, motivo: 'Uso dos sócios' } });
	expect(r.corpo).toMatchObject({ alterados: 1, message: '1 documento marcado.' });
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ registroId: 3, antes: { sem_direito: 'Não', motivo: '' }, depois: { sem_direito: 'Sim', motivo: 'Uso dos sócios' } }));
});

test('o segredo da credencial não vai para a auditoria nem para a resposta', async () => {
	const tela = { base: '11222333', nome: 'Demo', possui_credencial: true, ambiente_rotulo: 'Produção', agendado: false };
	creditos.configuracao.gravar.mockResolvedValue({ antes: { ...tela, possui_credencial: false }, depois: tela, credencialTrocada: true });
	const r = await chamar('gravarConfiguracao', { params: { base: '11222333' }, body: { client_id: 'ID-SECRETO', client_secret: 'SEGREDO-SECRETO' } });
	expect(JSON.stringify(r.corpo) + JSON.stringify(auditoria.registrar.mock.calls.map((c) => c[1]))).not.toMatch(/SECRETO/);
	expect(auditoria.registrar.mock.calls[0][1].depois.credencial).toBe('Gravada (nova)');
});

test('busca de empresa não liberada: 404', async () => {
	creditos.receita.pertence.mockResolvedValue(false);
	expect((await chamar('verificar', { params: { id: 5 } })).statusCode).toBe(404);
	expect(creditos.receita.verificar).not.toHaveBeenCalled();
});

test('importação confere a extensão e o conteúdo', async () => {
	expect((await chamar('importar', { body: { base: '1', nome: 'a.xlsx', conteudo: 'eA==' } })).corpo.message).toMatch(/\.json ou \.zip/);
	expect((await chamar('importar', { body: { base: '1', nome: 'a.json', conteudo: '' } })).corpo.message).toMatch(/vazio/);
	expect((await chamar('importar', { body: { base: '1', nome: 'a.json', conteudo: 'e30=' } })).corpo.message).toBe('Arquivo importado: 1 documento.');
});
