/*
 * Testes do Relatório recibo do proprietário (Imobiliária > Recibos; desktop TFRM_RelRepasseAlugueis), sem banco: rotas
 * /recibo_proprietario/ordens e /recibo_proprietario/ordem/:ordem/* com a permissão 457.01, empresas liberadas pela
 * empresa da ordem, busca só de prévias e faturadas por padrão, emissão (auditoria e log da referência alterada só com a
 * ordem faturada), envio com somente_montar (sem envio nem log) e as rotas das Ordens de repasse seguindo com a 456.05.
 * Rodar: npx jest test/imobiliaria/relatorio_recibo_proprietario
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (sufixo) => `dp_${sufixo}`, prefixo: () => 'dp', config: () => '0', multiEmpresa: () => false }));
jest.mock('../../middlewares/verificarjwt', () => (req, res, next) => { req.userId = 9; next(); });
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1,2)`),
	liberada: jest.fn(async () => true),
	permitidas: jest.fn(async () => [1, 2]),
	where: jest.fn(),
}));
jest.mock('../../services/imobiliaria/ordem_repasse_relatorios', () => ({
	relatorioMovimento: jest.fn(),
	opcoesRecibo: jest.fn(),
	recibo: jest.fn(),
	registrarEmissao: jest.fn(),
	emailRecibo: jest.fn(),
	referenciaPadrao: (o) => `Ref.Crédito de Aluguel - Repasse Mes ${o.descricao}`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
}));

const express = require('express');
const request = require('supertest');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const relatorios = require('../../services/imobiliaria/ordem_repasse_relatorios');
const ordens = require('../../services/imobiliaria/ordem_repasse');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/recibo_proprietario', require('../../routes/imobiliaria/recibo_proprietario'));
app.use('/ordem_repasse', require('../../routes/imobiliaria/ordem_repasse'));

const ORDEM = { codigo: 60, numero: 60, descricao: 'NOVEMBRO/2026', filial: 1, situacao: 'F', data_refer_fatur: '2026-11-30' };
let listar;

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	listar = jest.spyOn(ordens, 'listar').mockResolvedValue({
		total: 1,
		data: [{ ...ORDEM, codigo: '60', empresa_nome: 'Matriz', situacao_nome: 'Faturada', mes_referencia: '11/2026', data_faturamento: '2026-11-30', qtd_proprietarios: 3, total_valor: 10, outro: 'x' }],
	});
});
afterEach(() => listar.mockRestore());

describe('permissão 457.01', () => {
	test.each([
		['get', '/recibo_proprietario/ordens'],
		['get', '/recibo_proprietario/ordem/60/opcoes'],
		['get', '/recibo_proprietario/ordem/60/recibo?data_pagamento=2026-11-25'],
		['post', '/recibo_proprietario/ordem/60/emissao'],
		['post', '/recibo_proprietario/ordem/60/enviar'],
	])('%s %s sem a 457.01 responde 403 com o caminho e não consulta nada', async (metodo, url) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const r = await request(app)[metodo](url).send({});
		expect(r.status).toBe(403);
		expect(r.body.permissao).toBe('457.01');
		expect(r.body.message).toContain('457 - Gerenciais');
		expect(helper.verificarPermissao).toHaveBeenCalledWith('457.01', 9);
		expect(listar).not.toHaveBeenCalled();
		expect(relatorios.opcoesRecibo).not.toHaveBeenCalled();
		expect(relatorios.recibo).not.toHaveBeenCalled();
		expect(relatorios.registrarEmissao).not.toHaveBeenCalled();
		expect(relatorios.emailRecibo).not.toHaveBeenCalled();
	});

	test('as rotas do recibo das Ordens de repasse continuam com a 456.05', async () => {
		relatorios.opcoesRecibo.mockResolvedValue({ ordem: ORDEM, proprietarios: [] });
		const r = await request(app).get('/ordem_repasse/60/recibo/opcoes');
		expect(r.status).toBe(200);
		expect(helper.verificarPermissao).toHaveBeenCalledWith('456.05', 9);
		expect(helper.verificarPermissao).not.toHaveBeenCalledWith('457.01', expect.anything());
	});
});

describe('busca de ordens (GET /recibo_proprietario/ordens)', () => {
	test('padrão: prévias e faturadas, empresas liberadas pela empresa da ordem, 20 por vez, texto e empresa repassados', async () => {
		const r = await request(app).get('/recibo_proprietario/ordens?texto=NOV&filial=2&offset=20');
		expect(r.status).toBe(200);
		expect(filiais.condicao).toHaveBeenCalledWith(expect.anything(), 'O.LIG_ID_FILIAL');
		expect(listar).toHaveBeenCalledWith(
			expect.objectContaining({ texto: 'NOV', filial: '2', situacao: 'P,F', offset: '20', limit: 20 }),
			expect.objectContaining({ filtroFilial: ' AND O.LIG_ID_FILIAL IN (1,2)' }),
		);
		expect(r.body.total).toBe(1);
		expect(r.body.data[0]).toEqual({
			codigo: '60', numero: 60, descricao: 'NOVEMBRO/2026', filial: 1, empresa_nome: 'Matriz', situacao: 'F', situacao_nome: 'Faturada',
			mes_referencia: '11/2026', data_refer_fatur: '2026-11-30', data_faturamento: '2026-11-30', qtd_proprietarios: 3, total_valor: 10,
		});
	});

	test.each([
		['todas', ''],
		['F', 'F'],
		['p', 'P'],
		['A', 'P,F'],
		['C,F', 'F'],
	])('situacao=%s vira "%s"', async (pedida, usada) => {
		await request(app).get(`/recibo_proprietario/ordens?situacao=${pedida}`);
		expect(listar.mock.calls[0][0].situacao).toBe(usada);
	});

	test('limite entre 1 e 100 e sem filtro avançado nem colunas extras', async () => {
		await request(app).get('/recibo_proprietario/ordens?limit=500&avancado=x&colunas=y');
		const [q, opcoes] = listar.mock.calls[0];
		expect(q.limit).toBe(100);
		expect(q.avancado).toBeUndefined();
		expect(q.colunas).toBeUndefined();
		expect(opcoes.permitido('qualquer')).toBe(false);
	});
});

describe('recibo da ordem', () => {
	test('opções: id da ordem da URL, empresas liberadas e o tipo de pessoa', async () => {
		relatorios.opcoesRecibo.mockResolvedValue({ ordem: ORDEM, proprietarios: [{ proprietario: 7 }] });
		const r = await request(app).get('/recibo_proprietario/ordem/60/opcoes?tipo_pessoa=2');
		expect(r.status).toBe(200);
		expect(relatorios.opcoesRecibo).toHaveBeenCalledWith('60', ' AND O.LIG_ID_FILIAL IN (1,2)', { tipoPessoa: '2' });
		expect(r.body.proprietarios).toEqual([{ proprietario: 7 }]);
	});

	test('dados do recibo: os filtros vão para o serviço; sem a data do pagamento responde 422; ordem de outra empresa 404', async () => {
		relatorios.recibo.mockResolvedValueOnce({ ordem: ORDEM, recibos: [] });
		const ok = await request(app).get('/recibo_proprietario/ordem/60/recibo?data_pagamento=2026-11-25&proprietario=7&tipo_pessoa=1');
		expect(ok.status).toBe(200);
		expect(relatorios.recibo).toHaveBeenCalledWith('60', ' AND O.LIG_ID_FILIAL IN (1,2)', expect.objectContaining({ data_pagamento: '2026-11-25', proprietario: '7', tipo_pessoa: '1' }));

		relatorios.recibo.mockRejectedValueOnce(new ordens.ErroOrdem('invalido', 'Você deve digitar uma data para pagamento.', { erros: ['Você deve digitar uma data para pagamento.'] }));
		const semData = await request(app).get('/recibo_proprietario/ordem/60/recibo');
		expect(semData.status).toBe(422);
		expect(semData.body.message).toBe('Você deve digitar uma data para pagamento.');

		relatorios.recibo.mockRejectedValueOnce(new ordens.ErroOrdem('nao_encontrado', 'Ordem de repasse 99 não encontrada.'));
		const outra = await request(app).get('/recibo_proprietario/ordem/99/recibo?data_pagamento=2026-11-25');
		expect(outra.status).toBe(404);
	});

	test('erro inesperado responde 500 sem detalhes', async () => {
		const console_ = jest.spyOn(console, 'error').mockImplementation(() => {});
		relatorios.opcoesRecibo.mockRejectedValue(new Error('conexão perdida'));
		const r = await request(app).get('/recibo_proprietario/ordem/60/opcoes');
		expect(r.status).toBe(500);
		expect(r.body.message).toBe('Erro ao carregar as opções do recibo.');
		console_.mockRestore();
	});
});

describe('emissão do recibo (POST /recibo_proprietario/ordem/:ordem/emissao)', () => {
	test('ordem faturada: grava, registra a auditoria da ordem e o log do desktop da referência alterada', async () => {
		relatorios.registrarEmissao.mockResolvedValue({ ordem: ORDEM, atualizados: [{ proprietario: 7, nome: 'Ana', ct_pagar: 501 }], referencia_alterada: true });
		const corpo = { proprietario: 7, tipo_pessoa: 2, referencia: 'Repasse de novembro', data_faturamento: '2026-11-30' };
		const r = await request(app).post('/recibo_proprietario/ordem/60/emissao').send(corpo);
		expect(r.status).toBe(200);
		expect(relatorios.registrarEmissao).toHaveBeenCalledWith('60', ' AND O.LIG_ID_FILIAL IN (1,2)', corpo, 9);
		expect(r.body).toMatchObject({ gravado: true, message: 'Emissão do recibo gravada para 1 título(s).' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'ordens_contrato_adm', registroId: 60, depois: { recibo_emitido: '7 - Ana (título 501)' },
		}));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5',
			'EMISSÃO DO RECIBO PROPRIETÁRIO. ALTERAÇÃO DA REFERÊNCIA DO RECIBO. Ordem: 60-NOVEMBRO/2026 ref.Mes/Ano: 11/2026 alterado para (Repasse de novembro)');
	});

	test('ordem em prévia: não grava nem registra log, e avisa', async () => {
		relatorios.registrarEmissao.mockResolvedValue({ ordem: { ...ORDEM, situacao: 'P' }, atualizados: [], referencia_alterada: true });
		const r = await request(app).post('/recibo_proprietario/ordem/60/emissao').send({ referencia: 'Outro texto' });
		expect(r.body).toMatchObject({ gravado: false, message: 'Ordem não faturada: a emissão do recibo não é gravada.' });
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
	});
});

describe('envio por e-mail (POST /recibo_proprietario/ordem/:ordem/enviar)', () => {
	const MENSAGEM = { para: 'ana@exemplo.com.br', assunto: 'Recibo Proprietário: 7/Ordem 60', texto: 'Olá', anexo: { nome: 'r.pdf', bytes: 10 } };

	test('somente_montar devolve a mensagem sem enviar nem registrar log', async () => {
		relatorios.emailRecibo.mockResolvedValue({ ordem: ORDEM, proprietario: { proprietario: 7, nome: 'Ana', email: 'ana@exemplo.com.br' }, mensagem: MENSAGEM, enviado: false });
		const r = await request(app).post('/recibo_proprietario/ordem/60/enviar').send({ proprietario: 7, pdf: 'JVBERi0=', somente_montar: true });
		expect(r.status).toBe(200);
		expect(relatorios.emailRecibo).toHaveBeenCalledWith('60', ' AND O.LIG_ID_FILIAL IN (1,2)', expect.objectContaining({ proprietario: 7 }), { usuario: 9, enviar: false });
		expect(r.body).toMatchObject({ enviado: false, mensagem: MENSAGEM, message: 'Mensagem montada (não enviada).' });
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('enviado: log do desktop e auditoria da ordem', async () => {
		relatorios.emailRecibo.mockResolvedValue({ ordem: ORDEM, proprietario: { proprietario: 7, nome: 'Ana', email: 'ana@exemplo.com.br' }, mensagem: MENSAGEM, enviado: true });
		const r = await request(app).post('/recibo_proprietario/ordem/60/enviar').send({ proprietario: 7, pdf: 'JVBERi0=' });
		expect(relatorios.emailRecibo.mock.calls[0][3]).toEqual({ usuario: 9, enviar: true });
		expect(r.body.message).toBe('Recibo enviado para ana@exemplo.com.br.');
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'ENVIO DE EMAIL - RECIBO DO PROPRIETÁRIO: 7-Ana Ordem: 60');
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ depois: { recibo_email: '7 - Ana <ana@exemplo.com.br>' } }));
	});

	test('e-mail inválido responde 422 com a mensagem do serviço', async () => {
		relatorios.emailRecibo.mockRejectedValue(new ordens.ErroOrdem('invalido', 'O proprietário 7-Ana não possui um e-mail válido, favor verificar!'));
		const r = await request(app).post('/recibo_proprietario/ordem/60/enviar').send({ proprietario: 7 });
		expect(r.status).toBe(422);
		expect(r.body.message).toContain('não possui um e-mail válido');
	});
});
