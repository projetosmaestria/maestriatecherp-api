/*
 * Testes da importação dos pedidos da Mercos (etapa 2): conversão do pedido (funções puras), validação do vínculo do
 * colaborador, URL da v2, rotina agendada e o simulador (pedidos e clientes fictícios). Nunca chama a Mercos real.
 * A gravação no banco foi conferida no ambiente demo contra o simulador (POST /mercos/empresa/1/sincronizar).
 * Rodar: npx jest test/integracao/mercos_pedidos
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const conversao = require('../../services/integracao/mercos/conversao');
const regras = require('../../services/integracao/mercos/regras');
const colaborador = require('../../services/integracao/mercos/colaborador');
const cron = require('../../services/integracao/mercos/cron');
const simulador = require('../../demo/mercos_simulado');

describe('conversão do pedido', () => {
	test('status, datas, documento, telefone e CEP', () => {
		expect(conversao.statusMercos({ status: 0 })).toBe('CANCELADO');
		expect(conversao.statusMercos({ status: 1 })).toBe('ORCAMENTO');
		expect(conversao.statusMercos({ status: 2 })).toBe('PEDIDO');
		expect(conversao.dataHora('2026-12-18 17:45:50')).toBe('2026-12-18 17:45:50');
		expect(conversao.data('2026-12-18')).toBe('2026-12-18');
		expect(conversao.documento('11444777000161')).toBe('11.444.777/0001-61');
		expect(conversao.telefone('41999990001')).toBe('(41)99999-0001');
		expect(conversao.telefone('4333330002')).toBe('(43)3333-0002');
		expect(conversao.telefone('')).toBe(''); // sem o preenchimento (00)0000-0000 do desktop
		expect(conversao.cep('80010000')).toBe('80010-000');
	});

	test('preço do item: desconto explícito (preço de tabela + desconto) ou o líquido', () => {
		const item = { quantidade: 4, preco_tabela: 30, preco_liquido: 27 };
		expect(conversao.precoDoItem(item, true)).toEqual({ quantidade: 4, unitario: 30, desconto: 12 });
		expect(conversao.precoDoItem(item, false)).toEqual({ quantidade: 4, unitario: 27, desconto: 0 });
		expect(conversao.precoDoItem({ quantidade: 2, preco_tabela: 10, preco_liquido: 12 }, true)).toEqual({ quantidade: 2, unitario: 12, desconto: 0 });
	});

	test('itens excluídos ficam de fora; frete CIF/FOB pelos campos extras', () => {
		const pedido = { itens: [{ produto_id: 1, excluido: false }, { produto_id: 2, excluido: true }], extras: [{ campo_extra_id: 9, valor: 'Frete FOB' }] };
		expect(conversao.itens(pedido).map((i) => i.produto_id)).toEqual([1]);
		expect(conversao.freteDosExtras(pedido)).toBe('F');
		expect(conversao.freteDosExtras({ extras: [] })).toBeNull();
	});

	test('situação no MaestriaTech conforme as opções da integração', () => {
		const conf = (valores, pedidosComo = 'PEDIDO') => ({ valores, pedidosComo });
		expect(conversao.situacaoSax('PEDIDO', conf({ importar_pedidos: 'S' }))).toBe('AI');
		expect(conversao.situacaoSax('PEDIDO', conf({ importar_pedidos: 'S' }, 'ORCAMENTO'))).toBe('EA');
		expect(conversao.situacaoSax('PEDIDO', conf({ importar_pedidos: 'N' }))).toBeNull();
		expect(conversao.situacaoSax('ORCAMENTO', conf({ importar_orcamentos: 'S' }))).toBe('EA');
		expect(conversao.situacaoSax('ORCAMENTO', conf({ importar_orcamentos: 'N' }))).toBeNull();
		expect(conversao.situacaoSax('CANCELADO', conf({ importar_pedidos: 'S' }))).toBeNull();
	});

	test('endereço de entrega: o informado ou o do cliente no pedido', () => {
		const [p] = simulador.dadosIniciais().pedidos;
		const e = conversao.enderecoEntrega(p);
		expect(e).toBeTruthy();
		expect(JSON.stringify(e)).toMatch(/Curitiba/);
	});
});

describe('vínculo do colaborador', () => {
	test('código da Mercos e setor por tipo de pedido', () => {
		const v = colaborador.validar({ mercos_id: '7101', setores: [{ tipo_pedido_id: 1, setor_id: 2 }] }, [1, 2], [2, 3]);
		expect(v).toEqual({ mercosId: 7101, setores: [{ tipo_pedido_id: 1, setor_id: 2 }], erros: [] });
		expect(colaborador.validar({ mercos_id: '' }, [], []).mercosId).toBeNull();
	});
	test('recusa código inválido, tipo repetido e setor não liberado', () => {
		const v = colaborador.validar({
			mercos_id: 'abc',
			setores: [{ tipo_pedido_id: 1, setor_id: 2 }, { tipo_pedido_id: 1, setor_id: 3 }, { tipo_pedido_id: 2, setor_id: 9 }, { tipo_pedido_id: 7, setor_id: 2 }, {}],
		}, [1, 2], [2, 3]);
		expect(v.erros).toEqual([
			'O código na Mercos deve ser o número do usuário na Mercos.',
			'Linha 2: o tipo de pedido está repetido (um setor por tipo de pedido).',
			'Linha 3: o setor 9 não existe, está inativo ou é de uma empresa não liberada para você.',
			'Linha 4: o tipo de pedido 7 não existe ou está inativo.',
			'Linha 5: escolha o tipo de pedido.',
		]);
		expect(colaborador.validar({ mercos_id: '0' }, [], []).erros).toHaveLength(1);
		expect(colaborador.validar({ setores: 'x' }, [], []).erros).toHaveLength(1);
	});
	test('por empresa: cada empresa com o seu código e só os seus setores', () => {
		const setorEmpresa = new Map([[2, 1], [3, 2]]);
		const v = colaborador.validarEmpresas({ empresas: [
			{ empresa_id: 1, mercos_id: '7101', setores: [{ tipo_pedido_id: 1, setor_id: 2 }] },
			{ empresa_id: 2, mercos_id: '88', setores: [{ tipo_pedido_id: 1, setor_id: 3 }] },
		] }, [1, 2], [1, 2], [2, 3], setorEmpresa);
		expect(v).toEqual({ erros: [], empresas: [
			{ empresa: 1, mercosId: 7101, setores: [{ tipo_pedido_id: 1, setor_id: 2 }] },
			{ empresa: 2, mercosId: 88, setores: [{ tipo_pedido_id: 1, setor_id: 3 }] },
		] });
		const e = colaborador.validarEmpresas({ empresas: [
			{ empresa_id: 1, setores: [{ tipo_pedido_id: 1, setor_id: 3 }] },
			{ empresa_id: 1 },
			{ empresa_id: 5, mercos_id: '1' },
		] }, [1, 2], [1], [2, 3], setorEmpresa);
		expect(e.erros).toEqual([
			'Empresa 1: Linha 1: o setor 3 não existe, está inativo ou é de uma empresa não liberada para você.',
			'Empresa 1: está repetida.',
			'A empresa 5 não tem a integração Mercos ou não está liberada para você.',
		]);
		expect(colaborador.validarEmpresas({}, [1], [], []).erros).toEqual(['Informe o vínculo de ao menos uma empresa.']);
	});
	test('por empresa: o corpo antigo vale para todas as empresas, cada setor na sua', () => {
		const v = colaborador.validarEmpresas({ mercos_id: '7101', setores: [{ tipo_pedido_id: 1, setor_id: 2 }, { tipo_pedido_id: 2, setor_id: 3 }] },
			[1, 2], [1, 2], [2, 3], new Map([[2, 1], [3, 2]]));
		expect(v).toEqual({ erros: [], empresas: [
			{ empresa: 1, mercosId: 7101, setores: [{ tipo_pedido_id: 1, setor_id: 2 }] },
			{ empresa: 2, mercosId: 7101, setores: [{ tipo_pedido_id: 2, setor_id: 3 }] },
		] });
	});
	test('log legível', () => {
		const l = colaborador.paraLog({ mercos_id: 7101 }, [{ tipo_pedido: 'Venda balcão', setor: 'Depósito' }]);
		expect(l.valores).toEqual({ mercos_id: '7101', mercos_setores: 'Venda balcão → Depósito' });
	});
});

describe('URL e rotina agendada', () => {
	test('pedidos na v2 da Mercos', () => {
		expect(regras.urlV2('https://app.mercos.com/api/v1')).toBe('https://app.mercos.com/api/v2');
		expect(regras.urlV2('https://app.mercos.com/api/v1/')).toMatch(/\/api\/v2\/?$/);
	});
	test('só liga com MERCOS_AGENDADO=S e fora do demo (SAX_SEM_CRON)', () => {
		expect(cron.ligado({ MERCOS_AGENDADO: 'S' })).toBe(true);
		expect(cron.ligado({ MERCOS_AGENDADO: 'S', SAX_SEM_CRON: '1' })).toBe(false);
		expect(cron.ligado({})).toBe(false);
		expect(cron.TAREFAS.map((t) => t.nome)).toEqual(['pedidos', 'titulos']);
	});
});

describe('simulador (pedidos e clientes fictícios)', () => {
	let sim;
	let base;
	const cab = { ApplicationToken: simulador.TOKENS.application, CompanyToken: simulador.TOKENS.company };
	beforeAll(async () => { sim = simulador.criar(); base = `http://127.0.0.1:${await sim.ouvir(0)}`; });
	afterAll(() => sim.fechar());

	test('lista de pedidos na v2 por alterado_apos e um pedido pelo id', async () => {
		const todos = await (await fetch(`${base}/api/v2/pedidos`, { headers: cab })).json();
		expect(todos.map((p) => p.status)).toEqual([2, 2, 2, 1, 2, 0]);
		const depois = await (await fetch(`${base}/api/v2/pedidos?alterado_apos=${encodeURIComponent(todos[3].ultima_alteracao)}`, { headers: cab })).json();
		expect(depois.map((p) => p.id)).toEqual([880005, 880006]);
		const um = await (await fetch(`${base}/api/v2/pedidos/880001`, { headers: cab })).json();
		expect(um.total).toBe(233);
	});
	test('cliente pelo id e acesso sem tokens', async () => {
		const c = await (await fetch(`${base}/api/v1/clientes/5559001`, { headers: cab })).json();
		expect(c.cnpj).toBe('11.222.333/0001-81');
		expect((await fetch(`${base}/api/v1/clientes/5559001`)).status).toBe(401);
	});
});
