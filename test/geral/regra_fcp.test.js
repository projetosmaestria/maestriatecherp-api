/*
 * Testes do cadastro de regras de FCP (services/geral/regra_fcp.js), sem banco:
 * leitura dos dados (domínios, aplicação geral/condicional/específica, tipos de produto, alíquota), validação no banco
 * (itens e cadastros da condição), duplicidade (condições + itens/tipos em comum), gravação em transação
 * e exclusão tudo ou nada com os usos.
 * Rodar: npx jest test/geral/regra_fcp
 */
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(),
	escape: (v) => `'${v}'`,
	transaction: jest.fn(async (rotina) => rotina({ id: 'tx' })),
}));
jest.mock('../../databases/sq_financeiro', () => ({}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', multiEmpresa: () => false, porEmpresa: (criar) => () => criar() }));

const publico = require('../../databases/sq_publico');
const regrasFcp = require('../../services/geral/regra_fcp');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	publico.query.mockImplementation(async (comBanco, opcoes = {}) => {
		const sql = comBanco.replace(/dp_publico\./g, '');
		executados.push({ sql, replacements: opcoes.replacements || {}, transaction: opcoes.transaction });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'regras_fcp'/, [{ t: 'regras_fcp' }]);
	quando(/SHOW TABLES LIKE 'itens_regra_fcp'/, [{ t: 'itens_regra_fcp' }]);
	quando(/FROM cad_prod WHERE CODIGO IN/, (r) => r.codigos.map((codigo) => ({ codigo })));
	quando(/FROM cad_pgru WHERE CODIGO IN/, (r) => r.codigos.map((codigo) => ({ codigo })));
	quando(/FROM class_fiscal WHERE CODIGO IN/, (r) => r.codigos.map((codigo) => ({ codigo })));
	quando(/FROM cad_pgru WHERE CODIGO = :grupo/, [{ CODIGO: 3 }]);
	quando(/FROM subgrupos WHERE COD_GRUPO/, [{ CODIGO: 1 }]);
	quando(/FROM cad_pmar WHERE CODIGO/, [{ CODIGO: 5 }]);
	quando(/FROM class_fiscal WHERE CODIGO = :class_fiscal/, [{ CODIGO: 9 }]);
});

const BASE = { descricao: 'FCP RJ', tipo_trans: 'V', uf_dest: 'RJ', aliquota: '2' };
const erroDeTabela = (code) => Object.assign(new Error(code), { original: { code } });
const sqlCom = (trecho) => executados.filter((e) => e.sql.includes(trecho));

describe('leitura dos dados', () => {
	test('padrões do desktop: indiferente, aplicação geral, base do ICMS, sem somar na nota', () => {
		const { dados, problemas } = regrasFcp.lerDados({ descricao: ' regra ' });
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({
			descricao: 'regra', tipo_trans: '*', uf_dest: '*', contribuinte: '*', consumidor_final: '*', atividade_empresa: '*', aplic_prod: 'G',
			subaplic_prod: 'P', grupo: 0, subgrupo: 0, marca: 0, class_fiscal: 0, tipo_prod: 'NNNNNNNNNN', aliquota: 0, base_aliquota: 'BASE_ICMS',
			somar_total_nota: 'N', itens: [],
		});
	});

	test('descrição obrigatória e com até 100 caracteres (o desktop aceitava vazia)', () => {
		expect(regrasFcp.lerDados({}).problemas).toContain('Informe a descrição.');
		expect(regrasFcp.lerDados({ descricao: 'x'.repeat(101) }).problemas[0]).toMatch(/até 100/);
	});

	test('alíquota entre 0 e 99,99 (limite da coluna) e com vírgula', () => {
		expect(regrasFcp.lerDados({ ...BASE, aliquota: '2,5' }).dados.aliquota).toBe(2.5);
		expect(regrasFcp.lerDados({ ...BASE, aliquota: '100' }).problemas[0]).toMatch(/entre 0 e 99,99/);
		expect(regrasFcp.lerDados({ ...BASE, aliquota: '-1' }).problemas[0]).toMatch(/entre 0 e 99,99/);
	});

	test('códigos fora do domínio são recusados', () => {
		const { problemas } = regrasFcp.lerDados({ ...BASE, tipo_trans: 'X', uf_dest: 'ZZ', base_aliquota: 'OUTRA', somar_total_nota: 'T' });
		expect(problemas).toEqual(expect.arrayContaining([expect.stringMatching(/Tipo de transação/), expect.stringMatching(/UF/), expect.stringMatching(/Base/), expect.stringMatching(/Somar/)]));
	});

	test('fora da condicional, grupo/subgrupo/marca/classificação ficam 0 e os tipos "N" (como o desktop)', () => {
		const { dados } = regrasFcp.lerDados({ ...BASE, aplic_prod: 'G', grupo: '3', marca: '5', tipo_prod: [0, 1] });
		expect(dados).toMatchObject({ grupo: 0, marca: 0, tipo_prod: 'NNNNNNNNNN', subaplic_prod: 'P' });
	});

	test('condicional: tipos de produto pela posição e ao menos um marcado', () => {
		expect(regrasFcp.lerDados({ ...BASE, aplic_prod: 'C', tipo_prod: [0, 9] }).dados.tipo_prod).toBe('SNNNNNNNNS');
		expect(regrasFcp.lerDados({ ...BASE, aplic_prod: 'C', tipo_prod: 'snsnsnsnsn' }).dados.tipo_prod).toBe('SNSNSNSNSN');
		expect(regrasFcp.lerDados({ ...BASE, aplic_prod: 'C', tipo_prod: [] }).problemas[0]).toMatch(/ao menos um tipo/);
	});

	test('condicional: subgrupo só com grupo', () => {
		expect(regrasFcp.lerDados({ ...BASE, aplic_prod: 'C', tipo_prod: [0], subgrupo: '2' }).problemas[0]).toMatch(/escolha antes o grupo/);
		expect(regrasFcp.lerDados({ ...BASE, aplic_prod: 'C', tipo_prod: [0], grupo: '3', subgrupo: '2' }).dados).toMatchObject({ grupo: 3, subgrupo: 2 });
	});

	test('específica: exige itens, sem repetidos', () => {
		expect(regrasFcp.lerDados({ ...BASE, aplic_prod: 'E', subaplic_prod: 'P' }).problemas[0]).toMatch(/ao menos um item/);
		const { dados } = regrasFcp.lerDados({ ...BASE, aplic_prod: 'E', subaplic_prod: 'G', itens: ['3', { codigo: '3' }, '4'] });
		expect(dados).toMatchObject({ subaplic_prod: 'G', itens: [3, 4] });
	});
});

describe('validação no banco', () => {
	test('banco sem a tabela: 409 sem_tabela', async () => {
		quando(/SHOW TABLES LIKE 'regras_fcp'/, []);
		await expect(regrasFcp.validar(BASE)).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('itens que não existem no cadastro', async () => {
		quando(/FROM cad_prod WHERE CODIGO IN/, [{ codigo: 12 }]);
		await expect(regrasFcp.validar({ ...BASE, aplic_prod: 'E', subaplic_prod: 'P', itens: ['12', '13'] }))
			.rejects.toMatchObject({ tipo: 'invalido', message: expect.stringMatching(/Produtos não encontrado\(s\): 13/) });
	});

	test('cadastros da condição que não existem', async () => {
		quando(/FROM cad_pmar WHERE CODIGO/, []);
		quando(/FROM subgrupos WHERE COD_GRUPO/, []);
		await expect(regrasFcp.validar({ ...BASE, aplic_prod: 'C', tipo_prod: [0], grupo: '3', subgrupo: '7', marca: '5' }))
			.rejects.toMatchObject({ detalhes: { erros: expect.arrayContaining([expect.stringMatching(/Subgrupo 7/), expect.stringMatching(/Marca 5/)]) } });
	});

	test('mesmas condições na geral: regra repetida (o desktop gravava mesmo assim)', async () => {
		quando(/FROM regras_fcp WHERE TIPO_TRANS/, [{ codigo: 4, descricao: 'Outra', tipo_prod: 'NNNNNNNNNN' }]);
		await expect(regrasFcp.validar(BASE)).rejects.toMatchObject({ message: expect.stringMatching(/Outra \(cód\. 4\)/) });
		const consulta = sqlCom('FROM regras_fcp WHERE TIPO_TRANS')[0];
		expect(consulta.sql).toMatch(/CONTRIBUINTE = :contribuinte AND CONSUMIDOR_FINAL = :consumidor_final AND ATIVIDADE_EMPRESA/);
		expect(consulta.replacements.codigo).toBe(0);
	});

	test('condicional: só conflita com tipo de produto em comum', async () => {
		quando(/FROM regras_fcp WHERE TIPO_TRANS/, [{ codigo: 4, descricao: 'Revenda', tipo_prod: 'NNNNNNNNSN' }]);
		await expect(regrasFcp.validar({ ...BASE, aplic_prod: 'C', tipo_prod: [7] })).resolves.toMatchObject({ tipo_prod: 'NNNNNNNSNN' });
		await expect(regrasFcp.validar({ ...BASE, aplic_prod: 'C', tipo_prod: [8] })).rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('específica: só conflita com item em comum', async () => {
		quando(/FROM regras_fcp WHERE TIPO_TRANS/, [{ codigo: 4, descricao: 'Cadeiras', tipo_prod: 'NNNNNNNNNN' }]);
		quando(/FROM itens_regra_fcp WHERE REGRA IN/, []);
		await expect(regrasFcp.validar({ ...BASE, aplic_prod: 'E', subaplic_prod: 'P', itens: ['12'] })).resolves.toMatchObject({ itens: [12] });
		quando(/FROM itens_regra_fcp WHERE REGRA IN/, [{ regra: 4, item: 12 }]);
		await expect(regrasFcp.validar({ ...BASE, aplic_prod: 'E', subaplic_prod: 'P', itens: ['12'] }))
			.rejects.toMatchObject({ message: expect.stringMatching(/1 item\(ns\) em comum/) });
	});
});

describe('gravação', () => {
	test('com a transação da simulação, não abre outra e lê tudo por ela', async () => {
		quando(/FROM regras_fcp r/, [{ codigo: 5, descricao: 'FCP RJ', aplic_prod: 'G', subaplic_prod: 'P', aliquota: '2.00', tipo_prod: 'NNNNNNNNNN' }]);
		await regrasFcp.gravar(5, BASE, { transaction: { id: 'simulacao' } });
		expect(publico.transaction).not.toHaveBeenCalled();
		expect(executados.filter((e) => !/^SHOW/.test(e.sql)).every((e) => e.transaction && e.transaction.id === 'simulacao')).toBe(true);
	});

	test('inclusão grava regra e itens na mesma transação', async () => {
		quando(/INSERT INTO regras_fcp/, [77]);
		quando(/FROM regras_fcp r/, [{ codigo: 77, descricao: 'FCP RJ', aplic_prod: 'E', subaplic_prod: 'P', aliquota: '2.00', tipo_prod: 'NNNNNNNNNN' }]);
		const { antes, depois: regra } = await regrasFcp.gravar(0, { ...BASE, aplic_prod: 'E', subaplic_prod: 'P', itens: ['12', '15'] });
		expect(antes).toBeNull();
		expect(regra).toMatchObject({ codigo: 77, aplic_prod: 'E' });
		const [insercao] = sqlCom('INSERT INTO regras_fcp');
		expect(insercao.transaction).toEqual({ id: 'tx' });
		expect(insercao.replacements).toMatchObject({ aliquota: 2, uf_dest: 'RJ', subaplic_prod: 'P' });
		const [itens] = sqlCom('INSERT INTO itens_regra_fcp');
		expect(itens.sql).toMatch(/\(:id, 'P', :i0\), \(:id, 'P', :i1\)/);
		expect(itens.replacements).toMatchObject({ id: 77, i0: 12, i1: 15 });
		expect(itens.transaction).toEqual({ id: 'tx' });
	});

	test('alteração refaz os itens e devolve antes e depois', async () => {
		quando(/FROM regras_fcp r/, [{ codigo: 5, descricao: 'FCP RJ', aplic_prod: 'G', subaplic_prod: 'P', aliquota: '2.00', tipo_prod: 'NNNNNNNNNN' }]);
		const { antes, depois } = await regrasFcp.gravar(5, { ...BASE, aliquota: '1' });
		expect(antes.codigo).toBe(5);
		expect(depois.codigo).toBe(5);
		expect(sqlCom('UPDATE regras_fcp SET')[0].replacements).toMatchObject({ id: 5, aliquota: 1 });
		expect(sqlCom('DELETE FROM itens_regra_fcp WHERE REGRA = :id')).toHaveLength(1);
	});

	test('alteração de regra que não existe: 404', async () => {
		await expect(regrasFcp.gravar(99, BASE)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	beforeEach(() => {
		quando(/FROM regras_fcp r/, (r) => [{ codigo: r.codigo, descricao: `Regra ${r.codigo}`, aplic_prod: 'G', subaplic_prod: 'P', aliquota: '2.00', tipo_prod: 'NNNNNNNNNN' }]);
	});

	test('tudo ou nada: regra gravada em orçamentos bloqueia todas', async () => {
		quando(/FROM dp_principal\.pro_orca/, [{ codigo: 4, qtd: 3 }]);
		await expect(regrasFcp.excluir('3,4')).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [expect.objectContaining({ codigo: 4, usos: ['3 produto(s) em orçamentos'] })] } });
		expect(sqlCom('DELETE FROM regras_fcp')).toHaveLength(0);
	});

	test('tabela de uso ausente no cliente é ignorada; exclui itens e regras na transação', async () => {
		quando(/FROM dp_principal\.mvto_produtos_espelho/, erroDeTabela('ER_NO_SUCH_TABLE'));
		const excluidas = await regrasFcp.excluir('3,4');
		expect(excluidas).toHaveLength(2);
		expect(sqlCom('DELETE FROM itens_regra_fcp WHERE REGRA IN')[0].transaction).toEqual({ id: 'tx' });
		expect(sqlCom('DELETE FROM regras_fcp WHERE CODIGO IN')[0].replacements).toEqual({ codigos: [3, 4] });
	});

	test('erro inesperado na conferência de uso não exclui nada', async () => {
		quando(/FROM dp_principal\.mvto_produtos WHERE/, new Error('falha'));
		await expect(regrasFcp.excluir('3')).rejects.toThrow('falha');
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});
});

describe('listagem e buscas', () => {
	test('sem ordem escolhida: prioridade do desktop (específica, condicional, geral)', async () => {
		quando(/COUNT\(\*\) total FROM regras_fcp/, [{ total: 1 }]);
		quando(/SELECT r\.CODIGO codigo, r\.DESCRICAO descricao, CAST/, [{ codigo: 1, descricao: 'x', aliquota: '2', aplic_prod: 'G' }]);
		const r = await regrasFcp.listar({ texto: 'rj' }, { permitido: () => true });
		expect(r).toMatchObject({ total: 1, data: [{ aliquota: '2.00' }] });
		const lista = executados.find((e) => /ORDER BY/.test(e.sql) && e.sql.includes('FROM regras_fcp r'));
		expect(lista.sql).toMatch(/CASE r\.APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 ELSE 3 END/);
		expect(lista.replacements).toMatchObject({ uf: 'RJ' });
	});

	test('subgrupos sempre do grupo informado', async () => {
		quando(/COUNT\(\*\) total FROM subgrupos/, [{ total: 0 }]);
		await regrasFcp.buscarSubgrupos({ grupo: '3', texto: 'coz' });
		expect(sqlCom('FROM subgrupos x WHERE x.COD_GRUPO = :grupo')[0].replacements).toMatchObject({ grupo: 3 });
	});
});
