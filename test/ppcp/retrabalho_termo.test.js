jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
const { compilar } = require('../../utils/filtro_avancado');
const f = require('../../controllers/ppcp/retrabalho_filtros');
const termo = require('../../services/ppcp/retrabalho_termo');

describe('Retrabalhos: termo de entrega', () => {
	test('SIM (e variações) confirma; NÃO e qualquer outro texto viram problema', () => {
		for (const t of ['SIM', 'sim!', 'Sim.', 's', 'Ok', 'Confirmo', 'recebi', '👍 sim', 'Sim, recebi tudo certo', 'Recebido, obrigado', 'ok tudo certo']) expect(termo.classificar(t)).toBe('SIM');
		for (const t of ['não', 'NAO', 'n', 'veio riscado', 'sim, mas faltou o parafuso', 'Sim, veio riscado', 'recebi incompleto', 'quando chega?', '']) expect(termo.classificar(t)).toBe('NAO');
	});

	test('celular igual com e sem o 9 da frente e com o 55', () => {
		expect(termo.chaveTelefone('5543999112233')).toBe(termo.chaveTelefone('554399112233'));
		expect(termo.chaveTelefone('(43) 99911-2233')).toBe('4399112233');
		expect(termo.chaveTelefone('123')).toBe('');
	});

	test('validação lista todos os pendentes', () => {
		const { erros } = termo.validar({ forma: 'X', data_entrega: '2999-01-01', hora_entrega: '25:00' }, { xkeychatAtivo: false });
		expect(erros).toEqual(expect.arrayContaining([
			expect.stringContaining('MaestriaTech Chat não está ativo'), 'A data da entrega não pode ser futura.', 'Hora da entrega inválida (use hh:mm).',
			'Informe o nome do responsável na obra.', 'Informe um celular válido com DDD para enviar pelo WhatsApp.',
		]));
		const ok = termo.validar({ forma: 'P', data_entrega: '2026-12-01', hora_entrega: '09:15', responsavel: ' Ana ' }, { xkeychatAtivo: false });
		expect(ok.erros).toEqual([]);
		expect(ok.dados).toMatchObject({ forma: 'P', hora_entrega: '09:15:00', responsavel: 'Ana', celular: '' });
	});

	test('marcadores da mensagem', () => {
		const r = { codigo: 7, pedido_numero: '042.26.001-01', cliente_nome: 'Cliente Exemplo', produto_descricao: 'Painel', descricao: 'Refeito' };
		const v = termo.valoresDo(r, { responsavel: 'Ana', data_entrega: '2026-12-15', hora_entrega: '10:30' }, 'Empresa X');
		expect(termo.preencher('{responsavel} {retrabalho} {obra} {data_entrega} {empresa} {outro}', v)).toBe('Ana 7 042.26.001-01 15/12/2026 10:30 Empresa X {outro}');
		expect(termo.MENSAGEM_PADRAO).toContain('Responda SIM');
	});

	test('filtro e filtros prontos do termo compilam', () => {
		const campos = f.campos();
		expect(compilar({ op: 'E', itens: [{ campo: 'termo', operador: 'em', valor: ['D', 'X'] }] }, campos).sql).toContain('retrabalho_termo');
		for (const a of f.ATALHOS) expect(compilar(a.definicao, campos).sql).toBeTruthy();
		expect(f.colunas().termo).toMatchObject({ tipo: 'termo', dado: 'termo_situacao' });
	});
});
