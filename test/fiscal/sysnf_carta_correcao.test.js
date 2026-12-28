/*
 * Carta de correção da NF-e pela chave (services/fiscal/sysnf/carta_correcao.js) e as cartas da nota do SAX: cliente HTTP de verdade
 * contra o SysNF simulado do demo; o banco é simulado e nada sai da máquina. Rodar: npx jest test/fiscal/sysnf_carta_correcao
 */
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', config: () => '' }));
const mockDb = {};
jest.mock('../../services/fiscal/sysnf/banco', () => ({
	consultar: jest.fn(async (sql, r = {}) => {
		if (mockDb.semColunas && /SYSNF_/.test(sql)) throw new Error("Unknown column 'SYSNF_TIPOS' in 'field list'");
		if (/COUNT\(\*\)/.test(sql)) return [{ n: mockDb.empresas.filter((e) => e.emite).length }];
		if (/RAZAO_SOCIAL\) razao/.test(sql)) return [{ razao: 'Empresa Demo Ltda', cnpj: '11222333000181', cidade: 'Maringá', uf: 'PR' }];
		if (/\.empresas/.test(sql)) return mockDb.empresas.filter((e) => e.cnpj === r.cnpj);
		if (/CHAVE_NFE = :chave/.test(sql)) return mockDb.notas.filter((n) => n.CHAVE_NFE === r.chave && r.filiais.includes(n.FILIAL));
		if (/carta_correcao/.test(sql)) return mockDb.cartas.filter((c) => c.CHAVE_NOTA_FISCAL === r.chave);
		if (/\.cad_nf/.test(sql)) return mockDb.notas.filter((n) => n.CODIGO === r.f);
		throw new Error(`consulta não prevista: ${sql}`);
	}),
	inserir: jest.fn(async (sql, r) => {
		if (mockDb.falhaAoGravar) throw new Error('banco fora do ar');
		mockDb.cartas.push({ CHAVE_NOTA_FISCAL: r.chave, SEQUENCIA: r.sequencia, CONTEUDO: r.conteudo, XML: r.xml, PROTOCOLO: r.protocolo, AMBIENTE: r.ambiente, DATA: r.data, HORA: r.hora, gravada: r });
		return 1;
	}),
}));
const mockConfig = {};
jest.mock('../../services/fiscal/sysnf/parametros', () => ({ ler: jest.fn(async (filial) => ({ filial, ...mockConfig })) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND FILIAL IN (1)') }));
const mockPermissao = jest.fn(async () => true);
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: (...a) => mockPermissao(...a), verificarCodificarPk: (c) => `h${c}`, verificarDecodificarPk: (c) => c }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
const mockVisivel = jest.fn(async () => true);
jest.mock('../../controllers/financeiro/faturamento_acoes', () => ({ visivel: (...a) => mockVisivel(...a) }));
jest.mock('../../services/etiquetas/dados', () => ({ logoEmpresa: jest.fn(async () => null) }));
jest.mock('../../services/fiscal/sysnf', () => ({
	ErroDocumento: jest.requireActual('../../services/fiscal/sysnf/erros').ErroDocumento, ErroSysnf: jest.requireActual('../../services/fiscal/sysnf/cliente').ErroSysnf,
	parametros: { ErroParametros: class ErroParametros extends Error {} },
}));

const b = require('../../services/fiscal/sysnf/banco');
const auditoria = require('../../utils/auditoria');
const carta = require('../../services/fiscal/sysnf/carta_correcao');
const { dataHoraBr } = require('../../services/fiscal/sysnf/carta_correcao_pdf');
const controller = require('../../controllers/fiscal/sysnf_carta_correcao');
const sim = require('../../demo/sysnf_simulado').criar();

const comDigito = (k) => { const r = [...k].reverse().reduce((t, n, i) => t + n * (2 + (i % 8)), 0) % 11; return k + (r < 2 ? 0 : 11 - r); };
const chaveDe = (cnpj = '11222333000181', modelo = '55') => comDigito(`412612${cnpj}${modelo}001000000450112345678`);
const CHAVE = chaveDe();
const TEXTO = 'Endereço de entrega: Rua das Flores, nº 100';
const LIMPO = 'Endereco de entrega: Rua das Flores, no 100';
const AGORA = new Date('2026-12-25T13:00:00Z');
let url;

const simular = (caminho, corpo) => fetch(`${url}/_simular/${caminho}`, { method: 'POST', body: JSON.stringify(corpo) });
const naSefaz = (dados) => simular('carta', { chave: CHAVE, autorizada_em: '2026-12-20T10:00:00-03:00', ...dados });
const envios = () => sim.chamadas.filter((c) => /\/cce$/.test(c.caminho));
const erro = (promessa) => promessa.then(() => null, (e) => e);

beforeAll(async () => { url = `http://127.0.0.1:${await sim.ouvir(0)}`; });
afterAll(() => sim.fechar());
beforeEach(async () => {
	await simular('limpar', {});
	await simular('configurar', { sysnf_antigo: false });
	sim.chamadas.length = 0;
	Object.assign(mockConfig, { url, cnpj: '11222333000181', token: 'app', tokenEmitente: 'emit' });
	Object.assign(mockDb, { semColunas: false, falhaAoGravar: false, notas: [], cartas: [], empresas: [{ FILIAL: 1, nome: 'Matriz', emite: 1, cnpj: '11222333000181' }] });
	mockPermissao.mockResolvedValue(true);
	mockVisivel.mockResolvedValue(true);
	b.consultar.mockClear(); b.inserir.mockClear(); auditoria.registrar.mockClear();
});

describe('chave', () => {
	test('lê empresa, série, número e emissão, mesmo com espaços', () => {
		expect(carta.lerChave(CHAVE.replace(/(\d{4})/g, '$1 '))).toEqual({ chave: CHAVE, cnpj: '11222333000181', serie: 1, numero: 450, emissao: '2026-12' });
	});
	test.each([['123', /44 números/], [CHAVE.slice(0, 43) + ((Number(CHAVE[43]) + 1) % 10), /dígito verificador/], [chaveDe(undefined, '65'), /não é de uma NF-e/]])('recusa %s', async (chave, mensagem) => {
		const e = await erro(carta.conferir(chave));
		expect(e.status).toBe(422);
		expect(e.message).toMatch(mensagem);
		expect(sim.chamadas).toHaveLength(0);
	});
});

describe('conferir', () => {
	test('nota autorizada fora do MaestriaTech: empresa, situação, cartas da SEFAZ e próxima sequência', async () => {
		await naSefaz({ cartas: [{ sequencia: 1, correcao: 'Primeira correcao da nota', protocolo: '141', data: '2026-12-21T08:00:00-03:00' }] });
		const r = await carta.conferir(CHAVE, { agora: AGORA });
		expect(r).toMatchObject({ filial: 1, empresa: 'Matriz', numero: 450, serie: 1, nota: null, situacao: 'autorizada', situacao_texto: 'Autorizada', proxima_sequencia: 2, impedimento: '', aviso: '' });
		expect(r.cartas).toEqual([expect.objectContaining({ sequencia: 1, correcao: 'Primeira correcao da nota', protocolo: '141' })]);
	});
	test('a condição das empresas liberadas entra na busca; emitente desconhecido é 404', async () => {
		await carta.conferir(CHAVE, { condicao: ' AND FILIAL IN (1)' });
		expect(b.consultar.mock.calls[0][0]).toContain('AND FILIAL IN (1)');
		expect((await erro(carta.conferir(chaveDe('40058301000190')))).status).toBe(404);
	});
	test('empresa sem o SysNF e base sem as colunas: 409 com a orientação', async () => {
		mockDb.empresas[0].emite = 0;
		expect(await erro(carta.conferir(CHAVE))).toMatchObject({ status: 409, codigo: 'sem_sysnf' });
		mockDb.semColunas = true;
		expect(await erro(carta.conferir(CHAVE))).toMatchObject({ status: 409, codigo: 'sem_sysnf' });
		expect(await carta.disponivel()).toBe(false);
	});
	test('nota no MaestriaTech volta para abrir, sem consultar a SEFAZ; a entrada em outra filial não conta', async () => {
		mockDb.notas = [{ CODIGO: 9, NUMERO_NF: 450, FILIAL: 7, CHAVE_NFE: CHAVE }];
		expect((await carta.conferir(CHAVE)).nota).toBeNull();
		mockDb.notas[0].FILIAL = 1;
		sim.chamadas.length = 0;
		expect((await carta.conferir(CHAVE)).nota).toEqual({ codigo: 9, numero: 450 });
		expect(sim.chamadas).toHaveLength(0);
	});
	test('avisa a nota antiga, sem impedir; cancelada e com 20 cartas impedem', async () => {
		await naSefaz({ autorizada_em: '2026-10-01T10:00:00-03:00' });
		expect(await carta.conferir(CHAVE, { agora: AGORA })).toMatchObject({ impedimento: '', aviso: expect.stringMatching(/mais de 30 dias/) });
		await naSefaz({ situacao: 'cancelada' });
		expect((await carta.conferir(CHAVE)).impedimento).toMatch(/cancelada na SEFAZ/);
		await naSefaz({ situacao: 'autorizada', cartas: [{ sequencia: 20, correcao: 'Vigesima carta da nota', protocolo: '1' }] });
		expect((await carta.conferir(CHAVE)).impedimento).toMatch(/20 cartas/);
	});
	test('chave desconhecida, SEFAZ fora do ar e SysNF antigo', async () => {
		await naSefaz({ situacao: 'nao_consta' });
		expect(await erro(carta.conferir(CHAVE))).toMatchObject({ status: 404, codigo: 'nao_consta' });
		await naSefaz({ situacao: 'sem_resposta' });
		expect(await erro(carta.conferir(CHAVE))).toMatchObject({ status: 503 });
		await simular('configurar', { sysnf_antigo: true });
		expect(await erro(carta.conferir(CHAVE))).toMatchObject({ status: 409, codigo: 'sysnf_desatualizado' });
	});
});

describe('enviar', () => {
	test('envia com a sequência da SEFAZ e guarda como o desktop, na hora de Brasília', async () => {
		await naSefaz({ cartas: [{ sequencia: 1, correcao: 'Primeira correcao da nota', protocolo: '141' }] });
		const r = await carta.enviar(CHAVE, `  ${TEXTO.replace(': ', ':\n')} `, { agora: AGORA });
		expect(r).toMatchObject({ guardada: true, sequencia: 2, ambiente: 'homologacao', correcao: LIMPO, numero: 450, serie: 1 });
		const g = mockDb.cartas[0].gravada;
		expect(g).toMatchObject({ filial: 1, numero: 450, chave: CHAVE, ambiente: 2, sequencia: 2, conteudo: LIMPO, data: '2026-12-25', hora: '10:00:00', motivo: '(135) Evento registrado e vinculado a NF-e' });
		expect(g.xml).toContain('<procEventoNFe');
		expect(carta.lerXml(g.xml)).toMatchObject({ correcao: LIMPO, sequencia: 2 });
	});
	test('texto curto ou longo demais não chega à SEFAZ e não é cortado', async () => {
		for (const t of ['curto', '', null, 'x'.repeat(1001)]) expect((await erro(carta.enviar(CHAVE, t))).status).toBe(422);
		expect(sim.chamadas).toHaveLength(0);
	});
	test('nota no MaestriaTech, cancelada ou com o limite de cartas: 409 sem enviar', async () => {
		mockDb.notas = [{ CODIGO: 9, NUMERO_NF: 450, FILIAL: 1, CHAVE_NFE: CHAVE }];
		expect(await erro(carta.enviar(CHAVE, TEXTO))).toMatchObject({ status: 409, codigo: 'nota_no_sax' });
		mockDb.notas = [];
		await naSefaz({ situacao: 'cancelada' });
		expect(await erro(carta.enviar(CHAVE, TEXTO))).toMatchObject({ status: 409, codigo: 'nao_aceita_carta' });
		expect(envios()).toHaveLength(0);
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test.each([['recusar', 422, 'cce_recusada'], ['repetida', 409, 'sequencia_repetida'], ['sem_resposta', 409, 'sem_confirmacao']])('SEFAZ: %s', async (tipo, status, codigo) => {
		await naSefaz({ erro: tipo });
		expect(await erro(carta.enviar(CHAVE, TEXTO))).toMatchObject({ status, codigo });
		expect(b.inserir).not.toHaveBeenCalled();
	});
	test('falha ao guardar depois do registro: responde como registrada e avisa para não repetir', async () => {
		mockDb.falhaAoGravar = true;
		const log = jest.spyOn(console, 'error').mockImplementation(() => {});
		expect(await carta.enviar(CHAVE, TEXTO)).toMatchObject({ guardada: false, sequencia: 1, mensagem: expect.stringMatching(/Não envie de novo/) });
		log.mockRestore();
	});
});

describe('histórico', () => {
	test('junta por sequência, da mais nova para a mais antiga; texto cortado cede ao da SEFAZ', () => {
		const r = carta.juntar([{ sequencia: 1, correcao: 'sefaz 1', protocolo: '11' }, { sequencia: 2, correcao: '', protocolo: '12' }, { sequencia: 3, correcao: 'inteiro 3' }],
			[{ sequencia: 2, correcao: 'sax 2', protocolo: '12' }, { sequencia: 3, correcao: 'cortado', cortada: true }, { sequencia: 4, correcao: 'so no sax', cortada: true }]);
		expect(r.map((c) => [c.sequencia, c.correcao, c.cortada])).toEqual([[4, 'so no sax', true], [3, 'inteiro 3', false], [2, 'sax 2', false], [1, 'sefaz 1', false]]);
	});
	const nota = (extra = {}) => ({ CODIGO: 9, FILIAL: 1, NUMERO_NF: 450, CHAVE_NFE: CHAVE, SITUACAO_NFE: 'A', SEQ_CCE_NFE: 1, PROTOCOLO_CCE_NFE: '141', DATA: '2026-12-21', HORA_CCE_NFE: '08:00:00', MOTIVO_CCE_NFE: LIMPO, AMBIENTE_NFE: 2, XML_CARTA: null, ...extra });
	test('nota do MaestriaTech: cartas da SEFAZ; sem resposta, a guardada e o aviso', async () => {
		mockDb.notas = [nota()];
		await naSefaz({ cartas: [{ sequencia: 1, correcao: LIMPO, protocolo: '141' }, { sequencia: 2, correcao: 'Carta enviada pelo desktop', protocolo: '142' }] });
		expect((await carta.daNota(9, { agora: AGORA })).cartas.map((c) => c.sequencia)).toEqual([2, 1]);
		await naSefaz({ situacao: 'sem_resposta' });
		expect(await carta.daNota(9)).toMatchObject({ impedimento: '', proxima_sequencia: null, aviso: expect.stringMatching(/Não foi possível ler/), cartas: [{ sequencia: 1, correcao: LIMPO, data: '2026-12-21T08:00:00-03:00' }] });
	});
	test('nota sem carta e nota sem chave', async () => {
		mockDb.notas = [nota({ SEQ_CCE_NFE: 0, PROTOCOLO_CCE_NFE: '0', DATA: '0000-00-00' })];
		expect((await carta.daNota(9)).cartas).toEqual([]);
		mockDb.notas = [nota({ CHAVE_NFE: '' })];
		expect(await erro(carta.daNota(9))).toMatchObject({ status: 409 });
	});
	test('impressão da nota: texto do XML; motivo cortado em 255 busca o completo na SEFAZ', async () => {
		const longo = 'Correcao '.repeat(40).trim();
		mockDb.notas = [nota({ MOTIVO_CCE_NFE: longo.slice(0, 255) })];
		await naSefaz({ cartas: [{ sequencia: 1, correcao: longo, protocolo: '141' }] });
		expect((await carta.imprimirDaNota(9, 1)).carta.correcao).toBe(longo);
		await naSefaz({ cartas: [{ sequencia: 1, correcao: '', protocolo: '141' }] });
		expect(await erro(carta.imprimirDaNota(9, 1))).toMatchObject({ status: 409, codigo: 'sem_texto' });
		sim.chamadas.length = 0;
		mockDb.notas[0].XML_CARTA = `<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe"><nSeqEvento>1</nSeqEvento><xCorrecao>Texto &amp; mais</xCorrecao></procEventoNFe>`;
		expect((await carta.imprimirDaNota(9, 1)).carta.correcao).toBe('Texto & mais');
		expect(sim.chamadas).toHaveLength(0);
	});
	test('impressão pela chave: a guardada sem ir à SEFAZ; sequência inexistente é 404', async () => {
		await carta.enviar(CHAVE, TEXTO, { agora: AGORA });
		sim.chamadas.length = 0;
		expect((await carta.imprimirPelaChave(CHAVE, 1)).carta).toMatchObject({ correcao: LIMPO, ambiente: 'homologacao' });
		expect(sim.chamadas).toHaveLength(0);
		expect(await erro(carta.imprimirPelaChave(CHAVE, 7))).toMatchObject({ status: 404 });
	});
	test('data do PDF na hora de Brasília', () => { expect(dataHoraBr('2026-12-25T13:00:00Z')).toBe('25/12/2026 10:00:00'); });
});

describe('controller', () => {
	const responder = () => { const r = { cabecalhos: {}, statusCode: 200 }; r.status = (s) => { r.statusCode = s; return r; }; r.json = (c) => { r.corpo = c; return r; }; r.send = r.json; r.setHeader = (k, v) => { r.cabecalhos[k] = v; }; return r; };
	const chamar = async (acao, req = {}) => { const res = responder(); await controller[acao]({ userId: 5, query: {}, body: {}, params: {}, ...req }, res); return res; };

	test('sem a 033.20: 403 com o caminho e nada consultado', async () => {
		mockPermissao.mockResolvedValue(false);
		for (const [acao, req] of [['conferir', { query: { chave: CHAVE } }], ['enviar', { body: { chave: CHAVE, correcao: TEXTO } }], ['pdf', { query: { chave: CHAVE } }], ['daNota', { params: { id: 9 } }], ['pdfDaNota', { params: { id: 9 } }]]) {
			const r = await chamar(acao, req);
			expect([acao, r.statusCode, r.corpo.permissao]).toEqual([acao, 403, '033.20']);
		}
		expect(b.consultar).not.toHaveBeenCalled();
		expect(sim.chamadas).toHaveLength(0);
	});
	test('enviar: 201 e auditoria com o texto da carta', async () => {
		const r = await chamar('enviar', { body: { chave: CHAVE, correcao: TEXTO } });
		expect(r.statusCode).toBe(201);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'carta_correcao', registroId: CHAVE, acao: 'I', depois: expect.objectContaining({ sequencia: 1, correcao: LIMPO }) }));
	});
	test('envio recusado não gera auditoria', async () => {
		await naSefaz({ erro: 'recusar' });
		expect((await chamar('enviar', { body: { chave: CHAVE, correcao: TEXTO } })).statusCode).toBe(422);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('nota no MaestriaTech: código só para quem a enxerga', async () => {
		mockDb.notas = [{ CODIGO: 9, NUMERO_NF: 450, FILIAL: 1, CHAVE_NFE: CHAVE }];
		expect((await chamar('conferir', { query: { chave: CHAVE } })).corpo.nota).toEqual({ codigo: 'h9', numero: 450, visivel: true });
		mockVisivel.mockResolvedValue(false);
		expect((await chamar('conferir', { query: { chave: CHAVE } })).corpo.nota).toEqual({ codigo: null, numero: 450, visivel: false });
		expect((await chamar('daNota', { params: { id: 9 } })).statusCode).toBe(404);
		expect((await chamar('pdf', { query: { chave: CHAVE } })).statusCode).toBe(409);
	});
	test('PDF e disponibilidade', async () => {
		await carta.enviar(CHAVE, TEXTO);
		const r = await chamar('pdf', { query: { chave: CHAVE, sequencia: '1' } });
		expect(r.cabecalhos['Content-Type']).toBe('application/pdf');
		expect(r.cabecalhos['Content-Disposition']).toContain(`CartaCorrecao_${CHAVE}_1.pdf`);
		expect(String(r.corpo.slice(0, 4))).toBe('%PDF');
		expect((await chamar('disponivel')).corpo).toEqual({ disponivel: true });
	});
});
