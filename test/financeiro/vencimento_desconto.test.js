/*
 * Testes do cadastro de vencimentos/descontos (services/financeiro/vencimento_desconto e o controller), sem banco,
 * com o banco falso de test/financeiro/banco_falso.js: leitura e conferência do formulário, busca e listagem com os
 * códigos nos sistemas de folha, gravação numa transação (descrição repetida, sistema inexistente, código ligado a
 * outro evento), exclusão tudo ou nada e as permissões do item 139.
 * Rodar: npx jest test/financeiro/vencimento_desconto.test.js
 */
jest.mock('../../utils/banco_empresa', () => {
	const caches = [];
	return {
		banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
		chave: () => 'x',
		porEmpresa: (f) => { const c = { v: f() }; caches.push([c, f]); return () => c.v; },
		__reset: () => caches.forEach(([c, f]) => { c.v = f(); }),
	};
});
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: jest.fn((t, rotina) => rotina(t || 'T')),
		__falso: falso,
	};
});
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`, query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	verificarCodificarPk: (v) => v,
	verificarDecodificarPk: (v) => v,
	verificarPermissao: jest.fn(async () => true),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const bancoEmpresa = require('../../utils/banco_empresa');
const b = require('../../services/financeiro/baixa/banco');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const regras = require('../../services/financeiro/vencimento_desconto/regras');
const consulta = require('../../services/financeiro/vencimento_desconto/consulta');
const gravacao = require('../../services/financeiro/vencimento_desconto/gravacao');
const controller = require('../../controllers/financeiro/vencimento_desconto');

const falso = b.__falso;

beforeEach(() => {
	falso.limpar();
	jest.clearAllMocks();
	bancoEmpresa.__reset();
	helper.verificarPermissao.mockImplementation(async () => true);
});

/**
 * Banco falso com eventos { codigo: { descricao, tipo, referencia, holerites } }, códigos nos sistemas
 * [{ evento, codigo, descricao, sistema }] e sistemas { id: nome }.
 */
function cenario({ eventos = {}, itens = [], sistemas = { 1: 'PHOLHA', 2: 'DOMINIO' }, tabelas = ['cad_venc_desc', 'itens_planilhaholerit', 'sistema_folha', 'itens_holerite'] } = {}) {
	falso.quando(/SHOW TABLES FROM fin LIKE/, (repl, sql) => (tabelas.includes(sql.match(/LIKE '(\w+)'/)[1]) ? [{ t: 1 }] : []));
	falso.quando(/FOR UPDATE/, (repl) => [].concat(repl.codigo ?? repl.codigos).filter((c) => eventos[c]).map((c) => ({ CODIGO: c })));
	falso.quando(/holerites FROM fin\.cad_venc_desc v WHERE v\.CODIGO = :codigo/, (repl) => {
		const e = eventos[repl.codigo];
		return e ? [{ codigo: repl.codigo, descricao: e.descricao, referencia: e.referencia || '', tipo: e.tipo || 'V', holerites: e.holerites || 0 }] : [];
	});
	falso.quando(/FROM fin\.itens_planilhaholerit i LEFT JOIN fin\.sistema_folha s/, (repl) => itens
		.filter((i) => repl.codigos.includes(i.evento))
		.map((i) => ({
			...i, sistema_nome: sistemas[i.sistema] || '',
			outros: itens.filter((o) => o.codigo === i.codigo && o.sistema === i.sistema && o.evento !== i.evento)
				.map((o) => `${o.evento}\u0001${(eventos[o.evento] || {}).descricao || ''}`).join('\u0002') || null,
		})));
	falso.quando(/UPPER\(TRIM\(DESCRICAO\)\) = :descricao/, (repl) => Object.entries(eventos)
		.filter(([c, e]) => e.descricao.toUpperCase() === repl.descricao && Number(c) !== repl.codigo).map(([c]) => ({ codigo: Number(c) })));
	falso.quando(/SELECT ID id FROM fin\.sistema_folha WHERE ID IN/, (repl) => repl.ids.filter((id) => sistemas[id]).map((id) => ({ id })));
	falso.quando(/evento_nome/, (repl) => itens
		.filter((o) => o.evento !== repl.codigo && Object.keys(repl).some((k) => /^c\d+$/.test(k) && repl[k] === o.codigo && repl[`s${k.slice(1)}`] === o.sistema))
		.map((o) => ({ codigo: o.codigo, sistema: o.sistema, evento: o.evento, evento_nome: eventos[o.evento].descricao, sistema_nome: sistemas[o.sistema] })));
}

const corpo = (extra = {}) => ({
	descricao: ' salário  base ', referencia: '30', tipo: 'V',
	referencias: [{ codigo: '0001', descricao: 'salario', sistema: 1 }], ...extra,
});

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((c) => { res.corpo = c; return res; });
	return res;
}

describe('regras', () => {
	test('normaliza em maiúsculas, sem espaços sobrando, e decodifica o sistema', () => {
		const d = regras.normalizar(corpo({ tipo: '' }));
		expect(d).toEqual({ descricao: 'SALÁRIO BASE', referencia: '30', tipo: 'V', referencias: [{ codigo: '0001', descricao: 'SALARIO', sistema: 1 }] });
	});

	test('confere obrigatórios, limites, tipo e código repetido no mesmo sistema', () => {
		const erros = regras.validar(regras.normalizar({
			descricao: 'X'.repeat(51), referencia: '12345678901', tipo: 'Z',
			referencias: [{ codigo: '1', descricao: 'A', sistema: 1 }, { codigo: '1', descricao: 'B', sistema: 1 }, { codigo: '', descricao: '', sistema: 0 }],
		}));
		expect(erros).toEqual(expect.arrayContaining([
			'A descrição deve ter até 50 caracteres.',
			'A referência deve ter até 10 caracteres.',
			'Escolha se é vencimento ou desconto.',
			'O código 1 aparece duas vezes para o mesmo sistema de folha.',
			'Código de sistema da linha 3: informe o código no sistema de folha.',
			'Código de sistema da linha 3: escolha o sistema de folha.',
		]));
		expect(regras.validar(regras.normalizar({ descricao: '' }))).toEqual(['Informe a descrição do vencimento/desconto.']);
	});

	test('o mesmo código em sistemas diferentes é permitido', () => {
		const d = regras.normalizar(corpo({ referencias: [{ codigo: '1', descricao: 'A', sistema: 1 }, { codigo: '1', descricao: 'A', sistema: 2 }] }));
		expect(regras.validar(d)).toEqual([]);
	});
});

describe('consulta', () => {
	test('banco sem a tabela responde sem_tabela', async () => {
		cenario({ tabelas: [] });
		await expect(consulta.listar({})).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('busca: palavras na descrição; uma palavra também acha código, referência e código no sistema', async () => {
		cenario();
		const repl = {};
		const sql = consulta.condicaoTexto('2107', repl, { itens: true });
		expect(sql).toContain('v.DESCRICAO LIKE :palavra0');
		expect(sql).toContain('v.REFERENCIA = :textoExato');
		expect(sql).toContain('i.CODIGO = :textoExato');
		expect(sql).toContain('v.CODIGO = :codigoTexto');
		expect(repl).toMatchObject({ palavra0: '%2107%', textoExato: '2107', codigoTexto: 2107 });
		const dois = {};
		expect(consulta.condicaoTexto('horas extras', dois, { itens: true })).toBe('((v.DESCRICAO LIKE :palavra0 AND v.DESCRICAO LIKE :palavra1))');
		expect(consulta.condicaoTexto('   ', {}, { itens: true })).toBeNull();
	});

	test('listagem com o resumo por tipo, o filtro de tipo e os códigos de cada evento (com os conflitos)', async () => {
		cenario({
			eventos: { 10: { descricao: 'SALARIO' }, 11: { descricao: 'HORAS EXTRAS' } },
			itens: [{ evento: 10, codigo: '0001', descricao: 'SALARIO', sistema: 1 }, { evento: 11, codigo: '0001', descricao: 'HE', sistema: 1 }],
		});
		falso.quando(/SELECT COUNT\(\*\) total/, [{ total: 5, descontos: 2 }]);
		falso.quando(/fin\.cad_venc_desc v [\s\S]*ORDER BY/,[{ codigo: 10, descricao: 'SALARIO', referencia: '', tipo: 'V', col_holerites: '4' }]);
		const r = await consulta.listar({ tipo: 'V', colunas: 'holerites', ordem: '[{"campo":"tipo","ordem":"desc"}]' });
		expect(r.total).toBe(3);
		expect(r.resumo).toEqual({ vencimentos: 3, descontos: 2 });
		expect(r.data[0]).toMatchObject({ codigo: 10, col_holerites: 4 });
		expect(r.data[0].referencias).toEqual([{ codigo: '0001', descricao: 'SALARIO', sistema: 1, sistema_nome: 'PHOLHA', outros: [{ codigo: 11, descricao: 'HORAS EXTRAS' }] }]);
		const sqlLista = falso.consultar.mock.calls.map(([sql]) => sql).find((s) => /ORDER BY/.test(s) && /cad_venc_desc v/.test(s));
		expect(sqlLista).toContain("IF(v.VENC_DESC = 'D', 'D', 'V') = 'V'");
		expect(sqlLista).toContain("ORDER BY IF(v.VENC_DESC = 'D', 'D', 'V') DESC");
	});

	test('filtro avançado por sistema de folha vira EXISTS nos códigos', async () => {
		cenario();
		falso.quando(/SELECT COUNT\(\*\) total/, [{ total: 0, descontos: 0 }]);
		await consulta.listar({ avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'sistema', operador: 'em', valor: [2] }] }) });
		const sql = falso.consultar.mock.calls.map(([s]) => s).find((s) => /COUNT\(\*\) total/.test(s));
		expect(sql).toMatch(/EXISTS \(SELECT 1 FROM fin\.itens_planilhaholerit i WHERE i\.VENC_DESC_ID = v\.CODIGO AND i\.SISTEMA_FOLHA_ID IN \(.*2.*\)\)/);
	});
});

describe('gravação', () => {
	test('inclui o evento e os códigos numa transação, em maiúsculas', async () => {
		cenario();
		falso.inserir.mockImplementationOnce(async (sql, repl) => { falso.estado.gravacoes.push({ sql, repl }); return 50; });
		falso.quando(/holerites FROM fin\.cad_venc_desc v WHERE v\.CODIGO = :codigo/, [{ codigo: 50, descricao: 'SALÁRIO BASE', referencia: '30', tipo: 'V', holerites: 0 }]);
		const r = await gravacao.salvar(null, corpo());
		expect(b.emTransacao).toHaveBeenCalledTimes(1);
		expect(falso.gravados(/INSERT INTO fin\.cad_venc_desc/)[0].repl).toEqual({ descricao: 'SALÁRIO BASE', referencia: '30', tipo: 'V' });
		expect(falso.gravados(/DELETE FROM fin\.itens_planilhaholerit WHERE VENC_DESC_ID = :codigo/)[0].repl).toEqual({ codigo: 50 });
		expect(falso.gravados(/INSERT INTO fin\.itens_planilhaholerit/)[0].repl).toEqual({ codigo: 50, ref: '0001', descricao: 'SALARIO', sistema: 1 });
		expect(r.antes).toBeNull();
		expect(r.depois.codigo).toBe(50);
	});

	test('erros do formulário param antes de abrir a transação', async () => {
		cenario();
		await expect(gravacao.salvar(null, { descricao: '' })).rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: ['Informe a descrição do vencimento/desconto.'] } });
		expect(b.emTransacao).not.toHaveBeenCalled();
	});

	test('descrição repetida é barrada ao incluir, mas não ao alterar outro campo de um evento já repetido', async () => {
		cenario({ eventos: { 68: { descricao: 'DIAS PERDA' }, 114: { descricao: 'DIAS PERDA' } } });
		await expect(gravacao.salvar(null, corpo({ descricao: 'dias perda', referencias: [] }))).rejects.toMatchObject({ tipo: 'invalido', message: 'Já existe o vencimento/desconto "DIAS PERDA" (código 68).' });
		const r = await gravacao.salvar(114, corpo({ descricao: 'DIAS PERDA', referencia: '5', referencias: [] }));
		expect(falso.gravados(/UPDATE fin\.cad_venc_desc/)[0].repl).toMatchObject({ codigo: 114, referencia: '5' });
		expect(r.antes.codigo).toBe(114);
	});

	test('código novo já ligado a outro evento no mesmo sistema é barrado; o conflito antigo continua', async () => {
		cenario({
			eventos: { 51: { descricao: 'SALARIO' }, 83: { descricao: 'SALARIO MATERNIDADE' } },
			itens: [{ evento: 51, codigo: '2107', descricao: 'SAL', sistema: 1 }, { evento: 83, codigo: '2107', descricao: 'SAL', sistema: 1 }, { evento: 51, codigo: '9', descricao: 'X', sistema: 2 }],
		});
		// 83 já tinha o 2107 no sistema 1: alterar mantendo é permitido
		await gravacao.salvar(83, corpo({ descricao: 'SALARIO MATERNIDADE', referencias: [{ codigo: '2107', descricao: 'SAL', sistema: 1 }] }));
		expect(falso.gravados(/UPDATE fin\.cad_venc_desc/)).toHaveLength(1);
		// acrescentar o 9 do sistema 2, que é do 51, não
		await expect(gravacao.salvar(83, corpo({
			descricao: 'SALARIO MATERNIDADE',
			referencias: [{ codigo: '2107', descricao: 'SAL', sistema: 1 }, { codigo: '9', descricao: 'X', sistema: 2 }],
		}))).rejects.toMatchObject({ tipo: 'invalido', message: 'O código 9 do sistema DOMINIO já está ligado a 51 - SALARIO.' });
	});

	test('sistema de folha inexistente e banco sem a tabela dos códigos', async () => {
		cenario({ sistemas: { 1: 'PHOLHA' } });
		await expect(gravacao.salvar(null, corpo({ referencias: [{ codigo: '1', descricao: 'A', sistema: 7 }] }))).rejects.toMatchObject({ message: 'O sistema de folha 7 não existe.' });
		bancoEmpresa.__reset();
		falso.limpar();
		cenario({ tabelas: ['cad_venc_desc'] });
		await expect(gravacao.salvar(null, corpo())).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('não tem os códigos de sistemas de folha') });
	});

	test('alterar evento inexistente responde nao_encontrado', async () => {
		cenario();
		await expect(gravacao.salvar(99, corpo())).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(falso.gravados(/UPDATE|INSERT|DELETE/)).toHaveLength(0);
	});

	test('avisa quando o tipo muda num evento usado em holerites', () => {
		expect(gravacao.avisos({ tipo: 'V', holerites: 3 }, { tipo: 'D' })[0]).toContain('O tipo mudou para desconto. 3 holerite(s)');
		expect(gravacao.avisos({ tipo: 'V', holerites: 0 }, { tipo: 'D' })).toEqual([]);
		expect(gravacao.avisos(null, { tipo: 'D' })).toEqual([]);
	});
});

describe('exclusão', () => {
	test('usado em holerites: nada é excluído (409 com os bloqueados)', async () => {
		cenario({ eventos: { 1: { descricao: 'LIVRE' }, 2: { descricao: 'SALARIO', holerites: 12 } } });
		await expect(gravacao.excluir('1,2')).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 2, nome: 'SALARIO', usos: ['12 holerites'] }] } });
		expect(falso.gravados(/DELETE/)).toHaveLength(0);
	});

	test('código inexistente: nada é excluído', async () => {
		cenario({ eventos: { 1: { descricao: 'LIVRE' } } });
		await expect(gravacao.excluir('1,5')).rejects.toMatchObject({ tipo: 'nao_encontrado', message: expect.stringContaining('5') });
		expect(falso.gravados(/DELETE/)).toHaveLength(0);
	});

	test('exclui os códigos nos sistemas e os eventos', async () => {
		cenario({ eventos: { 1: { descricao: 'LIVRE' } }, itens: [{ evento: 1, codigo: 'A', descricao: 'A', sistema: 1 }] });
		const r = await gravacao.excluir('1');
		expect(r.map((e) => e.codigo)).toEqual([1]);
		expect(falso.gravados(/DELETE FROM fin\.itens_planilhaholerit WHERE VENC_DESC_ID IN/)[0].repl).toEqual({ codigos: [1] });
		expect(falso.gravados(/DELETE FROM fin\.cad_venc_desc WHERE CODIGO IN/)[0].repl).toEqual({ codigos: [1] });
	});
});

describe('controller', () => {
	test('sem a permissão 139.02 não cadastra', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		const res = resposta();
		await controller.create({ body: corpo(), userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('139.02');
		expect(falso.inserir).not.toHaveBeenCalled();
	});

	test('erro de validação vira 422 com a lista', async () => {
		cenario();
		const res = resposta();
		await controller.create({ body: { descricao: '' }, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a descrição do vencimento/desconto.']);
	});

	test('excluir grava a auditoria e o log do desktop', async () => {
		cenario({ eventos: { 4: { descricao: 'VALE' } } });
		const res = resposta();
		await controller.delete({ params: { id: '4' }, userId: 1 }, res);
		expect(res.corpo.message).toBe('VALE excluído.');
		expect(helper.verificarPermissao).toHaveBeenCalledWith('139.04', 1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'cad_venc_desc', acao: 'E', registroId: 4 }));
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '3', 'VENCIMENTO/DESCONTO - Cód.: 4 / VALE');
	});

	test('alterar devolve os avisos e registra antes/depois', async () => {
		const eventos = { 4: { descricao: 'VALE', tipo: 'V', holerites: 2 } };
		cenario({ eventos });
		falso.executar.mockImplementationOnce(async (sql, repl) => { eventos[4].tipo = repl.tipo; return 1; });
		const res = resposta();
		await controller.update({ params: { id: '4' }, body: corpo({ descricao: 'VALE', tipo: 'D', referencias: [] }), userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.avisos).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', antes: expect.objectContaining({ tipo: 'Vencimento' }) }));
	});
});
