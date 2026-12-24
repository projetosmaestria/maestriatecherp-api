/*
 * Testes do cadastro de regras de ISS (services/geral/regra_iss.js), sem banco:
 * leitura dos dados (domínios, responsável x retenção, aplicação específica, cidades), validação no banco
 * (itens, cidades, item da lista e tributação), duplicidade (condições + itens/cidades em comum),
 * gravação em transação, exclusão tudo ou nada com os usos e banco antigo sem as cidades por regra.
 * Rodar: npx jest test/geral/regra_iss
 */
jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(),
	escape: (v) => `'${v}'`,
	transaction: jest.fn(async (rotina) => rotina({ id: 'tx' })),
}));
jest.mock('../../databases/sq_financeiro', () => ({}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', multiEmpresa: () => false, porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));

const publico = require('../../databases/sq_publico');
const filiaisUsuario = require('../../utils/filiais_usuario');
const regrasIss = require('../../services/geral/regra_iss');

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
	quando(/SHOW TABLES LIKE 'regras_issqn'/, [{ t: 'regras_issqn' }]);
	quando(/SHOW TABLES LIKE 'cidades_regra_issqn'/, [{ t: 'cidades_regra_issqn' }]);
	quando(/SHOW TABLES FROM dp_principal LIKE 'tributacao_municipio'/, [{ t: 'tributacao_municipio' }]);
	quando(/SHOW COLUMNS FROM regras_issqn/, [{ Field: 'CODIGO' }, { Field: 'APLICACAO_CIDADE' }, { Field: 'TRIBUTACAO_MUNICIPIO_ID' }]);
	quando(/FROM cad_serv WHERE CODIGO IN/, (r) => r.codigos.map((codigo) => ({ codigo })));
	quando(/FROM municipios WHERE CODIGO_IBGE IN/, (r) => r.ibges.map((codigo) => ({ codigo })));
	quando(/FROM lista_servicos WHERE CODIGO = :codigo/, [{ CODIGO: 52 }]);
});

const BASE = { descricao: 'PR 2%', tipo_trans: 'V', uf_emit: 'PR', regime_emit: 'N', aliq_issqn: '2', resp_retencao_iss: 'P' };
const erroDeTabela = (code) => Object.assign(new Error(code), { original: { code } });
const sqlCom = (trecho) => executados.filter((e) => e.sql.includes(trecho));

describe('leitura dos dados', () => {
	test('padrões do desktop: indiferente, regime simples, aplicação geral, situação TP', () => {
		const { dados, problemas } = regrasIss.lerDados({ descricao: ' regra ' });
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({
			descricao: 'regra', tipo_trans: '*', uf_emit: '*', regime_emit: 'S', ativ_emit: '*', consum_final: '*', aplic_serv: 'G', subaplic_serv: 'S',
			aplicacao_cidade: 'GERAL', aliq_issqn: 0, resp_retencao_iss: 'P', reter_issqn: 'N', situacao_iss_londrina: 'TP', itens: [], cidades: [],
		});
	});

	test('o responsável manda na retenção (tomador retém, prestador não)', () => {
		expect(regrasIss.lerDados({ ...BASE, resp_retencao_iss: 'T', reter_issqn: 'N' }).dados.reter_issqn).toBe('S');
		expect(regrasIss.lerDados({ ...BASE, resp_retencao_iss: 'P', reter_issqn: 'S' }).dados.reter_issqn).toBe('N');
	});

	test('alíquota com vírgula, arredondada em 2 casas e entre 0 e 100', () => {
		expect(regrasIss.lerDados({ ...BASE, aliq_issqn: '2,555' }).dados.aliq_issqn).toBe(2.56);
		expect(regrasIss.lerDados({ ...BASE, aliq_issqn: '101' }).problemas).toEqual(['A alíquota do ISS deve ficar entre 0 e 100%.']);
		expect(regrasIss.lerDados({ ...BASE, aliq_issqn: 'abc' }).problemas).toHaveLength(1);
	});

	test('valores fora do domínio e descrição obrigatória', () => {
		const { problemas } = regrasIss.lerDados({ descricao: '', uf_emit: 'XX', regime_emit: 'Q', tipo_trans: 'Z' });
		expect(problemas).toEqual([
			'Tipo de transação inválido(a): "Z".', 'UF do emitente inválido(a): "XX".', 'Regime do emitente inválido(a): "Q".', 'Informe a descrição.',
		]);
		expect(regrasIss.lerDados({ descricao: 'x'.repeat(101) }).problemas[0]).toMatch('até 100 caracteres');
	});

	test('aplicação específica exige itens; repetidos são ignorados; geral descarta a lista', () => {
		expect(regrasIss.lerDados({ ...BASE, aplic_serv: 'E', subaplic_serv: 'G', itens: [] }).problemas)
			.toEqual(['Aplicação específica: inclua ao menos um item na lista de grupos de serviços.']);
		expect(regrasIss.lerDados({ ...BASE, aplic_serv: 'E', subaplic_serv: 'F', itens: ['1', { codigo: 1 }, '3'] }).dados.itens).toEqual([1, 3]);
		expect(regrasIss.lerDados({ ...BASE, aplic_serv: 'E', itens: ['x'] }).problemas[0]).toMatch('Item inválido');
		const geral = regrasIss.lerDados({ ...BASE, aplic_serv: 'G', subaplic_serv: 'F', itens: ['1'] }).dados;
		expect(geral).toMatchObject({ subaplic_serv: 'S', itens: [] });
	});

	test('cidades: IBGE com 7 dígitos, sem repetir e tamanhos dos códigos do município', () => {
		const { dados, problemas } = regrasIss.lerDados({ ...BASE, aplicacao_cidade: 'ESPECIFICA', cidades: [
			{ codigo_ibge: '4113700', codigo_servico_municipio: ' 0101 ' }, { codigo_ibge: '4113700' }, { codigo_ibge: '123' },
			{ codigo_ibge: '4106902', codigo_servico_municipio: 'x'.repeat(11), codigo_beneficio_municipio: 'y'.repeat(21) },
		] });
		expect(dados.cidades.map((c) => c.codigo_ibge)).toEqual(['4113700', '4106902']);
		expect(dados.cidades[0].codigo_servico_municipio).toBe('0101');
		expect(problemas).toEqual([
			'A cidade 4113700 está repetida na lista.', 'Código IBGE inválido na lista de cidades: "123".',
			'Cidade 4106902: o código de serviço do município deve ter até 10 caracteres.',
			'Cidade 4106902: o código de benefício do município deve ter até 20 caracteres.',
		]);
		expect(regrasIss.lerDados({ ...BASE, aplicacao_cidade: 'ESPECIFICA' }).problemas).toEqual(['Aplicação específica nas cidades: inclua ao menos uma cidade.']);
	});

	test('tributação do município só vale com item da lista', () => {
		expect(regrasIss.lerDados({ ...BASE, item_lista_servico: 0, tributacao_municipio_id: 5 }).dados.tributacao_municipio_id).toBe(0);
		expect(regrasIss.lerDados({ ...BASE, item_lista_servico: 52, tributacao_municipio_id: 5 }).dados.tributacao_municipio_id).toBe(5);
	});
});

describe('validação no banco', () => {
	test('itens, cidades e item da lista que não existem', async () => {
		quando(/FROM cad_sgru WHERE CODIGO IN/, [{ codigo: 1 }]);
		quando(/FROM municipios WHERE CODIGO_IBGE IN/, []);
		quando(/FROM lista_servicos WHERE CODIGO = :codigo/, []);
		await expect(regrasIss.validar({ ...BASE, aplic_serv: 'E', subaplic_serv: 'G', itens: ['1', '2'], aplicacao_cidade: 'ESPECIFICA', cidades: [{ codigo_ibge: '4113700' }], item_lista_servico: 999 }))
			.rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: [
				'Grupos de serviços não encontrado(s): 2.', 'Cidade(s) não encontrada(s) no cadastro de municípios: 4113700.', 'Item 999 não encontrado na lista de serviços.',
			] } });
	});

	test('tributação de outro item da lista é recusada', async () => {
		quando(/FROM dp_principal.tributacao_municipio WHERE ID = :id AND CODIGO_SERVICO_ID = :item/, []);
		await expect(regrasIss.validar({ ...BASE, item_lista_servico: 52, tributacao_municipio_id: 7 }))
			.rejects.toThrow('A tributação do município não pertence ao item da lista de serviços escolhido.');
	});

	test('filial não liberada para o usuário: 403 (sem_acesso)', async () => {
		quando(/FROM dp_principal.empresas WHERE FILIAL IN/, (r) => r.codigos.map((codigo) => ({ codigo })));
		filiaisUsuario.permitidas.mockResolvedValueOnce([1]);
		await expect(regrasIss.validar({ ...BASE, aplic_serv: 'E', subaplic_serv: 'F', itens: ['1', '2'] }, null, { userId: 5 }))
			.rejects.toMatchObject({ tipo: 'sem_acesso' });
	});
});

describe('duplicidade', () => {
	test('mesmas condições com aplicação geral: duplicada (ignorando a própria regra)', async () => {
		quando(/SELECT CODIGO codigo, DESCRICAO descricao FROM regras_issqn WHERE TIPO_TRANS = :tipo_trans/, (r) => (r.codigo === 3 ? [] : [{ codigo: 3, descricao: 'PR 2%' }]));
		await expect(regrasIss.validar(BASE)).rejects.toThrow('Já existe regra com as mesmas condições para os mesmos serviços e cidades: PR 2% (cód. 3).');
		await expect(regrasIss.validar(BASE, 3)).resolves.toMatchObject({ descricao: 'PR 2%' });
	});

	test('cidades específicas: só conflita quando há cidade em comum', async () => {
		quando(/FROM regras_issqn WHERE TIPO_TRANS = :tipo_trans/, [{ codigo: 3, descricao: 'PR 2%' }, { codigo: 4, descricao: 'PR 3%' }]);
		quando(/FROM cidades_regra_issqn c\s+LEFT JOIN municipios/, [{ regra: 4, item: '4113700', nome: 'LONDRINA' }]);
		const corpo = { ...BASE, aplicacao_cidade: 'ESPECIFICA', cidades: [{ codigo_ibge: '4113700' }] };
		await expect(regrasIss.validar(corpo)).rejects.toThrow('PR 3% (cód. 4; cidade(s) em comum: LONDRINA)');
		quando(/FROM cidades_regra_issqn c\s+LEFT JOIN municipios/, []);
		await expect(regrasIss.validar(corpo)).resolves.toMatchObject({ aplicacao_cidade: 'ESPECIFICA' });
	});

	test('serviços específicos: só conflita quando há item em comum', async () => {
		quando(/FROM regras_issqn WHERE TIPO_TRANS = :tipo_trans/, [{ codigo: 3, descricao: 'PR 2%' }]);
		quando(/FROM itens_regra_issqn WHERE REGRA IN/, []);
		const corpo = { ...BASE, aplic_serv: 'E', subaplic_serv: 'S', itens: ['10'] };
		await expect(regrasIss.validar(corpo)).resolves.toMatchObject({ itens: [10] });
		quando(/FROM itens_regra_issqn WHERE REGRA IN/, [{ regra: 3, item: 10 }]);
		await expect(regrasIss.validar(corpo)).rejects.toThrow('PR 2% (cód. 3; 1 item(ns) em comum)');
	});
});

describe('gravação', () => {
	test('inclusão grava regra, itens e cidades na mesma transação', async () => {
		quando(/INSERT INTO regras_issqn/, [77, 1]);
		await regrasIss.gravar(0, { ...BASE, aplic_serv: 'E', itens: ['10', '11'], aplicacao_cidade: 'ESPECIFICA', cidades: [{ codigo_ibge: '4113700', codigo_beneficio_municipio: 'B1' }] }).catch(() => null);
		expect(publico.transaction).toHaveBeenCalledTimes(1);
		const [regra] = sqlCom('INSERT INTO regras_issqn');
		expect(regra.transaction).toEqual({ id: 'tx' });
		expect(regra.sql).toMatch('APLICACAO_CIDADE');
		expect(regra.sql).toMatch('TRIBUTACAO_MUNICIPIO_ID');
		const [itens] = sqlCom('INSERT INTO itens_regra_issqn');
		expect(itens.replacements).toMatchObject({ id: 77, tipo: 'S', i0: 10, i1: 11 });
		const [cidades] = sqlCom('INSERT INTO cidades_regra_issqn');
		expect(cidades.replacements).toMatchObject({ id: 77, c0: '4113700', b0: 'B1', s0: '' });
	});

	test('com a transação da simulação, não abre outra e lê tudo por ela', async () => {
		quando(/FROM regras_issqn r/, [{ codigo: 9, descricao: 'PR 2%', aplic_serv: 'G', subaplic_serv: 'S', aplicacao_cidade: 'GERAL', aliq_issqn: '2.00' }]);
		const { antes, depois } = await regrasIss.gravar(9, { ...BASE, item_lista_servico: 52 }, { transaction: { id: 'simulacao' } });
		expect([antes.codigo, depois.codigo]).toEqual([9, 9]);
		expect(publico.transaction).not.toHaveBeenCalled();
		expect(executados.filter((e) => !/^SHOW/.test(e.sql)).every((e) => e.transaction && e.transaction.id === 'simulacao')).toBe(true);
	});

	test('alteração troca itens e cidades e atualiza a data da regra', async () => {
		quando(/FROM regras_issqn r LEFT JOIN lista_servicos/, [{ codigo: 9, descricao: 'PR', aplic_serv: 'G', aplicacao_cidade: 'GERAL', aliq_issqn: '2.00' }]);
		await regrasIss.gravar(9, BASE);
		const [update] = sqlCom('UPDATE regras_issqn');
		expect(update.sql).toMatch('DATA_REGRA = NOW()');
		expect(update.replacements.id).toBe(9);
		expect(sqlCom('DELETE FROM itens_regra_issqn WHERE REGRA = :id')).toHaveLength(1);
		expect(sqlCom('DELETE FROM cidades_regra_issqn WHERE REGRA_ISSQN_ID = :id')).toHaveLength(1);
		expect(sqlCom('INSERT INTO itens_regra_issqn')).toHaveLength(0);
	});

	test('regra inexistente na alteração: nao_encontrado', async () => {
		await expect(regrasIss.gravar(9, BASE)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	const REGRAS = (r) => [{ codigo: 3, descricao: 'PR 2%', aplic_serv: 'G', aplicacao_cidade: 'GERAL', aliq_issqn: '2' }, { codigo: 4, descricao: 'PR 3%', aplic_serv: 'G', aplicacao_cidade: 'GERAL', aliq_issqn: '3' }]
		.filter((x) => x.codigo === r.codigo);

	test('em uso: nada é excluído e a resposta lista os usos', async () => {
		quando(/FROM regras_issqn r LEFT JOIN lista_servicos/, REGRAS);
		quando(/FROM dp_principal.ser_orca WHERE REGRA_ISSQN IN/, [{ codigo: 4, qtd: 1200 }]);
		quando(/FROM dp_principal.prenota_servico/, erroDeTabela('ER_NO_SUCH_TABLE'));
		await expect(regrasIss.excluir('3,4')).rejects.toMatchObject({
			tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 4, descricao: 'PR 3%', usos: ['1.200 serviço(s) em orçamentos'] }] },
		});
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});

	test('livres: exclui itens, cidades e regras na transação', async () => {
		quando(/FROM regras_issqn r LEFT JOIN lista_servicos/, REGRAS);
		const excluidas = await regrasIss.excluir('3,4');
		expect(excluidas.map((r) => r.codigo)).toEqual([3, 4]);
		expect(sqlCom('DELETE FROM').map((e) => e.sql)).toEqual([
			'DELETE FROM itens_regra_issqn WHERE REGRA IN (:codigos)', 'DELETE FROM cidades_regra_issqn WHERE REGRA_ISSQN_ID IN (:codigos)', 'DELETE FROM regras_issqn WHERE CODIGO IN (:codigos)',
		]);
		expect(sqlCom('DELETE FROM').every((e) => e.transaction)).toBe(true);
	});

	test('código inexistente: nada é excluído', async () => {
		quando(/FROM regras_issqn r LEFT JOIN lista_servicos/, REGRAS);
		await expect(regrasIss.excluir('3,8')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(sqlCom('DELETE FROM')).toHaveLength(0);
	});
});

describe('estrutura do banco', () => {
	test('sem a tabela de regras: sem_tabela', async () => {
		quando(/SHOW TABLES LIKE 'regras_issqn'/, []);
		await expect(regrasIss.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela' });
	});

	test('banco antigo sem cidades por regra: força aplicação geral e não grava as colunas novas', async () => {
		quando(/SHOW COLUMNS FROM regras_issqn/, [{ Field: 'CODIGO' }]);
		quando(/INSERT INTO regras_issqn/, [5, 1]);
		const dados = await regrasIss.validar({ ...BASE, aplicacao_cidade: 'ESPECIFICA', cidades: [{ codigo_ibge: '4113700' }], item_lista_servico: 52, tributacao_municipio_id: 3 });
		expect(dados).toMatchObject({ aplicacao_cidade: 'GERAL', cidades: [], tributacao_municipio_id: 0 });
		await regrasIss.gravar(0, BASE).catch(() => null);
		const [insert] = sqlCom('INSERT INTO regras_issqn');
		expect(insert.sql).not.toMatch('APLICACAO_CIDADE');
		expect(insert.sql).not.toMatch('TRIBUTACAO_MUNICIPIO_ID');
		expect(sqlCom('cidades_regra_issqn')).toHaveLength(0);
	});
});

describe('listagem', () => {
	test('busca por UF procura emitente e destinatário; sem ordem usa a prioridade do desktop', async () => {
		quando(/SELECT COUNT\(\*\) total FROM regras_issqn r/, [{ total: 1 }]);
		quando(/SELECT r.CODIGO codigo, r.DESCRICAO descricao, CAST/, [{ codigo: 3, descricao: 'PR', aliq_issqn: '2.5' }]);
		const resultado = await regrasIss.listar({ texto: 'pr' }, { permitido: () => true });
		expect(resultado).toEqual({ total: 1, data: [{ codigo: 3, descricao: 'PR', aliq_issqn: '2.50' }] });
		const [lista] = sqlCom('SELECT r.CODIGO codigo');
		expect(lista.sql).toMatch('r.UF_EMIT = :uf');
		expect(lista.replacements.uf).toBe('PR');
		expect(lista.sql).toMatch(/ORDER BY \(CASE r.APLIC_SERV WHEN 'E' THEN 1/);
	});

	test('filtro avançado inválido vira erro de validação', async () => {
		await expect(regrasIss.listar({ avancado: '{"op":"E","itens":[{"campo":"nao_existe","operador":"igual","valor":"1"}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});
