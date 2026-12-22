/*
 * Importar holerites: leitura dos arquivos (Domínio, Pholha e Questor), regras e gravação com o banco simulado.
 * Rodar: npx jest test/financeiro/holerite_importacao.test.js
 */
const banco = { regras: [], gravacoes: [], proximo: 900 };
jest.mock('../../services/financeiro/baixa/banco', () => ({
	FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
	consultar: jest.fn(async (sql, repl) => { const r = banco.regras.find(([p]) => p.test(sql)); return r ? (typeof r[1] === 'function' ? r[1](sql, repl) : r[1]) : []; }),
	executar: jest.fn(async (sql, repl) => { banco.gravacoes.push({ sql, repl }); return repl.antigos ? (banco.apagados ?? repl.antigos.length) : 1; }),
	inserir: jest.fn(async (sql, repl) => { banco.gravacoes.push({ sql, repl }); banco.proximo += 1; return banco.proximo; }),
	emTransacao: (t, rotina) => rotina({ id: 'T' }),
	agora: () => ({ data: '2026-12-22', hora: '10:15:00' }), dataBr: () => '22/12/2026',
}));
jest.mock('../../services/financeiro/holerite/consulta', () => ({
	estrutura: jest.fn(async () => ({ somar: banco.somar !== false })),
	lerOuFalhar: jest.fn(async (codigo) => ({ numero: codigo, funcionario: 1, itens: [] })),
}));
const { ler, numero, ErroArquivo } = require('../../services/financeiro/holerite/importacao/leitores');
const regras = require('../../services/financeiro/holerite/importacao/regras');
const servico = require('../../services/financeiro/holerite/importacao');
const arq = require('../../demo/dados/importar_holerites_arquivos');

const ev = (codigo, mes, valor, descricao = `Evento ${codigo}`) => ({ codigo, descricao, meses: { [mes]: valor } });
const ANA = { codigo: 1, nome: 'Ana Souza Lima', cpf: '012.345.678-90', registro: '15', ctps: '1234', serie: '0001', ativo: true };
const BIA = { codigo: 2, nome: 'Bia Rocha', cpf: '98765432100', registro: '16', ctps: '555', serie: '2', ativo: true };
const REFS = [{ codigo: '1', evento: 10, descricao: 'Salário', tipo: 'V' }, { codigo: '0903', evento: 20, descricao: 'INSS', tipo: 'D' }];

describe('números', () => {
	test.each([['1.234,56', 1234.56], ['1.234', 1234], ['12.5', 12.5], ['R$ 10,00', 10], ['', 0], [null, 0], [7.5, 7.5]])('%s', (v, r) => expect(numero(v)).toBe(r));
	test('texto não é número', () => expect(numero('abc')).toBeNaN());
});

describe('Domínio', () => {
	const DUAS = [
		{ registro: 15, nome: 'ANA SOUZA LIMA', ctps: '1234', serie: '0001', eventos: [ev(1, 6, 2500.5), ev(903, 6, '200,25'), ev(1, 6, 100), ev(50, 7, 999)] },
		{ registro: 16, nome: 'BIA ROCHA', ctps: '555', serie: '2', eventos: [ev(1, 6, 1800), { codigo: 12, descricao: '13º', meses: { 13: 900 } }] },
	];
	test.each(['xlsx', 'biff8'])('lê o mês escolhido e soma o código repetido (%s)', (tipo) => {
		const { pessoas, competencias } = ler('dominio', arq.dominio(DUAS, tipo), { mes: 6 });
		expect(competencias).toEqual([]);
		expect(pessoas).toHaveLength(2);
		expect(pessoas[0]).toMatchObject({ n: 1, nome: 'ANA SOUZA LIMA', registro: '15', ctps: '1234', serie: '0001' });
		expect(pessoas[0].eventos.map((e) => [e.codigo, e.valor])).toEqual([['1', 2600.5], ['903', 200.25]]);
	});
	test('13º lê a coluna 13 Integral', () => {
		const { pessoas } = ler('dominio', arq.dominio(DUAS), { mes: 13 });
		expect(pessoas[0].eventos).toEqual([]);
		expect(pessoas[1].eventos.map((e) => [e.codigo, e.valor])).toEqual([['12', 900]]);
	});
	test('empregado que continua em outra página fica junto', () => {
		const { pessoas } = ler('dominio', arq.dominio([DUAS[0], { ...DUAS[0], eventos: [ev(70, 6, 10)] }]), { mes: 6 });
		expect(pessoas).toHaveLength(1);
		expect(pessoas[0].eventos).toHaveLength(3);
	});
	test('valor negativo ou inválido vira problema do funcionário', () => {
		const { pessoas } = ler('dominio', arq.dominio([{ ...DUAS[0], eventos: [ev(1, 6, -5), ev(2, 6, 'x')] }]), { mes: 6 });
		expect(pessoas[0].problemas).toHaveLength(2);
	});
	test('sem a CTPS não pega o rótulo seguinte como valor', () => {
		const { pessoas } = ler('dominio', arq.dominio([{ ...DUAS[0], ctps: null }]), { mes: 6 });
		expect(pessoas[0].ctps).toBe('');
	});
	test('arquivo que não é planilha, vazio ou de outro sistema é recusado', () => {
		expect(() => ler('dominio', Buffer.from('a,b'), { mes: 6 })).toThrow(ErroArquivo);
		expect(() => ler('dominio', Buffer.alloc(0), { mes: 6 })).toThrow(/vazio/);
		expect(() => ler('dominio', arq.planilha([['x', 'y']]), { mes: 6 })).toThrow(/Domínio/);
	});
});

describe('Pholha', () => {
	const PESSOA = { codigo: 7, nome: 'Ana Souza Lima', cpf: 1234567890, mes: 6, ano: 2026, salario: 250000, base_irrf: 230000, eventos: [['1', 'Salário', 'V', 250000], ['903', 'INSS', 'D', 20025], ['1', 'Salário', 'V', 1000]] };
	test('centavos, CPF sem o zero da frente e código repetido somado', () => {
		const { pessoas, competencias, avisos } = ler('pholha', arq.pholha([PESSOA]), {});
		expect(competencias).toEqual(['06/2026']);
		expect(avisos).toEqual([]);
		expect(pessoas[0]).toMatchObject({ cpf: '01234567890', salario: 2500, base_irrf: 2300 });
		expect(pessoas[0].eventos.map((e) => [e.codigo, e.tipo, e.valor])).toEqual([['1', 'V', 2510], ['903', 'D', 200.25]]);
	});
	test('com casas decimais lê em reais e avisa', () => {
		const { pessoas, avisos } = ler('pholha', arq.pholha([{ ...PESSOA, salario: 2500, eventos: [['1', 'Salário', 'V', '2500,50']] }]), {});
		expect(pessoas[0].eventos[0].valor).toBe(2500.5);
		expect(avisos).toHaveLength(1);
	});
	test('traz todas as competências do arquivo', () => expect(ler('pholha', arq.pholha([PESSOA, { ...PESSOA, mes: 7 }]), {}).competencias).toEqual(['06/2026', '07/2026']));
	test('competência inválida e arquivo de outro sistema são recusados', () => {
		expect(() => ler('pholha', arq.pholha([{ ...PESSOA, mes: 14 }]), {})).toThrow(/competência/);
		expect(() => ler('pholha', arq.planilha([['a']]), {})).toThrow(/Pholha/);
	});
});

describe('Questor', () => {
	const P = { cpf: '01234567890', codigo: 7, nome: 'José Conceição', salario: 250000, vencimentos: 260000, descontos: 20000, competencia: '06/2026' };
	test('totais em centavos, líquido do arquivo e acentos em Latin-1', () => {
		const { pessoas, competencias } = ler('questor', arq.questor([P]), {});
		expect(competencias).toEqual(['06/2026']);
		expect(pessoas[0]).toMatchObject({ nome: 'José Conceição', cpf: '01234567890', salario: 2500, liquido_arquivo: 2400 });
		expect(pessoas[0].eventos.map((e) => [e.tipo, e.valor])).toEqual([['V', 2600], ['D', 200]]);
	});
	test('duas linhas do mesmo CPF são somadas', () => {
		const { pessoas } = ler('questor', arq.questor([P, P]), {});
		expect(pessoas).toHaveLength(1);
		expect(pessoas[0].liquido_arquivo).toBe(4800);
	});
	test('planilha ou linha fora do formato é recusada', () => {
		expect(() => ler('questor', arq.planilha([['a']]), {})).toThrow(/texto/);
		expect(() => ler('questor', Buffer.from('a,b,c'), {})).toThrow(/Linha 1/);
	});
});

describe('pedido', () => {
	const OK = { sistema: 1, competencia: '06/2026', arquivo: { nome: 'C:\\x\\fo<b>lha/2026.xls', conteudo: Buffer.from('abc').toString('base64') } };
	test('padrões e nome do arquivo limpo', () => {
		const { pedido, problemas } = regras.lerPedido({ ...OK, desmarcados: [2, 'x', 2], funcionarios: { 3: 9, x: 1, 4: null } });
		expect(problemas).toEqual([]);
		expect(pedido).toMatchObject({ existentes: 'pular', decimo: false, nome: '2026.xls', desmarcados: [2], funcionarios: { 3: 9 } });
		expect(pedido.conteudo.toString()).toBe('abc');
	});
	test('lista tudo o que falta', () => expect(regras.lerPedido(null).problemas).toHaveLength(3));
	test('opção desconhecida e arquivo grande', () => {
		expect(regras.lerPedido({ ...OK, existentes: 'apagar' }).problemas).toHaveLength(1);
		expect(regras.lerPedido({ ...OK, arquivo: { nome: 'a', conteudo: 'A'.repeat(regras.TAMANHO_ARQUIVO * 1.5) } }).problemas).toEqual(['O arquivo passa de 10 MB.']);
	});
});

describe('funcionário', () => {
	const indice = regras.indexar([ANA, BIA, { ...ANA, codigo: 3, ativo: false }]);
	const p = (x) => ({ nome: '', cpf: '', registro: '', ctps: '', serie: '', ...x });
	test('CPF exato; repetido escolhe o único ativo', () => expect(regras.localizar(p({ cpf: '01234567890' }), 'pholha', indice).colaborador.codigo).toBe(1));
	test('Domínio exige registro, CTPS e série', () => {
		expect(regras.localizar(p({ registro: '0016', ctps: '555', serie: '002' }), 'dominio', indice).colaborador.codigo).toBe(2);
		expect(regras.localizar(p({ registro: '16', ctps: '999', serie: '2' }), 'dominio', indice).colaborador).toBeNull();
	});
	test('nome parecido é só sugestão', () => {
		const r = regras.localizar(p({ nome: 'ANA S LIMA', cpf: '11111111111' }), 'pholha', indice);
		expect(r.colaborador).toBeNull();
		expect(r.sugestoes.map((s) => s.codigo)).toEqual([1, 3]);
		expect(regras.localizar(p({ nome: 'Ana Pereira', cpf: '1' }), 'pholha', indice).sugestoes).toEqual([]);
	});
	test('dois ativos com o mesmo CPF pede para escolher', () => {
		const r = regras.localizar(p({ cpf: '01234567890' }), 'pholha', regras.indexar([ANA, { ...ANA, codigo: 4 }]));
		expect(r.colaborador).toBeNull();
		expect(r.sugestoes).toHaveLength(2);
	});
	test('o escolhido na tela vale', () => expect(regras.localizar(p({}), 'pholha', indice, 2)).toMatchObject({ colaborador: BIA, escolhido: true }));
});

describe('códigos e situação', () => {
	const pessoa = (x = {}) => ({ n: 1, linha: 2, nome: 'Ana', cpf: '01234567890', registro: '', ctps: '', serie: '', salario: 0, base_irrf: 0, liquido_arquivo: null, problemas: [], eventos: [{ codigo: '1', descricao: 'Sal', tipo: 'V', valor: 100 }, { codigo: '903', descricao: 'INSS', tipo: 'D', valor: 10 }], ...x });
	const rodar = (pessoas, { existentes = [], pedido = {}, refs = REFS, genericos } = {}) => {
		const pendentes = regras.ligarEventos(pessoas, refs, genericos);
		return regras.decidir({ pessoas, layout: 'pholha', indice: regras.indexar([ANA, BIA]), existentes, pedido: { desmarcados: [], funcionarios: {}, existentes: 'pular', decimo: false, ...pedido }, pendentes });
	};
	const h = (x) => ({ codigo: 50, funcionario: 1, titulo: 0, observacao: 'Importação da Planilha a.xls (Pholha, 06/2026) em 01/01/2026 10:00', ...x });

	test('entra com totais e código com zero à esquerda', () => {
		const r = rodar([pessoa()]);
		expect(r.bloqueado).toBe(false);
		expect(r.resumo).toMatchObject({ entram: 1, vencimentos: 100, descontos: 10, liquido: 90 });
	});
	test('código sem ligação bloqueia; se quem usa fica de fora, não bloqueia', () => {
		const e = [{ codigo: '77', descricao: 'Prêmio', tipo: 'V', valor: 5 }];
		expect(rodar([pessoa({ eventos: e })])).toMatchObject({ bloqueado: true, codigos: [{ codigo: '77', problema: 'sem_ligacao', bloqueia: true, funcionarios: 1 }] });
		expect(rodar([pessoa({ eventos: e })], { pedido: { desmarcados: [1] } })).toMatchObject({ bloqueado: false, codigos: [{ bloqueia: false }] });
	});
	test('desconto na folha ligado a um vencimento bloqueia', () => expect(rodar([pessoa({ eventos: [{ codigo: '1', descricao: 'x', tipo: 'D', valor: 5 }] })]).codigos[0].problema).toBe('tipo_diferente'));
	test('líquido negativo, sem eventos e líquido diferente ficam de fora', () => {
		const p = [pessoa({ eventos: [{ codigo: '903', descricao: '', tipo: 'D', valor: 5 }] }), pessoa({ n: 2, eventos: [] }), pessoa({ n: 3, liquido_arquivo: 91 })];
		rodar(p);
		expect(p.map((x) => x.estado)).toEqual(['fora', 'fora', 'fora']);
		expect(p[2].motivo).toMatch(/líquido do arquivo/);
	});
	test('já existe: pula, substitui só o importado, nunca o digitado nem o pago', () => {
		const de = (existente, modo) => { const p = [pessoa()]; rodar(p, { existentes: [existente], pedido: { existentes: modo } }); return p[0]; };
		expect(de(h(), 'pular').estado).toBe('fora');
		expect(de(h(), 'substituir')).toMatchObject({ estado: 'substitui', substitui: [50] });
		expect(de(h({ observacao: 'Planilha Questor x' }), 'substituir').estado).toBe('substitui');
		expect(de(h({ observacao: '' }), 'substituir').motivo).toMatch(/digitado/);
		expect(de(h({ titulo: 8 }), 'substituir').motivo).toMatch(/pagamento/);
	});
	test('13º não mexe no holerite de dezembro, e o de dezembro não mexe no 13º', () => {
		const decimo = regras.observacao({ nome: 'a.xls', sistema: 'Pholha', competencia: '12/2026', decimo: true, data: '22/12/2026', hora: '10:00' });
		expect(regras.ehDecimo(decimo)).toBe(true);
		const de = (observacao, d) => { const p = [pessoa()]; rodar(p, { existentes: [h({ observacao })], pedido: { existentes: 'substituir', decimo: d } }); return p[0].estado; };
		expect(de(decimo, true)).toBe('substitui');
		expect(de(decimo, false)).toBe('importa');
		expect(de(h().observacao, true)).toBe('importa');
	});
	test('o mesmo colaborador em duas pessoas: só a primeira entra', () => {
		const p = [pessoa(), pessoa({ n: 2, cpf: '5', linha: 9 })];
		rodar(p, { pedido: { funcionarios: { 2: 1 } } });
		expect(p.map((x) => x.estado)).toEqual(['importa', 'fora']);
	});
	test('observação cabe na coluna e é reconhecida como importada', () => {
		const o = regras.observacao({ nome: 'x'.repeat(300), sistema: 'y'.repeat(80), competencia: '12/2026', decimo: true, data: '22/12/2026', hora: '10:15:00' });
		expect(o.length).toBeLessThanOrEqual(200);
		expect(o).toMatch(/10:15:00$/);
		expect(regras.ehImportado(o)).toBe(true);
	});
});

describe('serviço', () => {
	const colab = (c) => ({ ...c, ativo: c.ativo ? 1 : 0 });
	const arquivo = (mes = 6) => arq.pholha([{ codigo: 7, nome: 'Ana', cpf: '01234567890', mes, ano: 2026, salario: 250000, base_irrf: 0, eventos: [['1', 'Salário', 'V', 250000], ['903', 'INSS', 'D', 20000]] }]);
	const pedido = (x = {}, conteudo = arquivo()) => regras.lerPedido({ sistema: 2, competencia: '06/2026', arquivo: { nome: 'folha.xls', conteudo: conteudo.toString('base64') }, ...x }).pedido;
	let existentes;
	beforeEach(() => {
		existentes = [];
		banco.gravacoes = []; banco.apagados = undefined; banco.somar = true;
		banco.regras = [
			[/SHOW TABLES/, [{}]], [/sistema_folha ORDER/, [{ codigo: 1, descricao: 'Dominio' }, { codigo: 2, descricao: 'PHOLHA' }, { codigo: 3, descricao: 'QUESTOR' }, { codigo: 9, descricao: 'Outro' }]],
			[/cad_vend/, () => [ANA, BIA].map(colab)], [/itens_planilhaholerit i/, () => REFS],
			[/REFERENCIA/, [{ evento: 30, descricao: 'Total venc.', tipo: 'V' }, { evento: 31, descricao: 'Total desc.', tipo: 'D' }]],
			[/holerites WHERE COMPETENCIA/, (sql, r) => existentes.filter((h) => h.competencia === r.competencia && r.codigos.includes(h.funcionario))],
		];
	});
	test('opções só com os sistemas que têm layout', async () => expect((await servico.opcoes()).sistemas.map((s) => s.codigo)).toEqual([1, 2, 3]));
	test('prévia não grava e avisa que vale a competência do arquivo', async () => {
		const r = await servico.analisar(pedido({}, arquivo(7)));
		expect(r).toMatchObject({ competencia: '07/2026', resumo: { entram: 1 }, bloqueado: false });
		expect(r.avisos.join()).toMatch(/07\/2026, e não de 06\/2026/);
		expect(banco.gravacoes).toEqual([]);
	});
	test('13º vai para dezembro', async () => expect((await servico.analisar(pedido({ decimo: true }))).competencia).toBe('12/2026'));
	test('mais de uma competência é recusada', async () => {
		const p = { codigo: 1, nome: 'A', cpf: '1', ano: 2026, salario: 0, base_irrf: 0, eventos: [['1', '', 'V', 1]] };
		await expect(servico.analisar(pedido({}, arq.pholha([{ ...p, mes: 6 }, { ...p, mes: 7 }])))).rejects.toMatchObject({ status: 422 });
	});
	test('sistema sem layout e arquivo ilegível respondem 422', async () => {
		await expect(servico.analisar(pedido({ sistema: 9 }))).rejects.toMatchObject({ status: 422 });
		await expect(servico.analisar(pedido({}, Buffer.from('oi')))).rejects.toMatchObject({ status: 422 });
	});
	test('Questor usa os vencimentos/descontos ligados ao sistema antes dos sem referência', async () => {
		const q = () => pedido({ sistema: 3 }, arq.questor([{ cpf: '01234567890', codigo: 1, nome: 'Ana', salario: 1000, vencimentos: 1000, descontos: 100, competencia: '06/2026' }]));
		expect((await servico.analisar(q())).pessoas[0].itens.map((i) => i.evento)).toEqual([10, 20]);
		banco.regras.find(([p]) => p.test('itens_planilhaholerit i'))[1] = [];
		expect((await servico.analisar(q())).pessoas[0].itens.map((i) => i.evento)).toEqual([30, 31]);
	});
	test('grava holerite e itens com os totais', async () => {
		const { conferencia } = await servico.analisar(pedido());
		const r = await servico.importar(pedido(), conferencia);
		expect(r.incluidos).toHaveLength(1);
		expect(banco.gravacoes).toHaveLength(2);
		expect(banco.gravacoes[0].repl).toMatchObject({ funcionario: 1, competencia: '06/2026', salario: 2500, vencimentos: 2500, descontos: 200 });
		expect(banco.gravacoes[1].sql).toMatch(/, 1, 10, 2500, 0\), \(\d+, 2, 20, 0, 200\)$/);
	});
	test('banco sem SOMAR_SAL_BASE grava sem a coluna', async () => {
		banco.somar = false;
		await servico.importar(pedido(), (await servico.analisar(pedido())).conferencia);
		expect(banco.gravacoes[0].sql).not.toMatch(/SOMAR/);
	});
	test('substitui só os importados e desfaz se o holerite mudou no meio', async () => {
		existentes = [{ codigo: 50, funcionario: 1, titulo: 0, competencia: '06/2026', observacao: 'Importação da Planilha x' }];
		const p = () => pedido({ existentes: 'substituir' });
		const { conferencia } = await servico.analisar(p());
		const r = await servico.importar(p(), conferencia);
		expect(r.excluidos.map((h) => h.numero)).toEqual([50]);
		expect(banco.gravacoes[1].sql).toMatch(/DELETE FROM fin\.holerites .* LIG_ID_PAGAR <= 0/);
		banco.apagados = 0;
		await expect(servico.importar(p(), conferencia)).rejects.toMatchObject({ status: 409 });
	});
	test('mudou depois da prévia: 409 e nada gravado', async () => {
		const { conferencia } = await servico.analisar(pedido());
		existentes = [{ codigo: 51, funcionario: 1, titulo: 0, competencia: '06/2026', observacao: '' }];
		await expect(servico.importar(pedido(), conferencia)).rejects.toMatchObject({ status: 409, detalhes: { refazer_previa: true } });
		expect(banco.gravacoes).toEqual([]);
	});
	test('sem prévia, bloqueado ou sem ninguém: 422', async () => {
		await expect(servico.importar(pedido(), '')).rejects.toMatchObject({ status: 422 });
		const nenhum = () => pedido({ desmarcados: [1] });
		await expect(servico.importar(nenhum(), (await servico.analisar(nenhum())).conferencia)).rejects.toMatchObject({ status: 422 });
		banco.regras.find(([p]) => p.test('itens_planilhaholerit i'))[1] = [];
		await expect(servico.importar(pedido(), (await servico.analisar(pedido())).conferencia)).rejects.toMatchObject({ status: 422 });
		expect(banco.gravacoes).toEqual([]);
	});
});
