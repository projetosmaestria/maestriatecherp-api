/*
 * Tabela IBPT: leitura do arquivo, prévia, troca da tabela, situação e permissões. Sem banco.
 * Rodar: npx jest test/parametro/ibpt
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));

const XLSX = require('xlsx');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const leitor = require('../../services/parametro/ibpt/leitor');
const servico = require('../../services/parametro/ibpt');
const controller = require('../../controllers/parametro/ibpt');
const filtros = require('../../controllers/parametro/ibpt_filtros');
const { ASSUNTOS } = require('../../utils/parametros_catalogo');

const CABECALHO = 'codigo;ex;tipo;descricao;nacionalfederal;importadosfederal;estadual;municipal;vigenciainicio;vigenciafim;chave;versao;fonte';
const FIM = 'ABC123;26.2.A;IBPT/empresometro.com.br';
const linha = (inicio, vigencia = '01/12/2026;31/01/2099') => `${inicio};${vigencia};${FIM}`;
const CSV = [CABECALHO, linha('01012100;;0;"Cavalos; reprodutores";4.20;6.20;12.00;0.00'), linha('101011000;;1;Tubo 1/2" de aço;13.45;15.45;0.00;3.96'), linha('0107;;2;Suporte técnico;13.45;15.45;0.00;4.54')].join('\r\n');
const b64 = (t, codificacao = 'utf8') => Buffer.from(t, codificacao).toString('base64');
const arquivo = (conteudo = CSV, nome = 'TabelaIBPTaxSC26.2.A.csv') => ({ nome, conteudo: b64(conteudo) });
const erroDe = (f) => { try { f(); } catch (e) { return e; } return null; };

// Banco falso: tabela atual, última importação e o que foi gravado
let atual; let ultima; let comandos; let falhar;
beforeEach(() => {
	jest.clearAllMocks();
	[atual, ultima, comandos, falhar] = [[], null, [], null];
	helper.verificarPermissao.mockResolvedValue(true);
	publico.transaction.mockImplementation((f) => f('TX'));
	publico.query.mockImplementation(async (sql, opcoes = {}) => {
		if (falhar && falhar.quando.test(sql)) throw falhar.erro;
		if (/^\s*(INSERT|DELETE|UPDATE)/.test(sql)) { comandos.push({ sql, ...opcoes }); return /ibpt_importacao \(/.test(sql) ? [55, 1] : [0, 0]; }
		if (/\.empresas/.test(sql)) return [{ uf: 'SC' }];
		if (/FROM ibpt_importacao/.test(sql)) return ultima ? [ultima] : [];
		if (/MIN\(ID\)/.test(sql)) return [{ primeiro: 100 }];
		if (/GROUP BY TABELA/.test(sql)) return [0, 1, 2].map((tipo) => ({ tipo, qtd: atual.filter((i) => i.tabela === tipo).length }));
		if (/TABELA tabela/.test(sql)) return atual;
		if (/COUNT\(\*\)/.test(sql)) return [{ total: 3 }];
		return [];
	});
});
const chamar = async (acao, req = {}) => {
	const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(c) { this.corpo = c; return this; } };
	await controller[acao]({ userId: 7, params: {}, query: {}, body: {}, ...req }, res);
	return res;
};
const gravou = (padrao) => comandos.some((c) => padrao.test(c.sql));

describe('leitura do arquivo', () => {
	test('CSV do IBPT: UF pelo nome, versão, vigência, aspas e polegadas', () => {
		const a = leitor.ler(arquivo());
		expect(a).toMatchObject({ formato: 'CSV_IBPT', uf: 'SC', versao: '26.2.A', chave: 'ABC123', vigencia_inicio: '2026-12-01', vigencia_fim: '2099-01-31' });
		expect(a.itens).toEqual([
			{ tabela: 0, codigo: 1012100, ex: 0, descricao: 'Cavalos; reprodutores', nacional: 4.2, importado: 6.2, estadual: 12, municipal: 0 },
			{ tabela: 1, codigo: 101011000, ex: 0, descricao: 'Tubo 1/2" de aço', nacional: 13.45, importado: 15.45, estadual: 0, municipal: 3.96 },
			{ tabela: 2, codigo: 107, ex: 0, descricao: 'Suporte técnico', nacional: 13.45, importado: 15.45, estadual: 0, municipal: 4.54 },
		]);
	});
	test('CSV em latin1 mantém os acentos', () => {
		expect(leitor.ler({ nome: 'x.csv', conteudo: b64(CSV, 'latin1') }).itens[2].descricao).toBe('Suporte técnico');
	});
	test('planilha com as 8 colunas do desktop, com qualquer cabeçalho', () => {
		const aba = XLSX.utils.aoa_to_sheet([['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], [1012100, 0, 0, 'Cavalos', 4.2, 6.2, 12, 0], [107, '', 2, 'Suporte', '13,45', '15,45', '', 4.54]]);
		const livro = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(livro, aba, 'IBPT');
		const a = leitor.ler({ nome: 'ibpt.xlsx', conteudo: XLSX.write(livro, { type: 'base64', bookType: 'xlsx' }) });
		expect(a).toMatchObject({ formato: 'PLANILHA', uf: '', versao: '', vigencia_fim: null });
		expect(a.itens.map((i) => [i.codigo, i.nacional, i.estadual])).toEqual([[1012100, 4.2, 12], [107, 13.45, 0]]);
	});
	test('devolve todos os problemas, com a linha', () => {
		const e = erroDe(() => leitor.ler(arquivo([CABECALHO, linha('X1;;0;a;1;1;1;0'), linha('01012100;;5;a;1;1;1;0'), linha('01012100;;0;a;;1;1;0'), linha('01012100;;0;a;101;1;1;0')].join('\n'))));
		expect(e.erros).toEqual([expect.stringMatching(/^Linha 2: código/), expect.stringMatching(/^Linha 3: tipo/), expect.stringMatching(/^Linha 4: percentual federal \(nacional\)/), expect.stringMatching(/^Linha 5: percentual/)]);
	});
	test('repetido igual entra uma vez; com percentual diferente é problema', () => {
		const item = '01012100;;0;a;1;1;1;0';
		expect(leitor.ler(arquivo([CABECALHO, linha(item), linha(item)].join('\n')))).toMatchObject({ repetidos: 1, itens: [{ codigo: 1012100 }] });
		expect(erroDe(() => leitor.ler(arquivo([CABECALHO, linha(item), linha('01012100;;0;a;2;1;1;0')].join('\n')))).erros[0]).toContain('percentuais diferentes');
	});
	test.each([['vazio', ''], ['outro arquivo', 'nome;telefone\nAna;123'], ['só o cabeçalho', CABECALHO]])('%s é recusado', (nome, conteudo) => {
		expect(erroDe(() => leitor.ler(arquivo(conteudo)))).toBeInstanceOf(leitor.ErroArquivo);
	});
	test('mistura de versões é recusada', () => {
		expect(erroDe(() => leitor.ler(arquivo(CSV.replace('26.2.A', '26.1.B')))).message).toContain('mistura versões');
	});
});

describe('prévia', () => {
	test('compara com a tabela atual e não grava', async () => {
		atual = [{ tabela: 0, codigo: 1012100, ex: 0, nacional: 4.2, importado: 6.2, estadual: 17, municipal: 0 }, { tabela: 2, codigo: 107, ex: 0, nacional: 13.45, importado: 15.45, estadual: 0, municipal: 4.54 }, { tabela: 0, codigo: 9, ex: 0, nacional: 1, importado: 1, estadual: 1, municipal: 1 }];
		const r = await servico.conferir(arquivo());
		expect(r).toMatchObject({ uf: 'SC', total: 3, avisos: [], comparacao: { incluidos: 1, alterados: 1, iguais: 1, retirados: 1 } });
		expect(r.itens).toBeUndefined();
		expect(comandos).toEqual([]);
	});
	test('avisa tabela vencida e de outra UF', async () => {
		const { avisos } = await servico.conferir(arquivo(CSV.replaceAll('01/12/2026;31/01/2099', '01/01/2020;31/03/2020'), 'TabelaIBPTaxPR20.1.A.csv'));
		expect(avisos).toEqual([expect.stringContaining('31/03/2020'), expect.stringContaining('de PR')]);
	});
});

describe('importação', () => {
	test('troca tudo numa transação: registra, apaga e grava, com auditoria', async () => {
		const res = await chamar('importar', { body: arquivo() });
		expect(res).toMatchObject({ codigo: 200, corpo: { id: 55, total: 3 } });
		expect(comandos.map((c) => c.sql.trim().split(/\s+/).slice(0, 3).join(' '))).toEqual(['INSERT INTO ibpt_importacao', 'DELETE FROM ibpt', 'INSERT INTO ibpt', 'UPDATE ibpt_importacao SET']);
		expect(comandos.every((c) => c.transaction === 'TX')).toBe(true);
		expect(comandos[2].replacements.slice(0, 8)).toEqual([1012100, 0, 0, 'Cavalos; reprodutores', 4.2, 6.2, 12, 0]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'ibpt', acao: 'A', depois: expect.objectContaining({ uf: 'SC', versao: '26.2.A', ncm: 1, nbs: 1, servicos: 1 }) }));
	});
	test('sem UF e sem vigência: 422 com os dois problemas, sem gravar', async () => {
		const csv = CSV.replace(/;01\/12\/2026;31\/01\/2099/g, ';;');
		const res = await chamar('importar', { body: arquivo(csv, 'tabela.csv') });
		expect(res).toMatchObject({ codigo: 422, corpo: { erros: [expect.stringContaining('UF'), expect.stringContaining('vigência')] } });
		expect(comandos).toEqual([]);
		expect((await chamar('importar', { body: { ...arquivo(csv, 'tabela.csv'), uf: 'pr', vigencia_fim: '2099-01-31' } })).codigo).toBe(200);
	});
	test('arquivo bem menor que a tabela atual pede confirmação', async () => {
		atual = Array.from({ length: 10 }, (_, i) => ({ tabela: 0, codigo: i, ex: 0, nacional: 1, importado: 1, estadual: 1, municipal: 0 }));
		expect(await chamar('importar', { body: arquivo() })).toMatchObject({ codigo: 409, corpo: { codigo: 'reducao' } });
		expect(comandos).toEqual([]);
		expect((await chamar('importar', { body: { ...arquivo(), confirmar_reducao: 'S' } })).codigo).toBe(200);
	});
	test('base sem o script: 409 e a tabela não é apagada', async () => {
		falhar = { quando: /INSERT INTO ibpt_importacao/, erro: Object.assign(new Error('x'), { original: { errno: 1146 } }) };
		expect((await chamar('importar', { body: arquivo() })).codigo).toBe(409);
		expect(gravou(/DELETE/)).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
	test('arquivo inválido: 422 com as linhas', async () => {
		expect(await chamar('importar', { body: arquivo([CABECALHO, linha('X;;0;a;1;1;1;0')].join('\n')) })).toMatchObject({ codigo: 422, corpo: { linhas: [expect.stringContaining('Linha 2')] } });
	});
});

describe('situação', () => {
	const importacao = { id: 1, uf: 'SC', primeiro_id: 100, dias: 30, dias_inicio: -10 };
	beforeEach(() => { atual = [{ tabela: 0 }]; });
	test.each([
		['VIGENTE', {}], ['A_VENCER', { dias: 15 }], ['VENCIDA', { dias: -1 }], ['FUTURA', { dias_inicio: 3 }], ['SEM_VIGENCIA', { dias: null }],
	])('%s', async (esperada, mudanca) => {
		ultima = { ...importacao, ...mudanca };
		expect(await servico.situacao()).toMatchObject({ situacao: esperada, trocada_fora: false });
	});
	test('trocada no desktop depois: vigência desconhecida', async () => {
		ultima = { ...importacao, primeiro_id: 5 };
		expect(await servico.situacao()).toMatchObject({ situacao: 'SEM_REGISTRO', trocada_fora: true, importacao: null });
	});
	test('sem importação e vazia', async () => {
		expect((await servico.situacao()).situacao).toBe('SEM_REGISTRO');
		atual = [];
		expect((await servico.situacao()).situacao).toBe('VAZIA');
	});
});

test.each([['index', '1072.01'], ['filtros', '1072.01'], ['situacao', '1072.01'], ['importacoes', '1072.01'], ['conferir', '1072.02'], ['importar', '1072.02']])('%s exige %s', async (acao, codigo) => {
	helper.verificarPermissao.mockResolvedValue(false);
	expect(await chamar(acao, { body: arquivo() })).toMatchObject({ codigo: 403, corpo: { permissao: codigo, message: expect.stringContaining('1072 - Tabela IBPT') } });
	expect(publico.query).not.toHaveBeenCalled();
	expect(auditoria.registrar).not.toHaveBeenCalled();
});

test('listagem: código com pontos, tipo e filtro avançado inválido', async () => {
	await chamar('index', { query: { texto: '0101.21', tipo: '0', somente_total: '1' } });
	expect(publico.query.mock.calls[0][1].replacements).toMatchObject({ codigo: '010121%', tipo: 0 });
	expect((await chamar('index', { query: { avancado: '{"op":"E","itens":[{"campo":"senha","operador":"igual","valor":1}]}' } })).codigo).toBe(422);
});

test('colunas e campos alinhados; parâmetros da empresa no catálogo', () => {
	expect(Object.keys(filtros.colunas()).sort()).toEqual(Object.keys(filtros.campos()).sort());
	expect(Object.keys(ASSUNTOS.ibpt.empresa)).toEqual(['IMPRIMIR_IBPT_PESSOA', 'IMPRIMIR_IBPT_CONSUMIDOR_FINAL', 'IMPRIMIR_IBPT_ZERADO']);
});
