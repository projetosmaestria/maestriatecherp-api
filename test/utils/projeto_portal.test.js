/*
 * Portal do cliente do projeto (etapa 7a): regras sem banco de utils/projeto_portal.js — validade do link (padrão 90,
 * até 365, encerra 30 dias depois do fim real ou de quando o projeto foi visto inativo), pessoa do link, texto do
 * comentário, situação da aprovação (SQL e JS iguais), chave opaca e situação da tarefa como o cliente vê.
 * Rodar: npx jest test/utils/projeto_portal
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (criar) => { const c = criar(); return () => c; } }));

const p = require('../../utils/projeto_portal');

describe('validade', () => {
	test('dias: padrão 90, de 1 a 365, inválido = null', () => {
		expect(p.diasValidade(undefined)).toBe(90);
		expect(p.diasValidade('')).toBe(90);
		expect(p.diasValidade(30)).toBe(30);
		expect(p.diasValidade('365')).toBe(365);
		expect(p.diasValidade(366)).toBeNull();
		expect(p.diasValidade(0)).toBeNull();
		expect(p.diasValidade(1.5)).toBeNull();
		expect(p.diasValidade('abc')).toBeNull();
	});

	test('somarDias mantém a hora e põe o fim do dia em data sem hora', () => {
		expect(p.somarDias('2026-12-08 10:30:00', 90)).toBe('2027-03-08 10:30:00');
		expect(p.somarDias('2026-12-31', 30)).toBe('2027-01-30 23:59:59');
	});

	const momento = '2026-12-08 12:00:00';
	test('link ativo dentro da validade', () => {
		const s = p.situacaoLink({ expira_em: '2027-01-01 00:00:00' }, { ativo: 'S', fim_real: null }, momento);
		expect(s).toEqual({ ativo: true, motivo: '', vale_ate: '2027-01-01 00:00:00' });
	});

	test('revogado e vencido', () => {
		expect(p.situacaoLink({ expira_em: '2027-01-01 00:00:00', revogado_em: '2026-12-01 10:00:00' }, { ativo: 'S' }, momento).motivo).toBe('revogado');
		expect(p.situacaoLink({ expira_em: '2026-12-01 00:00:00' }, { ativo: 'S' }, momento).motivo).toBe('vencido');
	});

	test('projeto concluído: vale até 30 dias depois do fim real', () => {
		const ativo = p.situacaoLink({ expira_em: '2027-06-01 00:00:00' }, { ativo: 'S', fim_real: '2026-11-20' }, momento);
		expect(ativo.ativo).toBe(true);
		expect(ativo.vale_ate).toBe('2026-12-20 23:59:59');
		const encerrado = p.situacaoLink({ expira_em: '2027-06-01 00:00:00' }, { ativo: 'S', fim_real: '2026-10-01' }, momento);
		expect(encerrado).toMatchObject({ ativo: false, motivo: 'encerrado' });
	});

	test('projeto cancelado (inativo): 30 dias depois de quando foi visto inativo', () => {
		const link = { expira_em: '2027-06-01 00:00:00', projeto_inativo_em: '2026-11-01 08:00:00' };
		expect(p.situacaoLink(link, { ativo: 'N' }, momento)).toMatchObject({ ativo: false, motivo: 'encerrado', vale_ate: '2026-12-01 08:00:00' });
		// Reativado: a data de inativo não conta
		expect(p.situacaoLink(link, { ativo: 'S' }, momento).ativo).toBe(true);
	});

	test('validade menor que o encerramento: vencido', () => {
		const s = p.situacaoLink({ expira_em: '2026-12-05 00:00:00' }, { ativo: 'S', fim_real: '2026-12-01' }, momento);
		expect(s.motivo).toBe('vencido');
	});
});

describe('pessoa e texto', () => {
	test('nome obrigatório; e-mail e telefone conferidos', () => {
		expect(p.lerPessoa({}).erros).toHaveLength(1);
		expect(p.lerPessoa({ nome: '---' }).erros[0]).toMatch(/nome/i);
		const ok = p.lerPessoa({ nome: '  Fernanda   Souza ', email: 'fernanda@exemplo.com.br', telefone: '(44) 99999-1234' });
		expect(ok).toEqual({ nome: 'Fernanda Souza', email: 'fernanda@exemplo.com.br', telefone: '(44) 99999-1234', erros: [] });
		expect(p.lerPessoa({ nome: 'A', email: 'sem-arroba' }).erros).toContain('E-mail inválido.');
		expect(p.lerPessoa({ nome: 'A', telefone: '1234' }).erros[0]).toMatch(/Telefone/);
		expect(p.lerPessoa({ nome: 'x'.repeat(130) }).erros[0]).toMatch(/120/);
	});

	test('texto ou arquivo obrigatório; limite de caracteres; sem caracteres de controle', () => {
		expect(p.lerTexto('', false).erros).toHaveLength(1);
		expect(p.lerTexto('', true).erros).toHaveLength(0);
		expect(p.lerTexto('a'.repeat(5001), false).erros[0]).toMatch(/5\.000/);
		expect(p.lerTexto('Olá\u0000 mundo\r\nlinha', false).texto).toBe('Olá mundo\nlinha');
	});
});

describe('aprovação do cliente', () => {
	const t = (o) => ({ pede_aprovacao: 'S', situacao: 'R', aprovacao_situacao: null, ...o });
	test('sem pedido: vazio; em revisão sem resposta: P; respondida: A/J; fora da revisão: N', () => {
		expect(p.aprovacao({ pede_aprovacao: 'N', situacao: 'R' })).toBe('');
		expect(p.aprovacao(t())).toBe('P');
		expect(p.aprovacao(t({ aprovacao_situacao: 'A' }))).toBe('A');
		expect(p.aprovacao(t({ aprovacao_situacao: 'J', situacao: 'E' }))).toBe('J');
		expect(p.aprovacao(t({ situacao: 'E' }))).toBe('N');
		expect(p.podeResponder(t())).toBe(true);
		expect(p.podeResponder(t({ aprovacao_situacao: 'A' }))).toBe(false);
	});

	test('o SQL trata PEDE_APROVACAO nulo como "não pede"', () => {
		const sql = p.aprovacaoSql('x');
		expect(sql).toMatch(/IFNULL\(x\.PEDE_APROVACAO, 'N'\) <> 'S'/);
		expect(sql).toMatch(/x\.SITUACAO = 'R' THEN 'P'/);
	});

	test('nomes das situações', () => {
		expect(p.APROVACAO_NOME).toEqual({ P: 'Aguardando o cliente', A: 'Aprovada pelo cliente', J: 'Ajuste pedido pelo cliente', N: 'Ainda não enviada' });
	});
});

describe('página do cliente', () => {
	test('chave opaca: estável, muda com o link e com o tipo, não expõe o código', () => {
		const a = p.chave('h1', 'T', 8);
		expect(a).toMatch(/^t[a-f0-9]{20}$/);
		expect(p.chave('h1', 'T', 8)).toBe(a);
		expect(p.chave('h2', 'T', 8)).not.toBe(a);
		expect(p.chave('h1', 'A', 8)).toMatch(/^a/);
		expect(a).not.toContain('8'.repeat(2));
	});

	test('situação como o cliente vê: impedida aparece como em andamento; cancelada some', () => {
		expect(p.situacaoCliente('A')).toBe('Planejada');
		expect(p.situacaoCliente('I')).toBe('Em andamento');
		expect(p.situacaoCliente('R')).toBe('Em revisão');
		expect(p.situacaoCliente('C')).toBe('Concluída');
		expect(p.situacaoCliente('X')).toBe('');
	});
});

describe('tabelas do portal', () => {
	const db = require('../../databases/sq_publico');
	test('disponível só com as 2 tabelas e as 8 colunas (cache)', async () => {
		db.query.mockImplementationOnce(async () => [{ tabelas: 2, colunas: 8 }]);
		expect(await p.disponivel()).toBe(true);
		expect(await p.disponivel()).toBe(true);
		expect(db.query).toHaveBeenCalledTimes(1);
		p._interno.esquecerTabelas();
		db.query.mockImplementationOnce(async () => [{ tabelas: 2, colunas: 5 }]);
		expect(await p.disponivel()).toBe(false);
	});

	test('falha do banco: indisponível (não derruba a leitura das tarefas)', async () => {
		p._interno.esquecerTabelas();
		jest.spyOn(console, 'error').mockImplementation(() => {});
		db.query.mockImplementationOnce(async () => { throw new Error('sem conexão'); });
		expect(await p.disponivel()).toBe(false);
	});
});
