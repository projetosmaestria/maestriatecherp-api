/*
 * Etiqueta dos Correios: serviço contra o simulador (demo/correios_simulado.js), com a camada de banco simulada. Garante que
 * nenhuma falha ou demora dos Correios cria uma segunda etiqueta, um só título por nota e o lote num PDF só.
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
process.env.CORREIOS_ESPERA_PDF_MS = '5';
delete process.env.CORREIOS_LIBERADO;

const mock = { linhas: [], nota: null, config: null, titulos: [], pendencias: [], embalagem: null, trava: 1, falharGravacao: false };
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql) => (/GET_LOCK/.test(sql) ? [{ ok: mock.trava }] : [])),
	transaction: jest.fn(async () => ({ commit: async () => {} })),
}));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn({})) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../services/financeiro/baixa/titulo', () => ({ inserirReceber: jest.fn(async (t, d) => { mock.titulos.push(d); return 900 + mock.titulos.length; }) }));
jest.mock('../../services/logistica/correios/dados', () => ({
	carregar: jest.fn(async () => (mock.nota ? { nota: JSON.parse(JSON.stringify(mock.nota)), config: mock.config } : null)),
	gravarToken: jest.fn(async () => {}),
	embalagens: jest.fn(async () => []),
	etiquetas: jest.fn(async (nota) => mock.linhas.filter((l) => l.nota === nota).map((l) => ({ ...l, tem_pdf: !!l.pdf, tem_declaracao: !!l.declaracao, titulo: l.titulo || 0 })).reverse()),
	conteudo: jest.fn(async (id, coluna) => { const l = mock.linhas.find((x) => x.id === id); return coluna === 'ETIQUETA_CORREIOS' ? l.pdf : l.declaracao; }),
	atualizar: jest.fn(async (id, campos) => { Object.assign(mock.linhas.find((l) => l.id === id), campos); }),
	gravarEmbalagem: jest.fn(async (c, e) => { mock.embalagem = e; }),
	gravarPrePostagem: jest.fn(async ({ nf, id, codigo }) => {
		if (mock.falharGravacao) throw new Error('banco fora');
		mock.linhas.push({ id: mock.linhas.length + 1, nota: nf.codigo, pre_postagem: id, codigo, recibo: '' });
		return mock.linhas.length;
	}),
	pendencia: jest.fn(async (nf, usuario, motivo) => { mock.pendencias.push(motivo); }),
}));

const { PDFDocument } = require('pdf-lib');
const simulador = require('../../demo/correios_simulado');
const correios = require('../../services/logistica/correios');
const notificacao = require('../../utils/notificacao');
const auditoria = require('../../utils/auditoria');

const sim = simulador.criar();
beforeAll(async () => { process.env.CORREIOS_URL = `http://127.0.0.1:${await sim.ouvir(0)}`; });
afterAll(() => sim.fechar());
beforeEach(() => {
	sim.reiniciar(); jest.clearAllMocks(); jest.spyOn(console, 'error').mockImplementation(() => {});
	const p = { nome: 'LOJA', documento: '11222333000181', email: '', logradouro: 'RUA A', numero: '1', complemento: '', bairro: 'CENTRO', cidade: 'MARINGA', uf: 'PR', cep: '87013000' };
	Object.assign(mock, {
		linhas: [], titulos: [], pendencias: [], embalagem: null, trava: 1, falharGravacao: false,
		nota: { codigo: 10, filial: 1, numero: 55, serie: '1', vendedor: 3, cancelada: false, entrada: false, situacao: 'A', chave: '', peso: 1, total_produtos: 50, transportadora_nome: 'CORREIOS', destinatario: { ...p, nome: 'MARIA', documento: '52998224725' }, embalagem: { tipo: '002', altura: 10, largura: 20, comprimento: 30, diametro: 0 }, itens: [{ descricao: 'LIVRO', quantidade: 1, valor: 50 }] },
		config: { ativa: true, contrato: null, usuario: simulador.USUARIO, senha: simulador.SENHA, cartao: '1', token: '', validade: '', tem_acesso: true, servico: '03298', servico_adicional: '', remetente: p, filial: 1 },
	});
});
const CONTRATO = { id: 1, cliente: 7, cobrar: true, acrescimo: 10, dias_vencimento: 7, filial: 2, tipo_recebimento: 2, plano: 5, centro: 6, projeto: 0, atividade: 0 };
const criadas = () => sim.postagens().length;

test('gera uma etiqueta e imprime a mesma, mesmo com o PDF demorando', async () => {
	const r = await correios.gerar(10, { req: { userId: 1 } });
	expect(r).toMatchObject({ criada: true, pdf_pronto: false });
	const { arquivo } = await correios.imprimir(10);
	expect(arquivo.subarray(0, 5).toString()).toBe('%PDF-');
	expect(mock.linhas[0].impressa).toBe('S');
	expect(criadas()).toBe(1);
	expect(auditoria.registrar).toHaveBeenCalledTimes(1);
});

test('PDF que não fica pronto avisa e não cria outra pré-postagem', async () => {
	sim.configurar({ demoras: 50 });
	await correios.gerar(10, {});
	await expect(correios.imprimir(10)).rejects.toMatchObject({ status: 409, extra: { processando: true } });
	await expect(correios.imprimir(10)).rejects.toMatchObject({ status: 409 });
	expect(criadas()).toBe(1);
	expect(sim.chamadas().filter((c) => /rotulo\/assincrono\/pdf/.test(c))).toHaveLength(1);
});

test('pedir de novo devolve a existente; só com nova cria outra e mantém a anterior', async () => {
	await correios.gerar(10, {});
	expect((await correios.gerar(10, {})).criada).toBe(false);
	expect(criadas()).toBe(1);
	expect((await correios.gerar(10, { nova: true })).criada).toBe(true);
	expect(criadas()).toBe(2);
	expect(mock.linhas).toHaveLength(2);
});

test('recibo esquecido pelos Correios: outro recibo, mesma etiqueta; acesso vencido é renovado', async () => {
	await correios.gerar(10, {});
	sim.esquecerRecibos(); sim.expirarTokens(); sim.configurar({ demoras: 0 });
	await correios.imprimir(10);
	expect(criadas()).toBe(1);
});

test('dados incompletos: 422 com a lista, nada enviado; a embalagem da janela completa', async () => {
	mock.nota.embalagem = { tipo: '', altura: 0, largura: 0, comprimento: 0, diametro: 0 }; mock.nota.peso = 0;
	await expect(correios.gerar(10, {})).rejects.toMatchObject({ status: 422, extra: { erros: expect.arrayContaining(['Informe o peso do pacote.']) } });
	expect(sim.chamadas()).toHaveLength(0);
	await correios.gerar(10, { peso: '1,5', embalagem: { tipo: '002', altura: 5, largura: 6, comprimento: 7 } });
	expect(mock.embalagem.altura).toBe(5);
	expect(sim.postagens()[0].corpo.pesoInformado).toBe('1500');
});

test('recusa mostra o motivo; sem resposta avisa que pode ter sido criada; acesso errado', async () => {
	sim.configurar({ falharPostagem: true });
	await expect(correios.gerar(10, {})).rejects.toMatchObject({ status: 502, message: expect.stringContaining('PPN-100') });
	sim.configurar({ falharPostagem: false, semResposta: true });
	await expect(correios.gerar(10, {})).rejects.toMatchObject({ status: 502, extra: { incerto: true } });
	mock.config.senha = 'segredo-errado'; mock.config.token = '';
	const e = await correios.gerar(10, {}).catch((x) => x);
	expect(e.message).toContain('usuário, a senha'); expect(e.message).not.toContain('segredo-errado');
});

test('criada nos Correios e não gravada: informa o código; trava ocupada: 409', async () => {
	mock.falharGravacao = true;
	await expect(correios.gerar(10, {})).rejects.toMatchObject({ status: 500, message: expect.stringMatching(/DM\d{9}BR/) });
	mock.trava = 0;
	await expect(correios.gerar(10, {})).rejects.toMatchObject({ status: 409 });
});

test('contrato do cliente: um título por nota, com acréscimo, vencimento e empresa', async () => {
	mock.config.contrato = CONTRATO;
	const r = await correios.gerar(10, {});
	expect(r).toMatchObject({ titulo: 901, frete: 22 });
	expect(mock.titulos[0]).toMatchObject({ filial: 2, cliente: 7, valor: 24.2, documento: 'FRETE-1/55', plano: 5, centro: 6, tipoRecebimento: 2, vendedor: 3 });
	expect(mock.titulos[0].data > mock.titulos[0].lancamento).toBe(true);
	await correios.gerar(10, { nova: true });
	expect(mock.titulos).toHaveLength(1);
	await expect(correios.cobrar(10)).rejects.toMatchObject({ status: 409 });
});

test('falha na cotação não desfaz a etiqueta e pode ser refeita', async () => {
	mock.config.contrato = CONTRATO; sim.configurar({ falharPreco: true });
	const r = await correios.gerar(10, {});
	expect(r.criada).toBe(true); expect(r.avisos.join()).toContain('PRC-101');
	expect((await correios.abrir(10)).cobranca_pendente).toBe(true);
	sim.configurar({ falharPreco: false });
	expect((await correios.cobrar(10)).titulo).toBe(901);
	expect((await correios.abrir(10)).cobranca_pendente).toBe(false);
});

test('situação da janela não expõe usuário, senha nem token', async () => {
	await correios.gerar(10, {});
	const t = JSON.stringify(await correios.abrir(10));
	for (const s of [simulador.USUARIO, simulador.SENHA, 'token-ficticio']) expect(t).not.toContain(s);
});

test('declaração é guardada e o lote junta os PDFs e lista as falhas', async () => {
	sim.configurar({ demoras: 0 });
	await correios.gerar(10, {});
	expect(await correios.declaracao(10)).toContain('LIVRO');
	const antes = sim.chamadas().length;
	await correios.declaracao(10);
	expect(sim.chamadas()).toHaveLength(antes);
	mock.nota.codigo = 11; await correios.gerar(11, {});
	const { arquivo, falhas } = await correios.imprimirLote([10, 11, 12]);
	expect((await PDFDocument.load(arquivo)).getPageCount()).toBe(2);
	expect(falhas).toEqual([{ codigo: 12, motivo: 'Esta nota ainda não tem etiqueta dos Correios.' }]);
});

describe('geração automática ao autorizar', () => {
	test('gera uma vez só e fica quieta sem transportadora dos Correios ou sem liberação', async () => {
		expect(await correios.aposAutorizar(10, 4)).toBe(true);
		expect(await correios.aposAutorizar(10, 4)).toBe(false);
		mock.linhas = []; mock.config.servico = '';
		expect(await correios.aposAutorizar(10, 4)).toBe(false);
		mock.config.servico = '03298';
		const url = process.env.CORREIOS_URL; process.env.CORREIOS_URL = 'https://correios.exemplo.invalid';
		expect(await correios.aposAutorizar(10, 4)).toBe(false);
		process.env.CORREIOS_URL = url;
		expect(criadas()).toBe(1); expect(notificacao.criar).not.toHaveBeenCalled(); expect(mock.pendencias).toHaveLength(0);
	});
	test('falha avisa pelo sino e entra na fila; sem resposta só avisa', async () => {
		mock.nota.peso = 0;
		expect(await correios.aposAutorizar(10, 4)).toBe(false);
		expect(notificacao.criar).toHaveBeenCalledWith(4, expect.objectContaining({ situacao: 'E', mensagem: expect.stringContaining('peso') }));
		expect(mock.pendencias).toHaveLength(1);
		mock.nota.peso = 1; sim.configurar({ semResposta: true });
		await correios.aposAutorizar(10, 4);
		expect(notificacao.criar).toHaveBeenCalledTimes(2); expect(mock.pendencias).toHaveLength(1);
	});
});
