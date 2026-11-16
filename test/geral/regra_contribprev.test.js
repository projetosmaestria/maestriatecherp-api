/*
 * Testes das regras de contribuição previdenciária (services/geral/regra_contribprev), sem banco: normalização do que a
 * tela manda (alíquota, vigência, condições, produtos, serviços, CNAE), conflito entre regras (com a vigência),
 * prioridades, textos, catálogo da grid/filtro avançado e o log. O fluxo gravado foi testado no banco real com regras TESTE.
 * Rodar: npx jest test/geral/regra_contribprev
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const regras = require('../../services/geral/regra_contribprev/regras');
const catalogo = require('../../services/geral/regra_contribprev/catalogo');
const consulta = require('../../services/geral/regra_contribprev/consulta');
const { paraLog } = require('../../controllers/geral/regra_contribprev');
const { compilar } = require('../../utils/filtro_avancado');

const base = (extra = {}) => ({ descricao: 'CPRB INDÚSTRIA', aliquota: '1,5', vigencia: { inicio: '2026-01-01' }, ...extra });
const normalizar = (d) => regras.normalizar(d);
const regra = (extra) => { const n = normalizar(base(extra)); return { colunas: n.colunas, itens: n.itens }; };

describe('normalizar', () => {
	test('padrões: tudo indiferente, produtos e serviços gerais, CNAE geral, sem término', () => {
		const n = normalizar(base());
		expect(n.colunas).toEqual({
			DESCRICAO: 'CPRB INDÚSTRIA', TIPO_TRANS: '*', ORIGEM: '*', REGIME_EMIT: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*', CONSUM_FINAL: '*', ATIV_DEST: '*',
			APLIC_PROD: 'G', SUBAPLIC_PROD: 'P', GRUPO: 0, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 0, FORNECEDOR: 0, TIPO_PROD: 'NNNNNNNNNN',
			APLIC_SERV: 'G', SUBAPLIC_SERV: 'S', APLIC_CNAE: 'G', ALIQ_CONT: 1.5, DATA_INICIO: '2026-01-01', DATA_TERMINO: '0000-00-00',
		});
	});

	test('alíquota: maior que zero e até 100 (o desktop gravava zero)', () => {
		expect(() => normalizar(base({ aliquota: 0 }))).toThrow('alíquota');
		expect(() => normalizar(base({ aliquota: '100,01' }))).toThrow('alíquota');
		expect(normalizar(base({ aliquota: '2,555' })).colunas.ALIQ_CONT).toBe(2.56);
	});

	test('vigência: início obrigatório, datas válidas, término não antes do início; aceita DD/MM/AAAA', () => {
		expect(() => normalizar(base({ vigencia: {} }))).toThrow('início da vigência');
		expect(() => normalizar(base({ vigencia: { inicio: '2026-02-30' } }))).toThrow('Data de início inválida');
		expect(() => normalizar(base({ vigencia: { inicio: '2026-05-01', termino: '2026-04-30' } }))).toThrow('não pode ser antes');
		expect(normalizar(base({ vigencia: { inicio: '01/03/2026', termino: '31/12/2026' } })).colunas).toMatchObject({ DATA_INICIO: '2026-03-01', DATA_TERMINO: '2026-12-31' });
	});

	test('pessoa física é consumidor final; conhecimento de transporte e regimes pelo valor', () => {
		expect(normalizar(base({ destinatario: { pessoa: 'F', consumidor_final: 'N' } })).colunas).toMatchObject({ PESSOA_DEST: 'F', CONSUM_FINAL: 'S' });
		expect(normalizar(base({ tipo_transacao: 'H', emitente: { origem: 'BR', regime: 'SE', atividade: 'I' } })).colunas).toMatchObject({ TIPO_TRANS: 'H', ORIGEM: 'BR', REGIME_EMIT: 'SE', ATIV_EMIT: 'I' });
		expect(() => normalizar(base({ emitente: { regime: 'X' } }))).toThrow('Regime do emitente');
	});

	test('precisa valer para produtos ou serviços; CNAE só geral ou específico', () => {
		expect(() => normalizar(base({ produtos: { tipo: 'N' }, servicos: { tipo: 'N' } }))).toThrow('produtos, serviços ou ambos');
		expect(() => normalizar(base({ atividades: { tipo: 'N' } }))).toThrow('Aplicação nas atividades');
		expect(() => normalizar(base({ atividades: { tipo: 'E' } }))).toThrow('ao menos um CNAE');
	});

	test('listas: padronizados (Z), grupos de serviços e CNAEs viram itens P, S e C sem repetir', () => {
		const n = normalizar(base({
			produtos: { tipo: 'E', lista: 'Z', itens: [4, 4, { codigo: 7 }] }, servicos: { tipo: 'E', lista: 'G', itens: [2] }, atividades: { tipo: 'E', itens: [{ codigo: 33 }] },
		}));
		expect(n.colunas).toMatchObject({ APLIC_PROD: 'E', SUBAPLIC_PROD: 'Z', APLIC_SERV: 'E', SUBAPLIC_SERV: 'G', APLIC_CNAE: 'E' });
		expect(n.itens).toEqual([{ tipo: 'P', codigo: 4 }, { tipo: 'P', codigo: 7 }, { tipo: 'S', codigo: 2 }, { tipo: 'C', codigo: 33 }]);
	});

	test('condicional: filtros, fornecedor e tipos; zera fora da condicional', () => {
		const tipos = [true, false, false, false, false, false, false, true, false, false];
		expect(normalizar(base({ produtos: { tipo: 'C', condicional: { grupo: 3, fornecedor: 9, tipos } } })).colunas).toMatchObject({ GRUPO: 3, FORNECEDOR: 9, TIPO_PROD: 'SNNNNNNSNN' });
		expect(normalizar(base({ produtos: { tipo: 'G', condicional: { grupo: 3, tipos } } })).colunas).toMatchObject({ GRUPO: 0, TIPO_PROD: 'NNNNNNNNNN' });
		expect(() => normalizar(base({ produtos: { tipo: 'C', condicional: {} } }))).toThrow('tipo de produto');
	});
});

describe('conflito e vigência', () => {
	test('mesmas condições e períodos que se cruzam: conflito; períodos separados: não (o desktop recusava)', () => {
		expect(regras.conflito(regra(), regra())).toEqual(['todos os produtos', 'todos os serviços']);
		const ate2025 = regra({ vigencia: { inicio: '2025-01-01', termino: '2025-12-31' } });
		expect(regras.conflito(regra(), ate2025)).toEqual([]);
		expect(regras.vigenciasCruzam({ DATA_INICIO: '2025-06-01', DATA_TERMINO: '0000-00-00' }, { DATA_INICIO: '2025-01-01', DATA_TERMINO: '2025-06-01' })).toBe(true);
	});

	test('só produtos contra só serviços não conflitam; condição diferente não conflita', () => {
		expect(regras.conflito(regra({ servicos: { tipo: 'N' } }), regra({ produtos: { tipo: 'N' } }))).toEqual([]);
		expect(regras.conflito(regra({ tipo_transacao: 'V' }), regra())).toEqual([]);
	});

	test('listas específicas só conflitam com item em comum; CNAE específico também', () => {
		const a = regra({ produtos: { tipo: 'E', lista: 'G', itens: [1, 2] }, servicos: { tipo: 'N' } });
		expect(regras.conflito(a, regra({ produtos: { tipo: 'E', lista: 'G', itens: [3] }, servicos: { tipo: 'N' } }))).toEqual([]);
		expect(regras.conflito(a, regra({ produtos: { tipo: 'E', lista: 'G', itens: [2] }, servicos: { tipo: 'N' } }))).toEqual(['grupos de produtos']);
		expect(regras.conflito(a, regra({ produtos: { tipo: 'E', lista: 'C', itens: [2] }, servicos: { tipo: 'N' } }))).toEqual([]);
		const c1 = regra({ atividades: { tipo: 'E', itens: [5] } });
		expect(regras.conflito(c1, regra({ atividades: { tipo: 'E', itens: [6] } }))).toEqual([]);
		expect(regras.conflito(c1, regra({ atividades: { tipo: 'E', itens: [5, 6] } }))).toContain('atividades (CNAE)');
	});

	test('prioridades da grid do desktop', () => {
		expect(['E', 'C', 'G', 'N'].map((a) => regras.prioridadeProduto({ APLIC_PROD: a }))).toEqual([1, 2, 3, 4]);
		expect(['E', 'G', 'N'].map((a) => regras.prioridadeServico({ APLIC_SERV: a }))).toEqual([1, 2, 3]);
	});
});

describe('textos, busca, catálogo e log', () => {
	test('textos da grid: vigência, condições e aplicações', () => {
		const c = normalizar(base({ tipo_transacao: 'V', emitente: { regime: 'N' }, vigencia: { inicio: '2026-01-01', termino: '2026-12-31' }, produtos: { tipo: 'E', lista: 'Z', itens: [1] } })).colunas;
		const tx = consulta.textos(c, { prod: 1 }, '2026-06-15');
		expect(tx.aliquota).toEqual({ valor: 1.5, texto: '1,50%' });
		expect(tx.vigencia).toMatchObject({ situacao: 'vigente', texto: '01/01/2026 a 31/12/2026' });
		expect(tx.condicoes).toBe('Venda · emitente: normal');
		expect(tx.produtos).toEqual({ tipo: 'E', texto: '1 item em padronizados' });
		expect(consulta.textos(c, {}, '2027-01-01').vigencia.situacao).toBe('encerrada');
		expect(consulta.textos({ ...c, DATA_TERMINO: '0000-00-00' }, {}, '2030-01-01').vigencia.texto).toBe('01/01/2026 em diante');
		expect(consulta.textos({ ...c, APLIC_CNAE: 'N' }).atividades.texto).toMatch('não entra no cálculo');
	});

	test('busca: número também no código e na alíquota; vigente', () => {
		const q = consulta.condicoes({ texto: '1,5', vigente: 'S' });
		expect(q.repl).toMatchObject({ a0: 1.5 });
		expect(q.where).toContain('CURDATE()');
		expect(consulta.condicoes({ texto: '12' }).repl).toMatchObject({ n0: 12, a0: 12 });
	});

	test('colunas padrão e filtros prontos compilam', () => {
		const padrao = Object.entries(catalogo.colunas()).filter(([, c]) => c.padrao).map(([k]) => k);
		expect(padrao).toEqual(['prioridade', 'codigo', 'descricao', 'aliquota', 'vigencia', 'condicoes', 'produtos', 'servicos']);
		for (const atalho of catalogo.ATALHOS) expect(compilar(JSON.stringify(atalho.definicao), catalogo.campos(), { permitido: () => true }).sql).toBeTruthy();
		expect(compilar(JSON.stringify({ op: 'E', itens: [{ campo: 'cnae', operador: 'em', valor: ['4'] }] }), catalogo.campos(), { permitido: () => true }).sql).toContain("i.TIPO = 'C'");
	});

	test('log: uma linha por parte', () => {
		const c = normalizar(base({ servicos: { tipo: 'N' } })).colunas;
		const r = {
			codigo: 3, descricao: 'CPRB', produtos: { tipo: 'G', lista: 'P', itens: [], condicional: {} }, servicos: { tipo: 'N', lista: 'S', itens: [] },
			atividades: { tipo: 'E', itens: [{ codigo: 33, nome: '2512-8/00 - FABRICAÇÃO' }] }, textos: consulta.textos(c, {}, '2026-06-01'),
		};
		const l = paraLog(r);
		expect(l).toMatchObject({ aliquota: '1,50%', vigencia: '01/01/2026 em diante', produtos: 'Todos', servicos: 'Não se aplica', atividades: 'Específicas: 33 - 2512-8/00 - FABRICAÇÃO' });
	});
});
