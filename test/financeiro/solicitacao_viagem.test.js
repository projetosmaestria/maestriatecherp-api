/*
 * Testes da Solicitação de viagem (services/financeiro/solicitacao_viagem), sem banco, com o banco falso de
 * test/financeiro/banco_falso.js: leitura e conferência do formulário, permissões finas (outros, veículo, valor),
 * gravação do cabeçalho e das despesas, aprovação com e sem adiantamento (fornecedor ligado, por CPF ou novo, e o
 * pagamento já baixado), rejeição, estorno e exclusão tudo ou nada.
 * Rodar: npx jest test/financeiro/solicitacao_viagem.test.js
 */
jest.mock('../../utils/banco_empresa', () => ({
	banco: (n) => ({ financeiro: 'fin', principal: 'pri', publico: 'pub' }[n] || `x_${n}`), prefixo: () => 'x', multiEmpresa: () => false, config: () => '',
	chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; },
}));
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'),
		comTravaCodBaixa: jest.fn((trabalho) => trabalho()),
		agora: () => ({ data: '2026-12-08', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../services/financeiro/transferencia_contas', () => ({
	lerConta: jest.fn(async (c) => (Number(c) === 5 ? { codigo: 5, nome: 'BANCO TESTE', tipo_conta: 'B', ativa: true, filial: 1 } : null)),
	lerPlano: jest.fn(async (c) => (Number(c) ? { codigo: Number(c), nome: 'VIAGENS', operacional: Number(c) !== 9, ativo: true } : null)),
	lerCentro: jest.fn(async (c) => (Number(c) ? { codigo: Number(c), nome: 'ADMINISTRATIVO', ativo: true } : null)),
}));
jest.mock('../../services/financeiro/baixa', () => ({
	gerarPagamentoBaixado: jest.fn(async (t, logs) => { logs.push(['1', 'PAGAMENTO']); return 777; }),
}));

const b = require('../../services/financeiro/baixa/banco');
const baixa = require('../../services/financeiro/baixa');
const regras = require('../../services/financeiro/solicitacao_viagem/regras');
const consulta = require('../../services/financeiro/solicitacao_viagem/consulta');
const gravacao = require('../../services/financeiro/solicitacao_viagem/gravacao');

const falso = b.__falso;
const USUARIO = 7;
const ACESSO = { usuario: USUARIO, verTodas: false, filiais: '', podeOutros: false, podeVeiculo: false, podeValor: false };
const APROVADOR = { ...ACESSO, verTodas: true, podeOutros: true, podeVeiculo: true, podeValor: true };

beforeEach(() => { falso.limpar(); jest.clearAllMocks(); });

/** Corpo do formulário válido. */
const corpo = (extra = {}) => ({
	empresa: 1, colaborador: USUARIO, destino: 'CIDADE TESTE', data_saida: '2026-12-10', hora_saida: '08:00', data_retorno: '2026-12-12', hora_retorno: '18:30',
	solicita_adiantamento: 'S', solicita_veiculo: 'N', itens: [{ despesa: 1, quantidade: 2, valor_unitario: 50 }, { despesa: 2, quantidade: 3, valor_unitario: 40 }], ...extra,
});

/** Linha de cad_solicitacao_viagem como o SELECT da consulta devolve. */
const sol = (codigo, extra = {}) => ({
	codigo, empresa: 1, empresa_nome: 'EMPRESA TESTE', colaborador: USUARIO, colaborador_nome: 'TESTE SOLICITANTE', destino: 'CIDADE TESTE',
	data_saida: '2026-12-10', data_retorno: '2026-12-12', solicita_adiantamento: 'S', solicita_veiculo: 'N', valor_total: 220, status: 'AGUARDANDO',
	pagamento: 0, plano: 3, centro: 4, veiculo: 0, ...extra,
});

/** Banco falso com as solicitações dadas, empresa 1, colaborador 7 e as despesas 1 (R$ 60) e 2 (R$ 40, inativa). */
function cenario(solicitacoes = [], { itens = [], vendedor = {}, fornecedor = null, porCpf = null } = {}) {
	const achar = (repl) => solicitacoes.find((s) => s.codigo === Number(repl.codigo));
	falso.quando(/SELECT ID FROM fin\.cad_solicitacao_viagem WHERE ID = :codigo FOR UPDATE/, (repl) => (achar(repl) ? [{ ID: repl.codigo }] : []));
	falso.quando(/SELECT S\.ID FROM fin\.cad_solicitacao_viagem S WHERE/, (repl) => {
		const s = achar(repl);
		if (!s) return [];
		return repl.usuario_visao && s.colaborador !== repl.usuario_visao ? [] : [{ ID: s.codigo }];
	});
	falso.quando(/AS colaborador_nome[\s\S]*WHERE S\.ID = :codigo/, (repl) => { const s = achar(repl); return s ? [s] : [sol(Number(repl.codigo))]; });
	falso.quando(/FROM fin\.item_solicitacao_viagem I/, itens);
	falso.quando(/FROM pri\.empresas WHERE FILIAL = :f/, (repl) => (repl.f === 1 ? [{ FILIAL: 1 }] : []));
	falso.quando(/AS nome, ATIVO AS ativo FROM pub\.cad_vend/, (repl) => [{ codigo: repl.c, nome: 'TESTE SOLICITANTE', ativo: 'S' }]);
	falso.quando(/FROM fin\.despesas_viagem WHERE ID IN/, [{ codigo: 1, descricao: 'HOSPEDAGEM', valor: 60, ativo: 'S' }, { codigo: 2, descricao: 'ALIMENTACAO', valor: 40, ativo: 'N' }]);
	falso.quando(/FROM pub\.cad_veic WHERE CODIGO = :v/, (repl) => (repl.v === 3 ? [{ CODIGO: 3 }] : []));
	falso.quando(/FROM fin\.tip_rece WHERE CODIGO = :c AND/, (repl) => (repl.c === 2 ? [{ CODIGO: 2 }] : []));
	falso.quando(/FORNECEDOR_COPIA_ID[\s\S]*FROM pub\.cad_vend WHERE CODIGO = :c FOR UPDATE/, [{
		CODIGO: USUARIO, NOME: 'TESTE SOLICITANTE', APELIDO: 'TESTE', CPF: '123.456.789-09', CIDADE: 'CIDADE', ESTADO: 'PR', CEP: '85000-000', FORNECEDOR_COPIA_ID: 0, ...vendedor,
	}]);
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :f/, fornecedor ? [fornecedor] : []);
	falso.quando(/FROM pub\.cad_forn\s+WHERE REPLACE/, porCpf ? [porCpf] : []);
}

describe('regras do formulário', () => {
	test('datas, horas e total das despesas', () => {
		expect(regras.hora('8:05')).toBe('08:05');
		expect(regras.hora('1830')).toBe('18:30');
		expect(regras.hora('25:00')).toBe('');
		expect(regras.data('2026-02-30')).toBe('');
		const d = regras.normalizar(corpo());
		expect(d.valor_total).toBe(220);
		expect(d.itens[1]).toEqual({ despesa: 2, quantidade: 3, valor_unitario: 40, valor_total: 120 });
		expect(regras.validar(d)).toEqual([]);
	});
	test('confere obrigatórios, retorno antes da saída, despesa repetida e valor zerado', () => {
		const vazio = regras.validar(regras.normalizar({}));
		expect(vazio).toEqual(expect.arrayContaining(['Escolha a empresa.', 'Escolha o solicitante.', 'Informe o destino.', 'Informe a data de saída.', 'Informe ao menos uma despesa.']));
		const errado = regras.validar(regras.normalizar(corpo({
			data_retorno: '2026-12-09', hora_saida: '99:99', itens: [{ despesa: 1, quantidade: 1, valor_unitario: 0 }, { despesa: 1, quantidade: 0 }],
		})));
		expect(errado).toEqual(expect.arrayContaining([
			'A hora de saída é inválida (use HH:MM).', 'A data de retorno é antes da data de saída.',
			'A despesa 1 está repetida: junte as quantidades numa linha só.', 'Despesa da linha 2: a quantidade vai de 1 a 9999.',
		]));
		const mesmoDia = regras.validar(regras.normalizar(corpo({ data_retorno: '2026-12-10', hora_retorno: '07:00' })));
		expect(mesmoDia).toEqual(['A hora de retorno é antes da hora de saída.']);
	});
	test('veículo só com "solicita veículo" e textos do adiantamento como o desktop', () => {
		expect(regras.normalizar(corpo({ veiculo: 3 })).veiculo).toBe(0);
		expect(regras.normalizar(corpo({ solicita_veiculo: 'S', veiculo: 3 })).veiculo).toBe(3);
		expect(regras.documentoAdiantamento(12)).toBe('Desp.Viagem: 12');
		expect(regras.historicoAdiantamento(12, ' CIDADE ')).toBe('Adiantamento de Viagem N.º 12 - Destino : CIDADE');
		expect(regras.documento('000.000.000-00')).toBe('');
		expect(regras.documento('123.456.789-09')).toBe('12345678909');
	});
	test('aprovação com adiantamento pede tipo, conta e plano', () => {
		expect(regras.validarAprovacao(regras.normalizarAprovacao({}), { adiantamento: true })).toHaveLength(3);
		expect(regras.validarAprovacao(regras.normalizarAprovacao({}), { adiantamento: false })).toEqual([]);
	});
});

describe('gravação', () => {
	test('inclusão: sem 201.01 o valor unitário é o do cadastro; nasce Aguardando com quem cadastrou', async () => {
		cenario();
		const r = await gravacao.salvar(corpo({ itens: [{ despesa: 1, quantidade: 2, valor_unitario: 999 }] }), ACESSO);
		const [cab] = falso.gravados(/INSERT INTO fin\.cad_solicitacao_viagem/);
		expect(cab.repl).toMatchObject({
			FILIAL_ID: 1, VENDEDOR_ID: 7, CADASTRO_SOLICITANTE_ID: 7, STATUS: 'AGUARDANDO', DATA_CADASTRO: '2026-12-08', VALOR_ADIANTAMENTO: 120,
			HORA_SAIDA: '08:00', SOLICITA_ADIANTAMENTO: 'S', VEICULO_ID: 0,
		});
		expect(falso.gravados(/INSERT INTO fin\.item_solicitacao_viagem/)[0].repl).toMatchObject({ id: 1000, despesa: 1, quantidade: 2, valor_unitario: 60, valor_total: 120 });
		expect(r.logs[0][0]).toBe('1');
	});
	test('com 201.01 vale o valor digitado; despesa inativa nova é recusada', async () => {
		cenario();
		await expect(gravacao.salvar(corpo(), APROVADOR)).rejects.toMatchObject({ status: 422, message: 'A despesa 2 - ALIMENTACAO está inativa.' });
		falso.limpar();
		cenario();
		await gravacao.salvar(corpo({ itens: [{ despesa: 1, quantidade: 1, valor_unitario: 75.5 }] }), APROVADOR);
		expect(falso.gravados(/INSERT INTO fin\.item_solicitacao_viagem/)[0].repl.valor_unitario).toBe(75.5);
	});
	test('outro solicitante sem 201.02 é recusado (403) antes de gravar; veículo sem 201.03 é ignorado', async () => {
		cenario();
		await expect(gravacao.salvar(corpo({ colaborador: 8 }), ACESSO)).rejects.toMatchObject({ status: 403 });
		expect(falso.gravados(/INSERT|UPDATE|DELETE/)).toHaveLength(0);
		await gravacao.salvar(corpo({ solicita_veiculo: 'S', veiculo: 3, itens: [{ despesa: 1, quantidade: 1 }] }), ACESSO);
		expect(falso.gravados(/INSERT INTO fin\.cad_solicitacao_viagem/)[0].repl).toMatchObject({ SOLICITA_VEICULO: 'S', VEICULO_ID: 0 });
	});
	test('veículo inexistente e empresa não liberada', async () => {
		cenario();
		await expect(gravacao.salvar(corpo({ solicita_veiculo: 'S', veiculo: 4, itens: [{ despesa: 1, quantidade: 1, valor_unitario: 10 }] }), APROVADOR))
			.rejects.toMatchObject({ status: 422, message: 'O veículo 4 não existe.' });
		await expect(gravacao.salvar(corpo(), { ...APROVADOR, filialLiberada: async () => false })).rejects.toMatchObject({ status: 403 });
	});
	test('alteração: só aguardando; troca as despesas e mantém o valor e a despesa inativa que já estavam', async () => {
		cenario([sol(5)], { itens: [{ despesa: 2, quantidade: 1, valor_unitario: 35, valor_total: 35 }] });
		await gravacao.salvar(corpo(), ACESSO, 5);
		const [upd] = falso.gravados(/UPDATE fin\.cad_solicitacao_viagem SET FILIAL_ID/);
		expect(upd.repl).toMatchObject({ id: 5, ALTERACAO_SOLICITANTE_ID: 7, DATA_ALTERACAO: '2026-12-08', VALOR_ADIANTAMENTO: 225 });
		expect(falso.gravados(/DELETE FROM fin\.item_solicitacao_viagem/)).toHaveLength(1);
		expect(falso.gravados(/INSERT INTO fin\.item_solicitacao_viagem/).map((g) => g.repl.valor_unitario)).toEqual([60, 35]);
		falso.limpar();
		cenario([sol(6, { status: 'APROVADA', status_texto: 'Aprovada' })]);
		await expect(gravacao.salvar(corpo(), APROVADOR, 6)).rejects.toMatchObject({ status: 409 });
		await expect(gravacao.salvar(corpo(), APROVADOR, 99)).rejects.toMatchObject({ status: 404 });
	});
	test('solicitação de outro colaborador não é visível sem 201.01/201.02', async () => {
		cenario([sol(5, { colaborador: 8 })]);
		await expect(gravacao.salvar(corpo(), ACESSO, 5)).rejects.toMatchObject({ status: 404 });
	});
	test('total zero é recusado depois de aplicar os valores do cadastro', async () => {
		cenario();
		await expect(gravacao.salvar(corpo({ itens: [{ despesa: 1, quantidade: 1, valor_unitario: 0 }] }), APROVADOR))
			.rejects.toMatchObject({ status: 422, message: 'O valor das despesas tem de ser maior que zero.' });
	});
	test('dados inválidos não abrem transação', async () => {
		await expect(gravacao.salvar({}, ACESSO)).rejects.toMatchObject({ status: 422 });
		expect(falso.consultar).not.toHaveBeenCalled();
	});
});

describe('aprovação', () => {
	const pagamento = { tipo_pagamento: 2, conta: 5 };
	test('sem adiantamento: só muda a situação, sem pagamento', async () => {
		cenario([sol(5, { solicita_adiantamento: 'N' })]);
		const r = await gravacao.aprovar(5, {}, APROVADOR);
		expect(baixa.gerarPagamentoBaixado).not.toHaveBeenCalled();
		expect(falso.gravados(/SET STATUS = :STATUS/)[0].repl).toMatchObject({ STATUS: 'APROVADA', codigo: 5, ALTERACAO_SOLICITANTE_ID: 7 });
		expect(r.pagamento).toBe(0);
	});
	test('com adiantamento: fornecedor ligado ao colaborador e pagamento já baixado com documento e histórico do desktop', async () => {
		cenario([sol(5)], { vendedor: { FORNECEDOR_COPIA_ID: 40 }, fornecedor: { codigo: 40, nome: 'TESTE FORNECEDOR' } });
		const r = await gravacao.aprovar(5, pagamento, APROVADOR);
		expect(b.comTravaCodBaixa).toHaveBeenCalled();
		expect(baixa.gerarPagamentoBaixado.mock.calls[0][2]).toMatchObject({
			data: '2026-12-08', valor: 220, filial: 1, fornecedor: 40, conta: 5, tipoPagamento: 2, plano: 3, centro: 4,
			documento: 'Desp.Viagem: 5', historico: 'Adiantamento de Viagem N.º 5 - Destino : CIDADE TESTE',
		});
		expect(falso.gravados(/SET STATUS = :STATUS/)[0].repl).toMatchObject({ STATUS: 'APROVADA', CONTAS_PAGAR_ID: 777, RECEBIMENTO_ID: 2, CONTA_ID: 5, CENTRO_CUSTO: 3, LIG_ID_CENTROCUSTO: 4 });
		expect(r).toMatchObject({ pagamento: 777, fornecedor: { codigo: 40, criado: false } });
		expect(falso.gravados(/INSERT INTO pub\.cad_forn/)).toHaveLength(0);
	});
	test('fornecedor pelo CPF fica ligado ao colaborador; sem nenhum, é criado com os dados do colaborador', async () => {
		cenario([sol(5)], { porCpf: { codigo: 41, nome: 'MESMO CPF' } });
		await gravacao.aprovar(5, pagamento, APROVADOR);
		expect(falso.gravados(/UPDATE pub\.cad_vend SET FORNECEDOR_COPIA_ID/)[0].repl).toEqual({ f: 41, c: 7 });
		falso.limpar();
		cenario([sol(5)]);
		const r = await gravacao.aprovar(5, pagamento, APROVADOR);
		expect(falso.gravados(/INSERT INTO pub\.cad_forn/)[0].repl).toMatchObject({ nome: 'TESTE SOLICITANTE', fj: 'F', cpf: '123.456.789-09', codigo: 7 });
		expect(r.fornecedor).toMatchObject({ codigo: 1000, criado: true });
		expect(r.logs.map((l) => l[0])).toEqual(['1', '1', '5']);
	});
	test('sem os dados para criar o fornecedor: 422 pedindo para revisar o cadastro, sem pagamento', async () => {
		cenario([sol(5)], { vendedor: { CPF: '', CEP: '' } });
		await expect(gravacao.aprovar(5, pagamento, APROVADOR)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/faltam dados para criar um \(CPF, CEP\)/) });
		expect(baixa.gerarPagamentoBaixado).not.toHaveBeenCalled();
	});
	test('confere conta, plano e tipo de pagamento; já aprovada dá 409', async () => {
		cenario([sol(5), sol(6, { status: 'APROVADA', status_texto: 'Aprovada' })]);
		await expect(gravacao.aprovar(5, { tipo_pagamento: 1, conta: 8, plano: 9 }, APROVADOR)).rejects.toMatchObject({
			status: 422, erros: ['Conta movimento 8 não encontrada ou não liberada para você.', 'O plano financeiro 9 - VIAGENS não é operacional.', 'O tipo de pagamento 1 não existe ou está inativo.'],
		});
		await expect(gravacao.aprovar(5, {}, APROVADOR)).rejects.toMatchObject({ status: 422 });
		await expect(gravacao.aprovar(6, pagamento, APROVADOR)).rejects.toMatchObject({ status: 409 });
		expect(falso.gravados(/UPDATE|INSERT/)).toHaveLength(0);
	});
});

describe('rejeição, estorno e exclusão', () => {
	test('rejeitar pede o motivo e só vale para aguardando', async () => {
		cenario([sol(5), sol(6, { status: 'REJEITADA', status_texto: 'Rejeitada' })]);
		await expect(gravacao.rejeitar(5, '  ', APROVADOR)).rejects.toMatchObject({ status: 422 });
		await gravacao.rejeitar(5, 'Sem orçamento', APROVADOR);
		expect(falso.gravados(/SET STATUS = :STATUS/)[0].repl).toMatchObject({ STATUS: 'REJEITADA', MOTIVO_REJEICAO: 'Sem orçamento' });
		await expect(gravacao.rejeitar(6, 'x', APROVADOR)).rejects.toMatchObject({ status: 409 });
	});
	test('estorno só de rejeitada, apagando o motivo', async () => {
		cenario([sol(5), sol(6, { status: 'REJEITADA', status_texto: 'Rejeitada' })]);
		await expect(gravacao.estornar(5, APROVADOR)).rejects.toMatchObject({ status: 409 });
		const r = await gravacao.estornar(6, APROVADOR);
		expect(falso.gravados(/SET STATUS = :STATUS/)[0].repl).toMatchObject({ STATUS: 'AGUARDANDO', MOTIVO_REJEICAO: '', codigo: 6 });
		expect(r.logs[0][0]).toBe('5');
	});
	test('exclusão tudo ou nada: aprovada barra todas', async () => {
		cenario([sol(5), sol(6, { status: 'APROVADA', pagamento: 777 })]);
		await expect(gravacao.excluir([5, 6], APROVADOR)).rejects.toMatchObject({ status: 409 });
		expect(falso.gravados(/DELETE/)).toHaveLength(0);
		await expect(gravacao.excluir([5, 99], APROVADOR)).rejects.toMatchObject({ status: 404 });
		const r = await gravacao.excluir(['5'], APROVADOR);
		expect(falso.gravados(/DELETE FROM fin\.item_solicitacao_viagem/)[0].repl.lista).toEqual([5]);
		expect(falso.gravados(/DELETE FROM fin\.cad_solicitacao_viagem/)).toHaveLength(1);
		expect(r.logs[0][0]).toBe('3');
	});
});

describe('consultas', () => {
	test('sem 201.01/201.02 só as próprias; com, todas; empresas liberadas sempre', () => {
		const propria = consulta.condicoes({}, { usuario: 7, verTodas: false, filiais: ' AND S.FILIAL_ID IN (1,2)' });
		expect(propria.where).toMatch(/S\.VENDEDOR_ID = :usuario_visao OR S\.CADASTRO_SOLICITANTE_ID = :usuario_visao/);
		expect(propria.where).toMatch(/AND S\.FILIAL_ID IN \(1,2\)$/);
		expect(propria.repl.usuario_visao).toBe(7);
		const todas = consulta.condicoes({}, { usuario: 7, verTodas: true, filiais: '' });
		expect(todas.where).toBe('S.ID > 0');
	});
	test('filtros: texto, situações, período de saída, adiantamento e minhas', () => {
		const c = consulta.condicoes({ texto: 'ana 12', status: 'aguardando,REJEITADA,X', saida_de: '2026-12-01', adiantamento: 'S', visao: 'minhas' }, { usuario: 7, verTodas: true });
		expect(c.repl).toMatchObject({ t0: '%ana%', n1: 12, status: ['AGUARDANDO', 'REJEITADA'], saida_de: '2026-12-01', adiantamento: 'S', usuario_minhas: 7 });
		expect(c.where).toMatch(/S\.STATUS IN \(:status\)/);
	});
	test('linha: datas vazias, situação e número', () => {
		const l = consulta.linha({ codigo: '3', status: 'X', valor_total: '10.005', hora_saida: '8:00', solicita_veiculo: null });
		expect(l).toMatchObject({ codigo: 3, status: 'AGUARDANDO', status_texto: 'Aguardando', hora_saida: '08:00', solicita_veiculo: 'N', data_saida: '' });
	});
});
