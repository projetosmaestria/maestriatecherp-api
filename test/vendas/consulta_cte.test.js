/*
 * Testes da Consulta CTE (services/vendas/consulta_cte), sem banco: filtros (os do desktop), WHERE parametrizado e os
 * bloqueios da exclusão. Lista, detalhe, XML e exclusão foram testados nos bancos reais (exclusão só com CT-e TESTE).
 * Rodar: npx jest test/vendas/consulta_cte
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/consulta_cte/regras');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const hoje = new Date(2026, 10, 26);

describe('normalizarFiltros', () => {
	test('padrão do desktop: últimos 30 dias pela saída, todas as situações, mais recente primeiro', () => {
		expect(regras.normalizarFiltros({}, hoje)).toMatchObject({
			de: '2026-10-27', ate: '2026-11-26', empresa: 0, transacao: null, serie: 0, cancelamento: 'todas',
			situacoes: ['A', 'N', 'D', 'R', 'C'], ordem: { campo: 'codigo', direcao: 'desc' }, limit: 50,
		});
	});
	test('sem período (sem_periodo=S), transação "filial-código", série, cancelamento e situações', () => {
		expect(regras.normalizarFiltros({ sem_periodo: 'S', de: '2026-01-01' }, hoje)).toMatchObject({ de: '', ate: '' });
		const f = regras.normalizarFiltros({ de: '', ate: '', transacao: '2-15', serie: '7', cancelamento: 'canceladas', situacoes: 'a,r,x' }, hoje);
		expect(f).toMatchObject({ de: '', ate: '', transacao: { filial: 2, codigo: 15 }, serie: 7, cancelamento: 'canceladas', situacoes: ['A', 'R'] });
	});
	test('datas invertidas: 422; ordem desconhecida: a padrão; limite', () => {
		expect(falha(() => regras.normalizarFiltros({ de: '2026-11-10', ate: '2026-11-01' }, hoje)).status).toBe(422);
		expect(regras.normalizarFiltros({ ordem: '[{"campo":"x; drop","ordem":"asc"}]' }, hoje).ordem.campo).toBe('codigo');
		expect(regras.normalizarFiltros({ limit: 9999 }, hoje).limit).toBe(500);
		expect(regras.normalizarFiltros({ limit: -1 }, hoje).limit).toBe(-1);
	});
});

describe('condicoes', () => {
	test('situações pedidas mais as pendentes/transmitidas (que o desktop sempre mostra); texto parametrizado', () => {
		const f = regras.normalizarFiltros({ texto: "abc' or 1=1", situacoes: 'A', empresa: 3, cancelamento: 'nao_canceladas' }, hoje);
		f.municipios = [4205407];
		const { where, params } = regras.condicoes(f);
		expect(params.situacoes).toEqual(['P', 'T', 'A']);
		expect(params.texto).toBe("%abc' or 1=1%");
		expect(where).not.toContain("1=1");
		expect(where).toContain('c.COD_MUN_FIM IN (:municipios)');
		expect(where).toContain("c.CANCELADA = 'N'");
		expect(params).toMatchObject({ empresa: 3, municipios: [4205407] });
	});
	test('sem texto não busca município; transação usa a empresa da transação', () => {
		const { where, params } = regras.condicoes(regras.normalizarFiltros({ transacao: '1-5' }, hoje));
		expect(where).not.toContain(':texto');
		expect(params).toMatchObject({ trFilial: 1, trCodigo: 5 });
	});
});

describe('bloqueiosExclusao', () => {
	test('não transmitido ou rejeitado, sem título recebido: pode excluir', () => {
		expect(regras.bloqueiosExclusao({ situacao: 'N', cancelada: false }, [{ codigo: 1, baixado: false }])).toEqual([]);
		expect(regras.bloqueiosExclusao({ situacao: 'R', cancelada: false })).toEqual([]);
	});
	test('autorizado, cancelado, denegado e transmitido/pendente: não pode (motivo claro)', () => {
		expect(regras.bloqueiosExclusao({ situacao: 'A', cancelada: false })[0]).toMatch(/autorizado/);
		expect(regras.bloqueiosExclusao({ situacao: 'N', cancelada: true })[0]).toMatch(/cancelado/);
		expect(regras.bloqueiosExclusao({ situacao: 'D', cancelada: false })[0]).toMatch(/denegado/);
		expect(regras.bloqueiosExclusao({ situacao: 'T', cancelada: false })[0]).toMatch(/retorno da SEFAZ/);
		expect(regras.bloqueiosExclusao({ situacao: 'P', cancelada: false })[0]).toMatch(/retorno da SEFAZ/);
	});
	test('título recebido impede, como no desktop', () => {
		expect(regras.bloqueiosExclusao({ situacao: 'N', cancelada: false }, [{ codigo: 9, baixado: true }, { codigo: 10, baixado: false }]))
			.toEqual(['tem título recebido (9): estorne a baixa antes']);
	});
});
