/*
 * Testes de Contábil > Demonstrativo anual (services/contabil/demonstrativo_anual.js e
 * controllers/contabil/demonstrativo_anual.js), sem banco: linhas configuradas no molde do ALAC (contas, líquido,
 * subtotal e informativa), cada analítica numa linha só (recuperação de despesas sem contar de novo a energia
 * recuperada), meses até o escolhido, provisório, contas de resultado fora das linhas, filtros com a lista completa dos
 * problemas, as linhas (validação, conta em outra linha, inclusão, alteração, exclusão, ordem e auditoria) e as
 * permissões 169.02 e 169.03.
 * Rodar: npx jest test/contabil/demonstrativo_anual
 */
const mockEstado = { liberadas: null, permissoes: new Set(['169.02', '169.03']), executados: [] };

jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(),
	escape: (v) => `'${String(v).replace(/'/g, "\\'")}'`,
	transaction: jest.fn(async (fn) => fn({ id: 'tx' })),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async () => (mockEstado.liberadas ? `AND e.FILIAL IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ empresaDoLogin: jest.fn(async () => null) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const demonstrativo = require('../../services/contabil/demonstrativo_anual');
const controller = require('../../controllers/contabil/demonstrativo_anual');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const req = { userId: 1 };

// Plano de um condomínio: despesas (03.01), recuperações (03.01.021, credoras) e receitas (04.01)
const PLANO = [
	{ codigo: 30, cod_contabil: '03.01', nome: 'Despesas do condomínio', ana_sin: 'S', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 107, cod_contabil: '03.01.010', nome: 'Energia elétrica', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 109, cod_contabil: '03.01.011', nome: 'Outras despesas', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 134, cod_contabil: '03.01.021', nome: 'Recuperação de despesas', ana_sin: 'S', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 135, cod_contabil: '03.01.021.001', nome: 'Energia recuperada', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 136, cod_contabil: '03.01.021.002', nome: 'Outras recuperações', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 176, cod_contabil: '03.01.026', nome: 'Impostos e taxas', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 180, cod_contabil: '03.01.030', nome: 'Limpeza', ana_sin: 'A', tipo: 'R', natureza: 'D', ativa: 'S' },
	{ codigo: 159, cod_contabil: '04.01.003', nome: 'Receitas de faturamento', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 160, cod_contabil: '04.01.004', nome: 'Juros recebidos', ana_sin: 'A', tipo: 'R', natureza: 'C', ativa: 'S' },
	{ codigo: 11, cod_contabil: '01.01', nome: 'Banco', ana_sin: 'A', tipo: 'A', natureza: 'D', ativa: 'S' },
];

// Linhas no molde do ALAC: [id, sequencia, tipo, nome, qtde, contas]
const LINHAS_ALAC = [
	[1, 1, 'C', null, null, [180]],
	[2, 2, 'C', null, null, [107]],
	[3, 3, 'C', null, null, [135]],
	[4, 4, 'L', 'Líquido energia', 2, []],
	[5, 5, 'C', 'Outras despesas', null, [109, 176]],
	[6, 6, 'C', null, null, [134]],
	[7, 7, 'L', 'Líquido outras despesas', 2, []],
	[8, 8, 'S', 'Subtotal', null, []],
	[9, 9, 'I', null, null, [159]],
];

// Movimento { conta, mes, valor }: débito positivo, crédito negativo
const MOVIMENTO = [
	{ conta: 180, mes: 1, valor: 100 }, { conta: 107, mes: 1, valor: 500 }, { conta: 135, mes: 1, valor: -200 },
	{ conta: 109, mes: 1, valor: 300 }, { conta: 176, mes: 1, valor: 50 }, { conta: 136, mes: 1, valor: -30 },
	{ conta: 159, mes: 1, valor: -1000 }, { conta: 160, mes: 1, valor: -10 }, { conta: 11, mes: 1, valor: 999 },
	{ conta: 180, mes: 2, valor: 100 }, { conta: 107, mes: 3, valor: 700 },
];

/**
 * Banco simulado. `linhas`: [id, sequencia, tipo, nome, qtde, contas]; `movimento`: { conta, mes, valor };
 * `situacoes`: mes → status; `encerrado`: último mês encerrado no ano.
 */
function responder({ linhas = LINHAS_ALAC, movimento = MOVIMENTO, situacoes = { 1: 'E', 2: 'A' }, encerrado = 1 } = {}) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const t = espaco(sql);
		const r = opcoes.replacements || {};
		mockEstado.executados.push({ sql: t, replacements: r });
		if (/FROM empresas e WHERE e\.FILIAL = :filial/.test(t)) return r.filial === 1 ? [{ filial: 1, nome: 'Condomínio Exemplo' }] : [];
		if (/FROM empresas e WHERE e\.FILIAL > 0/.test(t)) return [{ valor: 1, texto: '1 - Condomínio Exemplo' }];
		if (/MAX\(COMPETENCIA\) mes FROM contabil_competencia/.test(t)) return [{ mes: encerrado }];
		if (/FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio/.test(t)) {
			return Object.entries(situacoes).map(([mes, status]) => ({ mes: Number(mes), status }));
		}
		if (/SUM\(x\.valor\) valor/.test(t)) return movimento.filter((m) => m.mes <= r.ate);
		if (/FROM plano_contabil WHERE CODIGO > 0/.test(t)) return PLANO;
		if (/TRIM\(COD_CONTABIL\) cod, TRIM\(NOME\) nome FROM plano_contabil WHERE CODIGO IN/.test(t)) {
			return PLANO.filter((p) => r.contas.includes(p.codigo)).map((p) => ({ codigo: p.codigo, cod: p.cod_contabil, nome: p.nome }));
		}
		if (/FROM contabil_demonstrativo_conta c JOIN contabil_demonstrativo_linha l/.test(t)) {
			const ordem = [...linhas].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
			const usadas = [];
			for (const l of ordem) {
				if (l[0] === r.id) continue;
				for (const c of l[5]) if (r.contas.includes(c)) usadas.push({ conta: c, id: l[0], tipo: l[2], nome: l[3], ordem: ordem.indexOf(l) + 1 });
			}
			return usadas;
		}
		if (/FROM contabil_demonstrativo_linha l/.test(t)) {
			const ordem = [...linhas].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
			return ordem.filter((l) => !r.id || l[0] === r.id)
				.map((l) => ({ id: l[0], sequencia: l[1], tipo: l[2], nome: l[3], qtde: l[4], ordem: ordem.indexOf(l) + 1 }));
		}
		if (/FROM contabil_demonstrativo_conta c WHERE c\.ID_LINHA > 0/.test(t)) {
			return linhas.filter((l) => !r.id || l[0] === r.id).flatMap((l) => l[5].map((conta) => ({ linha: l[0], conta })));
		}
		if (/COUNT\(\*\) qtd FROM contabil_demonstrativo_linha/.test(t)) return [{ qtd: linhas.length }];
		if (/COALESCE\(MAX\(SEQUENCIA\), 0\) seq/.test(t)) return [{ seq: Math.max(0, ...linhas.map((l) => l[1])) }];
		if (/^INSERT INTO contabil_demonstrativo_linha/.test(t)) {
			const id = Math.max(0, ...linhas.map((l) => l[0])) + 1;
			linhas.push([id, r.seq, r.tipo, r.nome, r.qtde, []]);
			return [id, 1];
		}
		if (/^INSERT INTO contabil_demonstrativo_conta/.test(t)) {
			const l = linhas.find((x) => x[0] === r.id);
			l[5] = Object.keys(r).filter((k) => /^c\d+$/.test(k)).map((k) => r[k]);
			return [0, 1];
		}
		if (/^DELETE FROM contabil_demonstrativo_conta/.test(t)) {
			const l = linhas.find((x) => x[0] === r.id);
			if (l) l[5] = [];
			return [0, 0];
		}
		if (/^DELETE FROM contabil_demonstrativo_linha/.test(t)) {
			linhas.splice(linhas.findIndex((x) => x[0] === r.id), 1);
			return [0, 0];
		}
		if (/^UPDATE contabil_demonstrativo_linha SET SEQUENCIA/.test(t)) {
			linhas.find((x) => x[0] === r.id)[1] = r.seq;
			return [0, 0];
		}
		if (/^UPDATE contabil_demonstrativo_linha SET TIPO/.test(t)) {
			const l = linhas.find((x) => x[0] === r.id);
			l[2] = r.tipo; l[3] = r.nome; l[4] = r.qtde;
			return [0, 0];
		}
		if (/contabil_lote|FROM contabil_estrutura|FROM parametros/.test(t)) return [];
		return [];
	});
}

function resposta() {
	const res = { statusCode: 200, body: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (b) => { res.body = b; return res; };
	return res;
}

const copia = (linhas) => linhas.map((l) => [l[0], l[1], l[2], l[3], l[4], [...l[5]]]);

beforeEach(() => {
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['169.02', '169.03']);
	mockEstado.executados = [];
	principal.query.mockReset();
	auditoria.registrar.mockClear();
});

describe('cálculo', () => {
	test('linhas do ALAC: contas, líquidos, subtotal, total, % e informativa', async () => {
		responder({ linhas: copia(LINHAS_ALAC) });
		const d = await demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026', mes: '2' });
		const porNome = Object.fromEntries(d.linhas.map((l) => [l.nome, l]));
		expect(d.sem_linhas).toBe(false);
		expect(d.linhas.map((l) => l.nome)).toEqual([
			'Limpeza', 'Energia elétrica', 'Energia recuperada', 'Líquido energia', 'Outras despesas', 'Recuperação de despesas',
			'Líquido outras despesas', 'Subtotal',
		]);
		expect(porNome.Limpeza.valores.slice(0, 3)).toEqual([100, 100, null]);
		expect(porNome['Energia recuperada'].valores[0]).toBe(-200);
		expect(porNome['Líquido energia'].valores[0]).toBe(300);
		// outras despesas + impostos; a recuperação só com a analítica que não tem linha própria
		expect(porNome['Outras despesas'].valores[0]).toBe(350);
		expect(porNome['Recuperação de despesas'].valores[0]).toBe(-30);
		expect(porNome['Líquido outras despesas'].valores[0]).toBe(320);
		expect(porNome.Subtotal.valores[0]).toBe(720);
		expect(porNome.Subtotal.destaque).toBe(true);
		expect(d.total.valores.slice(0, 2)).toEqual([720, 100]);
		expect(d.total.total).toBe(820);
		expect(d.total.percentual).toBe(100);
		expect(porNome.Limpeza.total).toBe(200);
		expect(porNome.Limpeza.percentual).toBe(24.39);
		// receita credora sai positiva, fora do total e sem %
		expect(d.informativas).toHaveLength(1);
		expect(d.informativas[0]).toMatchObject({ nome: 'Receitas de faturamento', total: 1000, percentual: null });
		// conta de resultado com movimento fora das linhas (a do banco não entra)
		expect(d.contas_fora).toEqual([{ conta: 160, cod_contabil: '04.01.004', nome: 'Juros recebidos', total: -10 }]);
	});

	test('meses depois do escolhido vazios e provisório nos não encerrados', async () => {
		responder({ linhas: copia(LINHAS_ALAC) });
		const d = await demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026', mes: '2' });
		expect(d.meses[0]).toMatchObject({ mes: 1, calculado: true, provisorio: false });
		expect(d.meses[1]).toMatchObject({ mes: 2, calculado: true, provisorio: true });
		expect(d.meses[2]).toMatchObject({ mes: 3, calculado: false, provisorio: false });
		expect(d.provisorio).toBe(true);
		// o movimento de março não entra
		const energia = d.linhas.find((l) => l.nome === 'Energia elétrica');
		expect(energia.total).toBe(500);
		const sql = mockEstado.executados.find((e) => /SUM\(x\.valor\) valor/.test(e.sql));
		expect(sql.sql).toMatch(/NOT IN \('A', 'E'\)/);
		expect(sql.replacements).toMatchObject({ filial: 1, exercicio: 2026, ate: 2 });
	});

	test('"até o mês" padrão: o último encerrado no ano', async () => {
		responder({ linhas: copia(LINHAS_ALAC), encerrado: 1 });
		const d = await demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026' });
		expect(d.mes).toBe(1);
		expect(d.linhas.find((l) => l.nome === 'Limpeza').valores.slice(0, 2)).toEqual([100, null]);
	});

	test('linha de contas zerada só aparece com "contas zeradas"; líquido e subtotal sempre', async () => {
		responder({ linhas: copia(LINHAS_ALAC), movimento: [{ conta: 180, mes: 1, valor: 100 }] });
		const sem = await demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026', mes: '1' });
		expect(sem.linhas.map((l) => l.nome)).toEqual(['Limpeza', 'Líquido energia', 'Líquido outras despesas', 'Subtotal']);
		expect(sem.informativas).toEqual([]);
		const com = await demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026', mes: '1', zeradas: 'S' });
		expect(com.linhas).toHaveLength(8);
		expect(com.informativas).toHaveLength(1);
	});

	test('% vazio quando o total é zero', async () => {
		responder({ linhas: copia(LINHAS_ALAC), movimento: [{ conta: 180, mes: 1, valor: 100 }, { conta: 136, mes: 1, valor: -100 }] });
		const d = await demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026', mes: '1' });
		expect(d.total.total).toBe(0);
		expect(d.total.percentual).toBeNull();
		expect(d.linhas.every((l) => l.percentual === null)).toBe(true);
	});

	test('sintética configurada soma todas as analíticas abaixo dela', () => {
		const plano = new Map(PLANO.map((c) => [c.codigo, { ...c, ana_sin: c.ana_sin }]));
		const linhas = [{ id: 1, tipo: 'C', contas: [{ conta: 30, cod_contabil: '03.01', existe: true }] }];
		const dono = demonstrativo.linhaDasAnaliticas(linhas, plano);
		expect([...dono.keys()].sort((a, b) => a - b)).toEqual([107, 109, 135, 136, 176, 180]);
	});

	test('sem linhas: avisa e não calcula', async () => {
		responder({ linhas: [] });
		const d = await demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026', mes: '3' });
		expect(d.sem_linhas).toBe(true);
		expect(d.linhas).toEqual([]);
	});
});

describe('filtros', () => {
	test('lista todos os problemas de uma vez', async () => {
		responder();
		await expect(demonstrativo.consultarDemonstrativo(req, { exercicio: '26', mes: '13' })).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Escolha a empresa.', 'Informe o ano (4 dígitos).', 'Informe até que mês mostrar (1 a 12).'] },
		});
	});

	test('empresa não liberada', async () => {
		responder();
		mockEstado.liberadas = [2];
		await expect(demonstrativo.consultarDemonstrativo(req, { filial: '1', exercicio: '2026', mes: '1' })).rejects.toMatchObject({
			detalhes: { erros: ['A empresa 1 não está liberada para você (Colaboradores > Liberação de filial).'] },
		});
	});

	test('controller responde 422 com a lista', async () => {
		responder();
		const res = resposta();
		await controller.index({ userId: 1, query: {} }, res);
		expect(res.statusCode).toBe(422);
		expect(res.body.erros).toContain('Escolha a empresa.');
	});
});

describe('linhas', () => {
	test('validação lista todos os problemas', async () => {
		responder({ linhas: copia(LINHAS_ALAC) });
		await expect(demonstrativo.validarLinha({ tipo: 'X' })).rejects.toMatchObject({
			detalhes: { erros: ['Escolha o tipo da linha (contas, líquido, subtotal ou informativa).'] },
		});
		await expect(demonstrativo.validarLinha({ tipo: 'L', qtde_linhas: 0 })).rejects.toMatchObject({
			detalhes: { erros: ['Informe o nome da linha (ex.: "Líquido energia" ou "Subtotal").', 'Informe quantas linhas de contas acima o líquido soma (1 a 20).'] },
		});
		await expect(demonstrativo.validarLinha({ tipo: 'C', contas: [] })).rejects.toMatchObject({
			detalhes: { erros: ['Escolha ao menos uma conta do plano contábil.'] },
		});
		await expect(demonstrativo.validarLinha({ tipo: 'C', contas: [999] })).rejects.toMatchObject({
			detalhes: { erros: ['Conta(s) que não existe(m) no plano contábil: 999.'] },
		});
	});

	test('uma conta só pode estar em uma linha', async () => {
		responder({ linhas: copia(LINHAS_ALAC) });
		await expect(demonstrativo.validarLinha({ tipo: 'C', contas: [176] })).rejects.toMatchObject({
			detalhes: { erros: ['A conta 03.01.026 Impostos e taxas já está na linha 5 (Outras despesas): uma conta só pode estar em uma linha.'] },
		});
		// a própria linha pode manter a conta
		await expect(demonstrativo.validarLinha({ tipo: 'C', contas: [109, 176] }, { id: 5 })).resolves.toMatchObject({ contas: [109, 176] });
	});

	test('líquido e subtotal não guardam contas; traço tipográfico vira "-"', async () => {
		responder({ linhas: copia(LINHAS_ALAC) });
		const d = await demonstrativo.validarLinha({ tipo: 'L', nome: 'Líquido – energia', qtde_linhas: '3', contas: [107] });
		expect(d).toEqual({ tipo: 'L', nome: 'Líquido - energia', qtde: 3, contas: [] });
	});

	test('inclusão no fim da ordem, com auditoria', async () => {
		const linhas = copia(LINHAS_ALAC);
		responder({ linhas });
		const res = resposta();
		await controller.incluir({ userId: 1, body: { tipo: 'C', nome: '', contas: [160, 160] } }, res);
		expect(res.statusCode).toBe(201);
		expect(res.body).toMatchObject({ id: 10, ordem: 10, tipo: 'C', nome_exibido: 'Juros recebidos' });
		expect(res.body.contas.map((c) => c.conta)).toEqual([160]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'contabil_demonstrativo_linha', acao: 'I', registroId: 10,
			depois: expect.objectContaining({ tipo: 'Contas', contas: '04.01.004 Juros recebidos' }),
		}));
	});

	test('alteração troca as contas e registra antes e depois; 404 sem a linha', async () => {
		const linhas = copia(LINHAS_ALAC);
		responder({ linhas });
		const res = resposta();
		await controller.alterar({ userId: 1, params: { id: '5' }, body: { tipo: 'C', nome: 'Outras despesas', contas: [109] } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.body.contas.map((c) => c.conta)).toEqual([109]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			acao: 'A', antes: expect.objectContaining({ contas: '03.01.011 Outras despesas; 03.01.026 Impostos e taxas' }),
			depois: expect.objectContaining({ contas: '03.01.011 Outras despesas' }),
		}));
		const nao = resposta();
		await controller.alterar({ userId: 1, params: { id: '99' }, body: { tipo: 'S', nome: 'X' } }, nao);
		expect(nao.statusCode).toBe(404);
	});

	test('exclusão apaga as contas da linha e registra', async () => {
		const linhas = copia(LINHAS_ALAC);
		responder({ linhas });
		const res = resposta();
		await controller.excluir({ userId: 1, params: { id: '9' } }, res);
		expect(res.body.message).toBe('Linha "Receitas de faturamento" excluída.');
		expect(linhas.find((l) => l[0] === 9)).toBeUndefined();
		expect(mockEstado.executados.some((e) => /^DELETE FROM contabil_demonstrativo_conta/.test(e.sql))).toBe(true);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 9 }));
	});

	test('ordem: exige todas as linhas e registra só as que mudaram', async () => {
		const linhas = copia(LINHAS_ALAC);
		responder({ linhas });
		await expect(demonstrativo.ordenarLinhas({ ids: [1, 2] })).rejects.toMatchObject({ tipo: 'invalido' });
		const res = resposta();
		await controller.ordenar({ userId: 1, body: { ids: [2, 1, 3, 4, 5, 6, 7, 8, 9] } }, res);
		expect(res.body.alterados).toBe(2);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});
});

describe('permissões', () => {
	test('demonstrativo exige 169.02', async () => {
		responder();
		mockEstado.permissoes = new Set(['169.03']);
		const res = resposta();
		await controller.index({ userId: 1, query: { filial: '1', exercicio: '2026' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.message).toMatch(/Marcar Relatórios \(169\.02\)/);
	});

	test('linhas abrem com 169.02 ou 169.03; gravar exige 169.03', async () => {
		responder({ linhas: copia(LINHAS_ALAC) });
		mockEstado.permissoes = new Set(['169.02']);
		const lista = resposta();
		await controller.linhas({ userId: 1 }, lista);
		expect(lista.statusCode).toBe(200);
		expect(lista.body.data).toHaveLength(9);
		const gravar = resposta();
		await controller.incluir({ userId: 1, body: { tipo: 'S', nome: 'Subtotal 2' } }, gravar);
		expect(gravar.statusCode).toBe(403);
		expect(gravar.body.message).toMatch(/Configurar o demonstrativo anual \(169\.03\)/);
		mockEstado.permissoes = new Set();
		const nada = resposta();
		await controller.linhas({ userId: 1 }, nada);
		expect(nada.statusCode).toBe(403);
	});
});
