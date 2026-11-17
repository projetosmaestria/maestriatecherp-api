/*
 * Testes do cadastro de caixas padronizadas (services/vendas/caixa_padrao.js), sem banco: leitura dos dados
 * (medidas com vírgula, textos como digitados, tara opcional), repetidos na empresa, empresa não liberada,
 * exclusão tudo ou nada com os volumes, lista das ativas para o SAX Separação e listagem por empresa.
 * Rodar: npx jest test/vendas/caixa_padrao
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));
jest.mock('../../utils/filiais_usuario', () => ({
	condicao: jest.fn(async () => ''),
	liberada: jest.fn(async () => true),
}));

const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const caixas = require('../../services/vendas/caixa_padrao');
const filtros = require('../../controllers/vendas/caixa_padrao_filtros');
const { compilar } = require('../../utils/filtro_avancado');

let regras = [];
let chamadas = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	chamadas = [];
	jest.clearAllMocks();
	filiais.liberada.mockImplementation(async () => true);
	filiais.condicao.mockImplementation(async () => '');
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		chamadas.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/FROM dp_principal\.empresas WHERE FILIAL = :e/, (r) => (r.e === 1 ? [{ FILIAL: 1 }] : []));
});

const REQ = { userId: 5 };
const CAIXA = (id, nome, extra = {}) => ({
	id, empresa_id: 1, empresa_nome: 'Matriz', codigo: '', nome, comprimento: '40.00', largura: '30.00', altura: '20.00',
	tara: null, ativo: 'S', data_cadastro: '2026-11-17 10:00:00', data_alteracao: '2026-11-17 10:00:00', ...extra,
});
const prepararCaixas = (lista) => quando(/WHERE cp\.id = :id/, (r) => lista.filter((c) => c.id === r.id));

describe('leitura dos dados', () => {
	test('textos como digitados, medidas com vírgula decimal e tara opcional', () => {
		const { dados, problemas } = caixas.lerDados({ empresa_id: '1', codigo: ' 02 ', nome: '  Nº 02  Calha / palhetas ', comprimento: '15', largura: '15,5', altura: 80, tara: '' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ empresa_id: 1, codigo: '02', nome: 'Nº 02 Calha / palhetas', comprimento: 15, largura: 15.5, altura: 80, tara: null, ativo: 'S' });
	});

	test('obrigatórios, medidas inválidas e tara negativa numa única lista', () => {
		const { problemas } = caixas.lerDados({ comprimento: '0', largura: 'abc', tara: '-1', codigo: 'x'.repeat(21) });
		expect(problemas).toEqual([
			'Informe a empresa.',
			'Informe o nome ou modelo da caixa.',
			'O código deve ter até 20 caracteres.',
			'O comprimento deve ser um número maior que zero (cm).',
			'A largura deve ser um número maior que zero (cm).',
			'Informe a altura (cm).',
			'O peso da caixa vazia deve ser zero ou mais (kg).',
		]);
	});

	test('número no formato brasileiro com milhar e ativo só S ou N', () => {
		expect(caixas.numero('1.234,5')).toBe(1234.5);
		expect(caixas.numero('12.5')).toBe(12.5);
		expect(caixas.numero('')).toBeNull();
		expect(Number.isNaN(caixas.numero('1a'))).toBe(true);
		expect(caixas.lerDados({ ativo: 'n' }).dados.ativo).toBe('N');
		expect(caixas.lerDados({ ativo: 'x' }).dados.ativo).toBe('S');
	});
});

describe('validação no banco', () => {
	const CORPO = { empresa_id: 1, codigo: '13', nome: 'nº 13 grade MAIOR', comprimento: 220, largura: 15, altura: 90 };

	test('nome e código repetidos na empresa (sem diferenciar maiúsculas), ignorando o próprio registro', async () => {
		quando(/UPPER\(TRIM\(nome\)\) = UPPER\(:nome\)/, (r) => (r.id === 12 ? [] : [{ id: 12, nome: 'Nº 13 Grade maior' }]));
		quando(/UPPER\(TRIM\(codigo\)\) = UPPER\(:codigo\)/, (r) => (r.id === 12 ? [] : [{ id: 12, nome: 'Nº 13 Grade maior' }]));
		await expect(caixas.validar(CORPO, REQ)).rejects.toMatchObject({
			tipo: 'invalido',
			detalhes: { erros: ['Já existe a caixa "Nº 13 Grade maior" nesta empresa (código 12).', 'O código "13" já é da caixa "Nº 13 Grade maior" nesta empresa.'] },
		});
		await expect(caixas.validar(CORPO, REQ, 12)).resolves.toMatchObject({ nome: 'nº 13 grade MAIOR' });
		const busca = chamadas.find((c) => /UPPER\(TRIM\(nome\)\)/.test(c.sql));
		expect(busca.repl).toMatchObject({ e: 1, nome: 'nº 13 grade MAIOR' });
	});

	test('empresa inexistente ou não liberada ao usuário', async () => {
		await expect(caixas.validar({ ...CORPO, empresa_id: 9 }, REQ)).rejects.toMatchObject({ detalhes: { erros: ['Empresa 9 não encontrada.'] } });
		filiais.liberada.mockImplementation(async () => false);
		await expect(caixas.validar(CORPO, REQ)).rejects.toMatchObject({ detalhes: { erros: [expect.stringMatching(/não está liberada/)] } });
	});

	test('alteração mantém a empresa do cadastro', async () => {
		prepararCaixas([CAIXA(3, 'A')]);
		await caixas.alterar(3, { ...CORPO, empresa_id: 7 }, REQ);
		const update = chamadas.find((c) => /UPDATE dp_principal\.caixa_padrao/.test(c.sql));
		expect(update.sql).not.toMatch(/empresa_id\s*=/);
		const nome = chamadas.find((c) => /UPPER\(TRIM\(nome\)\)/.test(c.sql));
		expect(nome.repl.e).toBe(1);
	});

	test('registro de empresa não liberada responde como não encontrado', async () => {
		prepararCaixas([CAIXA(3, 'A')]);
		filiais.liberada.mockImplementation(async () => false);
		await expect(caixas.ler(3, REQ)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('exclusão', () => {
	test('já usada em volumes: nada é excluído e a resposta lista os usos', async () => {
		prepararCaixas([CAIXA(1, 'A'), CAIXA(2, 'B')]);
		quando(/information_schema\.COLUMNS/, [{ tabela: 'caixa_separacao' }, { tabela: 'volumes_conferencia' }]);
		quando(/FROM dp_principal\.`caixa_separacao`/, [{ id: 2, qtd: 2 }]);
		quando(/FROM dp_principal\.`volumes_conferencia`/, [{ id: 2, qtd: 1 }]);
		await expect(caixas.excluir('1,2', REQ)).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 2, nome: 'B', usos: ['3 volumes'] }] } });
		expect(chamadas.some((c) => /DELETE FROM/.test(c.sql))).toBe(false);
	});

	test('sem tabela de volumes com a caixa: exclui todas', async () => {
		prepararCaixas([CAIXA(1, 'A'), CAIXA(2, 'B')]);
		const excluidas = await caixas.excluir('1,2', REQ);
		expect(excluidas.map((c) => c.nome)).toEqual(['A', 'B']);
		expect(chamadas.find((c) => /DELETE FROM dp_principal\.caixa_padrao/.test(c.sql)).repl).toEqual({ ids: [1, 2] });
	});

	test('código inexistente: nada é excluído', async () => {
		prepararCaixas([CAIXA(1, 'A')]);
		await expect(caixas.excluir('1,9', REQ)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(chamadas.some((c) => /DELETE FROM/.test(c.sql))).toBe(false);
	});
});

describe('caixas ativas da empresa (SAX Separação)', () => {
	test('só ativas da empresa, com medidas, volume e descrição', async () => {
		quando(/cp\.ativo = 'S'/, [{ id: 1, empresa_id: 1, codigo: '1', nome: 'Nº 1 Tapa sol', comprimento: '253.00', largura: '41.00', altura: '55.00', tara: '3.800' },
			{ id: 9, empresa_id: 1, codigo: '27', nome: 'Caixa média', comprimento: '70.00', largura: '70.00', altura: '35.50', tara: null }]);
		const lista = await caixas.ativas('1', REQ);
		expect(lista).toEqual([
			{ id: 1, empresa_id: 1, codigo: '1', nome: 'Nº 1 Tapa sol', comprimento: 253, largura: 41, altura: 55, tara: 3.8, volume_litros: 570.515, descricao: 'Nº 1 Tapa sol (253 × 41 × 55 cm)' },
			{ id: 9, empresa_id: 1, codigo: '27', nome: 'Caixa média', comprimento: 70, largura: 70, altura: 35.5, tara: null, volume_litros: 173.95, descricao: '27 - Caixa média (70 × 70 × 35,5 cm)' },
		]);
		expect(chamadas.find((c) => /cp\.ativo = 'S'/.test(c.sql)).repl).toEqual({ empresa: 1 });
	});

	test('empresa obrigatória; empresa não liberada devolve lista vazia sem consultar', async () => {
		await expect(caixas.ativas('', REQ)).rejects.toMatchObject({ tipo: 'invalido' });
		filiais.liberada.mockImplementation(async () => false);
		await expect(caixas.ativas(2, REQ)).resolves.toEqual([]);
		expect(chamadas.some((c) => /caixa_padrao/.test(c.sql))).toBe(false);
	});
});

describe('listagem', () => {
	test('empresas liberadas, busca por palavras, empresa, ativo e contagem', async () => {
		filiais.condicao.mockImplementation(async () => ' AND cp.empresa_id IN (1)');
		quando(/SELECT COUNT\(\*\) total/, [{ total: 4 }]);
		const r = await caixas.listar({ texto: 'grade maior', empresa: '1', ativo: 's', somente_total: '1' }, { permitido: () => true, req: REQ });
		expect(r).toEqual({ total: 4 });
		const { sql, repl } = chamadas[0];
		expect(sql).toMatch(/cp\.empresa_id IN \(1\)/);
		expect(sql).toMatch(/cp\.empresa_id = :empresa/);
		expect(sql).toMatch(/cp\.ativo = :ativo/);
		expect(repl).toMatchObject({ p0: '%grade%', p1: '%maior%', empresa: 1, ativo: 'S' });
	});

	test('número sozinho também procura o código interno; ordem pelo volume', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [CAIXA(7, 'Nº 7')]);
		const r = await caixas.listar({ texto: '7', ordem: '[{"campo":"volume","ordem":"desc"}]', colunas: 'medidas,tara' }, { permitido: () => true, req: REQ });
		expect(r.colunas).toEqual(['nome', 'medidas', 'tara']);
		expect(r.data[0]).toMatchObject({ id: 7, comprimento: 40, medidas: '40 × 30 × 20 cm', volume_litros: 24, empresa_nome: '1 - Matriz' });
		const lista = chamadas.find((c) => /ORDER BY/.test(c.sql));
		expect(lista.sql).toMatch(/cp\.id = :pid/);
		expect(lista.sql).toMatch(/ORDER BY \(cp\.comprimento \* cp\.largura \* cp\.altura\) DESC/);
	});

	test('filtro avançado inválido vira 422', async () => {
		await expect(caixas.listar({ avancado: '{"op":"E","itens":[{"campo":"inexistente","operador":"igual","valor":1}]}' }, { permitido: () => true, req: REQ }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});

describe('catálogos', () => {
	test('campos do filtro compilam e colunas padrão incluem a caixa fixa', () => {
		const { sql } = compilar({ op: 'E', itens: [{ campo: 'volume', operador: 'maior', valor: 100 }, { campo: 'ativo', operador: 'sim' }] }, filtros.campos());
		expect(sql).toMatch(/cp\.comprimento \* cp\.largura \* cp\.altura/);
		const colunas = filtros.colunas();
		expect(colunas.nome.fixa).toBe(true);
		expect(Object.keys(colunas).filter((c) => colunas[c].padrao)).toEqual(['nome', 'medidas', 'volume_litros', 'tara', 'empresa', 'ativo']);
	});
});
