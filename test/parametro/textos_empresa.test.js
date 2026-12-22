/*
 * Parâmetros e Configurações > Configurações: textos por empresa (declaração 099.01, recibo 326.01, termo 334.01 e
 * holerite 140.01), índice dos produtos indexados (066.01), notificação de tarefas (412.01) e a impressão do recibo
 * (071.01) e do holerite (138.01) com o texto configurado. Sem banco (dados fictícios).
 * Rodar: npx jest test/parametro/textos_empresa.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn((f) => f({})) }));
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => 0, porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S', verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => Number(f) === 1), permitidas: jest.fn(async () => [1]) }));
jest.mock('../../services/parametro/empresa', () => ({ liberada: jest.fn(async (req, f) => f === 1) }));
jest.mock('../../services/financeiro/holerite/consulta', () => ({ lerOuFalhar: jest.fn() }));
jest.mock('../../controllers/financeiro/contas_receber_acoes', () => ({ _interno: { extenso: () => '' } }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const consultaHolerite = require('../../services/financeiro/holerite/consulta');
const regras = require('../../services/parametro/textos_empresa/regras');
const tags = require('../../services/parametro/textos_empresa/tags');
const valores = require('../../services/parametro/textos_empresa/valores');
const servico = require('../../services/parametro/textos_empresa');
const textos = require('../../controllers/parametro/textos_empresa');
const indice = require('../../controllers/parametro/indice_produtos');
const notificacao = require('../../controllers/parametro/notificacao_tarefa');
const recibo = require('../../controllers/financeiro/recibo_avulso');
const holerite = require('../../controllers/financeiro/holerite');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
async function chamar(acao, { params = {}, query = {}, body = {} } = {}) {
	const res = resposta();
	await acao({ params, query, body, userId: 9, headers: {} }, res);
	return res;
}
const erroMysql = (errno) => Object.assign(new Error('mysql'), { original: { errno } });
const gravacoes = () => principal.query.mock.calls.filter(([sql]) => /^(UPDATE|INSERT|DELETE)/.test(sql));

beforeEach(() => {
	jest.clearAllMocks();
	principal.query.mockImplementation(async () => []);
	helper.verificarPermissao.mockImplementation(async () => true);
	jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('permissões', () => {
	const doc = (documento) => ({ params: { documento, filial: '1' }, body: { forma: 'H', texto: 'x' } });
	test.each([
		...[['declaracao', '099.01'], ['recibo', '326.01'], ['termo', '334.01'], ['holerite', '140.01']]
			.flatMap(([d, p]) => ['opcoes', 'previa', 'read', 'update'].map((r) => [`${r} ${d}`, textos[r], p, doc(d)])),
		['ler índice', indice.read, '066.01', {}], ['gravar índice', indice.update, '066.01', { body: { indice: 2 } }],
		...['index', 'opcoes', 'previa', 'read', 'create', 'update', 'delete'].map((r) => [`notificação ${r}`, notificacao[r], '412.01', { params: { id: '1' } }]),
		['modelo do recibo', recibo.modelo, '071.01', { query: { empresa: 1 } }], ['documento do recibo', recibo.documento, '071.01', { body: { empresa: 1 } }],
		['impressão do holerite', holerite.impressao, '138.01', { params: { id: 1 }, query: { empresa: 1 } }],
	])('%s sem permissão responde 403', async (_, acao, codigo, req) => {
		helper.verificarPermissao.mockImplementation(async (p) => p !== codigo);
		const res = await chamar(acao, req);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe(codigo);
		expect(res.corpo.message).toContain(codigo);
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('documento desconhecido (e nome herdado de Object) responde 404', async () => {
		for (const documento of ['boleto', 'constructor']) expect((await chamar(textos.read, { params: { documento, filial: '1' } })).statusCode).toBe(404);
	});

	test('empresa não liberada não é lida, gravada nem usada na impressão', async () => {
		const params = { documento: 'recibo', filial: '2' };
		expect((await chamar(textos.read, { params })).statusCode).toBe(404);
		expect((await chamar(textos.update, { params, body: { forma: 'H', texto: 'x' } })).statusCode).toBe(404);
		expect((await chamar(recibo.documento, { body: { empresa: 2 } })).statusCode).toBe(422);
		expect((await chamar(recibo.modelo, { query: { empresa: 2 } })).corpo.configurado).toBe(false);
		expect((await chamar(holerite.impressao, { params: { id: 1 }, query: { empresa: 2 } })).statusCode).toBe(422);
		expect(principal.query).not.toHaveBeenCalled();
	});
});

describe('texto do desktop', () => {
	test('aspas, barra, acentos, travessão e quebra de linha vão e voltam do banco', () => {
		const texto = '<p class="a">Ação – C:\\x</p>\n»A1[000] €';
		const banco = regras.paraBanco(texto);
		expect(banco.includes(Buffer.from([0x0d, 0x0a]))).toBe(true);
		expect(banco[banco.length - 1]).toBe(0x80);
		expect(banco.toString('latin1')).toContain('class=¤a¤');
		expect(regras.doBanco(banco)).toBe(texto);
	});

	test('texto gravado em UTF-8 também é lido', () => {
		expect(regras.doBanco(Buffer.from('»A1[000] ação', 'utf8'))).toBe('»A1[000] ação');
	});

	test('emoji e texto acima do blob são recusados antes de gravar', () => {
		expect(regras.problemas({ forma: 'H', texto: 'ok 😀?' })[0]).toContain('😀');
		expect(regras.problemas({ forma: 'H', texto: 'a'.repeat(65536) })[0]).toContain('64 KB');
		expect(regras.problemas({ forma: 'H', texto: 'a'.repeat(65535) })).toEqual([]);
		expect(regras.problemas({ forma: 'X', texto: '' })).toHaveLength(1);
	});
});

describe('tags', () => {
	const direita = new Set(['A0']);
	test('largura: textos à esquerda, valores à direita, cortado no tamanho', () => {
		expect(regras.aplicar('[»A1[010]][»A0[010]]', { A1: 'abc', A0: '1,00' }, { direita })).toBe('[abc       ][      1,00]');
		expect(regras.aplicar('»A1[002]', { A1: 'abc' })).toBe('ab');
	});

	test('espaços que completam a tag saem com ela; sem eles, o texto seguinte fica', () => {
		expect(regras.aplicar('»A1[012]    |', { A1: 'abc' })).toBe('abc         |');
		expect(regras.aplicar('»A1[012] fim', { A1: 'abc' })).toBe('abc          fim');
	});

	test('HTML escapa os valores e quebra linha; tag desconhecida fica como está', () => {
		expect(regras.aplicar('<b>»A1[000]</b> »Z9[000]', { A1: 'A & <B>\nC' }, { forma: 'H' })).toBe('<b>A &amp; &lt;B&gt;<br>C</b> »Z9[000]');
	});

	test('código em minúscula vale (a lista do desktop traz »c9)', () => {
		expect(regras.aplicar('»c9[000]', { C9: '3' })).toBe('3');
	});

	test('códigos nas posições do desktop', () => {
		const rotulo = (doc, codigo) => tags.grupos[doc].flatMap((g) => g.tags).find(([c]) => c === codigo)[1];
		expect(rotulo('declaracao', 'B3')).toBe('E-mail');
		expect(rotulo('declaracao', 'C5')).toContain('por extenso');
		expect(rotulo('recibo', 'B0')).toBe('CEP');
		expect(rotulo('recibo', 'D1')).toBe('E-mail');
		expect(rotulo('termo', 'C0')).toContain('ABERTURA');
		expect(rotulo('holerite', 'H6')).toBe('Desconto (10)');
		expect(rotulo('holerite', 'I8')).toBe('Valor líquido');
		expect(rotulo('holerite', 'K0')).toBe('E-mail');
		expect(rotulo('notificacao_tarefa', 'D07')).toBe('E-mail');
		for (const grupos of Object.values(tags.grupos)) { const c = tags.codigos(grupos); expect(new Set(c).size).toBe(c.length); }
	});

	test('holerite: repete a linha do item, preenche as posições fixas e tira os comandos da impressora', () => {
		const h = { funcionario: 5, funcionario_nome: 'ANA', numero: 7, itens: [{ item: 1, evento: 1, descricao: 'SALÁRIO', referencia: '30', vencimento: 1000, desconto: 0 }, { item: 2, evento: 9, descricao: 'INSS', referencia: '', vencimento: 0, desconto: 75.5 }] };
		const d = valores.holerite(h, {});
		const texto = '»»[LCON]»A1[000]\n»»[ITEM]\n»B3[000]=»B5[000]/»B6[000];\n»B9[000] »C5[000] [»D1[000]] »H7[000]';
		expect(servico.preencher('holerite', { forma: 'M', texto }, d.valores, d.itens)).toBe('ANA\nSALÁRIO=1.000,00/;\nINSS=/75,50;\nSALÁRIO INSS [] 7');
	});

	test('prévia: dados de exemplo sem sobrar tag no texto sugerido, e as tags que não existem são avisadas', () => {
		for (const tipo of Object.keys(tags.grupos)) {
			const p = servico.previa(tipo, { forma: 'H', texto: servico.modelos[tipo] });
			expect(p.texto).not.toContain('»');
			expect(p.tags_desconhecidas).toEqual([]);
		}
		expect(servico.previa('recibo', { forma: 'M', texto: '»Z9[000] »A2[000]' }).tags_desconhecidas).toEqual(['Z9']);
	});
});

describe('gravação do texto da empresa', () => {
	const linha = (texto, extra = {}) => ({ texto: regras.paraBanco(texto), forma: 'H', ...extra });
	test('grava nas colunas do documento, em cp1252, dentro da transação, e registra no log', async () => {
		let lidas = 0;
		principal.query.mockImplementation(async (sql) => (sql.startsWith('SELECT') ? [linha(lidas++ ? 'novo "x"' : 'velho', { formulario_razao: 'N' })] : []));
		const res = await chamar(textos.update, { params: { documento: 'recibo', filial: '1' }, body: { forma: 'M', texto: 'novo "x"', formulario_razao: true } });
		expect(res.statusCode).toBe(200);
		expect(principal.query.mock.calls[0][0]).toContain('FOR UPDATE');
		const [[sql, { replacements }]] = gravacoes();
		expect(sql).toBe('UPDATE empresas SET FORMA_RECIBO = :forma, CONFIG_RECIBO = :texto, RAZAO_RECIBO = :formulario_razao WHERE FILIAL = :filial');
		expect(replacements).toMatchObject({ forma: 'M', formulario_razao: 'S', filial: 1 });
		expect(replacements.texto.toString('latin1')).toBe('novo ¤x¤');
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ tabela: 'empresas_recibo', registroId: 1, acao: 'A', antes: { texto: 'velho' }, depois: { texto: 'novo "x"' } });
	});

	test('formulário razão só com a matricial; texto em branco deixa a empresa sem configuração', async () => {
		principal.query.mockImplementation(async (sql) => (sql.startsWith('SELECT') ? [linha('', { formulario_razao: 'N' })] : []));
		const res = await chamar(textos.update, { params: { documento: 'recibo', filial: '1' }, body: { forma: 'H', texto: ' \n ', formulario_razao: true } });
		expect(gravacoes()[0][1].replacements).toMatchObject({ formulario_razao: 'N' });
		expect(gravacoes()[0][1].replacements.texto).toHaveLength(0);
		expect(res.corpo.configurado).toBe(false);
	});

	test('formato inválido responde 422 sem gravar; base sem as colunas responde 409', async () => {
		const params = { documento: 'termo', filial: '1' };
		expect((await chamar(textos.update, { params, body: { texto: 'x' } })).statusCode).toBe(422);
		expect(gravacoes()).toHaveLength(0);
		principal.query.mockRejectedValue(erroMysql(1054));
		expect((await chamar(textos.read, { params })).statusCode).toBe(409);
	});
});

describe('índice dos produtos indexados', () => {
	test('zero, negativo, texto, vazio e acima do campo respondem 422', async () => {
		for (const v of [0, -1, 'abc', '', null, undefined, 0.0001, 10000, [2]]) expect((await chamar(indice.update, { body: { indice: v } })).statusCode).toBe(422);
		expect(gravacoes()).toHaveLength(0);
	});

	test('grava com três casas e registra antes e depois', async () => {
		principal.query.mockImplementation(async (sql) => (sql.includes('COUNT(*)') ? [{ total: 3 }] : sql.startsWith('SELECT') ? [{ indice: '1.0000000' }] : []));
		const res = await chamar(indice.update, { body: { indice: 1.23456 } });
		expect(gravacoes()[0][1].replacements).toEqual({ indice: 1.235 });
		expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ antes: { indice: 1 }, depois: { indice: 1.235 } });
		expect(res.corpo.produtos_indexados).toBe(3);
	});
});

describe('notificação de tarefas', () => {
	const gravado = { id: 4, descricao: 'Lote', forma: 'H', texto: regras.paraBanco('Olá, »D02[000]') };
	test('inclui, altera e exclui com o log de cada ação', async () => {
		principal.query.mockImplementation(async (sql) => (sql.startsWith('INSERT') ? [4, 1] : sql.startsWith('SELECT') ? [gravado] : []));
		const body = { descricao: ' Lote  novo ', forma: 'h', texto: 'Olá' };
		expect((await chamar(notificacao.create, { body })).statusCode).toBe(201);
		expect(gravacoes()[0][1].replacements).toMatchObject({ descricao: 'Lote novo', forma: 'H' });
		expect((await chamar(notificacao.update, { params: { id: '4' }, body })).corpo.texto).toBe('Olá, »D02[000]');
		expect((await chamar(notificacao.delete, { params: { id: '4' } })).corpo.excluido).toBe(4);
		expect(auditoria.registrar.mock.calls.map(([, l]) => l.acao)).toEqual(['I', 'A', 'E']);
	});

	test('sem descrição ou texto responde 422; inexistente, 404; base sem a tabela, 409', async () => {
		const r = await chamar(notificacao.create, { body: { forma: 'H' } });
		expect([r.statusCode, r.corpo.erros.length]).toEqual([422, 2]);
		expect((await chamar(notificacao.delete, { params: { id: '99' } })).statusCode).toBe(404);
		expect(gravacoes()).toHaveLength(0);
		principal.query.mockRejectedValue(erroMysql(1146));
		expect((await chamar(notificacao.index)).statusCode).toBe(409);
	});

	test('curinga digitado na busca vale como texto', async () => {
		await chamar(notificacao.index, { query: { texto: '50%' } });
		expect(principal.query.mock.calls[0][1].replacements).toEqual({ parte: '%50\\%%', codigo: 0 });
	});

	test('prévia usa as tags de três caracteres', async () => {
		const r = await chamar(notificacao.previa, { body: { forma: 'H', texto: '»D02[000] / »A06[000] / »A1[000]' } });
		expect(r.corpo.texto).toBe('COLABORADOR / 01/03/2026 / »A1[000]');
	});
});

describe('impressão com o texto configurado', () => {
	const empresas = (texto, forma = 'H') => async (sql) => (sql.includes('CONFIG_') ? [{ texto: regras.paraBanco(texto), forma }] : sql.includes('RAZAO_SOCIAL razao') ? [{ razao: 'EMPRESA X', cidade: 'CIDADE' }] : []);
	const dados = { empresa: 1, valor: 1234.5, extenso: 'mil...', referente: 'serviço', data: '05/03/2026', data_extenso: '5 de março de 2026', pagador: { nome: 'JOSÉ & CIA', cep: '87000-000' }, recebedor: { nome: 'EMPRESA X' } };

	test('recibo: dados da tela e da empresa nas tags', async () => {
		principal.query.mockImplementation(empresas('»A0[000]|»A3[000]|»B0[000]|»B1[000]|»C0[000]|»C6[000]|»D3[000]'));
		const res = await chamar(recibo.documento, { body: dados });
		expect(res.corpo).toEqual({ forma: 'H', texto: '1.234,50|JOSÉ &amp; CIA|87000-000|EMPRESA X|EMPRESA X|CIDADE|5 de março de 2026' });
	});

	test('recibo sem texto configurado: a tela fica sabendo e o documento responde 422', async () => {
		principal.query.mockImplementation(empresas(''));
		expect((await chamar(recibo.modelo, { query: { empresa: '1' } })).corpo.configurado).toBe(false);
		expect((await chamar(recibo.documento, { body: dados })).statusCode).toBe(422);
	});

	test('holerite: texto da empresa ou, sem ele, o sugerido', async () => {
		consultaHolerite.lerOuFalhar.mockResolvedValue({ numero: 7, funcionario: 5, funcionario_nome: 'ANA', competencia: '02/2026', liquido: 900, itens: [] });
		principal.query.mockImplementation(empresas('»H9[000] »I8[000]', 'M'));
		expect((await chamar(holerite.impressao, { params: { id: 7 }, query: { empresa: '1' } })).corpo).toEqual({ numero: 7, configurado: true, forma: 'M', texto: '02/2026 900,00' });
		principal.query.mockImplementation(empresas(''));
		const { corpo } = await chamar(holerite.impressao, { params: { id: 7 }, query: { empresa: '1' } });
		expect([corpo.configurado, corpo.forma]).toEqual([false, 'H']);
		expect(corpo.texto).toContain('5 - ANA');
		expect(corpo.texto).not.toContain('»');
	});
});
