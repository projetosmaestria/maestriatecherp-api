/*
 * Testes da Exportação em Lote (services/vendas/exportacao_lote e as rotas /exportacao_lote): filtros e condições,
 * arquivos de cada modelo (com o evento de cancelamento), nomes, .zip, título e envio do e-mail com um servidor falso,
 * a marcação "exportado" e as permissões. A leitura e o .zip também foram testados nos bancos reais (sem gravar e sem
 * enviar e-mail); a marcação, numa transação desfeita.
 * Rodar: npx jest test/vendas/exportacao_lote
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));
// O DANFE de verdade (pdfkit e modelos do financeiro) fica fora: aqui só a regra de quem tem PDF
jest.mock('../../services/vendas/impressao_faturamento/impressao', () => ({ gerarPdf: jest.fn(async () => ({ pdf: Buffer.from('%PDF') })) }));

const { unzipSync, strFromU8 } = require('fflate');
const r = require('../../services/vendas/exportacao_lote/regras');

const HOJE = new Date(2026, 10, 30);

describe('regras: filtros e condições', () => {
	test('padrões do desktop: saídas, emissão hoje, autorizadas e só as não exportadas; empresa obrigatória', () => {
		const f = r.normalizarFiltros({ empresa: '2' }, HOJE);
		expect(f).toMatchObject({ documento: 'notas', empresa: 2, movimento: 'saidas', origem: 'todas', emissao_de: '2026-11-30', emissao_ate: '2026-11-30', autorizadas: true, canceladas: false, nao_exportadas: true });
		expect(() => r.normalizarFiltros({}, HOJE)).toThrow('Escolha a empresa.');
	});
	test('períodos: ao menos um, completo, em ordem e de até 400 dias; autorizadas e/ou canceladas', () => {
		expect(() => r.normalizarFiltros({ empresa: 1, emissao_de: '', emissao_ate: '' }, HOJE)).toThrow('Informe o período');
		expect(() => r.normalizarFiltros({ empresa: 1, emissao_de: '2026-11-30', emissao_ate: '2026-11-01' }, HOJE)).toThrow('começa depois');
		expect(() => r.normalizarFiltros({ empresa: 1, emissao_de: '2025-01-01', emissao_ate: '2026-11-30' }, HOJE)).toThrow('até 400 dias');
		expect(() => r.normalizarFiltros({ empresa: 1, autorizadas: 'N' }, HOJE)).toThrow('autorizadas e/ou canceladas');
		expect(r.normalizarFiltros({ empresa: 1, emissao_de: '', emissao_ate: '', saida_de: '2026-11-01', saida_ate: '2026-11-30' }, HOJE).saida_de).toBe('2026-11-01');
	});
	test('faturamentos: empresa, tipos, modelos, situações (denegada sempre), não exportadas e sem canceladas', () => {
		const c = r.condicoesNotas(r.normalizarFiltros({ empresa: 1 }, HOJE), { pri: 'principal' });
		expect(c.params).toMatchObject({ empresa: 1, tipos: ['V', 'T', 'P', 'D', 'O', 'L'], situacoes: ['D', 'A'] });
		expect(c.params.modelos).toEqual(['21', '22', '55', '59', '62', '65', '99']);
		expect(c.sql).toContain("IFNULL(N.EXPORTADO, 'N') <> 'S'");
		expect(c.sql).toContain("N.CANCELADA <> 'S'");
		const com = r.condicoesNotas(r.normalizarFiltros({ empresa: 1, canceladas: 'S', nao_exportadas: 'N', origem: 'propria', movimento: 'entradas', ordem: 9 }, HOJE), { pri: 'principal' });
		expect(com.params).toMatchObject({ tipos: ['C'], situacoes: ['D', 'A', 'C'], ordem: 9 });
		expect(com.sql).not.toContain('EXPORTADO');
		expect(com.sql).toContain("S.ORIGEM = 'P'");
		// a ordem de faturamento entra por subconsulta: a nota com várias ordens não se repete
		expect(com.sql).toContain('N.CODIGO IN (SELECT o.FATUR FROM principal.fatur_ordem o WHERE o.ORDEM = :ordem)');
	});
	test('MDF-e filtra a série do próprio MDF-e (o desktop usava uma coluna que não existe)', () => {
		const c = r.condicoesMdfe(r.normalizarFiltros({ empresa: 1, serie: 3, documento: 'mdfe' }, HOJE));
		expect(c.sql).toContain('N.serie = :serie');
		expect(c.params.situacoes).toEqual(['E', 'A']);
	});
	test('CT-e de terceiro filtra a emissão (o desktop usava a entrada/saída)', () => {
		const c = r.condicoesCteTerceiro(r.normalizarFiltros({ empresa: 1, documento: 'cte' }, HOJE));
		expect(c.sql).toContain('N.DATA_EMISSAO >= :em_de');
		expect(c.sql).toContain("T.TIPO = 'H'");
	});
	test('nome do arquivo e título do e-mail (OPCAO_TITULO_EMAIL)', () => {
		const chave = '41261033002620000380550010000041651004522971';
		const doc = { chave, serie_nome: '1', numero: 4165, modelo_nome: 'NF-e' };
		expect(r.baseArquivo(doc)).toBe(chave);
		expect(r.baseArquivo({ chave: '', prefixo: 'nota', serie_nome: 'A 1', numero: 12 })).toBe('nota-A_1-000000012');
		expect(r.tituloEmail({ opcao: 'CHAVE' }, doc)).toBe(`NF-e ${chave}`);
		expect(r.tituloEmail({ opcao: 'NF' }, doc)).toBe('Nota Fiscal 1-4165');
		expect(r.tituloEmail({ opcao: 'FANTASIA', fantasia: 'LOJA X' }, doc)).toBe('Nota Fiscal LOJA X');
		expect(r.tituloEmail({ opcao: 'PERSONALIZADO', personalizado: 'Sua nota chegou' }, doc)).toBe('Sua nota chegou');
	});
});

describe('arquivos, .zip e e-mail', () => {
	let x;
	let b;
	beforeEach(() => {
		jest.resetModules();
		b = require('../../services/financeiro/baixa/banco');
		x = require('../../services/vendas/exportacao_lote/exportacao');
	});
	afterEach(() => jest.restoreAllMocks());
	const CHAVE = '41261033002620000380550010000041651004522971';
	const nota = (extra = {}) => ({ documento: 'notas', id: 7, filial: 1, modelo: '55', modelo_nome: 'NF-e', serie: 1, serie_nome: '1', numero: 4165, chave: CHAVE, cancelada: false, email: 'fiscal@cliente.com.br', xml: { XML_NFE: '<nfeProc/>' }, ...extra });

	test('XML de cada modelo e o evento de cancelamento; sem XML guardado é falha', () => {
		expect(x.arquivosXml(nota()).arquivos.map((a) => a.nome)).toEqual([`${CHAVE}-nfe.xml`]);
		const canc = x.arquivosXml(nota({ cancelada: true, xml: { XML_NFE: '<nfeProc/>', XML_PED_CANC: '<procEventoNFe/>' } }));
		expect(canc.arquivos.map((a) => a.nome)).toEqual([`${CHAVE}-nfe.xml`, `${CHAVE}-procEventoNFe.xml`]);
		expect(canc.aviso).toBe('');
		expect(x.arquivosXml(nota({ cancelada: true })).aviso).toContain('sem o XML do evento');
		expect(x.arquivosXml(nota({ modelo: '59', xml: { XML_CFE: '<CFe/>' } })).arquivos[0].nome).toBe(`${CHAVE}.xml`);
		expect(x.arquivosXml(nota({ modelo: '99', chave: 'ABC123', xml: { XML_NFSE: '<nfse/>' } })).arquivos[0].nome).toBe('nota-1-000004165-nfse.xml');
		expect(x.arquivosXml(nota({ modelo: '62', xml: {}, xml_nfcom: '<nfcom/>' })).arquivos[0].nome).toBe(`${CHAVE}-NFCom.xml`);
		expect(x.arquivosXml(nota({ modelo: '21' })).motivo).toContain('modelo 21/22');
		expect(x.arquivosXml(nota({ xml: {} })).motivo).toContain('não está guardado');
		expect(x.arquivosXml(nota({ xml: { XML_PED_CANC: '<ev/>' }, cancelada: true })).motivo).toContain('não está guardado');
		expect(x.arquivosXml({ documento: 'cte', chave: CHAVE, xml_cte: '<cteProc/>' }).arquivos[0].nome).toBe(`${CHAVE}-cte.xml`);
	});
	test('PDF: só o DANFE da NF-e modelo 55', async () => {
		expect((await x.arquivoPdf(nota({ modelo: '65', modelo_nome: 'NFC-e' }))).motivo).toContain('só do DANFE da NF-e');
		expect((await x.arquivoPdf({ documento: 'cte', modelo: '57', modelo_nome: 'CT-e' })).motivo).toContain('exporte o CT-e em XML');
	});
	test('.zip com nomes únicos', () => {
		const zip = x.zipar([{ nome: 'a.xml', conteudo: '<a/>' }, { nome: 'a.xml', conteudo: '<b/>' }, { nome: 'n.pdf', conteudo: Buffer.from('%PDF') }]);
		const z = unzipSync(new Uint8Array(zip));
		expect(Object.keys(z)).toEqual(['a.xml', 'a-2.xml', 'n.pdf']);
		expect(strFromU8(z['a-2.xml'])).toBe('<b/>');
	});
	test('ids: obrigatórios, sem repetir e dentro do limite do formato', () => {
		expect(() => x.idsDaRequisicao('notas', [], 'xml')).toThrow('Marque ao menos um documento.');
		expect(x.idsDaRequisicao('notas', ['1', 2, '2', 'x'], 'xml')).toEqual(['1', '2']);
		expect(x.idsDaRequisicao('cte', ['P1', 'T2', '3'], 'xml')).toEqual(['P1', 'T2']);
		expect(() => x.idsDaRequisicao('notas', Array.from({ length: 201 }, (_, i) => i + 1), 'pdf')).toThrow('no máximo 200');
	});
	test('marca só as notas que ainda não estavam exportadas, na transação de quem chama', async () => {
		const exec = jest.spyOn(b, 'executar').mockResolvedValue(2);
		const marcadas = await x.marcarExportadas([nota({ id: 1 }), nota({ id: 2, exportado: true }), { documento: 'cte', id: 'T3' }], 'TR');
		expect(marcadas).toEqual([1]);
		expect(exec).toHaveBeenCalledWith(expect.stringContaining("SET EXPORTADO = 'S'"), { codigos: [1] }, 'TR');
		expect(await x.marcarExportadas([nota({ exportado: true })], 'TR')).toEqual([]);
	});
	test('e-mail pelo servidor falso: um por documento, com o título da empresa; sem e-mail, sem servidor e recusa viram falha', async () => {
		const docs = [nota({ id: 1 }), nota({ id: 2, email: '' }), nota({ id: 3, email: 'invalido' }), nota({ id: 4, filial: 2 }), nota({ id: 5, email: 'recusa@x.com' })];
		jest.spyOn(b, 'consultar').mockImplementation(async (sql) => {
			if (/param_nfe/.test(sql)) return [{ filial: 1, opcao: 'NF' }];
			if (/FROM principal\.cad_nf N/.test(sql)) return docs.map((d) => ({ id: d.id, filial: d.filial, modelo: '55', serie: 1, serie_nome: '1', origem: 'P', numero: d.numero, chave: d.chave, email: d.email, situacao: 'A', cancelada: 'N' }));
			if (/xml_fatur/.test(sql)) return docs.map((d) => ({ nota: d.id, XML_NFE: '<nfeProc/>' }));
			return [];
		});
		const enviados = [];
		const dep = {
			smtpDaEmpresa: async (filial) => (filial === 2 ? { erro: 'A empresa da nota não tem o servidor de e-mail configurado.' } : { transporte: { host: 'falso' }, de: { address: 'nfe@empresa.com.br' }, empresa: 'EMPRESA' }),
			enviar: async (transporte, m) => { if (m.to === 'recusa@x.com') throw new Error('550 recusado'); enviados.push(m); },
		};
		const res = await x.enviarEmails({ documento: 'notas', ids: ['1', '2', '3', '4', '5'], formato: 'xml' }, {}, dep);
		expect(res.enviados.map((e) => e.id)).toEqual([1]);
		expect(enviados[0]).toMatchObject({ to: 'fiscal@cliente.com.br', subject: 'Nota Fiscal 1-4165' });
		expect(enviados[0].attachments[0]).toMatchObject({ filename: `${CHAVE}-nfe.xml`, contentType: 'application/xml' });
		expect(res.falhas.map((f) => [f.id, f.motivo.slice(0, 24)])).toEqual([
			[2, 'destinatário sem e-mail '], [3, 'e-mail inválido no cadas'], [4, 'A empresa da nota não te'], [5, 'o servidor de e-mail não'],
		]);
	});
});

describe('rotas (368.01, marcação e log)', () => {
	let controller;
	let gv;
	let auditoria;
	let banco;
	let permitidas;
	const pedir = async (fn, body = {}) => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		await fn({ userId: 9, params: {}, body, query: {}, headers: {} }, res);
		return res;
	};
	beforeEach(() => {
		jest.resetModules();
		permitidas = new Set(['368.01']);
		jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (p) => permitidas.has(p)) }));
		jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
		jest.doMock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, campo) => ` AND ${campo} IN (1)`), liberada: jest.fn(async (req, f) => Number(f) === 1) }));
		jest.doMock('../../controllers/financeiro/faturamento_acoes', () => ({ condicao: jest.fn(async () => ' AND N.FILIAL IN (1)'), smtpDaEmpresa: jest.fn() }));
		const doc = { documento: 'notas', id: 7, serie_nome: '1', numero: 4165, exportado: false };
		jest.doMock('../../services/vendas/exportacao_lote', () => ({
			tabelas: jest.requireActual('../../services/vendas/exportacao_lote/tabelas'),
			regras: jest.requireActual('../../services/vendas/exportacao_lote/regras'),
			consulta: { opcoes: jest.fn(), listar: jest.fn(async () => ({ data: [] })), planilha: jest.fn() },
			exportacao: {
				exportar: jest.fn(async () => ({ zip: Buffer.from('PK'), arquivos: 1, exportados: [doc], falhas: [], avisos: [] })),
				marcarExportadas: jest.fn(async () => [7]), enviarEmails: jest.fn(async () => ({ enviados: [{ id: 7, documento: 'NF-e 1-4165', para: 'a@b.com' }], falhas: [] })),
				idsDaRequisicao: jest.requireActual('../../services/vendas/exportacao_lote/exportacao').idsDaRequisicao,
			},
		}));
		banco = require('../../services/financeiro/baixa/banco');
		jest.spyOn(banco, 'emTransacao').mockImplementation(async (tr, fn) => fn('TR'));
		controller = require('../../controllers/vendas/exportacao_lote');
		gv = require('../../services/vendas/exportacao_lote');
		auditoria = require('../../utils/auditoria');
	});
	afterEach(() => jest.restoreAllMocks());

	test('sem a 368.01: 403 com o caminho, sem exportar nem marcar', async () => {
		permitidas = new Set();
		const res = await pedir(controller.exportar, { documento: 'notas', ids: [7] });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('368 - Exportação em Lote');
		expect(gv.exportacao.exportar).not.toHaveBeenCalled();
		expect(gv.exportacao.marcarExportadas).not.toHaveBeenCalled();
	});
	test('exportar: .zip em base64, marcação na transação e o log do desktop por documento', async () => {
		const res = await pedir(controller.exportar, { documento: 'notas', ids: [7], formato: 'pdf' });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ zip: Buffer.from('PK').toString('base64'), marcadas: [7], exportados: [7] });
		expect(res.corpo.nome).toMatch(/^exportacao-notas-pdf-\d{4}-\d{2}-\d{2}\.zip$/);
		expect(gv.exportacao.exportar).toHaveBeenCalledWith({ documento: 'notas', ids: [7], formato: 'pdf' }, expect.objectContaining({ visivelNotas: ' AND N.FILIAL IN (1)' }));
		expect(gv.exportacao.marcarExportadas).toHaveBeenCalledWith(expect.any(Array), 'TR');
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '5', 'EXPORTAÇÃO EM PDF DO FATURAMENTO (EM LOTE) - Fatur.: 1-4165');
	});
	test('e-mail: envio injetável e log 6 por documento enviado', async () => {
		const res = await pedir(controller.email, { documento: 'cte', ids: ['T1'] });
		expect(res.corpo.enviados).toHaveLength(1);
		const dep = gv.exportacao.enviarEmails.mock.calls[0][2];
		expect(typeof dep.enviar).toBe('function');
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '6', expect.stringContaining('ENVIO POR E-MAIL DO XML/PDF DO CTE (EM LOTE)'));
	});
});
