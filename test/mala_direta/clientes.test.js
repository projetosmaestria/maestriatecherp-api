/*
 * Mala direta de clientes (TForm_EtiqClientes do desktop, permissão 086): filtros, SQL com parâmetros, endereço
 * escolhido, listagem (controller) e as etiquetas da origem CLIENTE (catálogo, valores, geração do PDF).
 * Sem banco (dados fictícios). Rodar: npx jest test/mala_direta/clientes.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn((f) => f({})) }));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => String(v).replace(/^h/, ''), verificarCodificarPk: (v) => `h${v}` }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn(async () => ({ apelido: 'Teste' })) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async () => []) }));
jest.mock('../../services/etiquetas/modelos', () => ({ ler: jest.fn(), padraoDaOrigem: jest.fn(), agora: () => '2026-12-21 10:00:00' }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const regras = require('../../services/mala_direta/clientes/regras');
const consulta = require('../../services/mala_direta/clientes/consulta');
const controller = require('../../controllers/mala_direta/clientes');
const variaveis = require('../../services/etiquetas/variaveis');
const layoutSvc = require('../../services/etiquetas/layout');
const dados = require('../../services/etiquetas/dados');
const modelos = require('../../services/etiquetas/modelos');
const geracao = require('../../services/etiquetas/geracao');
const etiquetasCtrl = require('../../controllers/geral/etiquetas');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');

const B = { pub: 'x_publico', pri: 'x_principal' };

// Linha como o banco devolve (dados fictícios)
const linha = (x = {}) => ({
	P_CODIGO: 1024, P_NOME: 'Construtora Horizonte Ltda ', P_APELIDO: 'Horizonte Obras', P_DOC: '22.333.444/0001-55', P_IE: '000000000',
	P_ENDERECO: 'Rua das Acácias', P_NUMERO: '450', P_COMPL: 'Sala 3', P_BAIRRO: 'Jardim Alvorada', P_CEP: '87033-120', P_CIDADE: 'Maringá', P_UF: 'PR',
	P_PAIS_COD: '1058', P_PAIS_NOME: 'BRASIL', P_FONE: '(44) 3033-2211', P_FONE_RES: '(  )     -    ', P_CELULAR: '', P_EMAIL: 'compras@horizonte.com.br',
	FIS_JUR: 'J', ATIVO: 'S', P_NASC: '15/03/1985', VEND_CODIGO: 12, VEND_NOME: 'Carlos Pereira', VEND_APELIDO: 'Carlos', CONTATO: 'Mariana Souza',
	SOCIO_ID: null, SOCIO: null, SOCIO_CPF: null, SOCIO_NASC: null, ...x,
});
const EMPRESA = { FILIAL: 1, E_RAZAO: 'Comercial Exemplo Ltda', E_FANTASIA: 'Exemplo Materiais', E_CIDADE: 'Maringá', E_UF: 'PR' };

function resposta() {
	const r = { statusCode: 200, headers: {} };
	r.status = jest.fn((c) => { r.statusCode = c; return r; });
	r.json = jest.fn((b) => { r.body = b; return r; });
	r.set = jest.fn((k, v) => { r.headers[k] = v; return r; });
	r.send = jest.fn((b) => { r.body = b; return r; });
	return r;
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	principal.query.mockImplementation(async () => []);
});

describe('filtros da tela', () => {
	test('padrões como o desktop: todos, pessoa física e jurídica, endereço principal, um por cliente, por nome', () => {
		expect(regras.filtros({})).toMatchObject({ ativo: 'TODOS', pessoa: 'TODAS', endereco: 'PRINCIPAL', tipo: 'CLIENTES', ordem: 'NOME', compra: 'TODOS', atividades: [], subregioes: [] });
	});
	test('valores legíveis, sem diferenciar maiúsculas; códigos da tela decodificados', () => {
		const f = regras.filtros({ endereco: 'cobranca', pessoa: 'fisica', vendedor: 'h12', forma_pagamento: 'h3', atividades: '3,7,3,x', ativo: 's' }, helper.verificarDecodificarPk);
		expect(f).toMatchObject({ endereco: 'COBRANCA', pessoa: 'FISICA', vendedor: 12, forma_pagamento: 3, atividades: [3, 7], ativo: 'S' });
	});
	test('sócios só de pessoa jurídica (como o desktop)', () => {
		expect(regras.filtros({ tipo: 'SOCIOS', pessoa: 'FISICA' }).pessoa).toBe('JURIDICA');
	});
	test('problemas saem juntos (422 com a lista)', () => {
		let erro;
		try { regras.filtros({ endereco: 'CASA', aniversario_de: '31/02', compra: 'COMPROU_APOS', codigo_de: 9, codigo_ate: 2 }); } catch (e) { erro = e; }
		expect(erro).toBeInstanceOf(regras.ErroMalaDireta);
		expect(erro.status).toBe(422);
		expect(erro.detalhes.erros).toEqual([
			'Endereço inválido: use PRINCIPAL, COBRANCA, ENTREGA',
			'Aniversário "de" inválido: use dd/mm',
			'Informe a data das compras',
			'Código inicial maior que o final',
		]);
	});
	test('dia/mês e data', () => {
		expect(regras.diaMes('5/1')).toBe('0105');
		expect(regras.diaMes('29/02')).toBe('0229');
		expect(regras.diaMes('2026-12-15')).toBe('1215');
		expect(regras.diaMes('32/01')).toBeNull();
		expect(regras.data('01/06/2026')).toBe('2026-06-01');
		expect(regras.data('31/06/2026')).toBeNull();
		expect(regras.data('')).toBe('');
	});
});

describe('condições SQL', () => {
	const cond = (q) => regras.condicoes(regras.filtros(q), B);
	test('cidade e estado só como parâmetro (o desktop concatenava entre aspas)', () => {
		const c = cond({ cidade: "Pau D'Alho", estado: 'pe' });
		expect(c.sql).toContain('C.CIDADE = :cidade');
		expect(c.sql).not.toContain("D'Alho");
		expect(c.replacements).toMatchObject({ cidade: "Pau D'Alho", estado: 'PE' });
	});
	test('forma de pagamento por EXISTS (o desktop usava cfp sem o JOIN)', () => {
		expect(cond({ forma_pagamento: 3 }).sql).toContain('EXISTS (SELECT 1 FROM x_publico.cliente_formas_pagamento cfp WHERE cfp.CLIENTE_ID = C.CODIGO AND cfp.FORMA_PAGAMENTO_ID = :forma_pagamento)');
	});
	test('atividades e "sem atividade" juntas (OU)', () => {
		const c = cond({ atividades: '3,7', sem_atividade: 'S' });
		expect(c.sql).toMatch(/\(EXISTS \(SELECT 1 FROM x_publico\.cli_ativ ca WHERE ca\.CLIENTE = C\.CODIGO AND ca\.ATIVIDADE IN \(:atividades\)\) OR NOT EXISTS/);
		expect(c.replacements.atividades).toEqual([3, 7]);
	});
	test('regiões, sub-regiões e "sem sub-região"', () => {
		const c = cond({ regioes: '2', subregioes: '5,6', sem_subregiao: 'S' });
		expect(c.sql).toContain('sr.REGIAO IN (:regioes)');
		expect(c.sql).toContain('cs.SUBREGIAO IN (:subregioes)');
		expect(c.sql).toContain('NOT EXISTS (SELECT 1 FROM x_publico.clientes_subregiao cs WHERE cs.CLIENTE = C.CODIGO)');
	});
	test('aniversário dentro do ano e virando o ano; do sócio com tipo SOCIOS', () => {
		expect(cond({ aniversario_de: '01/03', aniversario_ate: '31/03' }).sql).toContain("DATE_FORMAT(C.DATA_NASC, '%m%d') BETWEEN :niver_de AND :niver_ate");
		const virada = cond({ aniversario_de: '15/12', aniversario_ate: '15/01', tipo: 'SOCIOS' });
		expect(virada.sql).toContain("(DATE_FORMAT(CS.DATA_NASC, '%m%d') >= :niver_de OR DATE_FORMAT(CS.DATA_NASC, '%m%d') <= :niver_ate)");
		expect(virada.sql).toContain("CS.DATA_NASC > '1900-01-01'");
		expect(virada.replacements).toMatchObject({ niver_de: '1215', niver_ate: '0115' });
	});
	test('comprou após e não comprou após: só notas de cliente, por EXISTS', () => {
		const comprou = cond({ compra: 'COMPROU_APOS', compra_data: '01/06/2026' });
		expect(comprou.sql).toContain("EXISTS (SELECT 1 FROM x_principal.cad_nf nf WHERE nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = C.CODIGO AND nf.DATA_EMISSAO >= :compra_data)");
		const naoComprou = cond({ compra: 'NAO_COMPROU_APOS', compra_data: '01/06/2026' });
		expect(naoComprou.sql).toContain('nf.DATA_EMISSAO <= :compra_data');
		expect(naoComprou.sql).toContain("NOT EXISTS (SELECT 1 FROM x_principal.cad_nf nf WHERE nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = C.CODIGO AND nf.DATA_EMISSAO > :compra_data)");
		expect(naoComprou.replacements.compra_data).toBe('2026-06-01');
	});
	test('texto: palavras no nome/apelido e dígitos no CPF/CNPJ', () => {
		const c = cond({ texto: 'horizonte 22.333' });
		expect(c.replacements).toMatchObject({ t0: '%horizonte%', t1: '%22.333%', d1: '%22333%' });
		expect(c.replacements.d0).toBeUndefined();
	});
	test('endereço de cobrança/entrega só com a rua preenchida (senão o principal)', () => {
		expect(regras.colunasEndereco('PRINCIPAL')).toContain('C.ENDERECO P_ENDERECO');
		expect(regras.colunasEndereco('COBRANCA')).toContain("IF(TRIM(C.ENDERECO_C) <> '', C.CEP_C, C.CEP) P_CEP");
		expect(regras.colunasEndereco('ENTREGA')).toContain("IF(TRIM(C.ENDERECO_E) <> '', C.ESTADO_E, C.ESTADO) P_UF");
	});
	test('sócios: um por sócio com nome preenchido', () => {
		const f = regras.filtros({ tipo: 'SOCIOS' });
		expect(regras.selecao(f, B)).toContain('JOIN x_publico.cli_socios CS ON CS.CLIENTE = C.CODIGO');
		expect(regras.condicoes(f, B).sql).toContain("TRIM(CS.SOCIO) <> ''");
		expect(regras.ordem(f)).toBe('C.NOME, C.CODIGO, CS.SEQUENCIA, CS.CODIGO');
	});
});

describe('listagem', () => {
	test('registro da grid: endereço com número, país pelo código, sem a máscara do desktop', () => {
		const r = consulta.registro(linha({ P_PAIS_COD: '1589', P_PAIS_NOME: 'CHILE' }));
		expect(r).toMatchObject({ id: 1024, cliente: 1024, nome: 'Construtora Horizonte Ltda', endereco: 'Rua das Acácias, 450', cidade_uf: 'Maringá - PR', pais: 'CHILE', ie_rg: '', contato: 'Mariana Souza', vendedor_codigo: 12, pessoa: 'JURIDICA' });
		expect(consulta.registro(linha()).pais).toBe('Brasil');
		expect(consulta.registro(linha({ SOCIO_ID: 77, SOCIO: 'Roberto Almeida' }))).toMatchObject({ id: 77, cliente: 1024, socio_id: 77, socio: 'Roberto Almeida' });
	});
	test('GET /mala_direta/clientes: ids codificados e o teto com aviso', async () => {
		principal.query.mockResolvedValueOnce([linha(), linha({ P_CODIGO: 2048, P_NOME: 'Mercado Bom Preço' })]);
		const res = resposta();
		await controller.listar({ userId: 3, query: { estado: 'PR', endereco: 'ENTREGA' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatchObject({ total: 2, truncado: false, filtros: { endereco: 'ENTREGA', tipo: 'CLIENTES' } });
		expect(res.body.data.map((d) => d.id)).toEqual(['h1024', 'h2048']);
		const [sql, opcoes] = principal.query.mock.calls[0];
		expect(sql).toContain('LIMIT 5001');
		expect(opcoes.replacements).toEqual({ estado: 'PR' });
	});
	test('mais que o teto: lista os primeiros e avisa', async () => {
		principal.query.mockResolvedValueOnce(Array.from({ length: regras.MAX_LISTAGEM + 1 }, (_, i) => linha({ P_CODIGO: i + 1 })));
		const res = resposta();
		await controller.listar({ userId: 3, query: {} }, res);
		expect(res.body.total).toBe(regras.MAX_LISTAGEM);
		expect(res.body.truncado).toBe(true);
		expect(res.body.avisos[0]).toMatch(/Refine os filtros/);
	});
	test('sem a 086.01: 403 com o caminho da liberação, sem consultar', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.listar({ userId: 3, query: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.message).toContain('Utilitários &gt; Etiquetas &gt; 086 - Clientes &gt; Marcar Acessar (086.01)');
		expect(principal.query).not.toHaveBeenCalled();
	});
	test('filtro inválido: 422 com a lista', async () => {
		const res = resposta();
		await controller.listar({ userId: 3, query: { ordem: 'IDADE' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.body.erros).toEqual(['Ordem inválida: use CODIGO, NOME, CIDADE']);
	});
	test('opções: regiões com as sub-regiões e os valores aceitos', async () => {
		principal.query.mockImplementation(async (sql) => {
			if (sql.includes('.regioes')) return [{ codigo: 1, nome: 'Norte' }];
			if (sql.includes('.subregioes')) return [{ codigo: 5, regiao: 1, nome: 'Norte 1' }, { codigo: 9, regiao: 4, nome: 'Órfã' }];
			if (sql.includes('cad_fpgt')) return [{ codigo: 3, nome: 'Boleto' }];
			return [];
		});
		const res = resposta();
		await controller.opcoes({ userId: 3, query: {} }, res);
		expect(res.body.regioes).toEqual([{ codigo: 1, nome: 'Norte', subregioes: [{ codigo: 5, nome: 'Norte 1' }] }]);
		expect(res.body.subregioes_sem_regiao).toEqual([{ codigo: 9, nome: 'Órfã' }]);
		expect(res.body.formas_pagamento).toEqual([{ codigo: 'h3', numero: 3, nome: 'Boleto' }]);
		expect(res.body.enderecos.map((e) => e.valor)).toEqual(['PRINCIPAL', 'COBRANCA', 'ENTREGA']);
	});
});

describe('etiquetas da origem CLIENTE', () => {
	const pronto = () => {
		const m = MODELOS.find((x) => x.chave === 'MALA_DIRETA_PIMACO_6180');
		const { dados: d, problemas } = layoutSvc.validarModelo({ nome: m.nome, origem: m.origem, unidade: m.unidade, gabarito: m.gabarito, layout: m.layout });
		expect(problemas).toEqual([]);
		return { ...d, id: 9, chave_sistema: m.chave, sistema: 'S', ativo: 'S', ajuste_x: 0, ajuste_y: 0, volumes_produto: 'N', filial: null };
	};
	const banco = (linhas) => principal.query.mockImplementation(async (sql) => {
		if (sql.includes('.empresas E')) return [EMPRESA];
		if (sql.includes('cad_clie C')) return linhas;
		return [];
	});

	test('catálogo: cliente com o endereço escolhido, sócio, dados da tela, empresa e os códigos do desktop', () => {
		expect(variaveis.ORIGENS.CLIENTE).toEqual({ rotulo: 'Cliente (mala direta)', unidades: ['DOCUMENTO'] });
		const desk = Object.fromEntries(variaveis.CATALOGO.CLIENTE.filter((v) => v.desktop).map((v) => [v.desktop, v.chave]));
		expect(desk).toMatchObject({ A0: 'cliente.codigo', A1: 'cliente.nome', A3: 'cliente.contato', A6: 'cliente.endereco_numero', A9: 'cliente.cidade_uf', C0: 'cliente.complemento', P0: 'cliente.pais', B2: 'cliente.vendedor', B4: 'mala.quantidade', B7: 'mala.dados3', B8: 'socio.nome', B9: 'socio.nascimento' });
		expect(variaveis.variavel('CLIENTE', 'pedido.numero')).toBeUndefined();
	});
	test('valores: dados adicionais e quantidade da tela, país e empresa', () => {
		const v = dados.valoresCliente(linha({ P_PAIS_COD: '1589', P_PAIS_NOME: 'CHILE' }), { quantidade: 3, dados: ['Promoção', 'Cupom', 'x'.repeat(300)] }, EMPRESA);
		expect(v).toMatchObject({ 'cliente.nome': 'Construtora Horizonte Ltda', 'cliente.endereco_completo': 'Rua das Acácias, 450 - Sala 3', 'cliente.endereco_numero': 'Rua das Acácias, 450', 'cliente.pais': 'CHILE', 'cliente.vendedor_codigo': '12', 'mala.quantidade': '3', 'mala.dados1': 'Promoção', 'empresa.fantasia': 'Exemplo Materiais' });
		expect(v['mala.dados3']).toHaveLength(200);
		expect(dados.valoresCliente(linha(), {}, EMPRESA)).toMatchObject({ 'cliente.pais': 'Brasil', 'mala.quantidade': '1', 'mala.dados1': '' });
	});
	test('gera o PDF com cópias por cliente; endereço e tipo vão para a leitura', async () => {
		modelos.ler.mockResolvedValue(pronto());
		banco([linha(), linha({ P_CODIGO: 2048, P_NOME: 'Mercado Bom Preço' })]);
		const r = await geracao.gerar({ userId: 3, headers: {} }, {
			modelo_id: 9, registros: [{ id: 'h1024', copias: 2, dados: ['Natal'] }, { id: 'h2048' }], mala_direta: { endereco: 'cobranca' },
		}, { registrarEmissao: false });
		expect(r.total).toBe(3);
		expect(r.por_documento).toEqual({ 1024: 2, 2048: 1 });
		expect(r.buffer.slice(0, 5).toString()).toBe('%PDF-');
		const sqlClientes = principal.query.mock.calls.map((c) => c[0]).find((s) => s.includes('cad_clie C'));
		expect(sqlClientes).toContain("IF(TRIM(C.ENDERECO_C) <> '', C.ENDERECO_C, C.ENDERECO) P_ENDERECO");
		expect(sqlClientes).toContain('WHERE C.CODIGO IN (:ids)');
	});
	test('sócios: ids dos sócios; o que falta sai com "Sócio"', async () => {
		modelos.ler.mockResolvedValue(pronto());
		banco([linha({ SOCIO_ID: 77, SOCIO: 'Roberto Almeida' })]);
		await expect(geracao.gerar({ userId: 3, headers: {} }, { modelo_id: 9, registros: [{ id: 77 }, { id: 78 }], mala_direta: { tipo: 'SOCIOS' } }, { registrarEmissao: false }))
			.rejects.toMatchObject({ status: 404, message: 'Sócio não encontrado (ou de empresa não liberada para você): 78.' });
		const sqlClientes = principal.query.mock.calls.map((c) => c[0]).find((s) => s.includes('cad_clie C'));
		expect(sqlClientes).toContain('WHERE CS.CODIGO IN (:ids)');
	});
	test('endereço/tipo inválidos e empresa não liberada', async () => {
		modelos.ler.mockResolvedValue(pronto());
		banco([linha()]);
		const req = { userId: 3, headers: {} };
		await expect(geracao.gerar(req, { modelo_id: 9, registros: [{ id: 1024 }], mala_direta: { endereco: 'CASA' } })).rejects.toMatchObject({ status: 422, message: 'Endereço inválido: use PRINCIPAL, COBRANCA, ENTREGA' });
		await expect(geracao.gerar(req, { modelo_id: 9, registros: [{ id: 1024 }], mala_direta: { tipo: 'CONTATOS' } })).rejects.toMatchObject({ status: 422 });
		await expect(geracao.gerar(req, { modelo_id: 9, registros: [{ id: 1024 }], filial: 2 })).rejects.toMatchObject({ status: 404 });
	});
	test('até 2.000 clientes por geração (os demais documentos seguem com 500)', async () => {
		modelos.ler.mockResolvedValue(pronto());
		const muitos = Array.from({ length: 2001 }, (_, i) => ({ id: i + 1 }));
		await expect(geracao.gerar({ userId: 3, headers: {} }, { modelo_id: 9, origem: 'PEDIDO', registros: muitos.slice(0, 501) })).rejects.toMatchObject({ status: 422, message: 'No máximo 500 documentos por geração' });
		await expect(geracao.gerar({ userId: 3, headers: {} }, { modelo_id: 9, origem: 'CLIENTE', registros: muitos })).rejects.toMatchObject({ status: 422, message: 'No máximo 2000 documentos por geração' });
		expect(geracao.maxDocumentos('CLIENTE')).toBe(2000);
		expect(geracao.maxDocumentos('PEDIDO')).toBe(500);
	});
	test('POST /etiquetas/gerar com a origem CLIENTE exige a 086.01', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await etiquetasCtrl.gerar({ userId: 3, headers: {}, body: { origem: 'CLIENTE', registros: [{ id: 1 }] } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.permissoes).toEqual(['086.01']);
		expect(res.body.message).toContain('086 - Clientes');
	});
});
