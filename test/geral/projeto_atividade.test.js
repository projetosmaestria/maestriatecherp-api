/*
 * Cadastro de atividades do projeto (controllers/geral/projeto_atividade.js), sem banco: permissões 1033 (403 sem
 * gravar), validação com a lista (422: descrição, projeto obrigatório e ativo, repetida no projeto, datas, esforço,
 * valores, honorário < 1000 como no desktop, código do ProJuris já ligado), exclusão tudo ou nada (409), auditoria,
 * observação RTF do desktop (texto na tela, regravada só quando muda), listagem compatível com os modais antigos
 * (id_projeto, texto, ordem) e filtro avançado inválido (422).
 * Rodar: npx jest test/geral/projeto_atividade
 */
const mockBanco = { regras: [], executadas: [] };
const executadas = mockBanco.executadas;
const quando = (padrao, resposta) => mockBanco.regras.unshift([padrao, resposta]);
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, o = {}) => {
		mockBanco.executadas.push({ sql, repl: o.replacements || {}, type: o.type });
		const r = mockBanco.regras.find(([p]) => p.test(sql));
		if (!r) return /^\s*INSERT/.test(sql) ? [55, 1] : [];
		return typeof r[1] === 'function' ? r[1](o.replacements || {}, sql) : r[1];
	}),
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ' AND x.FILIAL IN (1)'), liberada: jest.fn(async () => true) }));
jest.mock('../../services/financeiro/projuris/cliente_http', () => ({ empresasAtivas: jest.fn(async () => []) }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso } = require('../../utils/usos');
const controller = require('../../controllers/geral/projeto_atividade');
const { rtfParaTexto } = require('../../utils/rtf_texto');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(d) { resolve({ status: this.statusCode, body: d }); },
			send(d) { resolve({ status: this.statusCode, body: d }); },
		};
		fn({ userId: 9, headers: {}, query: {}, params: {}, body: {}, ...req }, res);
	});
}

// Atividade gravada (leitura do registro)
const ATIVIDADE = {
	id_atividade: 7, descricao: 'Fundação', lig_id_projeto: 3, lig_id_cadatividade: 0, data_inicio_estimado: '2026-11-01', data_fim_estimado: '2026-11-30',
	data_inicio_real: null, data_fim_real: null, esforco_estimado: '10:00:00', esforco_real: null, custo_estimado: 1000, custo_real: null,
	recebimento_estimado: null, recebimento_real: null, percentual_honorario_devedor: null, data_cadastro: '2026-10-01',
	nome_projeto: 'Obra fictícia', projeto_ativo: 'S', nome_tipo: null, andamento: 'N', qtd_lancamentos: 0,
	obs_geral: '{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0 Arial;}}\\f0 Concretagem em duas etapas\\par Ver o tra\\\'e7o}',
};
const CORPO = { descricao: 'Fundação', projeto_id: 3, data_inicio_estimado: '2026-11-01', data_fim_estimado: '2026-11-30', esforco_estimado: '10:00', custo_estimado: '1000' };

beforeEach(() => {
	mockBanco.regras = [];
	executadas.length = 0;
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	emUso.mockImplementation(async () => []);
	quando(/FROM teste_publico\.projeto_atividades a WHERE a\.ID_ATIVIDADE = :codigo/, (r) => (Number(r.codigo) === 7 || Number(r.codigo) === 55 ? [{ ...ATIVIDADE, id_atividade: Number(r.codigo) }] : []));
	quando(/FROM teste_publico\.projeto WHERE ID_PROJETO = :codigo/, (r) => (r.codigo === 3 ? [{ ID_PROJETO: 3, ativo: 'S' }] : r.codigo === 4 ? [{ ID_PROJETO: 4, ativo: 'N' }] : []));
});

const gravacoes = () => executadas.filter((e) => /^\s*(INSERT|UPDATE|DELETE)/.test(e.sql));

describe('permissões (1033 - Atividades do projeto)', () => {
	test.each([
		['create', '1033.02', {}],
		['update', '1033.03', { params: { id: '7' } }],
		['delete', '1033.04', { params: { id: '7' } }],
	])('%s sem %s: 403 com o caminho, nada gravado e sem auditoria', async (acao, codigo, req) => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
		const r = await pedir(controller[acao], { ...req, body: CORPO });
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch(`1033 - Atividades do projeto`);
		expect(r.body.message).toMatch(codigo);
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('a listagem e a leitura (usadas pelos modais de outras telas) não exigem permissão', async () => {
		helper.verificarPermissao.mockImplementation(async () => false);
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		expect((await pedir(controller.index, {})).status).toBe(200);
		expect((await pedir(controller.read, { params: { id: '7' } })).status).toBe(200);
	});
});

describe('validação (422 com a lista de todos os problemas)', () => {
	test('descrição, projeto, datas, esforço, valores e honorário', async () => {
		const r = await pedir(controller.create, { body: {
			descricao: '  ', projeto_id: 0, data_inicio_estimado: '2026-11-30', data_fim_estimado: '2026-11-01',
			esforco_estimado: '9:7', custo_real: '-5', recebimento_estimado: 'abc', percentual_honorario_devedor: '1000',
		} });
		expect(r.status).toBe(422);
		expect(r.body.erros).toEqual([
			'Informe a descrição',
			'Escolha o projeto da atividade',
			'O fim estimado não pode ser antes do início estimado',
			'Esforço estimado: informe horas e minutos (hh:mm), até 838 horas',
			'Custo real: o valor não pode ser negativo',
			'Receita estimada: valor inválido',
			'Honorário devedor: informe um percentual de 0 a 999,99',
		]);
		expect(gravacoes()).toHaveLength(0);
	});

	test('projeto inexistente ou inativo e tipo de atividade inexistente', async () => {
		let r = await pedir(controller.create, { body: { ...CORPO, projeto_id: 99, tipo_id: 5 } });
		expect(r.body.erros).toEqual(['Projeto 99 não encontrado', 'Tipo de atividade 5 não encontrado']);
		r = await pedir(controller.create, { body: { ...CORPO, projeto_id: 4 } });
		expect(r.status).toBe(422);
		expect(r.body.erros).toEqual(['Projeto 4 está inativo']);
	});

	test('descrição repetida no mesmo projeto, sem diferenciar maiúsculas de minúsculas', async () => {
		quando(/UPPER\(TRIM\(DESCRICAO\)\) = :descricao/, (r) => (r.descricao === 'FUNDAÇÃO' && r.projeto === 3 ? [{ id: 12 }] : []));
		const r = await pedir(controller.create, { body: { ...CORPO, descricao: 'fundação' } });
		expect(r.status).toBe(422);
		expect(r.body.erros).toEqual(['O projeto já tem uma atividade com esta descrição (código 12)']);
	});

	test('código do ProJuris já ligado a outra atividade', async () => {
		quando(/WHERE PROJURIS_ID = :v AND ID_ATIVIDADE <> :id/, [{ id: 3 }]);
		const r = await pedir(controller.create, { body: { ...CORPO, projuris_id: '1011' } });
		expect(r.body.erros).toEqual(['Código no ProJuris: a unidade 1011 já está ligada à atividade 3']);
	});

	test('alteração não recusa o que já estava gravado (projeto inativo, datas invertidas)', async () => {
		quando(/FROM teste_publico\.projeto_atividades a WHERE a\.ID_ATIVIDADE = :codigo/, [{ ...ATIVIDADE, lig_id_projeto: 4, data_inicio_estimado: '2026-12-01', data_fim_estimado: '2026-11-01' }]);
		const r = await pedir(controller.update, { params: { id: '7' }, body: { ...CORPO, projeto_id: 4, data_inicio_estimado: '2026-12-01', data_fim_estimado: '2026-11-01', observacao: 'Concretagem em duas etapas\nVer o traço' } });
		expect(r.status).toBe(200);
	});
});

describe('gravação e auditoria', () => {
	test('inclusão grava como digitado, data de cadastro de hoje, valores e esforço, e registra a auditoria', async () => {
		const r = await pedir(controller.create, { body: { ...CORPO, descricao: 'Fundação e Baldrame', custo_estimado: '1.234,56', esforco_estimado: '120:30', percentual_honorario_devedor: '12,5', observacao: 'Linha 1\nLinha 2' } });
		expect(r.status).toBe(200);
		const insert = gravacoes().find((g) => /^INSERT INTO teste_publico\.projeto_atividades/.test(g.sql));
		expect(insert.repl).toMatchObject({
			DESCRICAO: 'Fundação e Baldrame', LIG_ID_PROJETO: 3, LIG_ID_CADATIVIDADE: 0, CUSTO_ESTIMADO: 1234.56, ESFORCO_ESTIMADO: '120:30:00',
			PERCENTUAL_HONORARIO_DEVEDOR: 12.5, OBS_GERAL: 'Linha 1\r\nLinha 2',
		});
		expect(insert.repl.DATA_CADASTRO).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'projeto_atividades', acao: 'I', registroId: 55 }));
		const log = auditoria.registrar.mock.calls[0][1];
		expect(log.rotulos).toMatchObject({ descricao: 'Descrição', projeto: 'Projeto', projuris_id: 'Código no ProJuris' });
		expect(log.depois.projeto).toBe('3 - Obra fictícia');
	});

	test('alteração sem mudar a observação mantém o RTF do desktop; com antes e depois na auditoria', async () => {
		const r = await pedir(controller.update, { params: { id: '7' }, body: { ...CORPO, descricao: 'Fundação (revisada)', observacao: 'Concretagem em duas etapas\nVer o traço' } });
		expect(r.status).toBe(200);
		const update = gravacoes().find((g) => /^UPDATE teste_publico\.projeto_atividades SET/.test(g.sql));
		expect(update.sql).not.toMatch(/OBS_GERAL/);
		expect(update.sql).not.toMatch(/QUANTIDADE|DEB_CRE/);
		expect(update.repl).toMatchObject({ DESCRICAO: 'Fundação (revisada)', codigo: 7 });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', registroId: 7 }));
	});

	test('alteração da observação grava o texto simples', async () => {
		await pedir(controller.update, { params: { id: '7' }, body: { ...CORPO, observacao: 'Outra anotação' } });
		const update = gravacoes().find((g) => /^UPDATE teste_publico\.projeto_atividades SET/.test(g.sql));
		expect(update.repl.OBS_GERAL).toBe('Outra anotação');
	});

	test('atividade inexistente: 404 ao alterar e ao excluir', async () => {
		expect((await pedir(controller.update, { params: { id: '99' }, body: CORPO })).status).toBe(404);
		expect((await pedir(controller.delete, { params: { id: '99' } })).status).toBe(404);
	});
});

describe('exclusão (tudo ou nada)', () => {
	test('alguma em uso: 409 dizendo o que usa e nenhuma é excluída', async () => {
		emUso.mockImplementation(async (usos, { codigo }) => (codigo === 55 ? ['3 conta(s) a receber'] : []));
		const r = await pedir(controller.delete, { params: { id: '7,55' } });
		expect(r.status).toBe(409);
		expect(r.body.bloqueados).toEqual(['55 - Fundação: 3 conta(s) a receber']);
		expect(gravacoes()).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem uso: exclui todas e registra uma auditoria "E" para cada, depois de excluir', async () => {
		const r = await pedir(controller.delete, { params: { id: '7,55' } });
		expect(r.status).toBe(200);
		const del = gravacoes().find((g) => /^DELETE FROM teste_publico\.projeto_atividades/.test(g.sql));
		expect(del.repl.codigos).toEqual([7, 55]);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar.mock.calls.map((c) => c[1].acao)).toEqual(['E', 'E']);
	});

	test('os usos cobrem os vínculos do desktop (títulos, rateio, pedidos, compras, fornecedores, produtos, grades)', () => {
		const sql = controller._interno.USOS().map((u) => u.sql).join('\n');
		['ct_pagar', 'ct_receb', 'mv_conta', 'ct_rateio', 'contas_comis', 'cad_orca', 'cad_comp', 'transacoes', 'cad_forn', 'cad_prod', 'grades', 'cad_vend'].forEach((t) => expect(sql).toMatch(t));
	});
});

describe('leitura e listagem', () => {
	test('leitura devolve a observação RTF como texto e os usos', async () => {
		emUso.mockImplementation(async () => ['2 conta(s) a pagar']);
		const r = await pedir(controller.read, { params: { id: '7' } });
		expect(r.body.observacao).toBe('Concretagem em duas etapas\nVer o traço');
		expect(r.body.obs_geral).toBeUndefined();
		expect(r.body.usos).toEqual(['2 conta(s) a pagar']);
	});

	test('inexistente: 200 com null (como os modais antigos esperam)', async () => {
		const r = await pedir(controller.read, { params: { id: '99' } });
		expect(r).toEqual({ status: 200, body: null });
	});

	test('parâmetros dos modais antigos: id_projeto, texto e ordem como objeto', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		const r = await pedir(controller.index, { query: { id_projeto: '3', texto: 'fund', ordem: { campo: 'descricao', ordem: 'asc' }, limit: '10' } });
		expect(r.status).toBe(200);
		const lista = executadas.find((e) => /ORDER BY/.test(e.sql));
		expect(lista.sql).toMatch(/a\.LIG_ID_PROJETO = :projeto/);
		expect(lista.sql).toMatch(/ORDER BY a\.DESCRICAO ASC/);
		expect(lista.sql).toMatch(/LIMIT 10 OFFSET 0/);
		expect(lista.repl).toMatchObject({ projeto: 3, t0: '%fund%' });
		// movimento só das empresas liberadas
		expect(lista.sql).toMatch(/x\.FILIAL IN \(1\)/);
	});

	test('código exato com vírgula no fim e andamento', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		await pedir(controller.index, { query: { texto: '12,', andamento: 'A', somente_total: '1' } });
		const contagem = executadas.find((e) => /SELECT COUNT\(\*\) total/.test(e.sql));
		expect(contagem.repl).toMatchObject({ codigo_exato: 12, andamento: 'A' });
	});

	test('filtro avançado inválido: 422', async () => {
		const r = await pedir(controller.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } });
		expect(r.status).toBe(422);
	});

	test('código no ProJuris sem a integração: coluna ignorada e filtro recusado', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		await pedir(controller.index, { query: { colunas: 'codigo,atividade,projuris_id,qtd_pagar' } });
		const lista = executadas.find((e) => /ORDER BY/.test(e.sql));
		expect(lista.sql).not.toMatch(/PROJURIS_ID/);
		expect(lista.sql).toMatch(/col_qtd_pagar/);
		const r = await pedir(controller.index, { query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'projuris_id', operador: 'preenchido' }] }) } });
		expect(r.status).toBe(422);
	});
});

describe('observação RTF do desktop', () => {
	test('texto simples volta como está; RTF vira texto com acentos e quebras', () => {
		expect(rtfParaTexto('Sem formatação')).toBe('Sem formatação');
		expect(rtfParaTexto(null)).toBe('');
		expect(rtfParaTexto('{\\rtf1\\ansi{\\fonttbl{\\f0 Segoe UI;}}{\\colortbl ;\\red0\\green0\\blue0;}\\uc1\\pard\\f0 Instala\\\'e7\\\'e3o {\\b da} vitrine\\par Fim \\u8364? ok\\par }'))
			.toBe('Instalação da vitrine\nFim € ok');
	});
});
