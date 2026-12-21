/*
 * Testes dos holerites (services/financeiro/holerite/), sem banco: regras puras (competência, CPF, totais como o
 * desktop, IRRF pela tabela, validação do cadastro e do pagamento), gravação do cadastro (com e sem a coluna
 * SOMAR_SAL_BASE), exclusão com o título em aberto, geração do pagamento (um e lote, tudo ou nada), estorno do
 * pagamento e da importação da planilha, com o banco falso de test/financeiro/banco_falso.js.
 * Rodar: npx jest test/financeiro/holerite
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), agora: () => ({ data: '2026-12-18', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../utils/banco_empresa', () => {
	const real = jest.requireActual('../../utils/banco_empresa');
	let cache = {};
	return { ...real, porEmpresa: () => () => cache, __limpar: () => { cache = {}; } };
});

const b = require('../../services/financeiro/baixa/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const contasPagar = require('../../services/financeiro/contas_pagar');
const regras = require('../../services/financeiro/holerite/regras');
const holerite = require('../../services/financeiro/holerite');

const falso = b.__falso;

/** Linha da consulta do holerite (aliases de consulta.CAMPOS). */
const linha = (x = {}) => ({
	codigo: 7, funcionario: 12, funcionario_nome: 'FUNCIONARIO TESTE', cpf: '529.982.247-25', competencia: '06/2026', data_cadastro: '2026-06-10',
	salario_base: 3000, inss: 280, fgts: 240, fgts_mes: 240, base_irrf: 2720, valor_irrf: 0, faixa_irrf: 1, total_vencimentos: 3150,
	total_descontos: 520, liquido: 2630, somar_salario_base: 'S', observacao: '', planilha: 'N', titulo: 0, situacao: 'SEM_PAGAMENTO',
	documento: '', empresa: null, empresa_nome: '', fornecedor: null, fornecedor_nome: '', valor_titulo: null, valor_pago: null,
	vencimento: null, data_pagamento: null, data_lancamento: null, plano: null, plano_nome_puro: '', plano_contabil: '', centro: null,
	centro_nome_puro: '', tipo_pagamento: null, tipo_pagamento_puro: '', ...x,
});
/** Estrutura do banco: tabelas existem; SOMAR_SAL_BASE conforme `somar`. */
const estrutura = ({ somar = true } = {}) => {
	falso.quando(/^SHOW TABLES FROM fin LIKE/, [{ t: 1 }]);
	falso.quando(/^SHOW COLUMNS FROM fin\.holerites LIKE 'SOMAR_SAL_BASE'/, somar ? [{ Field: 'SOMAR_SAL_BASE' }] : []);
};
/** Holerite no banco (leitura com e sem trava). */
const holeriteNoBanco = (l) => {
	falso.quando(/FROM fin\.holerites WHERE CODIGO = :codigo FOR UPDATE/, l ? [{ CODIGO: l.codigo }] : []);
	falso.quando(/WHERE h\.CODIGO = :codigo$/, l ? [l] : []);
};
const eventosNoBanco = (lista) => falso.quando(/FROM fin\.cad_venc_desc WHERE CODIGO IN/, lista);
const cadastrosDoPagamento = ({ empresa = true, plano = true, tipo = true, fornecedor = { CODIGO: 88, nome: 'FUNCIONARIO TESTE ME' } } = {}) => {
	falso.quando(/FROM pri\.empresas WHERE FILIAL = :c/, empresa ? [{ FILIAL: 1 }] : []);
	falso.quando(/FROM pri\.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O'/, plano ? [{ CODIGO: 45 }] : []);
	falso.quando(/FROM fin\.tip_rece WHERE CODIGO = :c/, tipo ? [{ CODIGO: 2 }] : []);
	falso.quando(/FROM pri\.centro_custo WHERE CODIGO = :c/, [{ CODIGO: 3 }]);
	falso.quando(/FROM pub\.cad_forn WHERE CODIGO = :c/, fornecedor ? [fornecedor] : []);
};
const ctx = (liberada = true) => ({ usuario: 9, empresaLiberada: async () => liberada });
const pagamentoValido = (x = {}) => ({ empresa: 1, plano: 45, tipo_pagamento: 2, vencimento: '2026-12-30', fornecedor: 88, documento: '062026/88', centro: 3, ...x });

beforeEach(() => {
	falso.limpar();
	bancoEmpresa.__limpar();
	jest.spyOn(contasPagar, 'bloqueiosExclusao').mockResolvedValue(new Map());
	jest.spyOn(contasPagar, 'excluir').mockResolvedValue(1);
});
afterEach(() => jest.restoreAllMocks());

describe('regras puras', () => {
	test('competência mm/aaaa (aceita aaaa-mm) e recusa mês ou ano inválidos', () => {
		expect(regras.competencia('6/2026')).toBe('06/2026');
		expect(regras.competencia('2026-06')).toBe('06/2026');
		expect(regras.competencia('13/2026')).toBe('');
		expect(regras.competencia('00/0000')).toBe('');
		expect(regras.competencia('')).toBe('');
	});

	test('CPF pelos dígitos verificadores', () => {
		expect(regras.cpfValido('529.982.247-25')).toBe(true);
		expect(regras.cpfValido('529.982.247-24')).toBe(false);
		expect(regras.cpfValido('111.111.111-11')).toBe(false);
	});

	test('totais como o TotalizaValores do desktop: com "somar", salário nos vencimentos e INSS + IRRF + FGTS nos descontos', () => {
		const itens = [{ vencimento: 150, desconto: 0 }, { vencimento: 0, desconto: 50 }];
		expect(regras.totais({ itens })).toEqual({ vencimentos: 150, descontos: 50, liquido: 100 });
		expect(regras.totais({ itens, somar: true, salario: 3000, inss: 280, irrf: 10, fgts: 240 }))
			.toEqual({ vencimentos: 3150, descontos: 580, liquido: 2570 });
	});

	describe('IRRF pela tabela', () => {
		const faixas = [
			{ faixa: 1, valor_inicial: 0, valor_final: 2259.2, aliquota: 0, deducao: 0 },
			{ faixa: 2, valor_inicial: 2259.21, valor_final: 2826.65, aliquota: 7.5, deducao: 169.44 },
			{ faixa: 3, valor_inicial: 2826.66, valor_final: 3751.05, aliquota: 15, deducao: 381.44 },
			{ faixa: 4, valor_inicial: 3751.06, valor_final: 4664.68, aliquota: 22.5, deducao: 662.77 },
			{ faixa: 5, valor_inicial: 4664.69, valor_final: 0, aliquota: 27.5, deducao: 896 },
		];
		test('faixa 1 é isenta', () => expect(regras.calcularIrrf(2000, faixas)).toEqual({ faixa: 1, aliquota: 0, deducao: 0, valor: 0 }));
		test('base x alíquota - dedução na faixa da base', () => expect(regras.calcularIrrf(3000, faixas)).toEqual({ faixa: 3, aliquota: 15, deducao: 381.44, valor: 68.56 }));
		test('imposto que não passa da dedução fica isento (faixa 0)', () => {
			const tabela = [{ faixa: 1, valor_inicial: 0, valor_final: 1000, aliquota: 0, deducao: 0 }, { faixa: 2, valor_inicial: 1000.01, valor_final: 3000, aliquota: 10, deducao: 200 }];
			expect(regras.calcularIrrf(1500, tabela)).toEqual({ faixa: 0, aliquota: 0, deducao: 0, valor: 0 });
			expect(regras.calcularIrrf(2260, faixas)).toEqual({ faixa: 2, aliquota: 7.5, deducao: 169.44, valor: 0.06 });
		});
		test('a última faixa sem valor final vale para qualquer base acima (no desktop não calculava)', () => {
			expect(regras.calcularIrrf(10000, faixas)).toEqual({ faixa: 5, aliquota: 27.5, deducao: 896, valor: 1854 });
		});
		test('sem base ou sem faixas: zero', () => {
			expect(regras.calcularIrrf(0, faixas).valor).toBe(0);
			expect(regras.calcularIrrf(5000, []).valor).toBe(0);
		});
	});

	describe('validação do cadastro', () => {
		const eventos = new Map([[5, { tipo: 'V', descricao: 'HORA EXTRA' }], [6, { tipo: 'D', descricao: 'VALE' }]]);
		const corpo = (x = {}) => ({ funcionario: 12, competencia: '06/2026', salario_base: 1000, itens: [{ evento: 5, vencimento: 100 }, { evento: 6, desconto: '30,50' }], ...x });

		test('recalcula os totais (o total da tela não é aceito)', () => {
			const d = regras.validarCadastro(corpo({ total_vencimentos: 99999 }), { eventos });
			expect(d).toMatchObject({ total_vencimentos: 100, total_descontos: 30.5, liquido: 69.5, somar_salario_base: false });
			expect(d.itens).toEqual([{ evento: 5, descricao: 'HORA EXTRA', vencimento: 100, desconto: 0 }, { evento: 6, descricao: 'VALE', vencimento: 0, desconto: 30.5 }]);
		});

		test('o valor precisa ser do tipo do evento, só um por item e diferente de zero', () => {
			const erro = (itens) => { try { regras.validarCadastro(corpo({ itens }), { eventos }); return null; } catch (e) { return e; } };
			expect(erro([{ evento: 6, vencimento: 10 }]).message).toMatch(/VALE é um desconto/);
			expect(erro([{ evento: 5, vencimento: 10, desconto: 5 }]).message).toMatch(/só um valor/);
			expect(erro([{ evento: 5 }]).message).toMatch(/informe um valor/);
			expect(erro([{ evento: 99, vencimento: 1 }]).message).toMatch(/não encontrado/);
		});

		test('funcionário, competência e líquido não negativo', () => {
			const e = (() => { try { regras.validarCadastro({ itens: [] }); } catch (x) { return x; } })();
			expect(e.status).toBe(422);
			expect(e.detalhes.erros).toEqual(expect.arrayContaining(['Informe o funcionário.', 'Informe uma competência válida (mês/ano).']));
			expect(() => regras.validarCadastro(corpo({ itens: [{ evento: 6, desconto: 200 }] }), { eventos })).toThrow(/negativo/);
		});
	});

	test('pagamento: campos obrigatórios do individual e do lote', () => {
		const dataValida = (d) => (d ? String(d) : '');
		expect(() => regras.validarPagamento({}, { dataValida })).toThrow(/empresa/);
		const e = (() => { try { regras.validarPagamento({ empresa: 1, plano: 1, tipo_pagamento: 1, vencimento: '2026-12-30' }, { dataValida }); } catch (x) { return x; } })();
		expect(e.detalhes.erros).toEqual(['Informe o fornecedor (o cadastro do funcionário como fornecedor).', 'Informe o documento.']);
		expect(() => regras.validarPagamento({ empresa: 1, plano: 1, tipo_pagamento: 1, vencimento: '2026-12-30' }, { lote: true, dataValida })).toThrow(/Selecione os holerites/);
	});
});

describe('cadastro', () => {
	const corpo = { funcionario: 12, competencia: '6/2026', salario_base: 3000, inss: 280, fgts: 240, somar_salario_base: true,
		itens: [{ evento: 5, vencimento: 150 }, { evento: 6, desconto: 50 }] };

	test('inclui com os totais recalculados e os itens numerados', async () => {
		estrutura();
		eventosNoBanco([{ codigo: 5, descricao: 'HORA EXTRA', tipo: 'V' }, { codigo: 6, descricao: 'VALE', tipo: 'D' }]);
		falso.quando(/FROM pub\.cad_vend WHERE CODIGO = :c/, [{ CODIGO: 12 }]);
		holeriteNoBanco(linha({ codigo: 1000 }));
		const { antes, depois } = await holerite.salvar(null, corpo);
		expect(antes).toBeNull();
		expect(depois.numero).toBe(1000);
		const [ins] = falso.gravados(/INSERT INTO fin\.holerites/);
		expect(ins.sql).toMatch(/SOMAR_SAL_BASE/);
		expect(ins.repl).toMatchObject({ funcionario: 12, competencia: '06/2026', vencimentos: 3150, descontos: 570, somar: 'S', cadastro: '2026-12-18' });
		const itens = falso.gravados(/INSERT INTO fin\.itens_holerite/);
		expect(itens.map((i) => [i.repl.item, i.repl.evento, i.repl.vencimento, i.repl.desconto])).toEqual([[1, 5, 150, 0], [2, 6, 0, 50]]);
	});

	test('banco sem a coluna SOMAR_SAL_BASE: grava sem ela', async () => {
		estrutura({ somar: false });
		eventosNoBanco([{ codigo: 5, descricao: 'HORA EXTRA', tipo: 'V' }, { codigo: 6, descricao: 'VALE', tipo: 'D' }]);
		falso.quando(/FROM pub\.cad_vend WHERE CODIGO = :c/, [{ CODIGO: 12 }]);
		holeriteNoBanco(linha({ codigo: 1000 }));
		await holerite.salvar(null, corpo);
		expect(falso.gravados(/INSERT INTO fin\.holerites/)[0].sql).not.toMatch(/SOMAR_SAL_BASE/);
	});

	test('altera regravando os itens; com pagamento gerado, recusa (409)', async () => {
		estrutura();
		eventosNoBanco([{ codigo: 5, descricao: 'HORA EXTRA', tipo: 'V' }, { codigo: 6, descricao: 'VALE', tipo: 'D' }]);
		falso.quando(/FROM pub\.cad_vend WHERE CODIGO = :c/, [{ CODIGO: 12 }]);
		holeriteNoBanco(linha());
		await holerite.salvar(7, corpo);
		expect(falso.gravados(/UPDATE fin\.holerites SET LIG_ID_FUNC/)[0].repl).toMatchObject({ numero: 7, descontos: 570 });
		expect(falso.gravados(/DELETE FROM fin\.itens_holerite/)).toHaveLength(1);

		falso.limpar();
		estrutura();
		holeriteNoBanco(linha({ titulo: 500, situacao: 'EM_ABERTO' }));
		await expect(holerite.salvar(7, corpo)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Estorne o pagamento/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('funcionário que não existe: 422', async () => {
		estrutura();
		eventosNoBanco([{ codigo: 5, descricao: 'HORA EXTRA', tipo: 'V' }, { codigo: 6, descricao: 'VALE', tipo: 'D' }]);
		await expect(holerite.salvar(null, corpo)).rejects.toMatchObject({ status: 422, message: 'Funcionário 12 não encontrado.' });
	});
});

describe('exclusão', () => {
	test('título em aberto: pede confirmação e, confirmado, exclui o título junto', async () => {
		estrutura();
		holeriteNoBanco(linha({ titulo: 500, situacao: 'EM_ABERTO' }));
		await expect(holerite.excluir(7)).rejects.toMatchObject({ status: 409, detalhes: { requer_confirmacao: true, titulo: 500 } });
		expect(contasPagar.excluir).not.toHaveBeenCalled();

		const r = await holerite.excluir(7, { confirmar: true });
		expect(r.titulo_excluido).toBe(500);
		expect(falso.gravados(/DELETE FROM fin\.itens_holerite/)).toHaveLength(1);
		expect(falso.gravados(/DELETE FROM fin\.holerites WHERE CODIGO = :codigo/)[0].repl).toEqual({ codigo: 7 });
		expect(contasPagar.excluir).toHaveBeenCalledWith([500], 'T');
	});

	test('título pago (ou preso): 409 com o motivo do Contas a pagar e nada excluído', async () => {
		estrutura();
		holeriteNoBanco(linha({ titulo: 500, situacao: 'PAGO' }));
		contasPagar.bloqueiosExclusao.mockResolvedValue(new Map([[500, ['está baixado (estorne a baixa em Pagamentos)']]]));
		await expect(holerite.excluir(7, { confirmar: true })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/está baixado/) });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('gatilho da remessa (45000) vira 409', async () => {
		estrutura();
		holeriteNoBanco(linha({ titulo: 500, situacao: 'EM_ABERTO' }));
		contasPagar.excluir.mockRejectedValue({ parent: { sqlState: '45000', sqlMessage: 'Título em remessa de pagamento.' } });
		await expect(holerite.excluir(7, { confirmar: true })).rejects.toMatchObject({ status: 409, message: 'Título em remessa de pagamento.' });
	});
});

describe('pagamento de um holerite', () => {
	test('gera o título em aberto com o líquido e liga o holerite', async () => {
		estrutura();
		holeriteNoBanco(linha());
		cadastrosDoPagamento();
		const r = await holerite.gerarPagamento(7, pagamentoValido(), ctx());
		expect(r).toMatchObject({ titulo: 1000, valor: 2630, documento: '062026/88' });
		const [ins] = falso.gravados(/INSERT INTO fin\.ct_pagar/);
		expect(ins.repl).toMatchObject({ filial: 1, fornecedor: 88, valor: 2630, data: '2026-12-30', lancamento: '2026-12-18', competencia: '06/2026', plano: 45, centro: 3,
			tipoPagamento: 2, parcela: 0, valorPago: 0, historico: 'PAGAMENTO DE HOLERITE REFERENTE 06/2026, FUNCIONARIO TESTE ME' });
		expect(ins.sql).not.toMatch(/COMPRADOR/);
		expect(falso.gravados(/UPDATE fin\.holerites SET LIG_ID_PAGAR = :titulo/)[0].repl).toEqual({ titulo: 1000, holerite: 7 });
	});

	test('recusa holerite com pagamento, sem valor, empresa não liberada e cadastros que não existem', async () => {
		estrutura();
		holeriteNoBanco(linha({ titulo: 500, situacao: 'EM_ABERTO' }));
		await expect(holerite.gerarPagamento(7, pagamentoValido(), ctx())).rejects.toMatchObject({ status: 409 });

		holeriteNoBanco(linha({ liquido: 0.4 }));
		cadastrosDoPagamento();
		// O desktop conferia VALOR_LIQUIDO.AsInteger = 0 e recusava R$ 0,40; aqui só recusa o que não tem valor
		await expect(holerite.gerarPagamento(7, pagamentoValido(), ctx())).resolves.toMatchObject({ valor: 0.4 });

		falso.limpar();
		estrutura();
		holeriteNoBanco(linha({ liquido: 0 }));
		await expect(holerite.gerarPagamento(7, pagamentoValido(), ctx())).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/sem valor|não tem valor/) });

		holeriteNoBanco(linha());
		await expect(holerite.gerarPagamento(7, pagamentoValido(), ctx(false))).rejects.toMatchObject({ status: 403 });

		cadastrosDoPagamento({ plano: false });
		await expect(holerite.gerarPagamento(7, pagamentoValido(), ctx())).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/analítica/) });
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)).toHaveLength(0);
	});
});

describe('pagamento em lote', () => {
	const doLote = (x = {}) => ({ codigo: 7, competencia: '06/2026', titulo: 0, liquido: 2630, nome: 'ANA', cpf: '529.982.247-25', ...x });
	const corpo = (x = {}) => ({ competencia: '06/2026', holerites: [7, 8], empresa: 1, plano: 45, tipo_pagamento: 2, vencimento: '2026-12-30', ...x });

	test('gera um título por holerite com o fornecedor do CPF, parcela 1 e o usuário como comprador', async () => {
		estrutura();
		cadastrosDoPagamento();
		falso.quando(/WHERE h\.CODIGO IN \(:lista\) ORDER BY v\.NOME, h\.CODIGO FOR UPDATE/, [doLote(), doLote({ codigo: 8, nome: 'BIA', cpf: '111.444.777-35', liquido: 1000 })]);
		falso.quando(/FROM pub\.cad_forn f WHERE/, [{ codigo: 88, nome: 'ANA ME', cpf: '52998224725', inativo: 0 }, { codigo: 90, nome: 'BIA', cpf: '11144477735', inativo: 0 }]);
		const r = await holerite.gerarLote(corpo(), ctx());
		expect(r).toMatchObject({ competencia: '06/2026', total: 3630 });
		const ins = falso.gravados(/INSERT INTO fin\.ct_pagar/);
		expect(ins.map((i) => [i.repl.fornecedor, i.repl.valor, i.repl.documento, i.repl.parcela, i.repl.comprador])).toEqual([[88, 2630, '062026/88', 1, 9], [90, 1000, '062026/90', 1, 9]]);
		expect(ins[0].sql).toMatch(/COMPRADOR/);
		expect(ins[0].repl.historico).toBe('PAGAMENTO DE HOLERITE POR LOTE REFERENTE 06/2026, ANA ME');
		expect(falso.gravados(/UPDATE fin\.holerites SET LIG_ID_PAGAR/)).toHaveLength(2);
	});

	test('tudo ou nada: funcionário sem fornecedor, holerite já pago ou de outra competência recusam o lote', async () => {
		estrutura();
		cadastrosDoPagamento();
		falso.quando(/WHERE h\.CODIGO IN \(:lista\) ORDER BY v\.NOME, h\.CODIGO FOR UPDATE/, [doLote(), doLote({ codigo: 8, nome: 'BIA', cpf: '111.444.777-35' })]);
		falso.quando(/FROM pub\.cad_forn f WHERE/, [{ codigo: 88, nome: 'ANA ME', cpf: '52998224725', inativo: 0 }]);
		await expect(holerite.gerarLote(corpo(), ctx())).rejects.toMatchObject({ status: 422, detalhes: { erros: ['BIA: sem cadastro de fornecedor com o mesmo CPF'] } });

		falso.quando(/WHERE h\.CODIGO IN \(:lista\) ORDER BY v\.NOME, h\.CODIGO FOR UPDATE/, [doLote({ titulo: 400 }), doLote({ codigo: 8, competencia: '05/2026' })]);
		const e = await holerite.gerarLote(corpo(), ctx()).catch((x) => x);
		expect(e.detalhes.erros).toEqual(['ANA: holerite 7 já tem pagamento (título 400)', 'ANA: holerite 8 é da competência 05/2026']);
		expect(falso.gravados(/INSERT INTO fin\.ct_pagar/)).toHaveLength(0);
	});
});

describe('estornos', () => {
	test('estorna o pagamento em aberto: exclui o título e solta o holerite', async () => {
		estrutura();
		holeriteNoBanco(linha({ titulo: 500, situacao: 'EM_ABERTO' }));
		const r = await holerite.estornarPagamento(7);
		expect(r).toMatchObject({ titulo: 500, titulo_excluido: true });
		expect(contasPagar.excluir).toHaveBeenCalledWith([500], 'T');
		expect(falso.gravados(/UPDATE fin\.holerites SET LIG_ID_PAGAR = 0/)[0].repl).toEqual({ codigo: 7 });
	});

	test('título que já não existe: só solta o holerite; pago: 409; sem pagamento: 422', async () => {
		estrutura();
		holeriteNoBanco(linha({ titulo: 500, situacao: 'TITULO_EXCLUIDO' }));
		await expect(holerite.estornarPagamento(7)).resolves.toMatchObject({ titulo_excluido: false });
		expect(contasPagar.excluir).not.toHaveBeenCalled();

		holeriteNoBanco(linha({ titulo: 500, situacao: 'PAGO' }));
		contasPagar.bloqueiosExclusao.mockResolvedValue(new Map([[500, ['está baixado (estorne a baixa em Pagamentos)']]]));
		await expect(holerite.estornarPagamento(7)).rejects.toMatchObject({ status: 409 });

		holeriteNoBanco(linha());
		await expect(holerite.estornarPagamento(7)).rejects.toMatchObject({ status: 422 });
	});

	test('estorno da importação: só holerite de planilha, recusa com pagamento gerado e exclui todos juntos', async () => {
		estrutura();
		holeriteNoBanco(linha({ observacao: 'ADIANTAMENTO', planilha: 'N' }));
		await expect(holerite.estornarImportacao(7)).rejects.toMatchObject({ status: 422 });

		const obs = 'Importação da Planilha FOLHA0626.xlsx';
		holeriteNoBanco(linha({ observacao: obs, planilha: 'S' }));
		falso.quando(/WHERE h\.OBSERVACAO = :observacao/, [{ codigo: 7, titulo: 0, funcionario: 12, funcionario_nome: 'ANA' }, { codigo: 8, titulo: 600, funcionario: 13, funcionario_nome: 'BIA' }]);
		await expect(holerite.estornarImportacao(7)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/8 \(título 600\)/) });
		expect(falso.estado.gravacoes).toHaveLength(0);

		falso.quando(/WHERE h\.OBSERVACAO = :observacao/, [{ codigo: 7, titulo: 0, funcionario: 12, funcionario_nome: 'ANA' }, { codigo: 8, titulo: 0, funcionario: 13, funcionario_nome: 'BIA' }]);
		const gravar = (qtd) => async (sql, repl) => { falso.estado.gravacoes.push({ sql, repl }); return qtd; };
		falso.executar.mockImplementationOnce(gravar(2)).mockImplementationOnce(gravar(2));
		const r = await holerite.estornarImportacao(7);
		expect(r.excluidos.map((x) => x.numero)).toEqual([7, 8]);
		expect(falso.gravados(/DELETE FROM fin\.holerites WHERE CODIGO IN/)[0].repl).toEqual({ codigos: [7, 8] });
	});
});

describe('listagem', () => {
	test('situação, competência e busca por número entram nas condições; resumo por situação', async () => {
		estrutura();
		falso.quando(/SELECT COUNT\(\*\) total, COALESCE\(SUM\(h\.LIG_ID_PAGAR <= 0\)/, [{ total: 10, sem_pagamento: 6, com_pagamento: 4, pagos: 3 }]);
		falso.quando(/SELECT COUNT\(\*\) total, COALESCE\(SUM\(\(h\.TOTAL_VENC - h\.TOTAL_DESC\)\)/, [{ total: 6, liquido: 1000.5, vencimentos: 1200, descontos: 199.5 }]);
		falso.quando(/ORDER BY h\.CODIGO DESC\s+LIMIT 25/, [linha()]);
		const r = await holerite.listar({ situacao: 'SEM_PAGAMENTO', competencia: '6/2026', texto: '7', limit: '25' });
		expect(r.total).toBe(6);
		expect(r.resumo).toMatchObject({ todos: 10, sem_pagamento: 6, com_pagamento: 4, pagos: 3, liquido: 1000.5 });
		expect(r.data[0]).toMatchObject({ numero: 7, situacao: 'SEM_PAGAMENTO', situacao_texto: 'Sem pagamento', somar_salario_base: 'S' });
		const sqlLista = falso.consultar.mock.calls.map(([sql]) => sql).find((s) => /LIMIT 25/.test(s));
		expect(sqlLista).toMatch(/h\.LIG_ID_PAGAR <= 0/);
		expect(sqlLista).toMatch(/h\.COMPETENCIA = :competencia/);
		expect(sqlLista).toMatch(/h\.CODIGO = :textoNumero/);
	});
});
