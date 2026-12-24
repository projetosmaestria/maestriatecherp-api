const { validar, responder, perguntas, datasDoPeriodo, limiteDoPeriodo, ErroRelatorio } = require('../../services/relatorios/definicao');

const fonte = {
	chave: 'teste', nome: 'Teste', datas: { vencimento: { rotulo: 'Vencimento', sql: 't.VENC' } }, opcoes: { incluir_agrupados: { rotulo: 'x' } },
	campos: () => ({
		cliente: { rotulo: 'Cliente', tipo: 'texto', sql: 't.CLI', chave: 't.CLI_ID' },
		vencimento: { rotulo: 'Vencimento', tipo: 'data', sql: 't.VENC_F', data: 't.VENC' },
		valor: { rotulo: 'Valor', tipo: 'moeda', sql: 't.VALOR', medida: 't.VALOR', agrupa: false },
		custo: { rotulo: 'Custo', tipo: 'moeda', sql: 't.CUSTO', medida: 't.CUSTO', agrupa: false, permissao: '009.11' },
		atraso: { rotulo: 'Dias em atraso', tipo: 'numero', sql: 't.DIAS', medida: 't.DIAS', somar: false, agrupa: false },
	}),
	filtros: () => ({ cliente: { rotulo: 'Cliente', grupo: 'x', tipo: 'texto', sql: 't.CLI' }, custo: { rotulo: 'Custo', grupo: 'x', tipo: 'numero', sql: 't.CUSTO', permissao: '009.11' } }),
};
const semCusto = (chave, c) => !c.permissao;
const base = { periodo: { data: 'vencimento', tipo: 'mes_atual' }, colunas: ['cliente', 'valor'] };
const hoje = '2026-12-24';
const errosDe = (def, extra = {}) => {
	try { validar(def, fonte, { hoje, ...extra }); } catch (e) { expect(e).toBeInstanceOf(ErroRelatorio); return e.erros; }
	return [];
};

describe('definição do relatório personalizado', () => {
	test('períodos relativos, inclusive na virada do ano', () => {
		const de = (tipo, dia = hoje) => datasDoPeriodo({ tipo }, dia);
		expect(de('mes_atual')).toEqual(['2026-12-01', '2026-12-31']);
		expect(de('proximo_mes')).toEqual(['2027-01-01', '2027-01-31']);
		expect(de('mes_anterior', '2027-01-15')).toEqual(['2026-12-01', '2026-12-31']);
		expect(de('mes_anterior', '2028-03-31')).toEqual(['2028-02-01', '2028-02-29']);
		expect(de('ultimos_7')).toEqual(['2026-12-18', '2026-12-24']);
		expect(de('ultimos_12_meses')).toEqual(['2026-01-01', '2026-12-31']);
	});

	test('período limitado a 24 meses e com datas válidas', () => {
		expect(limiteDoPeriodo('2025-01-01')).toBe('2026-12-31');
		const p = (inicio, fim) => errosDe({ ...base, periodo: { data: 'vencimento', tipo: 'personalizado', inicio, fim } });
		expect(p('2025-01-01', '2026-12-31')).toEqual([]);
		expect(p('2025-01-01', '2027-01-01')).toEqual(['O período pode ter até 24 meses.']);
		expect(p('2026-02-30', '2026-03-01')).toEqual(['Informe a data inicial e a data final do período.']);
		expect(p('2026-03-02', '2026-03-01')[0]).toMatch(/maior que a final/);
	});

	test('campo fora do catálogo nunca passa, nem os herdados de Object', () => {
		expect(errosDe({ ...base, colunas: ['cliente', '1; DROP TABLE x', 'constructor'] })).toHaveLength(2);
		expect(errosDe({ ...base, grupos: [{ campo: '__proto__' }], totais: [{ funcao: 'contagem' }] })[0]).toMatch(/Campo desconhecido/);
	});

	test('campo sem permissão é recusado em colunas, totais, ordem e filtro', () => {
		const opcoes = { permitido: semCusto };
		expect(errosDe({ ...base, colunas: ['custo'] }, opcoes)[0]).toMatch(/não tem permissão/);
		expect(errosDe({ ...base, totais: [{ campo: 'custo', funcao: 'soma' }] }, opcoes)[0]).toMatch(/não tem permissão/);
		expect(errosDe({ ...base, ordem: [{ campo: 'custo' }] }, opcoes)[0]).toMatch(/não tem permissão/);
		expect(errosDe({ ...base, filtro: { op: 'E', itens: [{ campo: 'custo', operador: 'maior', valor: 1 }] } }, opcoes)).toHaveLength(1);
	});

	test('regras de grupos e totais, com todos os problemas de uma vez', () => {
		expect(errosDe({ ...base, colunas: [], grupos: [{ campo: 'valor' }], totais: [{ campo: 'atraso', funcao: 'soma' }, { campo: 'cliente', funcao: 'media' }] })).toHaveLength(4);
		expect(errosDe({ ...base, grupos: [{ campo: 'cliente' }] })).toEqual(['Escolha ao menos um total para o relatório agrupado.']);
		expect(errosDe({ ...base, grupos: [{ campo: 'cliente', ordem: 'total', total: 3 }], totais: [{ funcao: 'contagem' }] })).toEqual(['Escolha o total que ordena o grupo.']);
	});

	test('período relativo é salvo sem as datas', () => {
		const r = validar(base, fonte, { hoje });
		expect(r.definicao.periodo).toEqual({ data: 'vencimento', tipo: 'mes_atual', perguntar: 'N' });
		expect(r.periodo).toMatchObject({ inicio: '2026-12-01', fim: '2026-12-31' });
		expect(r.definicao.opcoes).toEqual({ incluir_agrupados: 'N' });
	});

	test('perguntas ao abrir: salva sem valor, exige a resposta para gerar', () => {
		const def = { ...base, filtro: { op: 'E', itens: [{ campo: 'cliente', operador: 'contem', perguntar: true }] } };
		expect(errosDe(def, { paraSalvar: true })).toEqual([]);
		expect(errosDe(def)).toHaveLength(1);
		expect(perguntas(def.filtro)).toHaveLength(1);
		const respondida = responder(def, { 0: 'Maria' });
		expect(errosDe(respondida)).toEqual([]);
		expect(def.filtro.itens[0].valor).toBeUndefined();
	});
});
