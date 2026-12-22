/*
 * Parte HTTP das ações do SysNF na Consulta CTE (controllers/vendas/consulta_cte.js): permissões 033.20 (transmitir e
 * consultar na SEFAZ) e 033.02 (DACTE), CT-e de empresa não liberada, resposta dos erros do SysNF e auditoria.
 * O serviço (services/fiscal/sysnf/cte.js) tem testes próprios em test/fiscal/sysnf_cte.test.js.
 * Rodar: npx jest test/vendas/consulta_cte_sysnf
 */
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../services/vendas/consulta_cte', () => {
	const { ErroBaixa } = jest.requireActual('../../services/financeiro/baixa/banco');
	return {
		tabelas: jest.requireActual('../../services/vendas/consulta_cte/tabelas'),
		consulta: {
			lerCte: jest.fn(async (id) => {
				if (Number(id) !== 321) throw new ErroBaixa(404, 'CT-e não encontrado (ou de uma empresa não liberada para você).');
				return { id: 321, numero: 15, serie: '1', empresa: 1, situacao_nome: 'Não transmitido' };
			}),
		},
		lote: { lerIds: jest.fn((v) => String(v).split(',').map(Number)), conferir: jest.fn(async () => ({ prontos: 1 })), divergencias: jest.fn(async () => ({ itens: [] })) },
	};
});
jest.mock('../../services/fiscal/sysnf', () => {
	const { ErroDocumento } = jest.requireActual('../../services/fiscal/sysnf/erros');
	return {
		ErroDocumento,
		cte: {
			SITUACOES: { A: 'autorizado', R: 'rejeitado', P: 'pendente' },
			emitir: jest.fn(), consultar: jest.fn(), dacte: jest.fn(), previa: jest.fn(), previaContingencia: jest.fn(async () => ({ liberada: true })), usaSysnf: jest.fn(async () => true),
		},
		cteEventos: { previaCancelamento: jest.fn(), cancelar: jest.fn(), xmlCancelamento: jest.fn(), previaCarta: jest.fn(), enviarCarta: jest.fn(), pdfCarta: jest.fn() },
		cteEmail: { previa: jest.fn(), enviar: jest.fn(), enviarAutomatico: jest.fn(async () => null) },
		cteXml: { recuperar: jest.fn() },
	};
});

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const sysnf = require('../../services/fiscal/sysnf');
const ctrl = require('../../controllers/vendas/consulta_cte');

function resposta() {
	const r = { statusCode: 200, corpo: null, cabecalhos: {} };
	r.status = (s) => { r.statusCode = s; return r; };
	r.json = (c) => { r.corpo = c; return r; };
	r.set = (k, v) => { r.cabecalhos[k] = v; return r; };
	r.send = (c) => { r.corpo = c; return r; };
	return r;
}
const req = (id = 321) => ({ params: { id: String(id) }, userId: 7, query: {}, body: {} });

beforeEach(() => { jest.clearAllMocks(); helper.verificarPermissao.mockResolvedValue(true); });

test('transmitir sem 033.20: 403 com o caminho da permissão e nada é enviado', async () => {
	helper.verificarPermissao.mockImplementation(async (p) => p !== '033.20');
	const res = resposta();
	await ctrl.transmitir(req(), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo).toMatchObject({ permissao: '033.20', message: expect.stringMatching(/033 - Faturamento - Consultas/) });
	expect(sysnf.cte.emitir).not.toHaveBeenCalled();
});

test('DACTE exige 033.02', async () => {
	helper.verificarPermissao.mockImplementation(async (p) => p !== '033.02');
	const res = resposta();
	await ctrl.dacte(req(), res);
	expect(res.statusCode).toBe(403);
	expect(res.corpo.permissao).toBe('033.02');
});

test('CT-e de empresa não liberada: 404 sem chamar o SysNF', async () => {
	const res = resposta();
	await ctrl.transmitir(req(999), res);
	expect(res.statusCode).toBe(404);
	expect(sysnf.cte.emitir).not.toHaveBeenCalled();
});

test('transmitido: devolve o resultado e grava os logs', async () => {
	sysnf.cte.emitir.mockResolvedValue({ situacao: 'A', chave_acesso: '4'.repeat(44), protocolo: '141', ambiente: 'homologacao' });
	const res = resposta();
	await ctrl.transmitir(req(), res);
	expect(res.statusCode).toBe(200);
	expect(res.corpo.situacao).toBe('A');
	expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/TRANSMISSÃO DE CT-e PELO SYSNF: 1-000000015; AUTORIZADO/));
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_cte', registroId: 321, acao: 'A' }));
});

test('rejeitado: status e dados do erro para a tela, com log do desktop', async () => {
	sysnf.cte.emitir.mockRejectedValue(new sysnf.ErroDocumento(422, '(539) Duplicidade', { situacao: 'R', erros: ['539 Duplicidade'] }));
	const res = resposta();
	await ctrl.transmitir(req(), res);
	expect(res.statusCode).toBe(422);
	expect(res.corpo).toEqual({ message: '(539) Duplicidade', erros: ['539 Duplicidade'], situacao: 'R', codigo: null, chave_acesso: null });
	expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', expect.stringMatching(/Situação: rejeitado/));
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('consultar na SEFAZ e DACTE em PDF', async () => {
	sysnf.cte.consultar.mockResolvedValue({ situacao: 'A', situacao_sefaz: 'autorizada', atualizado: true });
	const r1 = resposta();
	await ctrl.consultarSefaz(req(), r1);
	expect(r1.corpo).toMatchObject({ situacao: 'A', atualizado: true });
	expect(auditoria.registrar).toHaveBeenCalled();

	sysnf.cte.dacte.mockResolvedValue({ buffer: Buffer.from('%PDF'), nome: 'DACTE_1.pdf', tipo: 'application/pdf' });
	const r2 = resposta();
	await ctrl.dacte(req(), r2);
	expect(r2.cabecalhos['Content-Type']).toBe('application/pdf');
	expect(r2.cabecalhos['Content-Disposition']).toBe('inline; filename="DACTE_1.pdf"');
});

test('erro inesperado: 500 com mensagem genérica', async () => {
	sysnf.cte.previa.mockRejectedValue(new Error('falha de banco'));
	const res = resposta();
	jest.spyOn(console, 'error').mockImplementation(() => {});
	await ctrl.previaEmissao(req(), res);
	expect(res.statusCode).toBe(500);
});

describe('cancelamento e carta de correção', () => {
	const sem = (codigo) => helper.verificarPermissao.mockImplementation(async (p) => p !== codigo);

	test.each([
		['033.03', 'previaCancelamento', 'previaCancelamento'], ['033.03', 'cancelar', 'cancelar'],
		['033.20', 'previaCarta', 'previaCarta'], ['033.20', 'enviarCarta', 'enviarCarta'], ['033.02', 'pdfCarta', 'pdfCarta'],
	])('sem %s, %s responde 403 e nada é chamado', async (permissao, acao, servico) => {
		sem(permissao);
		const res = resposta();
		await ctrl[acao](req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao });
		expect(sysnf.cteEventos[servico]).not.toHaveBeenCalled();
	});

	test('CT-e de empresa não liberada: 404', async () => {
		for (const acao of ['cancelar', 'enviarCarta', 'pdfCarta']) {
			const res = resposta();
			await ctrl[acao](req(999), res);
			expect(res.statusCode).toBe(404);
		}
		expect(sysnf.cteEventos.cancelar).not.toHaveBeenCalled();
	});

	test('cancelado: devolve o resultado e registra a justificativa e os títulos', async () => {
		sysnf.cteEventos.cancelar.mockResolvedValue({ situacao: 'C', protocolo: '141', justificativa: 'Frete em duplicidade', titulos_excluidos: [77], titulos_mantidos: [] });
		const res = resposta();
		await ctrl.cancelar({ ...req(), body: { justificativa: 'Frete em duplicidade' } }, res);
		expect(res.corpo).toMatchObject({ situacao: 'C' });
		expect(auditoria.logDesktop.mock.calls[0][2]).toMatch(/Cancelamento CTE código: 321;.*Frete em duplicidade.*77/);
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ registroId: 321, depois: { situacao: 'Cancelado', titulos: '77' } });
	});

	test('recusa da SEFAZ: 422 com o motivo e log do desktop; impedimento não gera log', async () => {
		sysnf.cteEventos.cancelar.mockRejectedValueOnce(new sysnf.ErroDocumento(422, 'A SEFAZ recusou o cancelamento: 220', { codigo: 'evento_recusado' }));
		const res = resposta();
		await ctrl.cancelar(req(), res);
		expect(res.statusCode).toBe(422);
		expect(auditoria.logDesktop).toHaveBeenCalledTimes(1);
		sysnf.cteEventos.cancelar.mockRejectedValueOnce(new sysnf.ErroDocumento(409, 'O CT-e já está cancelado.', { erros: ['O CT-e já está cancelado.'] }));
		await ctrl.cancelar(req(), resposta());
		expect(auditoria.logDesktop).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('carta enviada: auditoria com cada correção', async () => {
		sysnf.cteEventos.enviarCarta.mockResolvedValue({ sequencia: 2, protocolo: '9', correcoes: [{ nome: 'Remetente: Endereço', valor: 'Rua Nova' }] });
		const res = resposta();
		await ctrl.enviarCarta({ ...req(), body: { correcoes: [] } }, res);
		expect(res.corpo.sequencia).toBe(2);
		expect(auditoria.registrar.mock.calls[0][1].depois).toEqual({ carta: 2, protocolo: '9', correcoes: 'Remetente: Endereço = Rua Nova' });
	});

	test('XML do cancelamento vem do SysNF', async () => {
		sysnf.cteEventos.xmlCancelamento.mockResolvedValue({ nome: 'x-cancelamento.xml', conteudo: '<procEventoCTe/>' });
		const res = resposta();
		await ctrl.xml({ ...req(), query: { tipo: 'cancelamento' } }, res);
		expect(res.corpo).toBe('<procEventoCTe/>');
		expect(res.cabecalhos['Content-Disposition']).toContain('x-cancelamento.xml');
	});
});

test('transmitir: o resultado do e-mail automático vai na resposta e no log; a falha não desfaz a autorização', async () => {
	sysnf.cte.emitir.mockResolvedValue({ situacao: 'A', chave_acesso: '4'.repeat(44), protocolo: '141' });
	sysnf.cteEmail.enviarAutomatico.mockResolvedValueOnce({ enviado_para: ['a@exemplo.com'], data_envio: '2026-12-22' });
	const r1 = resposta();
	await ctrl.transmitir(req(), r1);
	expect(r1.corpo).toMatchObject({ situacao: 'A', email: { enviado_para: ['a@exemplo.com'] } });
	expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	sysnf.cteEmail.enviarAutomatico.mockResolvedValueOnce({ erro: 'O e-mail não foi enviado: sem e-mail fiscal.' });
	const r2 = resposta();
	await ctrl.transmitir(req(), r2);
	expect(r2.statusCode).toBe(200);
	expect(r2.corpo.email.erro).toMatch(/sem e-mail fiscal/);
	expect(auditoria.logDesktop).toHaveBeenLastCalledWith(expect.anything(), '5', expect.stringMatching(/NÃO ENVIADO/));
});

test('e-mail e recuperar XML exigem 033.20 e respeitam a empresa liberada', async () => {
	helper.verificarPermissao.mockImplementation(async (p) => p !== '033.20');
	for (const acao of ['previaEmail', 'enviarEmail', 'recuperarXml']) {
		const res = resposta();
		await ctrl[acao](req(), res);
		expect(res).toMatchObject({ statusCode: 403, corpo: { permissao: '033.20' } });
	}
	helper.verificarPermissao.mockResolvedValue(true);
	const res = resposta();
	await ctrl.enviarEmail(req(999), res);
	expect(res.statusCode).toBe(404);
	expect(sysnf.cteEmail.enviar).not.toHaveBeenCalled();
});

test('enviar e-mail: devolve o resultado e grava os logs com os destinatários', async () => {
	sysnf.cteEmail.enviar.mockResolvedValue({ enviado_para: ['a@exemplo.com'], data_envio: '2026-12-22', dacte: true, aviso: '' });
	const res = resposta();
	await ctrl.enviarEmail({ ...req(), body: { para: 'a@exemplo.com' } }, res);
	expect(sysnf.cteEmail.enviar).toHaveBeenCalledWith(321, { para: 'a@exemplo.com' });
	expect(res.corpo.enviado_para).toEqual(['a@exemplo.com']);
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ registroId: 321, depois: { envio: '2026-12-22', destinatarios: 'a@exemplo.com' } }));
});

test('recuperar XML: log só quando gravou; o código do erro chega à tela', async () => {
	sysnf.cteXml.recuperar.mockResolvedValueOnce({ gravado: false, origem: 'guardado' });
	await ctrl.recuperarXml(req(), resposta());
	expect(auditoria.registrar).not.toHaveBeenCalled();
	sysnf.cteXml.recuperar.mockResolvedValueOnce({ gravado: true, origem: 'arquivo' });
	await ctrl.recuperarXml(req(), resposta());
	expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ depois: { xml: 'Recuperado (arquivo anexado)' } }));
	sysnf.cteXml.recuperar.mockRejectedValueOnce(new sysnf.ErroDocumento(404, 'Anexe o arquivo.', { codigo: 'xml_nao_encontrado' }));
	const res = resposta();
	await ctrl.recuperarXml(req(), res);
	expect(res).toMatchObject({ statusCode: 404, corpo: { codigo: 'xml_nao_encontrado' } });
});

describe('operações em lote (471)', () => {
	const servico = require('../../services/vendas/consulta_cte');
	const sem = (codigo) => helper.verificarPermissao.mockImplementation(async (p) => p !== codigo);
	const consulta = (operacao) => ({ ...req(), query: { ids: '321,322', operacao } });

	test.each([
		['471.01', 'conferirLote', 'consultar'], ['471.02', 'conferirLote', 'transmitir'], ['033.20', 'conferirLote', 'consultar'],
		['471.01', 'divergenciasLote', ''], ['471.03', 'divergenciasLote', ''],
	])('sem %s, %s (%s) responde 403 com o caminho', async (permissao, acao, operacao) => {
		sem(permissao);
		const res = resposta();
		await ctrl[acao](consulta(operacao), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe(permissao);
		if (permissao.startsWith('471')) expect(res.corpo.message).toMatch(/471 - Transmissão de NF em Lote/);
		expect(servico.lote.conferir).not.toHaveBeenCalled();
		expect(servico.lote.divergencias).not.toHaveBeenCalled();
	});

	test('consultar na SEFAZ em lote não exige 471.02', async () => {
		sem('471.02');
		const res = resposta();
		await ctrl.conferirLote(consulta('consultar'), res);
		expect(res.statusCode).toBe(200);
		expect(servico.lote.conferir).toHaveBeenCalledWith([321, 322], 'consultar', expect.anything());
	});

	test('transmitir em lote sem 471.02: 403 e nada é enviado; a transmissão individual continua valendo', async () => {
		sem('471.02');
		const res = resposta();
		await ctrl.transmitir({ ...req(), body: { lote: true } }, res);
		expect(res.statusCode).toBe(403);
		expect(sysnf.cte.emitir).not.toHaveBeenCalled();
		sysnf.cte.emitir.mockResolvedValue({ situacao: 'A', chave_acesso: '4'.repeat(44), ambiente: 'homologacao' });
		const individual = resposta();
		await ctrl.transmitir(req(), individual);
		expect(individual.statusCode).toBe(200);
	});

	test('transmitido em lote: sai assim no log e respeita "não enviar e-mail"', async () => {
		sysnf.cte.emitir.mockResolvedValue({ situacao: 'A', chave_acesso: '4'.repeat(44), protocolo: '141', ambiente: 'homologacao' });
		const res = resposta();
		await ctrl.transmitir({ ...req(), body: { lote: true, email: false } }, res);
		expect(res.corpo).toMatchObject({ situacao: 'A', email: null });
		expect(auditoria.logDesktop.mock.calls[0][2]).toMatch(/^TRANSMISSÃO CTE EM LOTE PELO SYSNF: 1-000000015; AUTORIZADO/);
		expect(sysnf.cteEmail.enviarAutomatico).not.toHaveBeenCalled();
		await ctrl.transmitir({ ...req(), body: { lote: true } }, resposta());
		expect(sysnf.cteEmail.enviarAutomatico).toHaveBeenCalledWith(321);
	});
});

describe('contingência', () => {
	test('prévia e transmissão exigem 033.20', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p !== '033.20');
		for (const acao of ['previaContingencia', 'transmitir']) {
			const res = resposta();
			await ctrl[acao]({ ...req(), body: { contingencia: { justificativa: 'x'.repeat(20) } } }, res);
			expect(res.statusCode).toBe(403);
		}
		expect(sysnf.cte.previaContingencia).not.toHaveBeenCalled();
		expect(sysnf.cte.emitir).not.toHaveBeenCalled();
	});

	test('transmitido: a justificativa vai para o serviço e para os logs', async () => {
		sysnf.cte.emitir.mockResolvedValue({ situacao: 'A', chave_acesso: '4'.repeat(44), protocolo: '141', ambiente: 'homologacao', contingencia: 'SVC-SP' });
		await ctrl.transmitir({ ...req(), body: { contingencia: { justificativa: 'SEFAZ do estado sem resposta' } } }, resposta());
		expect(sysnf.cte.emitir).toHaveBeenCalledWith(321, { contingencia: { justificativa: 'SEFAZ do estado sem resposta' } });
		expect(auditoria.logDesktop.mock.calls[0][2]).toMatch(/EM CONTINGÊNCIA: 1-000000015; AUTORIZADO.*SVC-SP; Justificativa: SEFAZ do estado sem resposta/);
		expect(auditoria.registrar.mock.calls[0][1].depois.contingencia).toBe('SVC-SP: SEFAZ do estado sem resposta');
	});

	test.each([[true], [{}], ['sim']])('pedido de contingência sem justificativa (%p) não vira emissão normal', async (contingencia) => {
		sysnf.cte.emitir.mockResolvedValue({ situacao: 'A' });
		await ctrl.transmitir({ ...req(), body: { contingencia } }, resposta());
		expect(sysnf.cte.emitir).toHaveBeenCalledWith(321, { contingencia: { justificativa: '' } });
	});
});

test('títulos do CT-e substituído exigem 033.03, para ver e para cancelar', async () => {
	helper.verificarPermissao.mockImplementation(async (p) => p !== '033.03');
	for (const acao of [ctrl.previaTitulosSubstituido, ctrl.cancelarTitulosSubstituido]) {
		const res = resposta();
		await acao(req(), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('033.03');
	}
});
