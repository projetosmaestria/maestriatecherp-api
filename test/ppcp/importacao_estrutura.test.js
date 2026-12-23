/*
 * PPCP > Importador de estruturas (services/ppcp/importacao_estrutura.js), sem banco: leitura das linhas da planilha,
 * identificação dos produtos, unidades, operações com tempo, plano (novos, substituídos, avisos e bloqueios),
 * permissões exigidas e a gravação da estrutura mantendo as linhas dos componentes que continuam.
 *
 * Rodar: npx jest test/ppcp/importacao_estrutura.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../services/estoque/movimento', () => ({ criarLinhasSetores: jest.fn(async () => 1) }));
jest.mock('../../services/ppcp/importacao_parametros', () => ({ gtinValido: (c) => c === '7891000100103' }));
jest.mock('../../services/ppcp/roteiro', () => {
	const real = jest.requireActual('../../services/ppcp/roteiro');
	return { hhmmss: real.hhmmss, segundos: real.segundos, temColuna: jest.fn(async () => true), roteiroProprio: jest.fn(async () => null), etapasDoRoteiro: jest.fn(async () => []) };
});

const db = require('../../databases/sq_producao');
const roteiros = require('../../services/ppcp/roteiro');
const servico = require('../../services/ppcp/importacao_estrutura');
const { normalizar, lerIdentificacao, converterUnidade, lerTempo } = servico.interno;

const PORTAO = { codigo: 10, descricao: 'Portão de aço', num_original: 'PCP-07', num_fabricante: '', ativo: 'S', sigla: 'UN', unidade_descricao: 'UN' };
const TUBO = { codigo: 20, descricao: 'Tubo metalon', num_original: '4567', num_fabricante: '', ativo: 'S', sigla: 'M', unidade_descricao: 'Metro' };
const QUADRO = { codigo: 30, descricao: 'Quadro soldado', num_original: 'PCP-06', num_fabricante: '', ativo: 'S', sigla: 'PC', unidade_descricao: 'Peça' };

let base;
beforeEach(() => {
	jest.clearAllMocks();
	roteiros.roteiroProprio.mockResolvedValue(null);
	roteiros.etapasDoRoteiro.mockResolvedValue([]);
	base = { pedido: [{ codigo: 1, situacao: 'AI', tem: 1 }], produtos: [PORTAO, TUBO, QUADRO], estrutura: [], gravados: [],
		celulas: [{ codigo: 1, nome: 'Corte' }, { codigo: 2, nome: 'Solda' }], recursos: [{ codigo: 5, nome: 'Serra de fita', celula: 1 }, { codigo: 6, nome: 'Solda MIG', celula: 2 }],
		unidades: [{ codigo: 7, sigla: 'UND', descricao: 'Unidade', ativo: 'S' }, { codigo: 8, sigla: 'MM', descricao: 'Milímetro', ativo: 'N' }],
		padroes: { grupo: 2, subgrupo: 3, marca: 4, categoria: 5, class_fiscal: 6 } };
	db.query.mockImplementation(async (sql, { replacements: r } = {}) => {
		if (/FROM x_principal\.cad_orca/.test(sql)) return base.pedido;
		if (/p\.NUM_ORIGINAL IN/.test(sql)) return base.produtos.filter((p) => r.textos.includes(p.num_original));
		if (/p\.NUM_FABRICANTE IN/.test(sql)) return base.produtos.filter((p) => r.textos.includes(p.num_fabricante));
		if (/p\.CODIGO IN/.test(sql)) return base.produtos.filter((p) => r.pks.includes(p.codigo));
		if (/p\.CODIGO = :produto/.test(sql)) return base.produtos.filter((p) => p.codigo === r.produto);
		if (/p\.OUTRO_COD IN/.test(sql)) return base.produtos.filter((p) => r.textos.includes(p.outro_cod));
		if (/FROM x_publico\.cad_prod_referencia/.test(sql)) return (base.referencias || []).filter((x) => (r.textos ? r.textos.includes(x.referencia) : x.codigo === r.produto));
		if (/FROM celulas_trab/.test(sql)) return base.celulas;
		if (/FROM recursos/.test(sql)) return base.recursos;
		if (/FROM x_publico\.cad_unid/.test(sql)) return base.unidades;
		if (/MIN\(CODIGO\) FROM x_publico\.cad_pgru/.test(sql)) return [base.padroes];
		if (/PRODUTO IN \(:abrir\)/.test(sql)) return base.estrutura.filter((e) => r.abrir.includes(e.produto)).map((e) => ({ p: e.produto, s: e.subproduto }));
		if (/PRODUTO IN \(:existentes\)/.test(sql)) return base.estrutura.filter((e) => r.existentes.includes(e.produto));
		if (/MAX\(SEQ\)/.test(sql)) return [{ seq: 0 }];
		if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) { base.gravados.push({ sql: sql.replace(/\s+/g, ' ').trim(), r }); return [99]; }
		return [{}];
	});
});
const planejar = (itens) => servico.planejar({ pedido: 1, produto: 10, itens });
const linha = (code, extra = {}) => ({ code, name: 'Peça', unit: 'UN', qty: '1', ...extra });

describe('leitura das linhas', () => {
	test('código com hífen não é cortado; "código - descrição" separa', () => {
		expect(lerIdentificacao({ codigo: 'PCP-06', name: 'Tubo-20' })).toMatchObject({ coluna: 'PCP-06', nome: 'Tubo-20', extraido: '' });
		expect(lerIdentificacao({ codigo: '9234  -\r\nAnel oring' })).toMatchObject({ coluna: '9234', extraido: '9234', nome: 'Anel oring' });
		expect(lerIdentificacao({ material: '009400 - Chapa ACM', name: '' })).toMatchObject({ extraido: '009400', nome: 'Chapa ACM' });
	});
	test('tempo em horas decimais, hh:mm e inválido', () => {
		expect(['1,5', '0.25', 2, '00:45', '1:02:03', ''].map(lerTempo)).toEqual(['01:30:00', '00:15:00', '02:00:00', '00:45:00', '01:02:03', '']);
		expect(lerTempo('meia hora')).toBeNull();
	});
	test('posição repetida, inválida, sem a linha de cima e fora da linha 1', () => {
		const problemas = [];
		normalizar([linha('1'), linha('1.1'), linha('1.1'), linha('a'), linha('1.2.1'), linha('2')], problemas, []);
		expect(problemas.join('|')).toMatch(/1\.1 aparece mais de uma vez.*"a" inválida.*1\.2\.1: falta a linha 1\.2.*2: só a linha 1/);
	});
	test('quantidade vazia vira 1 com aviso; negativa e texto impedem', () => {
		const problemas = []; const avisos = [];
		const lista = normalizar([linha('1.1', { qty: '' }), linha('1.2', { qty: '1,5' }), linha('1.3', { qty: '-1' }), linha('1.4', { qty: 'x' })], problemas, avisos);
		expect(lista.map((l) => l.quantidade).slice(0, 2)).toEqual([1, 1.5]);
		expect(avisos).toHaveLength(1);
		expect(problemas).toHaveLength(2);
	});
	test('milímetro vira metro pelo cadastro; unidade diferente impede', () => {
		expect(converterUnidade('MM', 2500, { sigla: 'M', descricao: 'Metro' })).toEqual({ quantidade: 2.5, unidade: 'M' });
		expect(converterUnidade('MM', 2500, { sigla: 'MM' }).quantidade).toBe(2500);
		expect(converterUnidade('MM', 2500, { sigla: 'PC' }).erro).toMatch(/milímetros/);
		expect(converterUnidade('M2', 1.2, { sigla: 'M²' }).quantidade).toBe(1.2);
		expect(converterUnidade('M2', 1.2, { sigla: 'UN' }).erro).toMatch(/metro quadrado/);
	});
});

describe('plano da importação', () => {
	test('a linha 1 é sempre o produto do pedido; outro código só avisa', async () => {
		const p = await planejar([linha('1', { codigo: 'OUTRO-99', name: 'Outro produto' }), linha('1.1', { codigo: 'PCP-06' })]);
		expect(p.problemas).toEqual([]);
		expect(p.novos).toEqual([]);
		expect(p.linhas[0]).toMatchObject({ codigo: 10, novo: false });
		expect(p.avisos.join()).toMatch(/OUTRO-99, diferente do produto do pedido/);
		expect((await planejar([linha('1', { codigo: 'PCP-07' }), linha('1.1', { codigo: 'PCP-06' })])).avisos).toEqual([]);
	});
	test('o mesmo código novo em duas linhas cria um produto só', async () => {
		const p = await planejar([linha('1.1', { codigo: 'NOVO-1' }), linha('1.2', { codigo: 'NOVO-1' }), linha('1.3', { codigo: 'PCP-06' })]);
		expect(p.novos).toHaveLength(1);
		expect(p.estruturas[0].linhas.map((l) => l.chave)).toEqual(['novo:1.1', 'novo:1.1', 30]);
		expect(servico.permissoesDoPlano(p)).toEqual(['009.02', '009.03']);
	});
	test('estrutura igual à gravada não é substituída nem pede permissão', async () => {
		base.estrutura = [{ id: 1, produto: 10, subproduto: 30, quantidade: '2.0000000', origem: 'ESTRUTURA', descricao: 'Quadro soldado' }];
		const p = await planejar([linha('1.1', { codigo: 'PCP-06', qty: 2 })]);
		expect(p.estruturas[0].igual).toBe(true);
		expect(servico.permissoesDoPlano(p)).toEqual([]);
	});
	test('mesmo produto com estruturas diferentes: vale a primeira, com aviso', async () => {
		const p = await planejar([linha('1.1', { codigo: 'PCP-06' }), linha('1.1.1', { codigo: '4567', unit: 'M', qty: 2 }), linha('1.2', { codigo: 'PCP-06' }), linha('1.2.1', { codigo: '4567', unit: 'M', qty: 3 })]);
		expect(p.estruturas.find((e) => e.chave === 30).linhas[0].quantidade).toBe(2);
		expect(p.avisos.join()).toMatch(/Quadro soldado aparece nas posições 1\.1 e 1\.2 com estrutura diferente/);
	});
	test('componente dele mesmo ou em círculo com a estrutura já gravada impede', async () => {
		expect((await planejar([linha('1.1', { codigo: 'PCP-07' })])).problemas.join()).toMatch(/componente dele mesmo/);
		base.estrutura = [{ id: 1, produto: 30, subproduto: 10, quantidade: 1, origem: 'ESTRUTURA' }];
		expect((await planejar([linha('1.1', { codigo: 'PCP-06' })])).problemas.join()).toMatch(/círculo/);
	});
	test('operações: célula do número, do recurso ou do nome; tempo informado ou 1 minuto', async () => {
		const p = await planejar([linha('1.1', { codigo: 'PCP-06', operacoes: [
			{ name: '2 - Soldar quadro', tempo: '0,5' }, { name: 'Cortar', recurso: 'serra de fita', tempo: '00:10' }, { name: 'Solda' },
		] })]);
		expect(p.problemas).toEqual([]);
		expect(p.roteiros[0].linhas.map((o) => [o.descricao, o.celula, o.recurso, o.tempo, o.semTempo])).toEqual([
			['Soldar quadro', 2, 5, '00:30:00', false], ['Cortar', 1, 5, '00:10:00', false], ['Solda', 2, 5, '00:01:00', true],
		]);
	});
	test('célula inexistente e tempo inválido impedem; formato antigo (etapas_adicionais) continua aceito', async () => {
		const p = await planejar([linha('1.1', { codigo: 'PCP-06', etapas_adicionais: [{ name: 'Corte', cod_celula_ter: 12 }, { name: '1 - Corte', tempo: 'x' }] })]);
		expect(p.problemas.join()).toMatch(/célula de trabalho 12 não está cadastrada.*tempo "x" inválido/);
	});
	test('pedido cancelado, de outra empresa ou sem o produto', async () => {
		base.pedido = [{ codigo: 1, situacao: 'CA', tem: 1 }];
		expect((await planejar([linha('1.1')])).problemas.join()).toMatch(/cancelado/);
		base.pedido = [];
		expect((await planejar([linha('1.1')])).problemas).toEqual(['Pedido não encontrado']);
		base.pedido = [{ codigo: 1, situacao: 'AI', tem: 0 }];
		expect((await planejar([linha('1.1')])).problemas.join()).toMatch(/não está neste pedido/);
	});
});

describe('vínculos conferidos antes de gravar', () => {
	test('produto novo: unidade equivalente vale; inativa, não cadastrada ou sem cadastro padrão impede', async () => {
		const ok = await planejar([linha('1.1', { codigo: 'NOVO-1', unit: 'UN' })]);
		expect(ok.problemas).toEqual([]);
		expect(ok.novos[0]).toMatchObject({ unidade: 'UND', unidade_id: 7 });
		expect((await planejar([linha('1.1', { codigo: 'NOVO-1', unit: 'MM' })])).problemas.join()).toMatch(/unidade MM está inativa/);
		expect((await planejar([linha('1.1', { codigo: 'NOVO-1', unit: 'M2' })])).problemas.join()).toMatch(/unidade M2 não está cadastrada/);
		base.padroes = { ...base.padroes, categoria: null };
		expect((await planejar([linha('1.1', { codigo: 'NOVO-1' })])).problemas.join()).toMatch(/cadastre antes: categoria ativa/);
		expect((await planejar([linha('1.1', { codigo: 'PCP-06' })])).problemas).toEqual([]);
	});
	test('produto novo é gravado com o código da unidade do cadastro', async () => {
		await servico.gravar(await planejar([linha('1.1', { codigo: 'NOVO-1' })]), {}, {}, jest.fn());
		expect(base.gravados.find((g) => /INSERT INTO x_publico\.unid_prod/.test(g.sql)).r).toMatchObject({ unidade: 7, sigla: 'UND' });
		expect(base.gravados.find((g) => /INSERT INTO x_publico\.cad_prod/.test(g.sql)).r).toMatchObject({ GRUPO: 2, MARCA: 4, CATEGORIA: 5 });
	});
	test('código em mais de um produto: usa o ativo e avisa', async () => {
		base.produtos = [PORTAO, { ...QUADRO, codigo: 25, descricao: 'Quadro antigo', ativo: 'N' }, QUADRO];
		const p = await planejar([linha('1.1', { codigo: 'PCP-06' })]);
		expect(p.linhas[0].codigo).toBe(30);
		expect(p.avisos.join()).toMatch(/PCP-06 está em 2 produtos do cadastro; será usado Quadro soldado/);
	});
	test('célula e recurso inativos não entram em etapa nova, mas continuam na que já existe', async () => {
		base.celulas[0].ativo = 'N';
		base.recursos[0].ativo = 'N';
		const automatico = await planejar([linha('1.1', { codigo: 'PCP-06', operacoes: [{ name: 'Montar' }] })]);
		expect(automatico.roteiros[0].linhas[0]).toMatchObject({ celula: 2, recurso: 6 });
		const itens = [linha('1.1', { codigo: 'PCP-06', operacoes: [{ name: '1 - Corte', recurso: 'Serra de fita', tempo: '1' }] })];
		expect((await planejar(itens)).problemas.join()).toMatch(/célula de trabalho Corte está inativa.*recurso Serra de fita está inativo/);
		roteiros.roteiroProprio.mockResolvedValue({ codigo: 3, numero: 1 });
		roteiros.etapasDoRoteiro.mockResolvedValue([{ codigo: 70, descricao: 'Corte', cod_celula_ter: 1, cod_recurso: 5, tempo_prev: '00:05:00' }]);
		expect((await planejar(itens)).problemas).toEqual([]);
	});
	test('sem célula ou recurso ativo impede', async () => {
		base.celulas = []; base.recursos = [];
		expect((await planejar([linha('1.1', { codigo: 'PCP-06', operacoes: [{ name: 'Montar' }] })])).problemas.join()).toMatch(/não há célula de trabalho ativa.*não há recurso ativo/);
	});
	test('trava os produtos que mudam, em ordem', async () => {
		const plano = await planejar([linha('1.1', { codigo: 'PCP-06' }), linha('1.1.1', { codigo: '4567', unit: 'M' })]);
		db.query.mockClear();
		await servico.travar(plano, { id: 't' });
		expect(db.query.mock.calls[0][0]).toMatch(/FOR UPDATE/);
		expect(db.query.mock.calls[0][1].replacements.codigos).toEqual([10, 30]);
	});
});

describe('parâmetros do cadastro de produtos e da produção', () => {
	const comRegras = (itens, regras) => servico.planejar({ pedido: 1, produto: 10, itens, regras });
	const niveis = [{ sigla: 'B', ativo: 'S' }];

	test('acha o produto também pela identificação 2 e pela referência', async () => {
		base.produtos = [PORTAO, { ...TUBO, sigla: 'UN', outro_cod: 'OC-1' }, QUADRO];
		base.referencias = [{ codigo: 30, referencia: 'REF-9' }, { codigo: 30, referencia: 'ref-9' }];
		const p = await planejar([linha('1'), linha('1.1', { codigo: 'OC-1' }), linha('1.2', { codigo: 'REF-9' })]);
		expect(p.linhas.map((l) => l.codigo)).toEqual([10, 20, 30]);
		expect(p.avisos).toEqual([]);
	});
	test('o código escolhido no parâmetro vem antes; sem ele, a ordem de sempre', async () => {
		base.produtos = [PORTAO, { ...QUADRO, codigo: 31, num_original: 'X-1', num_fabricante: '' }, { ...QUADRO, codigo: 32, num_original: '', num_fabricante: 'X-1' }, { ...QUADRO, codigo: 33, num_original: '', outro_cod: 'X-1' }];
		base.referencias = [{ codigo: 30, referencia: 'X-1' }];
		base.produtos.push(QUADRO);
		const achado = async (cod) => (await comRegras([linha('1'), linha('1.1', { codigo: 'X-1' })], { cod_prod_producao: cod })).linhas[1].codigo;
		expect([await achado(0), await achado(1), await achado(2), await achado(3), await achado(4)]).toEqual([31, 32, 31, 33, 30]);
	});
	test('base sem a tabela de referências continua importando; outro erro do banco não é escondido', async () => {
		const original = db.query.getMockImplementation();
		const falhar = (code) => db.query.mockImplementation(async (sql, o) => { if (/cad_prod_referencia/.test(sql)) throw Object.assign(new Error(code), { original: { code } }); return original(sql, o); });
		falhar('ER_NO_SUCH_TABLE');
		expect((await planejar([linha('1'), linha('1.1', { codigo: 'PCP-06' })])).problemas).toEqual([]);
		falhar('ER_LOCK_WAIT_TIMEOUT');
		await expect(planejar([linha('1'), linha('1.1', { codigo: 'PCP-06' })])).rejects.toThrow('ER_LOCK_WAIT_TIMEOUT');
	});
	test('produto novo: tipo, nível, M.P.T. e desconto gravados pelos parâmetros', async () => {
		const itens = [linha('1'), linha('1.1', { codigo: 'N-1' }), linha('1.1.1', { codigo: 'N-2' }), linha('1.2', { codigo: 'N-3', operacoes: [{ name: '1 - Corte' }] })];
		const p = await comRegras(itens, { nivel_padrao: 'B', niveis, mov_saldo_padrao: 'S', usar_desc_padrao: 'N' });
		expect(p.problemas).toEqual([]);
		expect(p.novos.map((n) => [n.tipo, n.nivel])).toEqual([[7, 'B'], [1, 'B'], [7, 'B']]);
		await servico.gravar(p, {}, {}, jest.fn(async () => null));
		const { r } = base.gravados.find((g) => /^INSERT INTO x_publico\.cad_prod /.test(g.sql));
		expect(r).toMatchObject({ TIPO: 7, NIVEL: 'B', MOV_SALDO: 'S', USAR_DESC: 'N', PRODUTO_SEM_GTIN: 'S' });
	});
	test('nível exigido: cria sem nível e avisa; sem produto novo não avisa', async () => {
		const regras = { exigir_nivel: true, nivel_padrao: '', niveis };
		const p = await comRegras([linha('1'), linha('1.1', { codigo: 'N-1' })], regras);
		expect(p.novos[0].nivel).toBe('');
		expect(p.avisos).toEqual([expect.stringContaining('sem o nível')]);
		expect((await comRegras([linha('1'), linha('1.1', { codigo: 'PCP-06' })], regras)).avisos).toEqual([]);
	});
	test('GTIN na NF-e: código inválido vai para a identificação 2; o válido fica e sai da marca "sem GTIN"', async () => {
		const p = await comRegras([linha('1'), linha('1.1', { codigo: 'N-1', codigo_sax: 'FAB-1' }), linha('1.2', { codigo: 'N-2', codigo_sax: '7891000100103' }), linha('1.3', { codigo: 'N-3', codigo_sax: 'N-3' })],
			{ validar_gtin: true, rotulo_identificacao_2: 'Desenho' });
		expect(p.novos.map((n) => [n.num_fabricante, n.outro_cod, n.sem_gtin])).toEqual([['', 'FAB-1', 'S'], ['7891000100103', '', 'N'], ['', '', 'S']]);
		expect(p.avisos).toEqual([expect.stringMatching(/^Posição 1\.1: .*Desenho$/)]);
	});
	test('código de barras repetido entre os novos: avisa ou impede', async () => {
		const itens = [linha('1'), linha('1.1', { codigo: 'N-1', codigo_sax: 'B-1' }), linha('1.2', { codigo: 'N-2', codigo_sax: 'b-1' })];
		const sim = await comRegras(itens, { barras_repetido: true });
		expect(sim.problemas).toEqual([]);
		expect(sim.avisos[0]).toContain('Posições 1.1, 1.2');
		expect((await comRegras(itens, { barras_repetido: false })).problemas[0]).toContain('Permitir código de barras repetido');
	});
	test('casas decimais: avisa e grava sem arredondar', async () => {
		base.produtos = [PORTAO, TUBO, { ...QUADRO, fracionavel: 'N' }];
		const p = await comRegras([linha('1'), linha('1.1', { codigo: '4567', unit: 'MM', qty: '12,5' }), linha('1.2', { codigo: 'PCP-06', qty: '0,5' })], { casas_qtde: 2 });
		expect(p.problemas).toEqual([]);
		expect(p.linhas[1].quantidade).toBe(0.0125);
		expect(p.avisos).toEqual([expect.stringContaining('não fracionável: 1.2 (0,5 PC)'), expect.stringContaining('mais de 2 casas decimais, o usado nesta empresa: 1.1 (0,0125 M)')]);
		expect((await comRegras([linha('1'), linha('1.1', { codigo: '4567', unit: 'MM', qty: '1250' })], { casas_qtde: 2 })).avisos).toEqual([]);
	});
});

describe('gravação', () => {
	test('mantém a linha do componente que continua, inclui o novo, apaga o que saiu e não mexe no custo', async () => {
		base.estrutura = [
			{ id: 1, produto: 10, subproduto: 30, quantidade: 1, origem: 'ESTRUTURA', descricao: 'Quadro soldado' },
			{ id: 2, produto: 10, subproduto: 77, quantidade: 4, origem: 'ESTRUTURA', descricao: 'Peça antiga' },
		];
		const plano = await planejar([linha('1.1', { codigo: '4567', unit: 'MM', qty: 500 }), linha('1.2', { codigo: 'PCP-06', qty: 2 })]);
		const r = await servico.gravar(plano, { id: 't' }, {}, jest.fn());
		const sqls = base.gravados.map((g) => g.sql);
		expect(base.gravados.find((g) => /SET SEQ = :seq/.test(g.sql)).r).toMatchObject({ id: 1, seq: 20, quantidade: 2 });
		expect(base.gravados.find((g) => /^INSERT INTO x_publico\.com_prod/.test(g.sql)).r).toMatchObject({ subproduto: 20, quantidade: 0.5, seq: 10 });
		expect(base.gravados.find((g) => /^DELETE/.test(g.sql)).r.ids).toEqual([2]);
		expect(sqls.join()).not.toMatch(/CUSTO/);
		expect(r).toMatchObject({ estruturas: 1, roteiros: 0, criados: [] });
		expect(r.logs[0]).toMatchObject({ tabela: 'cad_prod', registroId: 10, acao: 'A' });
	});
	test('a etapa que continua no roteiro mantém o código (ligação com as OPs já geradas)', async () => {
		roteiros.roteiroProprio.mockResolvedValue({ codigo: 3, numero: 1 });
		roteiros.etapasDoRoteiro.mockResolvedValue([{ codigo: 70, descricao: 'CORTE', cod_celula_ter: 1, cod_recurso: 5, tempo_prev: '00:05:00' }]);
		const plano = await planejar([linha('1.1', { codigo: 'PCP-06', operacoes: [{ name: '1 - Corte', tempo: '1' }, { name: '2 - Solda' }] })]);
		const salvar = jest.fn(async () => ({ tabela: 'operacoes' }));
		const r = await servico.gravar(plano, {}, {}, salvar);
		expect(salvar.mock.calls[0][0]).toBe(30);
		expect(salvar.mock.calls[0][1].map((e) => [e.codigo, e.tempo])).toEqual([[70, '01:00:00'], [0, '00:01:00']]);
		expect(r.logs.some((l) => l.tabela === 'operacoes')).toBe(true);
	});
});
