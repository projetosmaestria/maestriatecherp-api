/*
 * Testes das Informações p/Guia Recolhimento ICMS-ST (services/vendas/guia_icms_st), sem banco: filtros, itens
 * editáveis (origem e título), totais, validação da gravação (só itens livres; itens não enviados mantêm o valor),
 * dados do pagamento e os textos do título (documento e histórico do desktop).
 * Gravação e exclusão foram testadas no banco real (aguia) com nota e registros TESTE.
 * Rodar: npx jest test/vendas/guia_icms_st
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/guia_icms_st/regras');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

const linha = (extra = {}) => ({
	item: 1, produto: 10, descricao: 'PARAFUSO', unidade: 'UN', quantidade: 5, valor_unitario: 10, total: 50, fator_qtde: 1, fator_val: 1,
	aliq_icms: 12, valor_icms: 6, aliq_subst: 17, valor_subst: 0, st_id: null, qtde_utilizada: null, valor_icms_st: null, gerado_por: null,
	lig_id_pagar: null, aliq_st_ult_e: null, titulo_codigo: null, titulo_documento: null, ...extra,
});

describe('normalizarFiltros', () => {
	test('padrão: emissão mais nova primeiro, todas as situações, 50 por página', () => {
		expect(regras.normalizarFiltros({}, new Date(2026, 10, 25))).toMatchObject({ empresa: 0, de: '2026-08-27', ate: '', situacao: 'todas', ordem: { campo: 'emissao', direcao: 'desc' }, limit: 50 });
		expect(regras.normalizarFiltros({ texto: '123' }).de).toBe('');
	});
	test('situação, ordem e datas; ordem desconhecida volta à padrão; datas invertidas recusadas', () => {
		const f = regras.normalizarFiltros({ situacao: 'com_pagamento', ordem: '[{"campo":"guia","ordem":"asc"}]', de: '2026-01-01', ate: '2026-01-31', limit: -1 });
		expect(f).toMatchObject({ situacao: 'com_pagamento', ordem: { campo: 'guia', direcao: 'asc' }, de: '2026-01-01', limit: -1 });
		expect(regras.normalizarFiltros({ ordem: '[{"campo":"x; drop","ordem":"asc"}]', situacao: 'x' })).toMatchObject({ ordem: { campo: 'emissao' }, situacao: 'todas' });
		expect(falha(() => regras.normalizarFiltros({ de: '2026-02-01', ate: '2026-01-01' })).status).toBe(422);
	});
});

describe('montarItens', () => {
	test('sem linha na recuperação: livre, com o ICMS-ST e a alíquota da nota', () => {
		const [i] = regras.montarItens([linha({ valor_subst: 4.5 })]);
		expect(i).toMatchObject({ editavel: true, tem_linha: false, valor_guia: 4.5, aliquota_guia: 17, origem: '' });
	});
	test('linha da guia sem título: livre, com o valor gravado (não o da nota)', () => {
		const [i] = regras.montarItens([linha({ st_id: 7, gerado_por: 'GUIA', valor_icms_st: 12.34, aliq_st_ult_e: 18, lig_id_pagar: 0, valor_subst: 0 })]);
		expect(i).toMatchObject({ editavel: true, tem_linha: true, valor_guia: 12.34, aliquota_guia: 18 });
	});
	test('linha ligada a título existente: travada; vínculo com título apagado: livre e marcado como órfão', () => {
		const [pago, orfao] = regras.montarItens([
			linha({ st_id: 7, gerado_por: 'GUIA', valor_icms_st: 10, lig_id_pagar: 55, titulo_codigo: 55, titulo_documento: 'GENRE01/2026' }),
			linha({ item: 2, st_id: 8, gerado_por: 'GUIA', valor_icms_st: 3, lig_id_pagar: 99, titulo_codigo: null }),
		]);
		expect(pago).toMatchObject({ editavel: false, titulo: 55, documento: 'GENRE01/2026' });
		expect(orfao).toMatchObject({ editavel: true, titulo: 0, vinculo_orfao: true });
	});
	test('linha da nota ou do SPED: só consulta', () => {
		const itens = regras.montarItens([linha({ st_id: 1, gerado_por: 'NOTA' }), linha({ item: 2, st_id: 2, gerado_por: 'SPED' })]);
		expect(itens.map((i) => [i.editavel, i.origem_nome])).toEqual([[false, 'Nota fiscal'], [false, 'SPED']]);
	});
	test('totais: guia nova só com os itens livres; o resto em títulos', () => {
		const itens = regras.montarItens([
			linha({ st_id: 1, gerado_por: 'GUIA', valor_icms_st: 10, lig_id_pagar: 5, titulo_codigo: 5 }),
			linha({ item: 2, st_id: 2, gerado_por: 'GUIA', valor_icms_st: 2.5, lig_id_pagar: 0 }),
			linha({ item: 3, valor_subst: 1.25 }),
		]);
		expect(regras.totais(itens)).toEqual({ guia_nova: 3.75, em_titulos: 10 });
	});
});

describe('prepararGravacao', () => {
	const itens = regras.montarItens([
		linha({ item: 1, produto: 10 }),
		linha({ item: 2, produto: 20, st_id: 2, gerado_por: 'GUIA', valor_icms_st: 5, aliq_st_ult_e: 17 }),
		linha({ item: 3, produto: 30, st_id: 3, gerado_por: 'GUIA', valor_icms_st: 9, lig_id_pagar: 70, titulo_codigo: 70 }),
		linha({ item: 4, produto: 40, st_id: 4, gerado_por: 'NOTA' }),
	]);
	test('itens enviados + livres não enviados com o valor atual; total sem os travados', () => {
		const r = regras.prepararGravacao(itens, [{ item: 1, produto: 10, valor: '7,50', aliquota: 17 }]);
		expect(r.total).toBe(12.5);
		expect(r.linhas.map((l) => [l.item, l.valor, l.existe, l.mudou])).toEqual([[1, 7.5, false, true], [2, 5, true, false]]);
	});
	test('item travado (título ou nota), de outra nota ou valores inválidos: recusa', () => {
		expect(falha(() => regras.prepararGravacao(itens, [{ item: 3, produto: 30, valor: 1, aliquota: 1 }])).status).toBe(409);
		expect(falha(() => regras.prepararGravacao(itens, [{ item: 4, produto: 40, valor: 1, aliquota: 1 }])).status).toBe(409);
		expect(falha(() => regras.prepararGravacao(itens, [{ item: 9, produto: 1, valor: 1, aliquota: 1 }])).message).toMatch(/não é desta nota/);
		expect(falha(() => regras.prepararGravacao(itens, [{ item: 1, produto: 10, valor: -1, aliquota: 1 }])).message).toMatch(/Valor/);
		expect(falha(() => regras.prepararGravacao(itens, [{ item: 1, produto: 10, valor: 1, aliquota: 120 }])).message).toMatch(/Alíquota/);
	});
	test('total zero: recusa como o desktop', () => {
		expect(falha(() => regras.prepararGravacao(itens, [{ item: 1, produto: 10, valor: 0, aliquota: 17 }, { item: 2, produto: 20, valor: 0, aliquota: 17 }])).message).toMatch(/Informe o valor/);
	});
	test('linha nova só com valor ou alíquota diferente da nota; a existente sempre', () => {
		const r = regras.prepararGravacao(itens, [{ item: 1, produto: 10, valor: 0, aliquota: 17 }]);
		const [nova, existente] = r.linhas;
		expect(regras.precisaGravar(nova)).toBe(false);
		expect(regras.precisaGravar({ ...nova, aliquota: 18 })).toBe(true);
		expect(regras.precisaGravar(existente)).toBe(true);
	});
});

describe('pagamento e textos do título', () => {
	const ok = { empresa: 1, fornecedor: 5, tipo_pagamento: 2, plano: 3, centro: 0, lancamento: '2026-11-25', vencimento: '2026-12-10', competencia: '12/2026' };
	test('exigências do desktop: empresa, datas, competência, fornecedor, tipo e plano', () => {
		expect(regras.normalizarPagamento(ok)).toMatchObject(ok);
		for (const [campo, msg] of [['empresa', /empresa/], ['lancamento', /lançamento/], ['vencimento', /vencimento/], ['competencia', /competência/], ['fornecedor', /fornecedor/], ['tipo_pagamento', /tipo de pagamento/], ['plano', /plano/]]) {
			expect(falha(() => regras.normalizarPagamento({ ...ok, [campo]: '' })).message).toMatch(msg);
		}
		expect(regras.competencia('13/2026')).toBe('');
	});
	test('documento GENRE + competência e histórico com a nota e os produtos', () => {
		expect(regras.documento('12/2026')).toBe('GENRE12/2026');
		const h = regras.historico({ competencia: '12/2026', total: 1234.5, nota: '1-000000123 / FORNECEDOR UF: SC', linhas: [{ produto: 10, valor: 1234.5, atual: { descricao: 'PARAFUSO' } }, { produto: 20, valor: 0, atual: { descricao: 'X' } }] });
		expect(h).toBe('Guia Nacional de Recolhimento de Tributos Estaduais. Ref.ICMS_ST. 12/2026 Valor 1.234,50 Nota Fiscal: 1-000000123 / FORNECEDOR UF: SC Produtos: 10/PARAFUSO IcmsSt: 1.234,50');
		expect(regras.rotuloNota({ serie: '1', numero_nf: 123, nome: 'FORNECEDOR', uf: 'SC' })).toBe('1-000000123 / FORNECEDOR UF: SC');
	});
});
