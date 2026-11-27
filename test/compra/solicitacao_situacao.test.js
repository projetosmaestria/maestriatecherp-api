const s = require('../../services/compras/solicitacao_situacao');

/*
 * Situação calculada das solicitações de compra (decisões de 13/11/2026): filtros, textos da tela, bloqueios de
 * "Voltar para aguardando"/"Vincular" e avisos do sino. A regra em SQL (W/C/A/R a partir do pedido e das notas) é
 * conferida contra o banco demo em test/integracao/solicitacao_em_compra.dourado.js.
 */

// Linha do banco (fatos da subconsulta calculada)
const fatos = (extra = {}) => ({
	situacao: 'A', sc: 'C', orc: 1140, origem_vinculo: '', compra_sit: 'AI', compra_existe: 1, compra_filial: 1, compra_fornecedor: 6,
	compra_fornecedor_nome: 'Norte Paraná Distribuidora', compra_data: '2026-11-10', compra_data_pedido: '2026-11-11', previsao: '2026-11-20',
	previsao_hora: '00:00', notas: 0, data_nota: null, nota: null, qtd_pedida: 10, qtd_faturada: 0, compra_unidade: 'UN', ...extra,
});

beforeAll(() => s.fixarHoje('2026-11-13'));
afterAll(() => s.fixarHoje(null));

describe('Situação calculada: filtro da listagem', () => {
	test('padrão "Pendentes" (aguardando + em compra); lista, pendentes e todas', () => {
		expect(s.situacoesPedidas(undefined)).toEqual(['W', 'C']);
		expect(s.situacoesPedidas('pendentes')).toEqual(['W', 'C']);
		expect(s.situacoesPedidas('todas')).toEqual([]);
		expect(s.situacoesPedidas('a,r,x')).toEqual(['A', 'R']);
		// sessionStorage antigo com "W" continua valendo
		expect(s.situacoesPedidas('W')).toEqual(['W']);
		expect(s.situacoesPedidas('zz')).toEqual(['W', 'C']);
	});

	test('pré-filtro pela situação gravada: rejeitada só de R; as demais de W ou A', () => {
		expect(s.gravadasPara(['W', 'C'])).toEqual(['W', 'A']);
		expect(s.gravadasPara(['A'])).toEqual(['W', 'A']);
		expect(s.gravadasPara(['R'])).toEqual(['R']);
		expect(s.gravadasPara(['W', 'R'])).toBeNull();
		expect(s.gravadasPara([])).toBeNull();
	});
});

describe('Situação calculada: campos e textos da tela', () => {
	test('em compra no pedido: número, fornecedor, previsão e recebido X de Y', () => {
		const r = s.formatarCalculo(fatos({ qtd_faturada: 4, notas: 1, nota: '1-8801' }));
		expect(r.situacao_calculada).toBe('C');
		expect(r.situacao_nome).toBe('Em compra');
		expect(r.situacao_gravada).toBe('A');
		expect(r.compra).toMatchObject({ numero: 1140, tipo: 'P', tipo_nome: 'Pedido', situacao_nome: 'Aprovado', fornecedor_nome: 'Norte Paraná Distribuidora', previsao_entrega: '2026-11-20', quantidade_pedida: 10, quantidade_recebida: 4, origem: 'cotacao' });
		expect(r.compra.previsao_hora).toBeNull();
		expect(r.linha_situacao).toBe('pedido 1140 · entrega 20/11/2026 · recebido 4 de 10');
		expect(r.recebido_texto).toBe('recebido 4 de 10 UN');
		expect(r.previsao_entrega).toBe('2026-11-20');
		expect(r.atendimento).toBeNull();
	});

	test('com comprador no orçamento/pedido: nome na linha da situação (em compra e atendida pela nota)', () => {
		const emCompra = s.formatarCalculo(fatos({ compra_comprador: 3, compra_comprador_nome: 'Rafael Tavares Lima' }));
		expect(emCompra.compra).toMatchObject({ comprador: 3, comprador_nome: 'Rafael Tavares Lima' });
		expect(emCompra.compra_comprador).toBe('Rafael Tavares Lima');
		expect(emCompra.linha_situacao).toBe('pedido 1140 · entrega 20/11/2026 · comprador Rafael Tavares Lima');
		const atendida = s.formatarCalculo(fatos({ sc: 'A', compra_sit: 'FI', notas: 1, nota: '1-8802', data_nota: '2026-11-10', compra_comprador: 3, compra_comprador_nome: 'Rafael Tavares Lima' }));
		expect(atendida.linha_situacao).toBe('nota 1-8802 · 10/11/2026 · comprador Rafael Tavares Lima');
		// Sem comprador gravado (0): nada muda
		expect(s.formatarCalculo(fatos()).compra_comprador).toBeNull();
	});

	test('orçamento em aberto aguardando aprovação; vínculo direto; previsão vencida', () => {
		const r = s.formatarCalculo(fatos({ compra_sit: 'EA', compra_data_pedido: null, origem_vinculo: 'V', previsao: '2026-11-01' }));
		expect(r.compra.tipo).toBe('O');
		expect(r.compra.origem).toBe('vinculo');
		expect(r.compra.previsao_vencida).toBe(true);
		expect(r.linha_situacao).toBe('orçamento 1140 · aguardando aprovação · entrega 01/11/2026');
	});

	test('atendida pela nota: data de atendimento e nota; atendida à mão sem data', () => {
		const nota = s.formatarCalculo(fatos({ sc: 'A', compra_sit: 'FI', notas: 2, nota: '1-8802', data_nota: '2026-11-10', qtd_faturada: 10 }));
		expect(nota.atendimento).toEqual({ por_nota: true, data: '2026-11-10', nota: '1-8802' });
		expect(nota.data_atendimento).toBe('2026-11-10');
		expect(nota.nota_entrada).toBe('1-8802');
		expect(nota.previsao_entrega).toBeNull();
		expect(nota.linha_situacao).toBe('nota 1-8802 · 10/11/2026');
		const mao = s.formatarCalculo({ situacao: 'A', sc: 'A', orc: 0 });
		expect(mao.compra).toBeNull();
		expect(mao.atendimento).toEqual({ por_nota: false, data: null, nota: null });
		expect(mao.linha_situacao).toBe('marcada como atendida');
	});

	test('pedido apagado pelo faturamento conta como pedido', () => {
		const r = s.formatarCalculo(fatos({ sc: 'A', compra_existe: 0, compra_sit: null, notas: 1, nota: '1-9', data_nota: '2026-11-09' }));
		expect(r.compra.tipo).toBe('P');
		expect(r.compra.situacao_nome).toBe('Apagado pelo faturamento');
		expect(r.atendimento.por_nota).toBe(true);
	});

	test('voltou para aguardando: cancelado, reprovado, baixado sem entrada e excluído', () => {
		expect(s.formatarCalculo(fatos({ sc: 'W', compra_sit: 'CA' })).aviso_compra).toBe('pedido 1140 cancelado');
		expect(s.formatarCalculo(fatos({ sc: 'W', compra_sit: 'RE', compra_data_pedido: null })).aviso_compra).toBe('orçamento 1140 reprovado');
		expect(s.formatarCalculo(fatos({ sc: 'W', compra_sit: 'BM' })).aviso_compra).toBe('pedido 1140 baixado sem entrada');
		expect(s.formatarCalculo(fatos({ sc: 'W', compra_existe: 0, compra_sit: null, compra_data_pedido: null })).aviso_compra).toBe('orçamento 1140 excluído');
		expect(s.formatarCalculo(fatos({ sc: 'W', compra_sit: 'CA' })).linha_situacao).toBe('pedido 1140 cancelado');
		expect(s.formatarCalculo({ situacao: 'W', sc: 'W', orc: 0 }).aviso_compra).toBeNull();
	});

	test('rejeitada continua rejeitada', () => {
		expect(s.formatarCalculo({ situacao: 'R', sc: 'R', orc: 0 }).situacao_calculada).toBe('R');
	});
});

describe('Voltar para aguardando (343.06) e vincular (343.03)', () => {
	const comCalc = (extra, base = {}) => ({ codigo: 7, tipo: 'P', filial: 1, produto: 32, situacao: 'A', ...base, ...s.formatarCalculo(fatos(extra)) });

	test('em compra bloqueia (cancelar o pedido ou desvincular); atendida pela nota bloqueia', () => {
		expect(s.bloqueioVoltarAguardando(comCalc({}))).toMatch(/em compra no pedido 1140; para voltar, cancele o pedido/);
		expect(s.bloqueioVoltarAguardando(comCalc({ origem_vinculo: 'V', compra_sit: 'EA', compra_data_pedido: null }))).toMatch(/Desvincular/);
		expect(s.bloqueioVoltarAguardando(comCalc({ sc: 'A', compra_sit: 'FI', notas: 1, nota: '1-5', data_nota: '2026-11-01' }))).toMatch(/atendida pela nota 1-5/);
	});

	test('pedido cancelado, atendida à mão e rejeitada podem voltar; aguardando sem vínculo desfeito não', () => {
		expect(s.bloqueioVoltarAguardando(comCalc({ sc: 'W', compra_sit: 'CA' }))).toBe('');
		expect(s.bloqueioVoltarAguardando(comCalc({ sc: 'W', compra_sit: 'CA' }, { situacao: 'W' }))).toBe('');
		expect(s.bloqueioVoltarAguardando({ situacao: 'A', ...s.formatarCalculo({ situacao: 'A', sc: 'A', orc: 0 }) })).toBe('');
		expect(s.bloqueioVoltarAguardando({ situacao: 'R', ...s.formatarCalculo({ situacao: 'R', sc: 'R', orc: 0 }) })).toBe('');
		expect(s.bloqueioVoltarAguardando({ situacao: 'W', ...s.formatarCalculo({ situacao: 'W', sc: 'W', orc: 0 }) })).toBe('já está aguardando');
	});

	test('vincular: só aguardando, mesma empresa, orçamento aberto com o produto', () => {
		const aguardando = { codigo: 9, tipo: 'P', filial: 1, produto: 33, situacao: 'W', ...s.formatarCalculo({ situacao: 'W', sc: 'W', orc: 0 }) };
		const compra = { codigo: 1139, filial: 1, situacao: 'EA', itens: 1 };
		expect(s.bloqueioVincular(aguardando, compra)).toBe('');
		expect(s.bloqueioVincular(aguardando, null)).toMatch(/não encontrado/);
		expect(s.bloqueioVincular(aguardando, { ...compra, filial: 2 })).toMatch(/empresa 2/);
		expect(s.bloqueioVincular(aguardando, { ...compra, situacao: 'CA' })).toMatch(/cancelado/);
		expect(s.bloqueioVincular(aguardando, { ...compra, itens: 0 })).toMatch(/não tem este produto/);
		expect(s.bloqueioVincular({ ...aguardando, em_cotacao: true, cotacao: 26 }, compra)).toMatch(/cotação 26/);
		expect(s.bloqueioVincular(comCalc({}), compra)).toMatch(/já está em compra no pedido 1140/);
		expect(s.bloqueioVincular({ ...aguardando, situacao: 'R' }, compra)).toMatch(/rejeitada/);
		expect(s.bloqueioVincular({ ...aguardando, tipo: 'S', servico: 0 }, compra)).toMatch(/associe/);
	});
});

describe('Avisos ao solicitante (sino)', () => {
	const sol = (codigo, solicitante, extra = {}) => ({ tipo: 'P', codigo, solicitante, produto: 32, descricao: 'Dobradiça 3" cromada (par)', ...extra });

	test('entrou no orçamento: um aviso por solicitante, sem avisar quem fez a ação', () => {
		const a = s.avisos([sol(45, 2), sol(46, 2), sol(47, 1)], 'compra', { usuario: 1, numero: 1138 });
		expect(a).toHaveLength(1);
		expect(a[0].usuario).toBe(2);
		expect(a[0].dados).toMatchObject({ tipo: 'COMPRA', titulo: '2 solicitações de compra em compra', link: 'purchase/purchase_requests' });
		expect(a[0].dados.mensagem).toBe('2 solicitações de compra suas entraram no orçamento de compra 1138: 32 - Dobradiça 3" cromada (par); 32 - Dobradiça 3" cromada (par).');
	});

	test('voltou para aguardando: pedido cancelado, orçamento reprovado, desvinculada e texto pronto', () => {
		const um = [sol(51, 5)];
		expect(s.avisos(um, 'voltou', { numero: 1144, pedido: true })[0].dados.mensagem).toMatch(/voltou para aguardando: pedido 1144 cancelado/);
		expect(s.avisos(um, 'voltou', { numero: 1144, motivo: 'reprovado' })[0].dados.mensagem).toMatch(/orçamento 1144 reprovado/);
		expect(s.avisos(um, 'voltou', { numero: 1144, motivo: 'desvinculado' })[0].dados.mensagem).toMatch(/tirada do orçamento 1144/);
		expect(s.avisos(um, 'voltou', { numero: 1144, porque: 'pedido 1144 baixado sem entrada' })[0].dados.mensagem).toMatch(/baixado sem entrada/);
		expect(s.avisos(um, 'voltou', { numero: 1 })[0].dados).toMatchObject({ link: 'purchase/purchase_requests/view/51', registroTabela: 'solic_compra', registroId: 51 });
	});

	test('atendida pela nota N em dd/mm; serviço com link próprio', () => {
		const a = s.avisos([sol(49, 3, { nota: '1-8802', data_atendimento: '2026-11-10' })], 'atendida');
		expect(a[0].dados.titulo).toBe('Solicitação de compra 49 atendida');
		expect(a[0].dados.mensagem).toBe('Sua solicitação de compra 49 foi atendida pela nota 1-8802 em 10/11/2026: 32 - Dobradiça 3" cromada (par).');
		const sv = s.avisos([{ tipo: 'S', codigo: 3, solicitante: 4, servico: 7, descricao: 'Pintura', nota: '1-9', data_atendimento: '2026-11-11' }], 'atendida');
		expect(sv[0].dados).toMatchObject({ link: 'purchase/purchase_requests/servico/view/3', registroTabela: 'solic_servico', titulo: 'Solicitação de compra S-3 atendida' });
	});
});

describe('Regra em SQL', () => {
	test('ordem do CASE: rejeitada, atendida pela nota, em compra, desfeita (aguardando), gravada', () => {
		const sql = s.SQL.situacao('u2').replace(/\s+/g, ' ');
		const pos = ["= 'R' THEN 'R'", "THEN 'A'", "NOT IN ('CA', 'RE', 'BM') THEN 'C'", "u2.orc > 0 THEN 'W'", "u2.situacao = 'A' THEN 'A'", "ELSE 'W'"].map((t) => sql.indexOf(t));
		expect(pos.every((p) => p >= 0)).toBe(true);
		expect([...pos].sort((a, b) => a - b)).toEqual(pos);
		// Atendida: item todo faturado, pedido finalizado, baixado ou apagado, sempre com nota não cancelada
		const atendida = s.SQL.atendidaPorNota('u2').replace(/\s+/g, ' ');
		expect(atendida).toContain('u2.notas > 0');
		expect(atendida).toContain("u2.compra_sit IN ('FI', 'BM')");
		expect(atendida).toContain('u2.compra_existe = 0');
		expect(atendida).toContain('u2.qtd_faturada >= u2.qtd_pedida');
	});
});
