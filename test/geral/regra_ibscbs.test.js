/*
 * Testes das regras de IBS e CBS (services/geral/regra_ibscbs), sem banco: normalização do que a tela manda (NF-e e
 * CT-e, condições, listas, tributação e tributação regular), o que o banco aceita (CSTs e tipos de item), alíquota
 * efetiva, conflito entre regras, prioridade, textos e o catálogo da grid/filtro avançado. O fluxo gravado (nova,
 * conflito, alteração, conferência das listas, exclusão, regra em uso) foi testado no banco real com regras TESTE.
 * Rodar: npx jest test/geral/regra_ibscbs
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => {
	const cache = {};
	return { banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => () => cache.x || (cache.x = criar()) };
});

const regras = require('../../services/geral/regra_ibscbs/regras');
const catalogo = require('../../services/geral/regra_ibscbs/catalogo');
const consulta = require('../../services/geral/regra_ibscbs/consulta');
const { compilar } = require('../../utils/filtro_avancado');

// Banco como os reais: a coluna da regra sem 221/222/400/820 e os itens sem G/N (77 bancos)
const contexto = (extra = {}) => ({
	csts: ['000', '200', '410', '550'],
	situacoes: { '000': {}, 200: {}, 410: {}, 550: {} },
	classificacoes: new Map([
		[1, { cst: '000', codigo: '000001', regular: 'OPCIONAL' }],
		[4, { cst: '200', codigo: '200001', regular: 'OPCIONAL' }],
		[9, { cst: '200', codigo: '200009', regular: 'OBRIGATORIO' }],
		[30, { cst: '410', codigo: '410001', regular: 'OPCIONAL' }],
	]),
	tiposItem: ['C', 'L', 'P', 'T', 'U', 'F', 'S', 'I', 'B'],
	...extra,
});
const trib = (extra = {}) => ({ cst: '000', classificacao: 1, ibs_estadual: { aliquota: '0,1' }, ibs_municipal: { aliquota: 0 }, cbs: { aliquota: '0.9' }, ...extra });
const base = (extra = {}) => ({ descricao: 'VENDA PRODUTOS', tributacao: trib(), ...extra });
const normalizar = (d, ctx = contexto(), anterior = null) => regras.normalizar(d, ctx, anterior);

describe('normalizar: NF-e', () => {
	test('padrões do desktop: tudo indiferente, aplicações gerais, todas as UFs e origens', () => {
		const n = normalizar(base());
		expect(n.colunas).toMatchObject({
			DESCRICAO: 'VENDA PRODUTOS', EMPRESA_ID: 0, DOCUMENTO_FISCAL: 'NFE', TIPO_TRANSACAO: '*', UF_EMITENTE: '*', REGIME_EMITENTE: 'S',
			INVERTER_DESTINATARIO_EMITENTE: 'N', CONSUMIDOR_FINAL: '*', CONTRIBUINTE: '*', REGIME_DESTINATARIO: '*', ORIGEM_CST: '*', UF_DESTINATARIO: '*',
			APLICACAO_LOCAL: 'G', APLICACAO_TRANSACAO: 'G', APLICACAO_PRODUTO: 'G', SUBAPLICACAO_PRODUTO: 'C', APLICACAO_SERVICO: 'G', APLICACAO_ATIVIDADE: 'G',
			TIPO_PRODUTO: 'NNNNNNNNNN', SITUACAO_TRIBUTARIA_ID: '000', CLASSIFICACAO_TRIBUTARIA_ID: 1,
			ALIQUOTA_IBS_ESTADUAL: 0.1, ALIQUOTA_EFETIVA_IBS_ESTADUAL: 0.1, ALIQUOTA_CBS: 0.9, ALIQUOTA_EFETIVA_CBS: 0.9, DEVOLUCAO_CBS: 'N',
			SITUACAO_TRIBUTARIA_REGULAR_ID: '000', CLASSIFICACAO_TRIBUT_REGULAR_ID: 0,
		});
		expect(n.ufs).toEqual(['*']);
		expect(n.itens).toEqual([]);
		expect(n.atividades).toEqual([]);
	});

	test('descrição obrigatória e até 100 caracteres; todos os problemas de uma vez', () => {
		try {
			normalizar({ descricao: '', tributacao: trib({ cst: '999' }) });
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes).toEqual(expect.arrayContaining(['Informe a descrição.', 'O CST 999 não pode ser gravado neste banco.']));
		}
		expect(() => normalizar(base({ descricao: 'X'.repeat(101) }))).toThrow('até 100');
	});

	test('origens viram "0;1;" e as UFs saem na ordem da tabela, sem repetir', () => {
		const n = normalizar(base({ origens: ['1', 0, '1'], destinatario: { ufs: ['sp', 'PR', 'SP'] } }));
		expect(n.colunas.ORIGEM_CST).toBe('0;1;');
		expect(n.ufs).toEqual(['PR', 'SP']);
		expect(() => normalizar(base({ destinatario: { ufs: ['XX'] } }))).toThrow('UF inválida (XX)');
		expect(regras.origensDe('0;1;')).toEqual([0, 1]);
		expect(regras.origensDe('*')).toEqual([]);
	});

	test('operação invertida deixa o consumidor final indiferente', () => {
		const n = normalizar(base({ inverter: 'S', destinatario: { consumidor_final: 'S' } }));
		expect(n.colunas).toMatchObject({ INVERTER_DESTINATARIO_EMITENTE: 'S', CONSUMIDOR_FINAL: '*' });
	});

	test('listas específicas: itens sem repetir, com o tipo do cálculo; vazias são recusadas', () => {
		const n = normalizar(base({
			localidades: { tipo: 'E', itens: [{ codigo: 4204202 }, { codigo: '4204202' }] },
			transacoes: { tipo: 'E', itens: [{ codigo: 15, filial: 1 }] },
			produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 10, pauta: '1,5' }] },
			servicos: { tipo: 'C', itens: [{ tipo: 'I', codigo: 7 }, { tipo: 'B', codigo: 7 }] },
			atividades: { tipo: 'E', itens: [{ codigo: 33, ctm: '12,5' }] },
		}));
		expect(n.itens).toEqual([
			{ tipo: 'L', codigo: 4204202, filial: 0, pauta: 0 }, { tipo: 'T', codigo: 15, filial: 1, pauta: 0 }, { tipo: 'P', codigo: 10, filial: 0, pauta: 1.5 },
			{ tipo: 'I', codigo: 7, filial: 0, pauta: 0 }, { tipo: 'B', codigo: 7, filial: 0, pauta: 0 },
		]);
		expect(n.colunas.SUBAPLICACAO_SERVICO).toBe('I');
		expect(n.atividades).toEqual([{ codigo: 33, ctm: 12.5 }]);
		expect(() => normalizar(base({ localidades: { tipo: 'E', itens: [] } }))).toThrow('ao menos uma cidade');
		expect(() => normalizar(base({ servicos: { tipo: 'C', itens: [] } }))).toThrow('Serviços: inclua');
		expect(() => normalizar(base({ atividades: { tipo: 'E' } }))).toThrow('ao menos um CNAE');
	});

	test('lista geral não grava itens (o desktop gravava serviços e CNAEs mesmo assim)', () => {
		const n = normalizar(base({ servicos: { tipo: 'G', itens: [{ tipo: 'S', codigo: 1 }] }, atividades: { tipo: 'G', itens: [{ codigo: 2 }] } }));
		expect(n.itens).toEqual([]);
		expect(n.atividades).toEqual([]);
	});

	test('transações precisam ser da empresa da regra', () => {
		expect(() => normalizar(base({ empresa: 2, transacoes: { tipo: 'E', itens: [{ codigo: 15, filial: 1 }] } }))).toThrow('empresa 2');
	});

	test('grupo e CEST só onde o ENUM dos itens aceita G/N', () => {
		const d = base({ produtos: { tipo: 'E', lista: 'G', itens: [{ codigo: 3 }] } });
		expect(() => normalizar(d)).toThrow('script_itens_regra_ibscbs_tipo.sql');
		const n = normalizar(d, contexto({ tiposItem: ['C', 'L', 'P', 'T', 'S', 'I', 'B', 'G', 'N'] }));
		expect(n.itens).toEqual([{ tipo: 'G', codigo: 3, filial: 0, pauta: 0 }]);
	});

	test('condicional exige um tipo de produto e o grupo do subgrupo', () => {
		expect(() => normalizar(base({ produtos: { tipo: 'C', condicional: { tipos: [] } } }))).toThrow('ao menos um tipo de produto');
		expect(() => normalizar(base({ produtos: { tipo: 'C', condicional: { subgrupo: 2, tipos: [true] } } }))).toThrow('grupo do subgrupo');
		const n = normalizar(base({ produtos: { tipo: 'C', condicional: { grupo: 1, marca: 4, tipos: [false, true] } } }));
		expect(n.colunas).toMatchObject({ GRUPO_ID: 1, MARCA_ID: 4, TIPO_PRODUTO: 'NSNNNNNNNN' });
	});

	test('a regra precisa valer para produtos ou serviços', () => {
		expect(() => normalizar(base({ produtos: { tipo: 'N' }, servicos: { tipo: 'N' } }))).toThrow('produtos e/ou serviços');
	});

	test('mantém o UF_DESTINATARIO do cabeçalho (escondido na tela) e não troca o documento', () => {
		expect(normalizar(base(), contexto(), { DOCUMENTO_FISCAL: 'NFE', UF_DESTINATARIO: 'PR' }).colunas.UF_DESTINATARIO).toBe('PR');
		expect(() => normalizar(base({ documento: 'CTE' }), contexto(), { DOCUMENTO_FISCAL: 'NFE' })).toThrow('não muda');
	});
});

describe('normalizar: tributação', () => {
	test('alíquota efetiva recalculada com a redução (o desktop só calculava ao mexer no campo)', () => {
		expect(regras.aliquotaEfetiva(0.9, 0)).toBe(0.9);
		expect(regras.aliquotaEfetiva(0.9, 60)).toBe(0.36);
		const n = normalizar(base({ tributacao: trib({ cst: '200', classificacao: 4, cbs: { aliquota: 0.9, reducao: '60', devolucao: true } }) }));
		expect(n.colunas).toMatchObject({ REDUCAO_ALIQUOTA_CBS: 60, ALIQUOTA_EFETIVA_CBS: 0.36, DEVOLUCAO_CBS: 'S' });
	});

	test('a classificação tem de ser do CST; CST fora do ENUM da coluna é recusado', () => {
		expect(() => normalizar(base({ tributacao: trib({ cst: '200', classificacao: 1 }) }))).toThrow('não é do CST 200');
		expect(() => normalizar(base({ tributacao: trib({ cst: '221' }) }))).toThrow('CST 221 não pode ser gravado');
		expect(() => normalizar(base({ tributacao: trib({ classificacao: 0 }) }))).toThrow('classificação tributária');
	});

	test('redução e diferimento de 0 a 100%; alíquota até 999,99%', () => {
		expect(() => normalizar(base({ tributacao: trib({ cbs: { aliquota: 1, reducao: 101 } }) }))).toThrow('Redução da CBS');
		expect(() => normalizar(base({ tributacao: trib({ cbs: { aliquota: -1 } }) }))).toThrow('Alíquota da CBS');
	});

	test('exigências do CST: não permitido zera, obrigatório exige', () => {
		const ctx = contexto({ situacoes: { '000': { reducao: 'NAO_PERMITIDO', diferimento: 'OBRIGATORIO' } } });
		expect(() => normalizar(base(), ctx)).toThrow('exige o diferimento');
		const n = normalizar(base({ tributacao: trib({ cbs: { aliquota: 0.9, reducao: 50, diferimento: 10 } }) }), ctx);
		expect(n.colunas).toMatchObject({ REDUCAO_ALIQUOTA_CBS: 0, ALIQUOTA_EFETIVA_CBS: 0.9, DIFERIMENTO_CBS: 10 });
	});

	test('tributação regular: exigida pela classificação (a conferência do desktop estava vazia), zerada fora dela', () => {
		const exige = (regular) => base({ tributacao: trib({ cst: '200', classificacao: 9 }), regular });
		expect(() => normalizar(exige({}))).toThrow('exige a tributação regular');
		expect(() => normalizar(exige({ cst: '000', classificacao: 4 }))).toThrow('não é do CST 000');
		const n = normalizar(exige({ cst: '000', classificacao: 1, ibs_estadual: '0,1', cbs: '0,9' }));
		expect(n.colunas).toMatchObject({ SITUACAO_TRIBUTARIA_REGULAR_ID: '000', CLASSIFICACAO_TRIBUT_REGULAR_ID: 1, ALIQUOTA_IBS_ESTADUAL_REGULAR: 0.1, ALIQUOTA_CBS_REGULAR: 0.9 });
		const sem = normalizar(base({ regular: { cst: '000', classificacao: 1, cbs: 5 } }));
		expect(sem.colunas).toMatchObject({ CLASSIFICACAO_TRIBUT_REGULAR_ID: 0, ALIQUOTA_CBS_REGULAR: 0 });
	});
});

describe('normalizar: banco antigo', () => {
	test('sem DOCUMENTO_FISCAL não há CT-e; sem a aplicação por serviços só a geral; tipo fora do ENUM recusado', () => {
		const antigo = contexto({ documentos: ['NFE'], servico: false, tiposItem: ['C', 'L', 'P', 'T', 'U', 'F'] });
		expect(() => normalizar({ descricao: 'F', documento: 'CTE', cte: { ufs_origem: ['SC'], ufs_destino: ['PR'] }, tributacao: trib() }, antigo)).toThrow('regras de CT-e');
		expect(() => normalizar(base({ servicos: { tipo: 'N' } }), antigo)).toThrow('aplicação por serviços');
		const comServico = contexto({ tiposItem: ['C', 'L', 'P', 'T'] });
		expect(() => normalizar(base({ servicos: { tipo: 'C', itens: [{ tipo: 'S', codigo: 1 }] } }), comServico)).toThrow('itens do tipo S');
		expect(normalizar(base(), antigo).colunas.APLICACAO_SERVICO).toBe('G');
	});
});

describe('normalizar: CT-e', () => {
	test('empresa, contribuinte e UFs de origem e destino; condições da NF-e nos padrões', () => {
		const n = normalizar({ descricao: 'FRETE', documento: 'CTE', empresa: 1, cte: { contribuinte: 'S', ufs_origem: ['SC'], ufs_destino: ['PR', 'SC'] }, tributacao: trib() });
		expect(n.colunas).toMatchObject({ DOCUMENTO_FISCAL: 'CTE', EMPRESA_ID: 1, CONTRIBUINTE: 'S', APLICACAO_PRODUTO: 'G', TIPO_PRODUTO: 'SSSSSSSSSS' });
		expect(n.cte).toEqual({ origem: ['SC'], destino: ['PR', 'SC'] });
		expect(n.itens).toEqual([]);
		expect(n.ufs).toEqual([]);
	});

	test('sem UF de origem ou de destino a regra nunca valeria', () => {
		expect(() => normalizar({ descricao: 'FRETE', documento: 'CTE', cte: { ufs_origem: ['*'] }, tributacao: trib() })).toThrow('UF de origem');
	});
});

describe('conflito', () => {
	const regra = (extra = {}) => normalizar(base(extra));
	const outra = (n) => ({ ...n, colunas: { ...n.colunas } });

	test('mesmas condições e todas as UFs: conflita', () => {
		expect(regras.conflito(regra(), outra(regra()))).toEqual(['todas as UFs']);
	});

	test('UF da lista e "todas" não conflitam (a da lista vem antes no cálculo); UFs em comum conflitam', () => {
		expect(regras.conflito(regra({ destinatario: { ufs: ['PR'] } }), outra(regra()))).toEqual([]);
		expect(regras.conflito(regra({ destinatario: { ufs: ['PR', 'SC'] } }), outra(regra({ destinatario: { ufs: ['SC'] } })))).toEqual(['UF SC']);
	});

	test('condição diferente não conflita', () => {
		expect(regras.conflito(regra({ tipo_transacao: 'V' }), outra(regra()))).toEqual([]);
		expect(regras.conflito(regra({ origens: [1] }), outra(regra()))).toEqual([]);
	});

	test('listas específicas só conflitam com item em comum', () => {
		const a = regra({ produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 1 }, { codigo: 2 }] } });
		expect(regras.conflito(a, outra(regra({ produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 3 }] } })))).toEqual([]);
		expect(regras.conflito(a, outra(regra({ produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 2 }] } })))).toEqual(['todas as UFs', 'produtos']);
		const s = regra({ servicos: { tipo: 'C', itens: [{ tipo: 'S', codigo: 5 }] } });
		expect(regras.conflito(s, outra(regra({ servicos: { tipo: 'C', itens: [{ tipo: 'I', codigo: 5 }] } })))).toEqual([]);
	});

	test('CT-e: mesma empresa e contribuinte com origem e destino em comum', () => {
		const cte = (o, d) => normalizar({ descricao: 'F', documento: 'CTE', cte: { ufs_origem: o, ufs_destino: d }, tributacao: trib() });
		expect(regras.conflito(cte(['SC'], ['PR']), outra(cte(['SC', 'SP'], ['PR'])))).toEqual(['origem SC', 'destino PR']);
		expect(regras.conflito(cte(['SC'], ['PR']), outra(cte(['SC'], ['SP'])))).toEqual([]);
	});
});

describe('prioridade e textos', () => {
	test('prioridade pelos produtos; CT-e sem prioridade', () => {
		expect(regras.prioridade({ APLICACAO_PRODUTO: 'E' })).toBe(1);
		expect(regras.prioridade({ APLICACAO_PRODUTO: 'C' })).toBe(2);
		expect(regras.prioridade({ APLICACAO_PRODUTO: 'G' })).toBe(3);
		expect(regras.prioridade({ APLICACAO_PRODUTO: 'N' })).toBe(4);
		expect(regras.prioridade({ DOCUMENTO_FISCAL: 'CTE', APLICACAO_PRODUTO: 'G' })).toBe(0);
	});

	test('textos da grid', () => {
		// A efetiva gravada é ignorada (o desktop a deixava zerada): conta alíquota menos redução
		const c = { ...normalizar(base({ tipo_transacao: 'V' })).colunas, ALIQUOTA_IBS_MUNICIPAL: 0.05, ALIQUOTA_EFETIVA_CBS: 0 };
		const tx = consulta.textos(c, { ufs: ['PR'], classificacao: '000001' });
		expect(tx.operacao).toBe('NF-e · venda');
		expect(tx.tributacao).toMatchObject({ cst: '000', classificacao: '000001', texto: 'CBS 0,90% · IBS 0,10% UF + 0,05% mun.' });
		expect(tx.destino).toEqual({ tipo: 'E', texto: 'PR' });
		expect(tx.empresa).toBe('Todas');
		const cte = consulta.textos({ DOCUMENTO_FISCAL: 'CTE', CONTRIBUINTE: 'S', EMPRESA_ID: 0 }, { cte: { origem: ['SC'], destino: ['PR'] } });
		expect(cte.destino.texto).toBe('SC → PR');
		expect(cte.produtos.texto).toBe('—');
	});
});

describe('catálogo', () => {
	test('colunas padrão e campos do filtro avançado compilam', () => {
		const padrao = Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
		expect(padrao).toEqual(['prioridade', 'codigo', 'descricao', 'operacao', 'tributacao', 'produtos', 'servicos', 'destino']);
		for (const atalho of catalogo.ATALHOS) expect(compilar(JSON.stringify(atalho.definicao), catalogo.campos(), { permitido: () => true }).sql).toBeTruthy();
		const uf = compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'uf', operador: 'em', valor: ['PR'] }] }), catalogo.campos(), { permitido: () => true });
		expect(uf.sql).toContain('UF_DEST');
	});
});
