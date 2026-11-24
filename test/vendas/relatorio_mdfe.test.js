/*
 * Relatório MDF-e: filtros, condições da consulta, agrupamentos, dias até o encerramento, totais, descrição dos
 * filtros, documento pela chave e o catálogo da grid (regras puras, sem banco).
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa };
});
const regras = require('../../services/vendas/relatorio_mdfe/regras');
const catalogo = require('../../services/vendas/relatorio_mdfe/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const BASE = { de: '2026-02-01', ate: '2026-02-28' };
const OPCOES = { pri: 'pri', pub: 'pub' };

test('padrões do desktop: as seis situações marcadas, sem agrupar; período obrigatório', () => {
	const f = regras.normalizarFiltros(BASE);
	expect(f).toMatchObject({ empresa: 0, situacoes: ['A', 'N', 'D', 'R', 'C', 'E'], agrupar: 'nenhum', periodicidade: 'diario' });
	const e = falha(() => regras.normalizarFiltros({}));
	expect(e.status).toBe(422);
	expect(e.detalhes).toEqual(['Informe a data inicial e a final da emissão.']);
});

test('recusa período invertido, longo demais e nenhuma situação; ignora valores desconhecidos', () => {
	expect(falha(() => regras.normalizarFiltros({ de: '2026-03-01', ate: '2026-02-01' })).detalhes).toEqual(['A data inicial é depois da data final.']);
	expect(falha(() => regras.normalizarFiltros({ de: '2024-01-01', ate: '2026-01-01' })).detalhes[0]).toMatch(/até 400 dias/);
	expect(falha(() => regras.normalizarFiltros({ ...BASE, situacoes: '' })).detalhes).toEqual(['Marque ao menos uma situação do MDF-e.']);
	const f = regras.normalizarFiltros({ ...BASE, situacoes: 'P,T,X,A,A', agrupar: 'drop', periodicidade: 'anual' });
	expect(f).toMatchObject({ situacoes: ['P', 'T', 'A'], agrupar: 'nenhum', periodicidade: 'diario' });
});

test('condições: período, situações, empresa e as empresas liberadas ao usuário', () => {
	const f = regras.normalizarFiltros({ ...BASE, empresa: '3', situacoes: 'E' });
	const { sql, params } = regras.condicoes(f, { ...OPCOES, filiais: ' AND a.filial IN (1,3)' });
	expect(sql).toContain('a.data_emissao BETWEEN :de AND :ate');
	expect(sql).toContain('a.situacao_mdfe IN (:situacoes)');
	expect(sql).toContain('a.filial = :empresa');
	expect(sql.endsWith(' AND a.filial IN (1,3)')).toBe(true);
	expect(params).toMatchObject({ de: '2026-02-01', ate: '2026-02-28', situacoes: ['E'], empresa: 3 });
});

test('busca: número do MDF-e, parte da chave, ou placa/condutor', () => {
	const c = (texto) => regras.condicoes(regras.normalizarFiltros({ ...BASE, texto }), OPCOES);
	expect(c('2814').params.numero).toBe(2814);
	expect(c('4123 1131 1791').params.chave).toBe('%412311311791%');
	const placa = c('abc-1d23');
	expect(placa.params.placa).toBe('%ABC1D23%');
	expect(placa.sql).toContain('cad_mdfe_condutor cb');
	expect(c('joão_silva').params.nome).toBe('%joãosilva%');
});

test('agrupamentos: chave SQL e o rótulo do cabeçalho do grupo', () => {
	const f = (agrupar, periodicidade) => regras.normalizarFiltros({ ...BASE, agrupar, periodicidade });
	expect(regras.agrupamento(f('motorista'), OPCOES).chave).toContain('cad_mdfe_condutor');
	expect(regras.agrupamento(f('veiculo'), OPCOES).chave).toContain('veiculo_placa');
	expect(regras.agrupamento(f('periodo', 'semanal'), OPCOES).chave).toContain('WEEKDAY');
	expect(regras.agrupamento(f('nenhum'), OPCOES)).toEqual({ chave: "''", ordem: 'a.codigo' });
	expect(regras.rotuloGrupo(f('motorista'), '')).toBe('Condutor: (sem condutor informado)');
	expect(regras.rotuloGrupo(f('veiculo'), 'ABC1D23')).toBe('Veículo: ABC1D23');
	expect(regras.rotuloGrupo(f('periodo', 'diario'), '2026-02-03')).toBe('Data de emissão: 03/02/2026');
	expect(regras.rotuloGrupo(f('periodo', 'semanal'), '2026-02-02')).toBe('Semana de 02/02/2026 a 08/02/2026');
	expect(regras.rotuloGrupo(f('periodo', 'semanal'), '2025-12-29')).toBe('Semana de 29/12/2025 a 04/01/2026');
	expect(regras.rotuloGrupo(f('periodo', 'mensal'), '2026-02')).toBe('Mês: 02/2026');
});

test('dias da emissão até o encerramento; sem encerramento, em branco (o desktop dava negativo)', () => {
	expect(regras.diasAteEncerramento('2026-10-30', '2026-10-31')).toBe(1);
	expect(regras.diasAteEncerramento('2026-10-29', '2026-10-29')).toBe(0);
	expect(regras.diasAteEncerramento('2026-10-29', '')).toBeNull();
});

test('totais por grupo e geral, cada MDF-e contado uma vez', () => {
	const f = regras.normalizarFiltros({ ...BASE, agrupar: 'veiculo' });
	const linhas = [
		{ grupo: 'AAA1111', valor_carga: 100.1, peso_bruto: 10 }, { grupo: 'AAA1111', valor_carga: 50.2, peso_bruto: 5.5 }, { grupo: 'BBB2222', valor_carga: 9.99, peso_bruto: 1 },
	];
	const { grupos, geral } = regras.totalizar(linhas, f);
	expect(grupos).toEqual([
		{ chave: 'AAA1111', rotulo: 'Veículo: AAA1111', quantidade: 2, carga: 150.3, peso: 15.5 },
		{ chave: 'BBB2222', rotulo: 'Veículo: BBB2222', quantidade: 1, carga: 9.99, peso: 1 },
	]);
	expect(geral).toEqual({ quantidade: 3, carga: 160.29, peso: 16.5 });
	expect(regras.totalizar(linhas, regras.normalizarFiltros(BASE)).grupos).toEqual([]);
});

test('descrição dos filtros com os nomes das situações (o desktop mostrava "Z","A",...)', () => {
	const f = regras.normalizarFiltros({ ...BASE, empresa: 2, situacoes: 'A,E', agrupar: 'periodo', periodicidade: 'mensal', texto: 'ABC' });
	expect(regras.descricaoFiltros(f, { empresa: '002 - FILIAL' })).toBe('Emissão: 01/02/2026 a 28/02/2026 · Empresa: 002 - FILIAL · Situação: Autorizado, Encerrado · Agrupado por período (mensal) · Busca: "ABC"');
	expect(regras.descricaoFiltros(regras.normalizarFiltros({ ...BASE, situacoes: 'N,P,T,R,A,E,D,C' }))).toContain('Situação: todas');
});

test('série e número pela chave de acesso', () => {
	expect(regras.documentoDaChave('41231131179186000383550010000013221959379898')).toEqual({ serie: '1', numero: '1322' });
	expect(regras.documentoDaChave('123')).toEqual({ serie: '', numero: '' });
});

test('grid: número fixo e as colunas do relatório do desktop como padrão', () => {
	const c = catalogo.colunas();
	expect(c.numero).toMatchObject({ padrao: true, fixa: true });
	expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['numero', 'emissao', 'situacao', 'encerramento', 'trajeto', 'veiculo', 'condutor', 'valor_carga', 'peso_bruto', 'dias']);
});
