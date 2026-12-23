/*
 * Testes dos cheques emitidos (services/financeiro/cheque_emitido), sem banco: o que cada situação permite
 * (regras do desktop + as novas do SAX Web), campos alteráveis, opções da devolução pela origem e pela alínea,
 * catálogo da grid/filtro avançado e as condições da listagem (contas liberadas ao usuário).
 * O fluxo gravado (novo, alterar, devolução, reapresentação, desconto, cancelar, excluir) foi testado no banco real.
 * Rodar: npx jest test/financeiro/cheque_emitido
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../services/financeiro/baixa/banco', () => ({
	...jest.requireActual('../../services/financeiro/baixa/banco'), FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
}));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false }));

const regras = require('../../services/financeiro/cheque_emitido/regras');
const catalogo = require('../../services/financeiro/cheque_emitido/catalogo');
const consulta = require('../../services/financeiro/cheque_emitido/consulta');
const { compilar } = require('../../utils/filtro_avancado');

const cheque = (extra = {}) => ({ situacao: 'A', valor: 100, chave_mvto: 10, conta_desconto: 0, usado_ct_pagar: 'N', alinea: 0, origem: '', mvto_compartilhado: 0, ...extra });
const pode = (c) => Object.entries(regras.acoes(c)).filter(([, v]) => v.pode).map(([k]) => k).sort();

describe('o que cada situação permite', () => {
	test('folha em branco: descontar, cancelar e excluir; preencher pelo Novo', () => {
		const folha = cheque({ valor: 0, chave_mvto: 0 });
		expect(pode(folha)).toEqual(['cancelar', 'descontar', 'destino', 'excluir']);
		expect(regras.acoes(folha).alterar.motivo).toMatch(/use Novo/);
		expect(regras.acoes(folha).devolver.motivo).toMatch(/em branco/);
	});

	test('aberto com valor (a compensar): alterar, excluir, cancelar e devolver', () => {
		expect(pode(cheque())).toEqual(['alterar', 'cancelar', 'destino', 'devolver', 'excluir', 'imprimir']);
		expect(regras.acoes(cheque()).descontar.motivo).toMatch(/folha em branco/);
	});

	test('usado na baixa de contas: não exclui nem cancela (desktop)', () => {
		const c = cheque({ usado_ct_pagar: 'S', origem: 'P' });
		expect(regras.acoes(c).excluir.pode).toBe(false);
		expect(regras.acoes(c).cancelar.motivo).toMatch(/baixa de contas/);
		expect(regras.acoes(c).devolver.pode).toBe(true);
	});

	test('baixado: só devolução e destino', () => {
		expect(pode(cheque({ situacao: 'B' }))).toEqual(['destino', 'devolver', 'imprimir']);
	});

	test('devolvido: reapresenta, mas não com alínea que encerra o cheque', () => {
		expect(pode(cheque({ situacao: 'R', alinea: 11 }))).toEqual(['alterar', 'destino', 'imprimir', 'reapresentar']);
		expect(regras.acoes(cheque({ situacao: 'R', alinea: 43 })).reapresentar.pode).toBe(false);
	});

	test('devolvido ou substituído não pode ser excluído (o que a devolução gerou ficaria órfão)', () => {
		for (const situacao of ['R', 'S']) expect(regras.acoes(cheque({ situacao, alinea: 11 })).excluir.motivo).toMatch(/devolvido ou substituído/);
	});

	test('descontado: só alterar o histórico', () => {
		const c = cheque({ situacao: 'D', conta_desconto: 5 });
		expect(pode(c)).toEqual(['alterar', 'destino', 'imprimir']);
		expect(regras.camposAlteraveis(c)).toEqual(['historico']);
	});

	test('lançamento dividido com outro cheque: não exclui nem cancela, e a folha não muda', () => {
		const c = cheque({ mvto_compartilhado: 1 });
		expect(regras.acoes(c).excluir.motivo).toMatch(/mesmo de outro/);
		expect(regras.acoes(c).cancelar.pode).toBe(false);
		expect(regras.camposAlteraveis(c)).toEqual(['historico', 'vencimento']);
	});

	test('imprime só cheque preenchido', () => {
		expect(regras.acoes(cheque()).imprimir.pode).toBe(true);
		expect(regras.acoes(cheque({ valor: 0 })).imprimir.motivo).toMatch(/em branco/);
	});
});

describe('opções da devolução', () => {
	test('cheque de pagamento só gera pagamento substituto; com alínea definitiva, obrigatório', () => {
		expect(regras.opcoesDevolucao({ origem: 'P' }, 11)).toEqual({ pagamento: true, credito: false, pagamento_obrigatorio: false, credito_obrigatorio: false });
		expect(regras.opcoesDevolucao({ origem: 'P' }, 12).pagamento_obrigatorio).toBe(true);
	});

	test('cheque de troco a cliente só gera crédito; avulso, os dois e nada obrigatório', () => {
		expect(regras.opcoesDevolucao({ origem: 'R' }, 21)).toEqual({ pagamento: false, credito: true, pagamento_obrigatorio: false, credito_obrigatorio: true });
		expect(regras.opcoesDevolucao({ origem: '' }, 12)).toEqual({ pagamento: true, credito: true, pagamento_obrigatorio: false, credito_obrigatorio: false });
	});

	test('texto da alínea', () => {
		expect(regras.textoAlinea(11)).toBe('11 - Cheque sem fundo (1ª apresentação)');
		expect(regras.textoAlinea(0)).toBe('');
	});
});

describe('catálogo da grid e do filtro avançado', () => {
	test('toda coluna que ordena tem a expressão de ordenação', () => {
		for (const [chave, c] of Object.entries(catalogo.colunas())) {
			if (c.ordem) expect(catalogo.ORDENACOES[c.ordem]).toBeDefined();
			if (!c.dado) expect(c.sql).toBeDefined();
			expect(chave).toMatch(/^[a-z_]+$/);
		}
	});

	test('os filtros prontos compilam', () => {
		for (const a of catalogo.ATALHOS) expect(compilar(a.definicao, catalogo.campos()).sql).toBeTruthy();
	});
});

describe('condições da listagem', () => {
	test('padrão: só os abertos, e quem não é supervisor só vê as contas liberadas a ele', () => {
		const c = consulta.condicoes({}, { usuario: 7, todos: false, condicaoFilial: ' AND C.FILIAL IN (1)' });
		expect(c.repl.situacoes).toEqual(['A']);
		expect(c.where).toMatch(/conta_vendedor CV WHERE CV\.CONTA = cm\.CODIGO AND CV\.VENDEDOR = :usuario/);
		expect(c.where).toMatch(/cm\.FILIAL IN \(1\)/);
		expect(c.repl.usuario).toBe(7);
	});

	test('supervisor vê todas as contas; filtros do desktop viram parâmetros', () => {
		const c = consulta.condicoes({ situacoes: 'B,R,X', texto: '000123 posto', valor_inicial: '10,50', vencimento_final: '2026-12-31', alinea: '11' }, { usuario: 1, todos: true });
		expect(c.where).not.toMatch(/conta_vendedor/);
		expect(c.repl.situacoes).toEqual(['B', 'R']);
		expect(c.repl.t0).toBe('%000123%');
		expect(c.repl.n0).toBe(123);
		expect(c.repl.vmin).toBe(10.5);
		expect(c.repl.vencimento_fim).toBe('2026-12-31');
		expect(c.repl.alinea).toBe(11);
		expect(c.where).not.toMatch(/posto/);
	});

	test('sem situação marcada não traz nada', () => {
		expect(consulta.condicoes({ situacoes: '' }, { usuario: 1, todos: true }).where).toMatch(/1 = 0/);
	});
});
