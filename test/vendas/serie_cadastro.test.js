/*
 * Testes do cadastro de séries (services/vendas/serie_cadastro.js), sem banco: regras do desktop por modelo,
 * nome e ECF repetidos, modelo não aceito pelo banco, proteção da numeração (último número só gravado quando
 * muda e sem faturamento no meio), tipo de impressão preservado, troca de série já faturada e exclusão.
 * Rodar: npx jest test/vendas/serie_cadastro
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => () => criar() }));

const principal = require('../../databases/sq_principal');
const series = require('../../services/vendas/serie_cadastro');
const tabelas = require('../../services/vendas/serie_tabelas');

/** Respostas do banco: a primeira regra cujo padrão casa com o SQL. Guarda os comandos executados. */
let regras = [];
let comandos = [];
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const EXIGIDAS = ['DADOS_ADICIONAIS_SERVICO', 'IMPRIMIR_NOTA_MANUAL', 'IMPRIMIR_CONVENIO_93_2015', 'COD_IMPRESSORA_ECF'].map((Field) => ({ Field, Type: 'x' }));
const MOD_ENUM = "enum('01','02','04','06','07','08','09','10','11','13','14','15','16','17','18','20','21','22','24','25','33','55','57','58','59','65','99')";

beforeEach(() => {
	regras = [];
	comandos = [];
	jest.clearAllMocks();
	principal.transaction.mockImplementation(async (rotina) => rotina('t'));
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		comandos.push({ sql, repl: opcoes.replacements || {} });
		const regra = regras.find(([padrao]) => padrao.test(sql));
		let resposta = regra ? regra[1] : (opcoes.type ? [] : [undefined, { affectedRows: 1 }]);
		if (typeof resposta === 'function') resposta = resposta(opcoes.replacements || {}, sql);
		if (resposta instanceof Error) throw resposta;
		return resposta;
	});
	quando(/SHOW COLUMNS FROM series/, [...EXIGIDAS, { Field: 'MOD_SINTEGRA', Type: MOD_ENUM }, { Field: 'ITEM_LISTA_TRIBUTACAO_OBRIGATOR', Type: "enum('S','N')" }]);
	quando(/SHOW TABLES LIKE 'series_cfops_convenio_93'/, [{ t: 'series_cfops_convenio_93' }]);
	quando(/FROM empresas WHERE FILIAL = :filial/, (r) => (r.filial === 1 ? [{ filial: 1 }] : []));
});

const liberada = { filialLiberada: async (f) => Number(f) === 1 };
const NFE = { filial: 1, nome: 'ne', serie: '1', mod_sintegra: '55', modelo: '55', emissao_nfe: 1, prim_nf: 0, ult_nf: 0 };
const GRAVADA = (extra = {}) => ({
	codigo: 7, filial: 1, empresa: '001 - LOJA', nome: 'NE', serie: '1', mod_sintegra: '55', modelo: '55', emissao_nfe: 1, gerar: 'S',
	prim_nf: 0, ult_nf: 100, repetir: 'NAO', num_auto: '0', origem: 'P', num_ecf: 1, max_vend: 999, max_prod: 999, max_serv: 999, max_parc: 999,
	serie_impr: '', modelo_impr: '', dados_adicionais1: '', dados_adicionais2: '', dados_adicionais3: '', dados_adicionais4: '', dados_adicionais5: '',
	dados_adicionais_servico: 'N', imprimir_nota_manual: 'N', imprimir_convenio: 'N', item_lista_obrigatorio: 'N',
	tipo_impr: 'PE', form_danfe: 1, impressora: 'Laser', usada_em_faturamento: 0, ...extra,
});
const prepararGravada = (registro) => quando(/FROM series s LEFT JOIN empresas e ON e.FILIAL = s.FILIAL WHERE s.CODIGO = :codigo/, (r) => (r.codigo === registro.codigo ? [registro] : []));
const updates = () => comandos.filter((c) => /^UPDATE series/.test(c.sql));

describe('regras do modelo (como o desktop trava os campos)', () => {
	test('NF-e: maiúsculas, gerar sempre, série só números até 889 no modo normal', () => {
		const { dados, problemas } = series.lerDados({ ...NFE, gerar: 'N' });
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ nome: 'NE', gerar: 'S', num_ecf: 1 });
		expect(series.lerDados({ ...NFE, serie: '890' }).problemas[0]).toMatch('entre 0 e 889');
		expect(series.lerDados({ ...NFE, serie: '1A' }).problemas[0]).toMatch('só números');
		expect(series.lerDados({ ...NFE, emissao_nfe: 3, serie: '100' }).problemas[0]).toMatch('entre 900 e 999');
	});

	test('modelo que não é digitado vira o código do documento; na alteração mantém o gravado', () => {
		expect(series.lerDados({ ...NFE, mod_sintegra: '01', modelo: 'XX' }).dados.modelo).toBe('01');
		expect(series.lerDados({ ...NFE, mod_sintegra: '01', modelo: 'XX' }, { mod_sintegra: '01', modelo: '1A' }).dados.modelo).toBe('1A');
	});

	test('cupom fiscal: origem própria e ECF de 1 a 999; demais modelos não transmitem', () => {
		const cupom = series.lerDados({ ...NFE, mod_sintegra: '33', origem: 'T', num_ecf: 3, emissao_nfe: 3 });
		expect(cupom.dados).toMatchObject({ origem: 'P', num_ecf: 3, emissao_nfe: 1, gerar: 'S' });
		expect(series.lerDados({ ...NFE, mod_sintegra: '33', num_ecf: 0 }).problemas[0]).toMatch('ECF');
		expect(series.lerDados({ ...NFE, mod_sintegra: '01', gerar: 'N' }).dados.gerar).toBe('N');
	});

	test('campos obrigatórios e CFOPs do convênio', () => {
		const { problemas, cfops } = series.lerDados({ cfops_convenio: ['5.102', '5102', '61'] });
		expect(problemas).toEqual(expect.arrayContaining(['Informe a empresa.', 'Informe o nome (sigla) da série.', 'Informe a série.', 'Escolha o modelo do documento.']));
		expect(problemas.join(' ')).toMatch('CFOP inválido no Convênio 93/2015: 61');
		expect(cfops).toEqual(['5102']);
	});

	test('tipo de impressão padrão por modelo e origem', () => {
		expect(tabelas.impressaoPadrao({ modelo: '55', origem: 'P', emissao_nfe: 3 })).toEqual({ tipo_impr: 'DN', form_danfe: 2 });
		expect(tabelas.impressaoPadrao({ modelo: '55', origem: 'T', emissao_nfe: 1 })).toEqual({ tipo_impr: 'N', form_danfe: 1 });
		expect(tabelas.impressaoPadrao({ modelo: '65', origem: 'T' }).tipo_impr).toBe('DC');
	});
});

describe('validação no banco', () => {
	test('nome repetido na empresa, empresa sem acesso e modelo que o banco não aceita', async () => {
		quando(/SHOW COLUMNS FROM series/, [...EXIGIDAS, { Field: 'MOD_SINTEGRA', Type: MOD_ENUM }]);
		quando(/FROM series WHERE NOME = :nome AND FILIAL = :filial/, [{ codigo: 3 }]);
		await expect(series.validar(NFE, null, liberada)).rejects.toMatchObject({ detalhes: { erros: ['Já existe a série "NE" nesta empresa (código 3).'] } });
		await expect(series.validar({ ...NFE, nome: 'XX', filial: 2 }, null, { filialLiberada: async () => false })).rejects.toThrow('Empresa 2 não encontrada');
		await expect(series.validar({ ...NFE, mod_sintegra: '62' }, null, liberada)).rejects.toThrow('não aceita o modelo 62');
	});

	test('sem a coluna do item da lista, a opção não é gravada', async () => {
		quando(/SHOW COLUMNS FROM series/, [...EXIGIDAS, { Field: 'MOD_SINTEGRA', Type: MOD_ENUM }]);
		const { dados } = await series.validar({ ...NFE, item_lista_obrigatorio: 'S' }, null, liberada);
		expect(dados.item_lista_obrigatorio).toBeNull();
	});
});

describe('alteração e numeração', () => {
	test('último número igual ao lido não é gravado; tipo de impressão personalizado é mantido', async () => {
		prepararGravada(GRAVADA());
		await series.alterar(7, { ...GRAVADA(), max_vend: 10, ult_nf: 100, ult_nf_lido: 100 }, liberada);
		const [update] = updates();
		expect(update.sql).not.toMatch('ULT_NF');
		expect(update.sql).not.toMatch('TIPO_IMPR');
		expect(update.repl).toEqual(expect.objectContaining({ codigo: 7 }));
	});

	test('último número alterado só grava se ninguém faturou (UPDATE condicionado ao valor lido)', async () => {
		prepararGravada(GRAVADA());
		await series.alterar(7, { ...GRAVADA(), ult_nf: 150, ult_nf_lido: 100 }, liberada);
		const numeracao = updates().find((c) => /SET ULT_NF = :novo/.test(c.sql));
		expect(numeracao.repl).toEqual({ novo: 150, codigo: 7, lido: 100 });
	});

	test('faturamento depois da leitura: 409 e nada gravado', async () => {
		prepararGravada(GRAVADA({ ult_nf: 104 }));
		await expect(series.alterar(7, { ...GRAVADA(), ult_nf: 150, ult_nf_lido: 100 }, liberada)).rejects.toMatchObject({ tipo: 'conflito', detalhes: { ult_nf_atual: 104 } });
		expect(updates()).toEqual([]);
	});

	test('corrida no UPDATE (0 linhas afetadas) também vira 409', async () => {
		prepararGravada(GRAVADA());
		quando(/SET ULT_NF = :novo/, [undefined, { affectedRows: 0 }]);
		quando(/SELECT ULT_NF ult FROM series/, [{ ult: 101 }]);
		await expect(series.alterar(7, { ...GRAVADA(), ult_nf: 150, ult_nf_lido: 100 }, liberada)).rejects.toMatchObject({ tipo: 'conflito', detalhes: { ult_nf_atual: 101 } });
	});

	test('voltar a numeração abaixo de nota emitida só se a série permitir repetir', async () => {
		prepararGravada(GRAVADA());
		quando(/FROM cad_nf WHERE SERIE = :codigo AND NUMERO_NF > :numero/, [{ numero: 99 }]);
		await expect(series.alterar(7, { ...GRAVADA(), ult_nf: 90, ult_nf_lido: 100 }, liberada)).rejects.toThrow('nº 99');
		await expect(series.alterar(7, { ...GRAVADA(), repetir: 'SIM', ult_nf: 90, ult_nf_lido: 100 }, liberada)).resolves.toBeDefined();
	});

	test('número em faixa inutilizada é recusado', async () => {
		prepararGravada(GRAVADA());
		quando(/FROM num_inut_serie\s+WHERE SERIE = :codigo AND AMBIENTE_NFE/, (r) => (r.numero === 150 ? [{ inicio: 140, fim: 160 }] : []));
		await expect(series.alterar(7, { ...GRAVADA(), ult_nf: 150, ult_nf_lido: 100 }, liberada)).rejects.toThrow('faixa inutilizada 140 a 160');
	});

	test('série já faturada não muda de série; mudar o modelo recalcula a impressão', async () => {
		prepararGravada(GRAVADA({ usada_em_faturamento: 1 }));
		await expect(series.alterar(7, { ...GRAVADA(), serie: '2' }, liberada)).rejects.toThrow('já utilizada em faturamentos');
		prepararGravada(GRAVADA());
		await series.alterar(7, { ...GRAVADA(), mod_sintegra: '65', modelo: '' }, liberada);
		expect(updates()[0].sql).toMatch('TIPO_IMPR');
		expect(Object.values(updates()[0].repl)).toContain('DC');
	});
});

describe('inclusão', () => {
	test('grava com a impressão inicial do desktop e os CFOPs', async () => {
		quando(/^INSERT INTO series /, [55, 1]);
		prepararGravada(GRAVADA({ codigo: 55 }));
		await series.incluir({ ...NFE, cfops_convenio: ['5102', '6102'] }, liberada);
		const insert = comandos.find((c) => /^INSERT INTO series /.test(c.sql));
		expect(insert.sql).toMatch('TIPO_IMPR');
		expect(insert.sql).toMatch('MARG_ESQ');
		expect(Object.values(insert.repl)).toContain('DN');
		expect(comandos.filter((c) => /INSERT INTO series_cfops_convenio_93/.test(c.sql)).map((c) => c.repl.cfop)).toEqual(['5102', '6102']);
	});
});

describe('exclusão', () => {
	test('em uso (transação ou inutilização): nada é excluído', async () => {
		prepararGravada(GRAVADA());
		quando(/FROM transacoes WHERE :codigo IN/, [{ qtd: 2 }]);
		quando(/FROM num_inut_serie WHERE SERIE = :codigo$/, [{ qtd: 1 }]);
		await expect(series.excluir('7', liberada)).rejects.toMatchObject({
			tipo: 'em_uso', detalhes: { bloqueados: [{ codigo: 7, nome: 'NE', usos: ['2 transação(ões)', '1 faixa(s) de numeração inutilizada(s)'] }] },
		});
		expect(comandos.some((c) => /^DELETE/.test(c.sql))).toBe(false);
	});

	test('empresa sem acesso: nada é excluído', async () => {
		prepararGravada(GRAVADA({ filial: 2 }));
		await expect(series.excluir('7', liberada)).rejects.toMatchObject({ tipo: 'sem_acesso' });
	});

	test('sem uso: exclui a série e os CFOPs do convênio', async () => {
		prepararGravada(GRAVADA());
		await series.excluir('7', liberada);
		expect(comandos.filter((c) => /^DELETE/.test(c.sql)).map((c) => c.sql)).toEqual([
			'DELETE FROM series_cfops_convenio_93 WHERE SERIE_ID IN (:codigos)', 'DELETE FROM series WHERE CODIGO IN (:codigos)',
		]);
	});
});

describe('banco desatualizado', () => {
	test('sem a tabela dos CFOPs do convênio, a tela avisa em vez de falhar', async () => {
		quando(/SHOW TABLES LIKE/, []);
		await expect(series.listar({}, { permitido: () => true })).rejects.toMatchObject({ tipo: 'sem_estrutura' });
		await expect(series.incluir(NFE, liberada)).rejects.toMatchObject({ tipo: 'sem_estrutura' });
	});

	test('modelos em ordem de código', async () => {
		const { modelos } = await series.opcoesDaTela();
		expect(modelos.slice(0, 3).map((m) => m.valor)).toEqual(['01', '02', '04']);
	});
});

describe('listagem', () => {
	test('restringe às empresas do usuário e busca por palavras', async () => {
		quando(/SELECT COUNT\(\*\) total/, [{ total: 1 }]);
		await series.listar({ texto: 'ne 55', filial: '1' }, { permitido: () => true, condicaoFiliais: ' AND s.FILIAL IN (1)' });
		const contagem = comandos.find((c) => /COUNT\(\*\) total/.test(c.sql));
		expect(contagem.sql).toMatch('s.FILIAL = :filial');
		expect(contagem.sql).toMatch(/AND s\.FILIAL IN \(1\)$/);
		expect(contagem.repl).toMatchObject({ filial: 1, texto0: '%ne%', texto1: '%55%', codigo1: 55 });
	});
});
