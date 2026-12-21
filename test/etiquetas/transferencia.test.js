/*
 * Etiquetas: exportar e importar a configuração dos modelos entre bases (services/etiquetas/transferencia.js e
 * controller), sem banco — envelope, validação, renomeação, limpeza dos campos da base, imagem embutida, 403/422/201
 * e auditoria. Rodar: npx jest test/etiquetas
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
	ler: jest.fn(), listar: jest.fn(), incluir: jest.fn(), alterar: jest.fn(), excluir: jest.fn(), nomeRepetido: jest.fn(async () => false),
	nomesPorOrigem: jest.fn(async () => ({})), emissoesDoModelo: jest.fn(async () => 0), padraoDaOrigem: jest.fn(), consultar: jest.fn(async () => [{ qtd: 0 }]),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));

const helper = require('../../utils/helper.util');
const modelos = require('../../services/etiquetas/modelos');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const ctrl = require('../../controllers/geral/etiquetas');
const layoutSvc = require('../../services/etiquetas/layout');
const tr = require('../../services/etiquetas/transferencia');
const sistema = require('../../services/etiquetas/modelos_sistema');

function resposta() {
	const res = { statusCode: 200, headers: {}, corpo: undefined };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	res.set = (k, v) => { res.headers[k] = v; return res; };
	return res;
}
const req = (extra = {}) => ({ userId: 5, headers: {}, params: {}, query: {}, body: {}, ...extra });

// PNG 1×1 transparente
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Modelo como a API devolve (modelos.paraApi), com os campos da base do cliente preenchidos. */
function modeloDaBase(extra = {}) {
	const { dados } = layoutSvc.validarModelo({
		nome: 'Correios do cliente', descricao: 'Rolo da expedição', origem: 'PEDIDO', unidade: 'VOLUME', gabarito: 'ROLO_CORREIOS_106X138',
		ajuste_x: 1.5, ajuste_y: -0.5,
		layout: { elementos: [
			{ id: 't1', tipo: 'texto', x: 3, y: 3, largura: 60, altura: 8, texto: 'Pedido {pedido.numero}', negrito: true },
			{ id: 'img', tipo: 'imagem', origem: 'arquivo', dados: PNG, x: 70, y: 3, largura: 30, altura: 15 },
			{ id: 'logo', tipo: 'imagem', origem: 'logo_empresa', x: 70, y: 20, largura: 30, altura: 15 },
		] },
	});
	return {
		id: 31, ...dados, gabarito_nome: 'Correios', filial: 2, filial_nome: 'Filial Centro', padrao: 'S', sistema: 'N', chave_sistema: null,
		modelo_origem_id: 7, ativo: 'S', usuario_cadastro: 3, data_cadastro: '2026-11-01 10:00:00', usuario_alteracao: 4, data_alteracao: '2026-11-10 09:00:00',
		emissoes: 12, ...extra,
	};
}
const CAMPOS_ARQUIVO = ['nome', 'descricao', 'origem', 'unidade', 'gabarito', 'midia', 'layout', 'ajuste_x_mm', 'ajuste_y_mm', 'volumes_produto'];

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	modelos.nomesPorOrigem.mockImplementation(async () => ({}));
	let proximo = 100;
	modelos.incluir.mockImplementation(async () => proximo++);
	modelos.ler.mockImplementation(async (id) => ({ id, ...modeloDaBase(), padrao: 'N', filial: null }));
});

describe('arquivo exportado', () => {
	test('envelope identificável e versionado, só com os campos da etiqueta (nada da base do cliente)', () => {
		const env = tr.envelope([modeloDaBase()], new Date(2026, 10, 11, 14, 30, 5));
		expect(env).toMatchObject({ formato: 'saxweb-etiqueta', versao: 1, aplicacao: 'SAX Web', quantidade: 1 });
		expect(env.exportado_em).toMatch(/^2026-11-11T14:30:05[+-]\d\d:\d\d$/);
		const [m] = env.modelos;
		expect(Object.keys(m).sort()).toEqual([...CAMPOS_ARQUIVO].sort());
		expect(m).toMatchObject({ nome: 'Correios do cliente', ajuste_x_mm: 1.5, ajuste_y_mm: -0.5, volumes_produto: 'N', gabarito: 'ROLO_CORREIOS_106X138' });
		const texto = JSON.stringify(env);
		for (const campo of ['"id":31', 'filial', 'padrao', 'usuario_', 'data_cadastro', 'data_alteracao', 'modelo_origem', 'sistema', 'emissoes', 'tipo_etiq', 'TIPO_ETIQ']) {
			expect(texto).not.toContain(campo);
		}
	});

	test('a imagem do arquivo vai embutida (data URI) e a logo da empresa vai só como referência', () => {
		const [m] = tr.envelope([modeloDaBase()]).modelos;
		expect(m.layout.elementos.find((e) => e.id === 'img').dados).toBe(PNG);
		expect(m.layout.elementos.find((e) => e.id === 'logo').dados).toBeUndefined();
	});

	test('modelo pronto do sistema sai como modelo comum', () => {
		const pronto = sistema.MODELOS[0];
		const { dados } = layoutSvc.validarModelo(pronto);
		const [m] = tr.envelope([{ id: 1, ...dados, sistema: 'S', chave_sistema: 'X', padrao: 'S' }]).modelos;
		expect(Object.keys(m).sort()).toEqual([...CAMPOS_ARQUIVO].sort());
	});

	test('nome do arquivo', () => {
		const d = new Date(2026, 10, 11);
		expect(tr.nomeArquivo([{ nome: 'Caixa da separação 100 × 70' }], d)).toBe('etiqueta-caixa-da-separacao-100-70.json');
		expect(tr.nomeArquivo([{ nome: 'a' }, { nome: 'b' }, { nome: 'c' }], d)).toBe('etiquetas-3-modelos-2026-11-11.json');
	});
});

describe('envelope e validação da importação', () => {
	const env = (extra = {}) => ({ ...tr.envelope([modeloDaBase()]), ...extra });

	test.each([
		[null, /não é uma configuração de etiquetas/],
		[{ modelos: [] }, /não é uma configuração de etiquetas/],
		[{ formato: 'outro', versao: 1, modelos: [{}] }, /não é uma configuração de etiquetas/],
		[{ formato: 'saxweb-etiqueta', versao: 'x', modelos: [{}] }, /Versão do arquivo inválida/],
		[{ formato: 'saxweb-etiqueta', versao: 2, modelos: [{}] }, /versão mais nova do SAX Web \(formato 2/],
		[{ formato: 'saxweb-etiqueta', versao: 1, modelos: [] }, /não tem modelos/],
		[{ formato: 'saxweb-etiqueta', versao: 1, modelos: Array(51).fill({}) }, /No máximo 50 modelos por arquivo \(este tem 51\)/],
	])('envelope inválido %#', (arq, msg) => {
		const p = tr.conferirEnvelope(arq);
		expect(p).toHaveLength(1);
		expect(p[0]).toMatch(msg);
	});

	test('arquivo acima de 2 MB é recusado', () => {
		expect(tr.conferirEnvelope(env(), 2 * 1024 * 1024 + 1)[0]).toMatch(/grande demais.*até 2 MB/);
		expect(tr.conferirEnvelope(env(), 2 * 1024 * 1024)).toEqual([]);
	});

	test('cada modelo passa pela validação do cadastro; todos os problemas por modelo', () => {
		const arq = env({ modelos: [
			tr.paraArquivo(modeloDaBase()),
			{ nome: '', origem: 'FORNECEDOR', unidade: 'X', layout: { elementos: [{ tipo: 'estrela' }] } },
			{ ...tr.paraArquivo(modeloDaBase()), nome: 'Por item errado', unidade: 'DOCUMENTO', layout: { elementos: [{ tipo: 'texto', x: 1, y: 1, largura: 20, altura: 5, texto: '{item.codigo}' }] } },
			'texto solto',
		] });
		const a = tr.analisar(arq);
		expect(a.map((m) => m.situacao)).toEqual(['criar', 'recusado', 'recusado', 'recusado']);
		expect(a[1].problemas).toEqual(expect.arrayContaining(['Informe o nome do modelo', expect.stringMatching(/^Origem inválida/), 'Elemento 1: tipo inválido (use texto, variavel, barras, qrcode, datamatrix, imagem, linha, retangulo, seta)']));
		expect(a[2].problemas).toEqual([expect.stringMatching(/variáveis do item .* só valem em modelos com uma etiqueta por item/)]);
		expect(a[3].problemas).toEqual(['Item do arquivo não é um modelo de etiqueta']);
	});

	test('variável desconhecida é aviso (sai em branco no PDF), não bloqueia', () => {
		const m = { ...tr.paraArquivo(modeloDaBase()), layout: { elementos: [{ tipo: 'texto', x: 1, y: 1, largura: 50, altura: 5, texto: 'Rota {pedido.rota_nova}' }, { tipo: 'barras', x: 1, y: 8, largura: 50, altura: 10, valor: '{pedido.codigo_novo}' }] } };
		const [a] = tr.analisar(env({ modelos: [m] }));
		expect(a.situacao).toBe('criar');
		expect(a.avisos.join(' ')).toMatch(/\{pedido\.rota_nova\}, \{pedido\.codigo_novo\}\. No PDF elas saem em branco/);
		// No cadastro (POST/PUT) a mesma variável continua bloqueando
		expect(layoutSvc.validarModelo({ ...m, ajuste_x: 0, ajuste_y: 0 }).problemas[0]).toMatch(/^Variáveis que não existem/);
	});

	test('avisos de logo da empresa, custo e gabarito de versão mais nova (fica com as medidas do arquivo)', () => {
		const base = tr.paraArquivo(modeloDaBase());
		const comCusto = { ...base, unidade: 'ITEM', layout: { elementos: [{ tipo: 'texto', x: 1, y: 1, largura: 50, altura: 5, texto: '{item.custo_medio}' }] } };
		const gabNovo = { ...base, gabarito: 'ROLO_DE_2030' };
		const gabNovoSemMidia = { ...gabNovo, midia: undefined };
		const [a, b, c, d] = tr.analisar(env({ modelos: [base, comCusto, gabNovo, gabNovoSemMidia] }));
		expect(a.avisos).toEqual([expect.stringMatching(/logo da empresa: sai a logo cadastrada nesta base/)]);
		expect(a.imagens).toBe(1);
		expect(b.avisos.join(' ')).toMatch(/variáveis de custo .*009\.11/);
		expect(c.situacao).toBe('criar');
		expect(c.avisos.join(' ')).toMatch(/gabarito "ROLO_DE_2030" não existe nesta versão/);
		expect(c.dados.gabarito).toBeNull();
		expect(c.dados.midia.etiqueta).toEqual(base.midia.etiqueta);
		expect(d.situacao).toBe('recusado');
		expect(d.problemas).toContain('Gabarito desconhecido');
	});

	test('dados para gravar: campos da base limpos (empresa vazia, não padrão, ativo) mesmo se o arquivo trouxer', () => {
		const sujo = { ...tr.paraArquivo(modeloDaBase()), id: 31, filial: 2, padrao: 'S', ativo: 'N', sistema: 'S', modelo_origem_id: 7, usuario_cadastro: 3 };
		const [a] = tr.analisar(env({ modelos: [sujo] }));
		expect(a.dados).toMatchObject({ filial: null, padrao: 'N', ativo: 'S', ajuste_x: 1.5, ajuste_y: -0.5 });
		expect(a.dados.id).toBeUndefined();
		expect(a.dados.modelo_origem_id).toBeUndefined();
		expect(a.dados.layout.elementos.find((e) => e.id === 'img').dados).toBe(PNG);
	});
});

describe('renomeação', () => {
	test('nome repetido ganha " (importado)", " (importado 2)"..., sem diferenciar maiúsculas nem acentos, por origem', () => {
		const usados = new Set(['Correios', 'correios (IMPORTADO)']);
		expect(tr.nomeLivre('Correios', usados)).toBe('Correios (importado 2)');
		expect(tr.nomeLivre('Côrreios', new Set(['correios']))).toBe('Côrreios (importado)');
		expect(tr.nomeLivre('Novo', usados)).toBe('Novo');
		const longo = 'x'.repeat(100);
		const livre = tr.nomeLivre(longo, new Set([longo]));
		expect(livre.length).toBeLessThanOrEqual(100);
		expect(livre.endsWith(' (importado)')).toBe(true);
	});

	test('dois modelos de mesmo nome no arquivo e um já existente na base; outra origem não conflita', () => {
		const m = tr.paraArquivo(modeloDaBase());
		const fat = { ...m, origem: 'FATURAMENTO' };
		const a = tr.analisar({ ...tr.envelope([]), modelos: [m, m, fat] }, { PEDIDO: new Set(['correios do cliente']) });
		expect(a.map((x) => x.nome)).toEqual(['Correios do cliente (importado)', 'Correios do cliente (importado 2)', 'Correios do cliente']);
		expect(a.map((x) => x.renomeado)).toEqual([true, true, false]);
		expect(a[0].avisos[0]).toMatch(/Já existe um modelo "Correios do cliente" nas etiquetas de pedido: entra como "Correios do cliente \(importado\)"/);
	});
});

describe('controller', () => {
	test('exportar sem 085.01: 403 com o caminho', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await ctrl.exportar(req({ query: { ids: '31' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Consultar \(085.01\)/);
	});

	test('exportar os selecionados: envelope com o nome do arquivo no cabeçalho; modelo de empresa não liberada = 404', async () => {
		modelos.ler.mockImplementation(async (id) => modeloDaBase({ id, nome: `Modelo ${id}` }));
		let res = resposta();
		await ctrl.exportar(req({ query: { ids: '31,32' } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.modelos.map((m) => m.nome)).toEqual(['Modelo 31', 'Modelo 32']);
		expect(res.headers['X-Arquivo']).toMatch(/^etiquetas-2-modelos-\d{4}-\d\d-\d\d\.json$/);
		filiais.liberada.mockResolvedValueOnce(false);
		res = resposta();
		await ctrl.exportar(req({ query: { ids: '31' } }), res);
		expect(res.statusCode).toBe(404);
	});

	test('exportar pelos filtros: mais de 50 = 422', async () => {
		modelos.listar.mockResolvedValueOnce({ total: 51, data: [] });
		const res = resposta();
		await ctrl.exportar(req({ query: { origem: 'PEDIDO', limit: 10 } }), res);
		expect(modelos.listar).toHaveBeenCalledWith(expect.objectContaining({ origem: 'PEDIDO', layout: '1', limit: 51 }), null);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/trazem 51 modelos.*no máximo 50/);
	});

	test('importar sem 085.02: 403', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await ctrl.importar(req({ body: { arquivo: tr.envelope([modeloDaBase()]) } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Marcar Novo \(085.02\)/);
	});

	test('importar envelope inválido: 422 sem gravar', async () => {
		const res = resposta();
		await ctrl.importar(req({ body: { arquivo: { formato: 'x' } } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas[0]).toMatch(/não é uma configuração de etiquetas/);
		expect(modelos.incluir).not.toHaveBeenCalled();
	});

	test('simular: só a análise (prévia), sem gravar', async () => {
		modelos.nomesPorOrigem.mockResolvedValueOnce({ PEDIDO: new Set(['Correios do cliente']) });
		const res = resposta();
		await ctrl.importar(req({ body: { arquivo: tr.envelope([modeloDaBase()]), nome_arquivo: 'etiqueta-correios.json', simular: true } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ total: 1, validos: 1, renomeados: 1, recusados: 0, arquivo: { nome: 'etiqueta-correios.json', versao: 1 } });
		expect(res.corpo.modelos[0]).toMatchObject({ nome: 'Correios do cliente (importado)', situacao: 'criar', origem_rotulo: 'Pedido', tamanho: '106,36 × 138,11 mm' });
		expect(res.corpo.modelos[0].dados).toBeUndefined();
		expect(modelos.incluir).not.toHaveBeenCalled();
	});

	test('importar: cria só os válidos como modelos novos, com auditoria em cada um; recusados na resposta', async () => {
		const arq = tr.envelope([modeloDaBase(), modeloDaBase({ nome: 'Outro' })]);
		arq.modelos.push({ nome: 'Quebrado', origem: 'PEDIDO', unidade: 'VOLUME', layout: {} });
		const res = resposta();
		await ctrl.importar(req({ body: { arquivo: arq, nome_arquivo: 'etiquetas-3-modelos.json' } }), res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toMatchObject({ criados: 2, recusados: 1, validos: 2 });
		expect(res.corpo.modelos.map((m) => [m.nome, m.situacao, m.id])).toEqual([['Correios do cliente', 'criar', 100], ['Outro', 'criar', 101], ['Quebrado', 'recusado', undefined]]);
		expect(modelos.incluir).toHaveBeenCalledTimes(2);
		const gravado = modelos.incluir.mock.calls[0][0];
		expect(gravado).toMatchObject({ filial: null, padrao: 'N', ativo: 'S' });
		expect(modelos.alterar).not.toHaveBeenCalled();
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'etiqueta_modelo', acao: 'I', registroId: 100, depois: expect.objectContaining({ importado_de: expect.stringMatching(/^etiquetas-3-modelos\.json \(exportado em \d{4}-\d\d-\d\d \d\d:\d\d\)$/) }) }));
	});

	test('importar sem nenhum modelo válido: 422 com os problemas por modelo', async () => {
		const res = resposta();
		await ctrl.importar(req({ body: { arquivo: { ...tr.envelope([]), modelos: [{ nome: 'A', origem: 'X' }] } } }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas[0]).toMatch(/^Modelo 1 \("A"\): Origem inválida/);
		expect(modelos.incluir).not.toHaveBeenCalled();
	});
});
