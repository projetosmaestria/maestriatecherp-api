/*
 * Testes do cadastro de redes e bandeiras de cartão (services/financeiro/cartao_bandeira.js), sem banco:
 * validação (tipo, nome, tamanhos, rede existente), repetição na mesma rede e tipo, exclusão tudo ou nada com os
 * cartões das contas movimento, redes (repetida, com bandeiras), banco sem as tabelas e busca.
 * Rodar: npx jest test/financeiro/cartao_bandeira
 */
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const financeiro = require('../../databases/sq_financeiro');
const bandeiras = require('../../services/financeiro/cartao_bandeira');

let regras = [];
let executados = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
beforeEach(() => {
	regras = [];
	executados = [];
	jest.clearAllMocks();
	financeiro.query.mockImplementation(async (sql, opcoes = {}) => {
		executados.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		if (!regra) return [];
		const resposta = typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1];
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW TABLES LIKE 'ct_cartao_rede'/, [{ t: 'ct_cartao_rede' }]);
	quando(/SHOW TABLES LIKE 'ct_cartao_bandeira'/, [{ t: 'ct_cartao_bandeira' }]);
	quando(/SHOW COLUMNS FROM ct_cartao LIKE 'BANDEIRA_ID'/, [{ Field: 'BANDEIRA_ID' }]);
});

const BANDEIRA = (codigo, nome, extra = {}) => ({ codigo, rede_id: 1, rede: 'Cielo', tipo: '02', nome, cartoes: 0, ...extra });
const prepararBandeiras = (lista) => quando(/FROM ct_cartao_bandeira b LEFT JOIN ct_cartao_rede r ON r.ID = b.REDE_ID WHERE b.ID = :codigo/, (r) => lista.filter((b) => b.codigo === r.codigo));
const gravacoes = () => executados.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql.trim()));

describe('leitura dos dados', () => {
	test('mantém maiúsculas e minúsculas, junta espaços e aceita sem rede', () => {
		const { dados, problemas } = bandeiras.lerDados({ rede_id: '', tipo: '02', nome: '  Visa   Electron ' });
		expect(problemas).toEqual([]);
		expect(dados).toEqual({ rede_id: 0, tipo: '02', nome: 'Visa Electron' });
	});

	test('tipo inválido, nome vazio e nome longo', () => {
		expect(bandeiras.lerDados({ tipo: '04', nome: '' }).problemas).toEqual([
			'Escolha o tipo da bandeira (Débito, Crédito, Voucher ou PIX/QR Code).',
			'Informe o nome da bandeira.',
		]);
		expect(bandeiras.lerDados({ tipo: '01', nome: 'x'.repeat(41) }).problemas).toEqual(['O nome da bandeira deve ter até 40 caracteres.']);
	});
});

describe('gravação da bandeira', () => {
	test('inclui na rede e devolve o registro com a descrição do tipo', async () => {
		quando(/FROM ct_cartao_rede WHERE ID = :rede/, [{ ID: 1, NOME: 'Cielo' }]);
		quando(/INSERT INTO ct_cartao_bandeira/, [7, 1]);
		prepararBandeiras([BANDEIRA(7, 'Visa')]);
		const nova = await bandeiras.incluir({ rede_id: 1, tipo: '02', nome: 'Visa' });
		expect(nova).toMatchObject({ codigo: 7, nome: 'Visa', rede: 'Cielo', tipo_descricao: 'Crédito', cartoes: 0 });
		expect(gravacoes()[0].repl).toEqual({ rede_id: 1, tipo: '02', nome: 'Visa' });
	});

	test('repetida na mesma rede e tipo: 422 sem gravar', async () => {
		quando(/FROM ct_cartao_rede WHERE ID = :rede/, [{ ID: 1, NOME: 'Cielo' }]);
		quando(/UPPER\(TRIM\(NOME\)\) = UPPER\(:nome\) AND ID <> :codigo/, [{ codigo: 3 }]);
		await expect(bandeiras.incluir({ rede_id: 1, tipo: '02', nome: 'visa' })).rejects.toMatchObject({
			tipo: 'invalido', message: 'Já existe a bandeira "visa" de Crédito na rede Cielo (código 3).',
		});
		expect(gravacoes()).toEqual([]);
	});

	test('rede que não existe mais: 422', async () => {
		await expect(bandeiras.incluir({ rede_id: 99, tipo: '01', nome: 'Elo' })).rejects.toMatchObject({
			tipo: 'invalido', message: 'A rede escolhida não existe mais. Escolha outra ou "(sem rede)".',
		});
	});

	test('repetição barrada pelo índice único (gravação simultânea) vira 422', async () => {
		const erro = new Error('Duplicate'); erro.original = { code: 'ER_DUP_ENTRY' };
		quando(/INSERT INTO ct_cartao_bandeira/, erro);
		await expect(bandeiras.incluir({ rede_id: 0, tipo: '06', nome: 'Pix' })).rejects.toMatchObject({ tipo: 'invalido' });
	});

	test('alteração devolve antes e depois', async () => {
		let nome = 'Master';
		prepararBandeiras([]);
		quando(/WHERE b.ID = :codigo/, (r) => (r.codigo === 4 ? [BANDEIRA(4, nome, { rede_id: 0, rede: '' })] : []));
		quando(/UPDATE ct_cartao_bandeira/, () => { nome = 'Mastercard'; return [undefined, 1]; });
		const { antes, depois } = await bandeiras.alterar('4', { rede_id: 0, tipo: '02', nome: 'Mastercard' });
		expect(antes.nome).toBe('Master');
		expect(depois.nome).toBe('Mastercard');
	});
});

describe('exclusão da bandeira', () => {
	test('tudo ou nada: com cartão vinculado, 409 e nada excluído', async () => {
		prepararBandeiras([BANDEIRA(1, 'Visa', { cartoes: 2 }), BANDEIRA(2, 'Elo')]);
		await expect(bandeiras.excluir('1,2')).rejects.toMatchObject({
			tipo: 'em_uso',
			detalhes: { bloqueados: [{ codigo: 1, nome: 'Visa (Crédito · Cielo)', usos: ['2 cartões das contas movimento'] }] },
		});
		expect(gravacoes()).toEqual([]);
	});

	test('código inexistente: 404 e nada excluído', async () => {
		prepararBandeiras([BANDEIRA(1, 'Visa')]);
		await expect(bandeiras.excluir('1,9')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(gravacoes()).toEqual([]);
	});

	test('sem uso: exclui todas de uma vez', async () => {
		prepararBandeiras([BANDEIRA(1, 'Visa'), BANDEIRA(2, 'Elo')]);
		const excluidas = await bandeiras.excluir('1,2');
		expect(excluidas.map((b) => b.nome)).toEqual(['Visa', 'Elo']);
		expect(gravacoes()).toHaveLength(1);
		expect(gravacoes()[0].repl).toEqual({ codigos: [1, 2] });
	});
});

describe('redes', () => {
	test('nome obrigatório, longo e repetido', async () => {
		await expect(bandeiras.incluirRede({ nome: ' ' })).rejects.toMatchObject({ message: 'Informe o nome da rede.' });
		await expect(bandeiras.incluirRede({ nome: 'x'.repeat(31) })).rejects.toMatchObject({ message: 'O nome da rede deve ter até 30 caracteres.' });
		quando(/FROM ct_cartao_rede WHERE UPPER\(TRIM\(NOME\)\)/, [{ codigo: 5 }]);
		await expect(bandeiras.incluirRede({ nome: 'stone' })).rejects.toMatchObject({ message: 'Já existe a rede "stone" (código 5).' });
	});

	test('rede com bandeiras não é excluída', async () => {
		quando(/FROM ct_cartao_rede r WHERE r.ID = :codigo/, [{ codigo: 2, nome: 'Getnet', bandeiras: 3 }]);
		await expect(bandeiras.excluirRede('2')).rejects.toMatchObject({ tipo: 'em_uso' });
		expect(gravacoes()).toEqual([]);
	});

	test('rede sem bandeiras é excluída', async () => {
		quando(/FROM ct_cartao_rede r WHERE r.ID = :codigo/, [{ codigo: 2, nome: 'Getnet', bandeiras: 0 }]);
		await expect(bandeiras.excluirRede('2')).resolves.toMatchObject({ nome: 'Getnet' });
		expect(gravacoes()[0].sql).toMatch(/DELETE FROM ct_cartao_rede/);
	});

	test('lista as redes e conta as bandeiras sem rede', async () => {
		quando(/FROM ct_cartao_rede r ORDER BY r.NOME/, [{ codigo: 1, nome: 'Cielo', bandeiras: 4 }]);
		quando(/WHERE REDE_ID = 0/, [{ qtd: 2 }]);
		await expect(bandeiras.listarRedes()).resolves.toEqual({ data: [{ codigo: 1, nome: 'Cielo', bandeiras: 4 }], sem_rede: 2 });
	});
});

describe('listagem e estrutura', () => {
	test('busca por palavras, rede "sem rede" e tipo', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		quando(/ORDER BY/, [{ codigo: 1, rede_id: 0, rede: '', tipo: '01', nome: 'Elo', cartoes: '1' }]);
		const r = await bandeiras.listar({ texto: 'elo deb', rede: '0', tipo: '01' }, { permitido: () => true });
		expect(r).toEqual({ total: 1, data: [{ codigo: 1, rede_id: 0, rede: '', tipo: '01', tipo_descricao: 'Débito', nome: 'Elo', cartoes: 1 }] });
		const contagem = executados.find((e) => /COUNT\(\*\) total/.test(e.sql));
		expect(contagem.sql).toMatch(/b.REDE_ID = :rede/);
		expect(contagem.repl).toMatchObject({ p0: '%elo%', p1: '%deb%', rede: 0, tipo: '01' });
	});

	test('sem a coluna BANDEIRA_ID em ct_cartao, conta zero cartões', async () => {
		quando(/SHOW COLUMNS FROM ct_cartao LIKE 'BANDEIRA_ID'/, []);
		quando(/SELECT COUNT\(\*\) total/, [{ total: 0 }]);
		await bandeiras.listar({}, { permitido: () => true });
		const lista = executados.find((e) => /ORDER BY/.test(e.sql));
		expect(lista.sql).not.toMatch(/FROM ct_cartao k/);
	});

	test('banco sem as tabelas: aviso claro (sem_tabela)', async () => {
		quando(/SHOW TABLES LIKE 'ct_cartao_bandeira'/, []);
		await expect(bandeiras.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_tabela', detalhes: { sem_tabela: true } });
	});

	test('filtro avançado inválido vira 422', async () => {
		await expect(bandeiras.listar({ avancado: '{"op":"E","itens":[{"campo":"xx","operador":"igual","valor":1}]}' }, { permitido: () => true }))
			.rejects.toMatchObject({ tipo: 'invalido' });
	});
});
