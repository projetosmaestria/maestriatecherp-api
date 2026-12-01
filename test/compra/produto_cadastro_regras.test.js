/*
 * Cadastro de produtos (controllers/compra/produto_cadastro.js + produto_vinculos.js): regras trazidas do desktop
 * (CadProdutos.pas) — tipo 0 a 11, nível obrigatório, "Informação" com a descrição, unidade base única, referência
 * repetida, GTIN com INSERIR_COD_BARRAS_XML, CEST do NCM, benefício fiscal por empresa/CST, fornecedores do produto
 * e o registro 0205 do SPED. Sem banco: as consultas são respondidas pelo mock conforme o SQL.
 * Rodar: npx jest test/compra/produto_cadastro_regras
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../services/precos', () => ({}));
jest.mock('../../services/estoque/movimento', () => ({}));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/parametros_cliente', () => ({ sistema: jest.fn(async () => ({})), empresaDoLogin: jest.fn(async () => null) }));

const publico = require('../../databases/sq_publico');
const parametros = require('../../utils/parametros_cliente');
const { interno } = require('../../controllers/compra/produto_cadastro');
const vinculos = require('../../controllers/compra/produto_vinculos');

/** Responde as consultas pelo primeiro padrão que casar com o SQL; o resto devolve vazio. */
function responder(regras) {
	publico.query.mockImplementation(async (sql) => {
		for (const [padrao, resposta] of regras) if (padrao.test(sql)) return typeof resposta === 'function' ? resposta(sql) : resposta;
		return [];
	});
}

// Cadastros que existem (grupo, NCM) para o produto passar nas conferências básicas
const BASICO = [
	[/FROM cad_pgru WHERE CODIGO/, [{ 1: 1 }]],
	[/FROM class_fiscal WHERE CODIGO = :class_fiscal/, [{ 1: 1 }]],
];
const REGRAS = { niveis: [{ sigla: 'A', ativo: 'S' }, { sigla: 'B', ativo: 'S' }, { sigla: 'D', ativo: 'N' }], rotulo_identificacao_1: 'Referência', validar_gtin: false };
const corpo = (extra = {}) => ({ descricao: 'Parafuso sextavado 3/8', tipo: 8, grupo: 1, class_fiscal: 10, nivel: 'A', ...extra });

beforeEach(() => {
	publico.query.mockReset();
	responder(BASICO);
});

describe('tipo do produto (posição 0 a 11 do desktop)', () => {
	test('0 - Consumível é um tipo válido', async () => {
		const { problemas } = await interno.montarProduto(corpo({ tipo: 0 }), null, undefined, REGRAS);
		expect(problemas).not.toContain('Informe o tipo do produto');
	});
	test('12 ou vazio: pede o tipo', async () => {
		expect((await interno.montarProduto(corpo({ tipo: 12 }), null, undefined, REGRAS)).problemas).toContain('Informe o tipo do produto');
		expect((await interno.montarProduto(corpo({ tipo: '' }), null, undefined, REGRAS)).problemas).toContain('Informe o tipo do produto');
	});
	test('histórico com o nome do tipo da lista do desktop', () => {
		const log = interno.paraLog({ tipo: 1, ativo: 'S', mov_saldo: 'S', usar_desc: 'N', unidades: [], precos: [], beneficios: [], fornecedores: [] });
		expect(log.tipo).toBe('Matéria-prima');
		expect(log.mov_saldo).toBe('Sim');
		expect(log.usar_desc).toBe('Não');
	});
});

describe('nível, informação e desconto máximo', () => {
	test('"Informação" vazia recebe a descrição', async () => {
		const { dados } = await interno.montarProduto(corpo(), null, undefined, REGRAS);
		expect(dados.aplicacao).toBe('Parafuso sextavado 3/8');
	});
	test('nível obrigatório e só entre os ativos', async () => {
		expect((await interno.montarProduto(corpo({ nivel: '' }), null, undefined, REGRAS)).problemas).toContain('Informe o nível do produto');
		expect((await interno.montarProduto(corpo({ nivel: 'D' }), null, undefined, REGRAS)).problemas.join()).toMatch(/Nível D: não é um nível ativo/);
		expect((await interno.montarProduto(corpo({ nivel: 'b' }), null, undefined, REGRAS)).dados.nivel).toBe('B');
	});
	test('nível inativo já gravado continua valendo na alteração', async () => {
		const atual = { codigo: 5, ...corpo({ nivel: 'D' }), cest: '0', num_fabricante: '', usar_desc: 'N' };
		const { problemas } = await interno.montarProduto(corpo({ nivel: 'D' }), atual, undefined, REGRAS);
		expect(problemas.join()).not.toMatch(/Nível/);
	});
	test('sem níveis cadastrados o nível não é exigido', async () => {
		const { problemas } = await interno.montarProduto(corpo({ nivel: '' }), null, undefined, { ...REGRAS, niveis: [] });
		expect(problemas.join()).not.toMatch(/nível/i);
	});
	test('desconto máximo do produto novo: "N" como o desktop', async () => {
		const { dados } = await interno.montarProduto(corpo(), null, undefined, REGRAS);
		expect(dados.usar_desc).toBe('N');
	});
});

describe('unidade base (fator de valor = fator de quantidade = 1)', () => {
	test('exatamente uma: passa', () => {
		const problemas = [];
		interno.conferirUnidadeBase([{ sigla: 'UND', fator_val: 1, fator_qtde: 1 }, { sigla: 'CX', fator_val: 12, fator_qtde: 12 }], problemas);
		expect(problemas).toEqual([]);
	});
	test('nenhuma ou mais de uma: 422 com a explicação', () => {
		const nenhuma = [];
		interno.conferirUnidadeBase([{ sigla: 'CX', fator_val: 12, fator_qtde: 12 }], nenhuma);
		expect(nenhuma[0]).toMatch(/precisa ter fator de valor e quantidade iguais a 1/);
		const duas = [];
		interno.conferirUnidadeBase([{ sigla: 'UND', fator_val: 1, fator_qtde: 1 }, { sigla: 'PC', fator_val: 1, fator_qtde: 1 }], duas);
		expect(duas[0]).toMatch(/Só uma unidade .* hoje são 2: UND, PC/);
	});
});

describe('referência e código de barras repetidos (produto novo)', () => {
	test('referência com números já usada: pede confirmação; confirmada, passa', async () => {
		responder([...BASICO, [/WHERE UPPER\(TRIM\(NUM_ORIGINAL\)\) = UPPER\(:ref\) LIMIT 1/, [{ codigo: 77, descricao: 'Outro parafuso' }]]]);
		const { confirmar } = await interno.montarProduto(corpo({ num_original: 'ab-123' }), null, undefined, REGRAS);
		expect(confirmar).toMatchObject({ chave: 'referencia', mensagem: expect.stringMatching(/77 - Outro parafuso/) });
		const confirmado = await interno.montarProduto(corpo({ num_original: 'ab-123', confirmar_referencia: true }), null, undefined, REGRAS);
		expect(confirmado.confirmar).toBeNull();
	});
	test('referência só com letras não é conferida (como o desktop)', async () => {
		responder([...BASICO, [/NUM_ORIGINAL/, [{ codigo: 77, descricao: 'x' }]]]);
		const { confirmar } = await interno.montarProduto(corpo({ num_original: 'ABC' }), null, undefined, REGRAS);
		expect(confirmar).toBeNull();
	});
	test('código de barras + referência iguais aos de outro produto: bloqueia', async () => {
		responder([...BASICO, [/UPPER\(TRIM\(NUM_FABRICANTE\)\) = UPPER\(:num\) AND UPPER\(TRIM\(NUM_ORIGINAL\)\)/, [{ codigo: 9, descricao: 'Igual' }]]]);
		const { problemas } = await interno.montarProduto(corpo({ num_fabricante: '7891234567895', num_original: 'R1' }), null, undefined, REGRAS);
		expect(problemas.join()).toMatch(/Já existe um produto com este código de barras e esta referência: 9 - Igual/);
	});
	test('na alteração a referência não é conferida', async () => {
		responder([...BASICO, [/NUM_ORIGINAL/, [{ codigo: 77, descricao: 'x' }]]]);
		const atual = { codigo: 5, ...corpo(), num_original: 'R1', num_fabricante: '', cest: '0', usar_desc: 'N' };
		const { confirmar, problemas } = await interno.montarProduto(corpo({ num_original: 'R2' }), atual, undefined, REGRAS);
		expect(confirmar).toBeNull();
		expect(problemas).toEqual([]);
	});
});

describe('GTIN (INSERIR_COD_BARRAS_XML da empresa)', () => {
	test('dígito verificador', () => {
		expect(vinculos.gtinValido('7891234567895')).toBe(true);
		expect(vinculos.gtinValido('7891234567894')).toBe(false);
		expect(vinculos.gtinValido('96385074')).toBe(true);
		expect(vinculos.gtinValido('ABC123')).toBe(false);
	});
	test('com o parâmetro, código inválido novo é recusado; sem ele, passa', async () => {
		const com = await interno.montarProduto(corpo({ num_fabricante: '7891234567894' }), null, undefined, { ...REGRAS, validar_gtin: true });
		expect(com.problemas.join()).toMatch(/não é um GTIN válido/);
		const sem = await interno.montarProduto(corpo({ num_fabricante: '7891234567894' }), null, undefined, REGRAS);
		expect(sem.problemas.join()).not.toMatch(/GTIN/);
	});
});

describe('CEST da lista do NCM', () => {
	const CEST = [
		[/FROM class_fiscal WHERE CODIGO = :codigo/, [{ ncm: '39174090' }]],
		[/FROM cad_cest c/, [{ cest: '1000700', descricao: 'Tubos', exato: 0 }]],
	];
	test('CEST do NCM (NCM parcial da tabela) passa; outro é recusado', async () => {
		responder([...BASICO, ...CEST]);
		expect((await interno.montarProduto(corpo({ cest: '1000700' }), null, undefined, REGRAS)).problemas).toEqual([]);
		expect((await interno.montarProduto(corpo({ cest: '2800100' }), null, undefined, REGRAS)).problemas.join()).toMatch(/CEST 2800100: não é um dos CEST do NCM 39174090/);
	});
	test('CEST antigo fora da lista continua se CEST e NCM não mudam', async () => {
		responder([...BASICO, ...CEST]);
		const atual = { codigo: 5, ...corpo({ cest: '2800100' }), num_fabricante: '', usar_desc: 'N' };
		expect((await interno.montarProduto(corpo({ cest: '2800100' }), atual, undefined, REGRAS)).problemas).toEqual([]);
	});
});

describe('benefício fiscal por empresa e CST', () => {
	const EMPRESAS = [[/FROM `teste_principal`.empresas/, [{ codigo: 1, nome: 'Matriz', ativo: 'S' }, { codigo: 2, nome: 'Filial', ativo: 'S' }]]];
	test('linha nova: código de 8 ou 10, empresa cadastrada e um CST', async () => {
		responder(EMPRESAS);
		const problemas = [];
		await vinculos.montarBeneficios([{ codigo: 'pr8', empresa: 9, csts: [] }], [], problemas);
		expect(problemas).toEqual([
			'Benefício fiscal 1 (PR8): o código tem 8 ou 10 letras e números (ex.: PR800005)',
			'Benefício fiscal 1 (PR8): escolha a empresa',
			'Benefício fiscal 1 (PR8): marque ao menos um CST',
		]);
	});
	test('linha antiga sem mudança não é conferida; repetida na mesma empresa é recusada', async () => {
		responder(EMPRESAS);
		const atuais = [{ id: 3, codigo: '0', empresa: 3, csts: [] }];
		const problemas = [];
		const r = await vinculos.montarBeneficios([{ id: 3, codigo: '0', empresa: 3, csts: [] }, { codigo: 'PR800005', empresa: 1, csts: ['00'] }, { codigo: 'pr800005', empresa: 1, csts: ['90'] }], atuais, problemas);
		expect(problemas).toEqual(['Benefício fiscal PR800005: aparece mais de uma vez na mesma empresa']);
		expect(r.mudou).toBe(true);
		expect(r.beneficios[2].codigo).toBe('PR800005');
	});
	test('cBenef único do produto acompanha a primeira linha da grade', async () => {
		responder(EMPRESAS);
		const dados = { cbenef: 'ANTIGO' };
		await interno.montarVinculos({ beneficios: [{ codigo: 'PR800044', empresa: 1, csts: ['00'] }] }, dados, null, []);
		expect(dados.cbenef).toBe('PR800044');
		await interno.montarVinculos({ beneficios: [] }, dados, null, []);
		expect(dados.cbenef).toBe('');
	});
});

describe('fornecedores do produto (for_prod)', () => {
	test('código já usado no mesmo fornecedor em outro produto: recusa com o produto', async () => {
		responder([
			[/SELECT CODIGO codigo FROM cad_forn/, [{ codigo: 40 }]],
			[/UPPER\(TRIM\(fp.COD_PROD\)\) = UPPER\(:cod_prod\)/, [{ produto: 12, descricao: 'Tubo PVC' }]],
		]);
		const problemas = [];
		await vinculos.montarFornecedores([{ fornecedor: 40, cod_prod: 'tb-10' }], [], 5, problemas);
		expect(problemas).toEqual(['Fornecedor 1: o código tb-10 deste fornecedor já está no produto 12 - Tubo PVC']);
	});
	test('linha sem mudança não é conferida; repetida na tela é recusada', async () => {
		responder([[/SELECT CODIGO codigo FROM cad_forn/, [{ codigo: 40 }]]]);
		const atuais = [{ id: 1, fornecedor: 40, cod_prod: 'A1' }];
		const problemas = [];
		const r = await vinculos.montarFornecedores([{ id: 1, fornecedor: 40, cod_prod: 'A1' }, { fornecedor: 40, cod_prod: 'a1' }], atuais, 5, problemas);
		expect(problemas).toEqual(['O fornecedor 40 aparece mais de uma vez com o código "a1"']);
		expect(r.mudou).toBe(true);
	});
	test('gravação: remove, altera no lugar (trocar o fornecedor zera a última compra) e inclui', async () => {
		publico.query.mockResolvedValue([]);
		const atuais = [{ id: 1, fornecedor: 40, cod_prod: 'A1' }, { id: 2, fornecedor: 41, cod_prod: 'B' }];
		const lista = [{ id: 1, fornecedor: 42, cod_prod: 'A1', atual: atuais[0] }, { id: 0, fornecedor: 43, cod_prod: 'N', atual: null }];
		await vinculos.gravarFornecedores(5, lista, atuais, 't');
		const sqls = publico.query.mock.calls.map(([sql]) => sql.replace(/\s+/g, ' '));
		expect(sqls[0]).toMatch(/DELETE FROM `teste_principal`.for_prod WHERE CODIGO = :id/);
		expect(sqls[1]).toMatch(/UPDATE `teste_principal`.for_prod SET FORNECEDOR = :fornecedor, COD_PROD = :cod_prod, ULT_COMPRA = :sem_data, ULT_CUSTO = 0/);
		expect(sqls[2]).toMatch(/INSERT INTO `teste_principal`.for_prod/);
		expect(publico.query.mock.calls[0][1].replacements).toEqual({ id: 2, produto: 5 });
	});
});

describe('registro 0205 do SPED', () => {
	test('descrição mudou: grava a anterior com a data de cadastro e hoje', async () => {
		responder([[/information_schema.TABLES/, [{ existe: 1 }]]]);
		const gravou = await vinculos.gravarReg205({ produto: 5, descricaoAnterior: 'PARAFUSO', descricaoNova: 'Parafuso', dataCadastro: '2020-03-01', hoje: '2026-11-07' }, 't');
		expect(gravou).toBe(true);
		const [sql, opcoes] = publico.query.mock.calls.find(([s]) => /reg205 \(/.test(s));
		expect(sql).toMatch(/INSERT INTO `teste_sped_efd`.reg205 \(COD_ANT_ITEM, DESCR_ANT_ITEM, DT_INI, DT_FIM\)/);
		expect(opcoes.replacements).toEqual({ produto: 5, descricao: 'PARAFUSO', inicio: '2020-03-01', fim: '2026-11-07' });
	});
	test('mesma descrição (sem espaços nas pontas): não grava', async () => {
		const gravou = await vinculos.gravarReg205({ produto: 5, descricaoAnterior: 'Parafuso ', descricaoNova: 'Parafuso', dataCadastro: '2020-03-01', hoje: '2026-11-07' }, 't');
		expect(gravou).toBe(false);
		expect(publico.query).not.toHaveBeenCalled();
	});
});

describe('parâmetros do formulário', () => {
	test('nível inicial, M.P.T., casas e rótulos', async () => {
		parametros.sistema.mockResolvedValueOnce({ EXIGIR_NIVEL: 'N', MPT_PADRAO: 'S', DESCRICAO_IDENTIFICACAO_1: 'Nº original', DEFINICAO_KILO_GRAMA: 2 });
		parametros.empresaDoLogin.mockResolvedValueOnce({ DECIMAL_PROD_QTDE: 2, DECIMAL_PROD_UNIT: 7, INSERIR_COD_BARRAS_XML: 'S' });
		responder([[/FROM niveis/, [{ sigla: 'B', descricao: 'Balcão', ativo: 'S' }, { sigla: 'C', descricao: '', ativo: 'S' }]]]);
		const r = await vinculos.regras();
		expect(r).toMatchObject({ nivel_padrao: 'B', mov_saldo_padrao: 'S', casas_qtde: 2, casas_unit: 7, rotulo_identificacao_1: 'Nº original', rotulo_identificacao_2: 'Outro código', peso_unidade: 'g', validar_gtin: true });
	});
	test('EXIGIR_NIVEL = S: produto novo sem nível', async () => {
		parametros.sistema.mockResolvedValueOnce({ EXIGIR_NIVEL: 'S' });
		responder([[/FROM niveis/, [{ sigla: 'A', ativo: 'S' }]]]);
		expect((await vinculos.regras()).nivel_padrao).toBe('');
	});
});
