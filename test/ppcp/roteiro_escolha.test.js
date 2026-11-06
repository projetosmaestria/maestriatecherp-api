/*
 * Escolha do roteiro de produção da OP (services/ppcp/roteiro.js), sem banco: roteiro do produto ou do grupo de
 * produtos (scripts_banco/script_roteiro_grupo.sql). Ordem: escolhido na tela -> padrão do produto -> menor número do
 * produto -> padrão do grupo -> menor número do grupo -> nenhum. Produto com roteiro próprio nunca usa o do grupo.
 * Rodar: npx jest test/ppcp
 */
// Banco único (sem login de empresa) para os nomes dos bancos nas consultas simuladas
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));

const db = require('../../databases/sq_producao');
const servico = require('../../services/ppcp/roteiro');

const { escolherRoteiro, ErroRoteiro } = servico;

// Roteiros: do produto 10 (números 1 e 2), do grupo 5 (números 1 e 3) e de outro grupo (7)
const P1 = { codigo: 101, produto: 10, grupo: 0, numero: 1, setor: 2 };
const P2 = { codigo: 102, produto: 10, grupo: 0, numero: 2, setor: 2 };
const G1 = { codigo: 201, produto: 0, grupo: 5, numero: 1, setor: 3 };
const G3 = { codigo: 203, produto: 0, grupo: 5, numero: 3, setor: 4 };
const OUTRO = { codigo: 301, produto: 0, grupo: 7, numero: 1, setor: 3 };
const GRUPO = (padrao = null, ativo = 'S') => ({ codigo: 5, nome: 'Esquadrias metálicas', ativo, padrao });

describe('escolherRoteiro (regra pura)', () => {
	test('produto com padrão: usa o padrão do produto, mesmo havendo roteiro do grupo', () => {
		const r = escolherRoteiro({ padraoProduto: 2, grupo: GRUPO(3), roteiros: [P1, P2, G1, G3] });
		expect(r).toMatchObject({ codigo: 102, numero: 2, origem: 'produto', padrao: true, motivo: 'padrao_produto', grupo: null });
		expect(r.alternativas.map((a) => a.codigo)).toEqual([101, 102, 201, 203]);
	});

	test('produto sem padrão: usa o de menor número do produto (não cai no grupo)', () => {
		const r = escolherRoteiro({ padraoProduto: null, grupo: GRUPO(3), roteiros: [P2, P1, G3] });
		expect(r).toMatchObject({ codigo: 101, origem: 'produto', motivo: 'menor_produto' });
	});

	test('padrão do produto que não existe (o desktop grava 1 por padrão): cai no menor do produto, não no grupo', () => {
		const r = escolherRoteiro({ padraoProduto: 1, grupo: GRUPO(3), roteiros: [P2, G1, G3] });
		expect(r).toMatchObject({ codigo: 102, origem: 'produto', motivo: 'menor_produto' });
	});

	test('produto sem roteiro e grupo com padrão: usa o padrão do grupo', () => {
		const r = escolherRoteiro({ padraoProduto: 1, grupo: GRUPO(3), roteiros: [G1, G3] });
		expect(r).toMatchObject({ codigo: 203, numero: 3, origem: 'grupo', padrao: true, motivo: 'padrao_grupo' });
		expect(r.grupo).toEqual({ codigo: 5, nome: 'Esquadrias metálicas', ativo: true });
	});

	test('grupo sem padrão (ou padrão inexistente): usa o de menor número do grupo', () => {
		expect(escolherRoteiro({ grupo: GRUPO(null), roteiros: [G3, G1] })).toMatchObject({ codigo: 201, origem: 'grupo', padrao: false, motivo: 'menor_grupo' });
		expect(escolherRoteiro({ grupo: GRUPO(9), roteiros: [G3, G1] })).toMatchObject({ codigo: 201, motivo: 'menor_grupo' });
	});

	test('grupo inativo: o roteiro do grupo continua valendo', () => {
		const r = escolherRoteiro({ grupo: GRUPO(1, 'N'), roteiros: [G1] });
		expect(r).toMatchObject({ codigo: 201, origem: 'grupo', grupo: { ativo: false } });
	});

	test('sem roteiro no produto nem no grupo (ou produto sem grupo): nenhum', () => {
		expect(escolherRoteiro({ grupo: GRUPO(1), roteiros: [] })).toBeNull();
		expect(escolherRoteiro({ grupo: null, roteiros: [G1] })).toBeNull();
	});

	test('roteiros de outro grupo nunca entram', () => {
		const r = escolherRoteiro({ grupo: GRUPO(null), roteiros: [OUTRO, G3] });
		expect(r.codigo).toBe(203);
		expect(r.alternativas.map((a) => a.codigo)).toEqual([203]);
	});

	test('roteiro escolhido na tela: vale o do produto ou o do grupo do produto', () => {
		expect(escolherRoteiro({ padraoProduto: 1, grupo: GRUPO(3), roteiros: [P1, G1, G3] }, { roteiroId: 201 }))
			.toMatchObject({ codigo: 201, origem: 'grupo', motivo: 'escolhido' });
		expect(escolherRoteiro({ padraoProduto: 1, grupo: GRUPO(3), roteiros: [P1, P2] }, { roteiroId: 102 }))
			.toMatchObject({ codigo: 102, origem: 'produto', motivo: 'escolhido' });
	});

	test('roteiro escolhido que não é do produto nem do grupo dele: erro (422 na rota)', () => {
		expect(() => escolherRoteiro({ grupo: GRUPO(1), roteiros: [P1, G1] }, { roteiroId: 301 })).toThrow(ErroRoteiro);
		expect(() => escolherRoteiro({ grupo: GRUPO(1), roteiros: [P1, G1] }, { roteiroId: 999 })).toThrow(/não é do produto nem do grupo/);
	});

	test('número do roteiro (legado): só entre os do produto; inexistente = nenhum', () => {
		expect(escolherRoteiro({ grupo: GRUPO(1), roteiros: [P1, P2, G1] }, { numero: 2 })).toMatchObject({ codigo: 102 });
		expect(escolherRoteiro({ grupo: GRUPO(1), roteiros: [G1] }, { numero: 1 })).toBeNull();
	});

	test('somenteProduto (importador de estrutura): ignora o roteiro do grupo', () => {
		expect(escolherRoteiro({ grupo: GRUPO(1), roteiros: [G1] }, {}, { somenteProduto: true })).toBeNull();
		expect(escolherRoteiro({ grupo: GRUPO(1), roteiros: [P2, G1] }, {}, { somenteProduto: true })).toMatchObject({ codigo: 102 });
	});

	test('linha do desktop com produto e GRUPO_ID preenchidos é tratada como roteiro do produto', () => {
		const r = escolherRoteiro({ grupo: GRUPO(1), roteiros: [{ codigo: 105, produto: 10, grupo: 5, numero: 4 }, G1] });
		expect(r).toMatchObject({ codigo: 105, origem: 'produto' });
	});
});

describe('roteiroDoProduto (com o banco simulado)', () => {
	// Respostas por consulta: colunas do script, produto + grupo e roteiros
	function simular({ colunas = true, produto, roteiros }) {
		db.query.mockImplementation(async (sql) => {
			if (/^SHOW COLUMNS/.test(sql)) return colunas ? [{ Field: 'x' }] : [];
			if (/FROM .*cad_prod p LEFT JOIN/.test(sql)) return produto ? [produto] : [];
			if (/FROM operacoes o/.test(sql)) return roteiros;
			return [];
		});
	}
	const linha = (r) => ({ ...r, setor_nome: 'Almoxarifado', etapas: 3, tempo_seg: 5400 });

	test('produto sem roteiro próprio com grupo padrão: roteiro do grupo, com o nome do grupo', async () => {
		simular({ produto: { codigo: 10, grupo: 5, padrao: 1, grupo_nome: 'Esquadrias metálicas', grupo_ativo: 'S', grupo_padrao: 3 }, roteiros: [linha(G1), linha(G3)] });
		const r = await servico.roteiroDoProduto(10);
		expect(r).toMatchObject({ codigo: 203, origem: 'grupo', grupo: { nome: 'Esquadrias metálicas' }, tempo_total: '01:30:00', etapas: 3 });
		const sqlRoteiros = db.query.mock.calls.map((c) => c[0]).find((s) => /FROM operacoes o/.test(s));
		expect(sqlRoteiros).toMatch(/GRUPO_ID = :grupo/);
	});

	test('produto com roteiro próprio e padrão: o do produto', async () => {
		simular({ produto: { codigo: 10, grupo: 5, padrao: 2, grupo_nome: 'G', grupo_ativo: 'S', grupo_padrao: 1 }, roteiros: [linha(P1), linha(P2), linha(G1)] });
		expect(await servico.roteiroDoProduto(10)).toMatchObject({ codigo: 102, origem: 'produto' });
	});

	test('roteiro escolhido inválido: ErroRoteiro', async () => {
		simular({ produto: { codigo: 10, grupo: 5, padrao: null, grupo_nome: 'G', grupo_ativo: 'S', grupo_padrao: null }, roteiros: [linha(P1)] });
		await expect(servico.roteiroDoProduto(10, { roteiroId: 301 })).rejects.toThrow(ErroRoteiro);
	});

	test('produto inexistente ou código vazio: nenhum', async () => {
		simular({ produto: null, roteiros: [] });
		expect(await servico.roteiroDoProduto(0)).toBeNull();
		expect(await servico.roteiroDoProduto(99)).toBeNull();
	});
});

describe('base sem o script do roteiro de grupo', () => {
	test('consulta só os roteiros do produto (sem GRUPO_ID) e não oferece o grupo', async () => {
		jest.spyOn(console, 'warn').mockImplementation(() => {});
		let isolado;
		let banco;
		jest.isolateModules(() => {
			banco = require('../../databases/sq_producao');
			isolado = require('../../services/ppcp/roteiro');
		});
		banco.query.mockImplementation(async (sql) => {
			if (/^SHOW COLUMNS/.test(sql)) return [];
			if (/cad_prod p LEFT JOIN/.test(sql)) return [{ codigo: 10, grupo: 5, padrao: null, grupo_nome: 'G', grupo_ativo: 'S', grupo_padrao: null }];
			if (/FROM operacoes o/.test(sql)) return [];
			return [];
		});
		expect(await isolado.roteiroDoProduto(10)).toBeNull();
		const sqls = banco.query.mock.calls.map((c) => c[0]);
		expect(sqls.find((s) => /FROM operacoes o/.test(s))).not.toMatch(/GRUPO_ID/);
		expect(sqls.find((s) => /cad_prod p LEFT JOIN/.test(s))).not.toMatch(/g\.ROTEIRO_PADRAO/);
		expect(await isolado.temRoteiroGrupo()).toBe(false);
	});
});
