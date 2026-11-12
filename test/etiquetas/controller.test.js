/*
 * Etiquetas: regras do controller sem banco (serviços com dublês) — 403 com o caminho da permissão, 422 com a lista
 * dos problemas, modelo do sistema não muda o layout, 409 na exclusão de modelo usado, resumo do layout no log e a
 * semente SQL igual aos modelos prontos. Rodar: npx jest test/etiquetas
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn((f) => f({})) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn(async () => ({ apelido: 'Teste' })) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async () => []) }));
jest.mock('../../services/etiquetas/modelos', () => ({
	ler: jest.fn(), listar: jest.fn(), incluir: jest.fn(async () => 9), alterar: jest.fn(), excluir: jest.fn(), nomeRepetido: jest.fn(async () => false),
	emissoesDoModelo: jest.fn(async () => 0), padraoDaOrigem: jest.fn(), consultar: jest.fn(async () => [{ qtd: 0 }]),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));

const helper = require('../../utils/helper.util');
const modelos = require('../../services/etiquetas/modelos');
const auditoria = require('../../utils/auditoria');
const ctrl = require('../../controllers/geral/etiquetas');
const layoutSvc = require('../../services/etiquetas/layout');
const semente = require('../../scripts/gerar_semente_etiquetas');

function resposta() {
	const res = { statusCode: 200, headers: {}, corpo: undefined };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	res.send = (c) => { res.corpo = c; return res; };
	res.set = (k, v) => { res.headers[k] = v; return res; };
	return res;
}
const req = (extra = {}) => ({ userId: 5, headers: {}, params: {}, query: {}, body: {}, ...extra });
const valido = { nome: 'Correios do cliente', origem: 'PEDIDO', unidade: 'VOLUME', gabarito: 'ROLO_CORREIOS_106X138', layout: { elementos: [{ tipo: 'texto', x: 3, y: 3, largura: 50, altura: 8, texto: '{pedido.numero}' }] } };

beforeEach(() => { helper.verificarPermissao.mockImplementation(async () => true); });

test('sem 085.02: 403 com o caminho da permissão', async () => {
	helper.verificarPermissao.mockImplementation(async () => false);
	const res = resposta();
	await ctrl.criar(req({ body: valido }), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.message).toMatch(/Configurações &gt; 085 - Configurações de etiquetas &gt; Marcar Novo \(085.02\)/);
	expect(modelos.incluir).not.toHaveBeenCalled();
});

test('422 com todos os problemas numa só resposta', async () => {
	const res = resposta();
	await ctrl.criar(req({ body: { origem: 'PEDIDO', unidade: 'DOCUMENTO', gabarito: 'ROLO_100X50', layout: { elementos: [{ tipo: 'texto', x: 1, y: 1, largura: 10, altura: 5, texto: '{nota.chave}' }] } } }), res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo.problemas).toEqual(['Informe o nome do modelo', 'Variáveis que não existem nas etiquetas de pedido: {nota.chave}']);
});

test('nome repetido na mesma origem: 422', async () => {
	modelos.nomeRepetido.mockResolvedValueOnce(true);
	const res = resposta();
	await ctrl.criar(req({ body: valido }), res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo.message).toMatch(/Já existe um modelo "Correios do cliente" nas etiquetas de pedido/);
});

test('inclusão grava e registra a auditoria', async () => {
	modelos.ler.mockResolvedValueOnce({ id: 9, ...layoutSvc.validarModelo(valido).dados, padrao: 'N', ativo: 'S' });
	const res = resposta();
	await ctrl.criar(req({ body: valido }), res);
	expect(res.statusCode).toBe(201);
	expect(modelos.incluir).toHaveBeenCalled();
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'etiqueta_modelo', acao: 'I', registroId: 9 }));
});

test('modelo do sistema: layout não muda (422 sugerindo copiar); padrão e ajuste mudam', async () => {
	const sistema = { id: 1, ...layoutSvc.validarModelo(valido).dados, sistema: 'S', padrao: 'S', ativo: 'S' };
	modelos.ler.mockResolvedValue(sistema);
	let res = resposta();
	await ctrl.alterar(req({ params: { id: 1 }, body: { layout: { elementos: [] } } }), res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo.message).toMatch(/Use "Copiar"/);
	res = resposta();
	await ctrl.alterar(req({ params: { id: 1 }, body: { ajuste_x: 1.2, padrao: 'N' } }), res);
	expect(res.statusCode).toBe(200);
	expect(modelos.alterar).toHaveBeenLastCalledWith(1, expect.objectContaining({ ajuste_x: 1.2, padrao: 'N', nome: valido.nome }), 5, true, expect.anything());
	modelos.ler.mockReset();
});

test('exclusão: sistema 422, usado em emissões 409', async () => {
	modelos.ler.mockResolvedValueOnce({ id: 1, nome: 'Pronto', sistema: 'S' });
	let res = resposta();
	await ctrl.excluir(req({ params: { id: 1 } }), res);
	expect(res.statusCode).toBe(422);
	modelos.ler.mockResolvedValueOnce({ id: 2, nome: 'Meu modelo', sistema: 'N' });
	modelos.emissoesDoModelo.mockResolvedValueOnce(4);
	res = resposta();
	await ctrl.excluir(req({ params: { id: 2 } }), res);
	expect(res.statusCode).toBe(409);
	expect(res.corpo.message).toMatch(/4 emissão\(ões\).*Inative o modelo/);
	expect(modelos.excluir).not.toHaveBeenCalled();
});

test('exclusão de vários: tudo ou nada (um em uso → nenhum excluído, 409 com os que impedem)', async () => {
	modelos.ler.mockResolvedValueOnce({ id: 7, nome: 'Livre', sistema: 'N' }).mockResolvedValueOnce({ id: 8, nome: 'Usado', sistema: 'N' });
	modelos.emissoesDoModelo.mockResolvedValueOnce(0).mockResolvedValueOnce(2);
	let res = resposta();
	await ctrl.excluir(req({ params: { id: '7,8' } }), res);
	expect(res.statusCode).toBe(409);
	expect(res.corpo.bloqueados).toEqual(['Usado']);
	expect(res.corpo.message).toMatch(/Nenhum dos modelos selecionados foi excluído/);
	expect(modelos.excluir).not.toHaveBeenCalled();
	modelos.ler.mockResolvedValueOnce({ id: 7, nome: 'Livre', sistema: 'N' }).mockResolvedValueOnce({ id: 9, nome: 'Outro', sistema: 'N' });
	modelos.emissoesDoModelo.mockResolvedValue(0);
	res = resposta();
	await ctrl.excluir(req({ params: { id: '7,9' } }), res);
	expect(res.corpo).toEqual({ ok: true, excluidos: 2 });
	expect(modelos.excluir).toHaveBeenCalledTimes(2);
});

test('gerar sem a permissão da origem: 403 com os dois caminhos (322.01 ou 017.27)', async () => {
	helper.verificarPermissao.mockImplementation(async () => false);
	const res = resposta();
	await ctrl.gerar(req({ body: { origem: 'PEDIDO', registros: [{ id: 1 }] } }), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.permissoes).toEqual(['322.01', '017.27']);
	expect(res.corpo.message).toMatch(/322 - Pedidos.*<i>ou<\/i>.*Etiquetas \(017.27\)/s);
});

test('gerar sem modelo nem origem: 422', async () => {
	const res = resposta();
	await ctrl.gerar(req({ body: { registros: [{ id: 1 }] } }), res);
	expect(res.statusCode).toBe(422);
});

test('resumo do layout no histórico: incluídos, alterados e removidos', () => {
	const { resumoLayout } = ctrl._internos;
	const a = { elementos: [{ id: 'a', x: 1 }, { id: 'b', x: 1 }] };
	const d = { elementos: [{ id: 'a', x: 2 }, { id: 'c', x: 1 }] };
	expect(resumoLayout(null, d)).toBe('2 elemento(s)');
	expect(resumoLayout(a, d)).toBe('2 elemento(s) (incluídos: c; alterados: a; removidos: b)');
	expect(resumoLayout(a, a)).toBe('2 elemento(s)');
});

test('semente SQL igual aos modelos prontos (rode node scripts/gerar_semente_etiquetas.js ao mudar um modelo)', () => {
	const fs = require('fs');
	const atual = fs.readFileSync(semente.ARQUIVO, 'utf8');
	expect(semente.scriptComBloco(atual)).toBe(atual);
	expect(atual).toMatch(/CHAVE_SISTEMA = 'DANFE_SIMPLIFICADO_ETIQUETA'/);
});
