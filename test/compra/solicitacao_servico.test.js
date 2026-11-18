// Solicitação de serviço, serviços na cotação e no orçamento/pedido de compra (scripts_banco/script_solicitacao_servico.sql).
// Sem banco: o prefixo e as conexões são falsos; as gravações são capturadas para conferir o formato que o SAX desktop lê
// (CadCotacao.pas, Cotacao.pas e CadOrdemCompras.pas).
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, config: () => '0', porEmpresa: (criar) => () => criar(), multiEmpresa: () => false }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'`, define: () => ({}), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 99) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));

const fs = require('fs');
const path = require('path');
const db = require('../../databases/sq_principal');
const r = require('../../services/compras/solicitacao_servico');
const calculo = require('../../services/compras/cotacao_compra');
const link = require('../../services/compras/cotacao_link');
const regrasOrcamento = require('../../controllers/compra/orcamento_compra_regras');
const orcamentos = require('../../controllers/compra/orcamento_compra');
const cotacoes = require('../../controllers/compra/cotacao_compra');

const HOJE = '2026-11-07';

describe('Solicitação de serviço: chaves tipadas', () => {
	test('lê "S-12", "P-5", número puro (produto) e recusa lixo', () => {
		expect(r.lerChave('S-12')).toEqual({ tipo: 'S', codigo: 12 });
		expect(r.lerChave('p-5')).toEqual({ tipo: 'P', codigo: 5 });
		expect(r.lerChave(7)).toEqual({ tipo: 'P', codigo: 7 });
		expect(r.lerChave('7')).toEqual({ tipo: 'P', codigo: 7 });
		expect(r.lerChave('X-1')).toBeNull();
		expect(r.lerChave('S-0')).toBeNull();
		expect(r.separarChaves(['S-1', 'P-1', 1, 'S-1', 'abc', 'N-3'])).toEqual({ P: [1], S: [1], N: [3], invalidas: ['abc'] });
		expect(r.numeroExibido('S', 12)).toBe('S-12');
		expect(r.numeroExibido('P', 12)).toBe('12');
	});
});

describe('Solicitação de serviço: validação', () => {
	const sv = { codigo: 10, descricao: 'Corte e dobra', ativo: 'S' };
	const escopo = 'Cortar e dobrar 200 kg de ferro conforme projeto';

	test('serviço do cadastro, quantidade com 2 casas e escopo mínimo', () => {
		const ok = r.validarServico({ servico: 10, quantidade: '2,5', unidade: 'm2', escopo, data_desejada: '2026-12-01' }, sv, { hoje: HOJE });
		expect(ok.erros).toEqual([]);
		expect(ok.item).toMatchObject({ servico: 10, quantidade: 2.5, unidade: 'M²', data_desejada: '2026-12-01' });
	});

	test('descrição livre sem serviço é aceita; sem nenhum dos dois não', () => {
		expect(r.validarServico({ descricao_livre: 'Pintura da fachada', quantidade: 1, escopo }, null, { hoje: HOJE }).erros).toEqual([]);
		expect(r.validarServico({ quantidade: 1, escopo }, null, { hoje: HOJE }).erros[0]).toMatch(/escolha o serviço ou descreva/);
	});

	test('recusa 3 casas, escopo curto, data passada e serviço inativo (o que já estava continua)', () => {
		const e = r.validarServico({ servico: 10, quantidade: 1.234, escopo: 'curto', data_desejada: '2026-11-01' }, { ...sv, ativo: 'N' }, { hoje: HOJE }).erros;
		expect(e.join(' | ')).toMatch(/inativo/);
		expect(e.join(' | ')).toMatch(/2 casas/);
		expect(e.join(' | ')).toMatch(/pelo menos 20/);
		expect(e.join(' | ')).toMatch(/anterior a hoje/);
		const atual = r.validarServico({ servico: 10, quantidade: 1, escopo, data_desejada: '2026-11-01' }, { ...sv, ativo: 'N' }, { hoje: HOJE, servicoAtual: 10, dataAtual: '2026-11-01' });
		expect(atual.erros).toEqual([]);
	});

	test('descrição livre não vai para a cotação; aguardando sem cotação vai', () => {
		expect(r.bloqueioCotacao({ situacao: 'W', servico: 0 })).toMatch(/Associar ao cadastro/);
		expect(r.bloqueioCotacao({ situacao: 'W', servico: 10, cotacao: 4 })).toMatch(/cotação 4/);
		expect(r.bloqueioCotacao({ situacao: 'A', servico: 10 })).toMatch(/atendida/);
		expect(r.bloqueioCotacao({ situacao: 'W', servico: 10 })).toBe('');
	});

	test('anexos: tipo aceito, tamanho e quantidade', () => {
		const pdf = Buffer.from('%PDF-1.4 teste').toString('base64');
		const ok = r.lerAnexos([{ nome: 'projeto.pdf', conteudo: `data:application/pdf;base64,${pdf}`, enviar_fornecedor: true }]);
		expect(ok.erros).toEqual([]);
		expect(ok.anexos[0]).toMatchObject({ nome: 'projeto.pdf', tipo: 'application/pdf', enviar: 'S' });
		expect(r.lerAnexos([{ nome: 'virus.exe', conteudo: pdf }]).erros[0]).toMatch(/tipo aceito/);
		expect(r.lerAnexos([{ nome: 'a.pdf', conteudo: pdf }], { existentes: 5 }).erros[0]).toMatch(/até 5/);
		const grande = Buffer.alloc(r.MAX_ANEXO + 1).toString('base64');
		expect(r.lerAnexos([{ nome: 'g.pdf', conteudo: grande }]).erros[0]).toMatch(/5 MB/);
	});
});

describe('Solicitação de serviço: cotação e avisos', () => {
	test('um serviço por cotação: soma as quantidades, junta os escopos com a origem e fica com a menor data', () => {
		const j = r.juntarNaCotacao([
			{ codigo: 12, servico: 10, quantidade: 2.5, unidade: 'H', escopo: 'Calha do galpão', data_desejada: '2026-12-10', local_execucao: 'Galpão' },
			{ codigo: 13, servico: 10, quantidade: 1.25, unidade: 'H', escopo: 'Calha da vitrine', data_desejada: '2026-12-01' },
		]);
		expect(j).toMatchObject({ servico: 10, quantidade: 3.75, unidade: 'H', data_desejada: '2026-12-01', local_execucao: 'Galpão', solicitacoes: [12, 13] });
		expect(j.escopo).toBe('Solicitação S-12: Calha do galpão\n\nSolicitação S-13: Calha da vitrine');
	});

	test('aviso ao solicitante com o link do serviço; não avisa quem fez a ação', () => {
		const n = r.notificacoes([{ codigo: 7, solicitante: 3, servico: 10, descricao: 'Corte' }, { codigo: 8, solicitante: 9, servico: 10, descricao: 'Corte' }], 'A', { usuario: 9, origem: 'pela cotação 4' });
		expect(n).toHaveLength(1);
		expect(n[0].usuario).toBe(3);
		expect(n[0].dados).toMatchObject({ titulo: 'Solicitação de serviço S-7 atendida', link: 'purchase/purchase_requests/servico/view/7', registroTabela: 'solic_servico' });
		expect(r.notificacoes([{ codigo: 7, solicitante: 3, servico: 14, descricao: 'Pintura' }], 'ASSOCIADA')[0].dados.titulo).toMatch(/associada ao cadastro/);
	});
});

describe('Cotação: mapa com produtos e serviços', () => {
	// Produto 5 e serviço 5 têm o mesmo código: as chaves tipadas não podem se misturar
	const itens = [
		{ produto: 5, descricao: 'Cimento', quantidade: 10 },
		{ tipo: 'S', servico: 5, descricao: 'Instalação elétrica', quantidade: 2 },
	];
	const fornecedores = [{ fornecedor: 1, nome: 'A' }, { fornecedor: 2, nome: 'B' }];
	const ofertas = [
		{ produto: 5, fornecedor: 1, preco: 30, marcado: 'N' }, { produto: 5, fornecedor: 2, preco: 31, marcado: 'N' },
		{ tipo: 'S', servico: 5, fornecedor: 1, preco: 1500, desconto: 50, marcado: 'N' }, { tipo: 'S', servico: 5, fornecedor: 2, preco: 1400, marcado: 'S' },
	];

	test('cada item compara só as ofertas do seu tipo', () => {
		const m = calculo.montarMapa({ itens, fornecedores, ofertas });
		expect(m.itens.map((i) => i.chave)).toEqual(['P:5', 'S:5']);
		expect(m.itens[0].menor_custo).toBe(30);
		expect(m.itens[1].menor_custo).toBe(1400);
		expect(m.itens[1].vencedor).toBe(2);
		expect(m.itens[1].ofertas[1].total).toBe(2900);
	});

	test('menores preços e grupos para o orçamento por tipo', () => {
		const m = calculo.montarMapa({ itens, fornecedores, ofertas });
		const menores = calculo.menoresPrecos(m);
		expect(menores).toEqual([
			expect.objectContaining({ tipo: 'P', produto: 5, chave: 'P:5', fornecedor: 1 }),
			expect.objectContaining({ tipo: 'S', servico: 5, chave: 'S:5', fornecedor: 2 }),
		]);
		const { grupos, problemas } = calculo.gruposParaOrcamento(m);
		expect(problemas).toEqual([]);
		expect(grupos).toHaveLength(1);
		expect(grupos[0].itens[0].item.tipo).toBe('S');
	});
});

describe('Link público: serviços', () => {
	test('a chave do produto não mudou (links já enviados) e a do serviço é outra', () => {
		const hash = 'a'.repeat(64);
		const antiga = `i${require('crypto').createHash('sha256').update(`${hash}|5`).digest('hex').slice(0, 16)}`;
		expect(link.chaveItem(hash, 5)).toBe(antiga);
		expect(link.chaveItem(hash, 5, 'S')).not.toBe(antiga);
		expect(link.chaveItem(hash, 5, 'S')).toMatch(/^s[0-9a-f]{16}$/);
	});

	test('resposta dos serviços: preço e desconto com 2 casas, sem IPI/marca, "não faço" e pendências', () => {
		const servicos = [{ servico: 5, descricao: 'Instalação', rotulo: 'Serviço 1 (Instalação)' }];
		const resp = link.lerResposta({ contato_nome: 'Ana', servicos: [{ servico: 5, preco: '1.450,456'.replace('.', '').replace(',', '.'), desconto: 10, perc_ipi: 5, marca: 'X', prazo_entrega_dias: 7 }] }, [], { servicos });
		expect(resp.erros).toEqual([]);
		expect(resp.servicos[0]).toMatchObject({ servico: 5, preco: 1450.46, desconto: 10, perc_ipi: 0, marca: '', prazo_entrega_dias: 7 });
		expect(link.lerResposta({ servicos: [{ servico: 9, preco: 1 }] }, [], { servicos }).erros[0]).toMatch(/não está na cotação/);
		const nao = link.lerResposta({ contato_nome: 'Ana', servicos: [{ servico: 5, disponivel: 'N', preco: 10 }] }, [], { servicos });
		expect(nao.servicos[0].preco).toBe(0);
		expect(link.pendenciasEnvio(link.lerResposta({ contato_nome: 'Ana', servicos: [] }, [], { servicos }), [], servicos)[0]).toMatch(/Não faço/);
	});
});

/* ---------- Gravação no formato do desktop ---------- */

/** Banco falso: responde as consultas de cadastro da montagem do orçamento e guarda as escritas. */
function bancoFalso() {
	const escritas = [];
	db.transaction.mockImplementation(async (fn) => fn({}));
	db.query.mockImplementation(async (sql, opcoes = {}) => {
		const rep = opcoes.replacements || {};
		if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { escritas.push({ sql, valores: rep }); return opcoes.type === 'INSERT' ? [500, 1] : []; }
		if (/FROM dp_principal\.empresas WHERE FILIAL IN/.test(sql)) return [{ codigo: 1, nome: 'Empresa' }];
		if (/FROM dp_publico\.cad_forn f WHERE CODIGO IN/.test(sql)) return [{ codigo: 4, nome: 'Fornecedor', ativo: 'S' }];
		if (/FROM dp_publico\.cad_vend v WHERE CODIGO IN/.test(sql)) return [{ codigo: 1, nome: 'Comprador' }];
		if (/FROM dp_principal\.setores WHERE CODIGO IN/.test(sql)) return [{ codigo: 1, nome: 'Loja', filial: 1, ativo: 'S' }];
		if (/FROM dp_financeiro\.tip_rece WHERE CODIGO IN/.test(sql)) return [{ codigo: 1, nome: 'Boleto' }];
		if (/FROM dp_publico\.cad_serv WHERE CODIGO IN/.test(sql)) return (rep.codigos || []).map((c) => ({ codigo: c, nome: `Serviço ${c}`, ativo: 'S' }));
		if (/FROM dp_publico\.cad_prod p WHERE p\.CODIGO IN/.test(sql)) return (rep.codigos || []).map((c) => ({ codigo: c, nome: `Produto ${c}`, grade: 0, ativo: 'S', unidade: 'UN' }));
		return [];
	});
	return escritas;
}

const colunasDoInsert = (sql, tabela) => {
	const m = sql.match(new RegExp(`INSERT INTO \\S*${tabela}\\s*\\(([^)]*)\\)`, 'i'));
	return m ? m[1].split(',').map((c) => c.trim().toUpperCase()) : null;
};

// Colunas que o desktop grava (lidas do fonte quando ele está na máquina; senão, as conferidas em 07/11/2026)
const PASTA_DESKTOP = '/Users/rodneyfarias/newsax/Forms And Units/VENDAS';
function colunasDoDesktop(arquivo, tabela, padrao) {
	try {
		const texto = fs.readFileSync(path.join(PASTA_DESKTOP, arquivo), 'latin1').replace(/'\s*\+\s*'/g, '');
		const m = texto.match(new RegExp(`Insert Into ${tabela}\\s*\\(([^)]*)\\)`, 'i'));
		if (m) return m[1].replace(/['+\s]/g, '').split(',').filter(Boolean).map((c) => c.toUpperCase());
	} catch (e) { /* fonte do desktop fora desta máquina */ }
	return padrao;
}

beforeEach(() => {
	jest.spyOn(require('../../utils/helper.util'), 'verificarPermissao').mockResolvedValue(true);
	jest.spyOn(regrasOrcamento, 'parametros').mockResolvedValue({ bloquear_inativo: true, permitir_unitario_zero: false, agrupar_repetidos: false, bloquear_repetido: false, aprovar_automatico: false });
});
afterEach(() => jest.restoreAllMocks());

describe('Orçamento/pedido de compra com serviços (ser_comp)', () => {
	const corpo = (extra = {}) => ({
		filial: 1, fornecedor: 4, comprador: 1, setor: 1, tipo_frete: 'S', tipo_recebimento: 1,
		servicos: [{ servico: 10, quantidade: 2.5, unitario: 100, desconto: 10 }, { servico: 11, quantidade: 1, unitario: 50, aprovado: 'R' }],
		parcelas: [{ vencimento: '2026-12-01', valor: 240 }], ...extra,
	});

	test('orçamento só de serviços: totais como o CadOrdemCompras.pas (só os aprovados somam)', async () => {
		bancoFalso();
		const { erros, dados } = await orcamentos.interno.montarOrcamento(corpo());
		expect(erros).toEqual([]);
		expect(dados).toMatchObject({ totalProdutos: 0, totalServicos: 250, descontoServicos: 10, totalGeral: 240 });
		const cab = orcamentos.interno.colunasCabecalho(dados);
		expect(cab).toMatchObject({ TOTAL_SERVICOS: 250, DESC_SERV: 10, TOTAL_GERAL: 240 });
	});

	test('recusa 3 casas, frete sem produto e orçamento vazio', async () => {
		bancoFalso();
		const r1 = await orcamentos.interno.montarOrcamento(corpo({ servicos: [{ servico: 10, quantidade: 1.234, unitario: 10.005 }], parcelas: [] }));
		expect(r1.erros.join(' | ')).toMatch(/quantidade .* 2 casas/);
		expect(r1.erros.join(' | ')).toMatch(/unitário .* 2 casas/);
		const r2 = await orcamentos.interno.montarOrcamento(corpo({ tipo_frete: 'F', valor_frete: 30, parcelas: [{ vencimento: '2026-12-01', valor: 270 }] }));
		expect(r2.erros.join(' | ')).toMatch(/só de serviços não tem frete/);
		const r3 = await orcamentos.interno.montarOrcamento(corpo({ servicos: [], parcelas: [] }));
		expect(r3.erros).toContain('Inclua ao menos um produto ou um serviço.');
	});

	test('grava ser_comp com as colunas do desktop, 2 casas, desconto total da linha e APROVADO', async () => {
		const escritas = bancoFalso();
		jest.spyOn(regrasOrcamento, 'filialLiberada').mockResolvedValue(true);
		jest.spyOn(regrasOrcamento, 'fornecedorLiberado').mockResolvedValue(true);
		const preparado = await orcamentos.inclusao.preparar({ userId: 1 }, corpo());
		expect(preparado.erros).toEqual([]);
		await orcamentos.inclusao.gravar(preparado, 1, {});
		const ser = escritas.filter((e) => /INSERT INTO dp_principal\.ser_comp/.test(e.sql));
		expect(ser).toHaveLength(2);
		const desktop = colunasDoDesktop('CadOrdemCompras.pas', 'ser_comp', ['ORDEM', 'SEQUENCIA', 'SERVICO', 'QUANTIDADE', 'UNITARIO', 'DESCONTO', 'APROVADO']);
		const web = colunasDoInsert(ser[0].sql, 'ser_comp');
		desktop.forEach((c) => expect(web).toContain(c));
		expect(ser[0].valores).toMatchObject({ codigo: 500, sequencia: 1, servico: 10, quantidade: 2.5, unitario: 100, desconto: 10, aprovado: 'A' });
		expect(ser[1].valores).toMatchObject({ sequencia: 2, servico: 11, aprovado: 'R' });
		const cab = escritas.find((e) => /INSERT INTO dp_principal\.cad_comp/.test(e.sql));
		expect(cab.valores).toMatchObject({ TOTAL_SERVICOS: 250, DESC_SERV: 10, TOTAL_GERAL: 240 });
	});
});

describe('Cotação com serviços (ser_cota e valor_cota PROD_SERV S)', () => {
	test('grava ser_cota e valor_cota como o CadCotacao.pas, e liga as solicitações por COTACAO + SERVICO', async () => {
		const escritas = bancoFalso();
		const dados = {
			prazo_resposta: '2026-11-20 17:00:00', mensagem: '', itens: [],
			servicos: [{ servico: 10, quantidade: 3.75, unidade: 'H', escopo: 'Solicitação S-12: calha', local_execucao: 'Galpão', data_desejada: '2026-12-01', solicitacoes: [12, 13] }],
			fornecedores: [{ fornecedor: 4 }, { fornecedor: 17 }],
		};
		await cotacoes.interno.gravarEstrutura(30, dados, 1, {}, { nova: true });
		const serCota = escritas.filter((e) => /INSERT INTO dp_principal\.ser_cota/.test(e.sql));
		expect(serCota).toHaveLength(1);
		const desktopSerCota = colunasDoDesktop('CadCotacao.pas', 'ser_cota', ['COTACAO', 'SERVICO', 'SEQUENCIA', 'QUANTIDADE']);
		expect(colunasDoInsert(serCota[0].sql, 'ser_cota')).toEqual(desktopSerCota);
		expect(serCota[0].valores).toMatchObject({ codigo: 30, servico: 10, sequencia: 1, quantidade: 3.75 });
		const valores = escritas.filter((e) => /INSERT INTO dp_principal\.valor_cota/.test(e.sql) && /'S'/.test(e.sql));
		expect(valores).toHaveLength(2);
		expect(colunasDoInsert(valores[0].sql, 'valor_cota')).toEqual(['COTACAO', 'PROD_SERV', 'COD_PROD_SERV', 'FORNECEDOR', 'SEQ_FORN', 'VALOR', 'DESCONTO', 'MARCADO']);
		expect(valores.map((v) => v.valores.fornecedor)).toEqual([4, 17]);
		const comp = escritas.find((e) => /INSERT INTO dp_principal\.cotacao_servico_complemento/.test(e.sql));
		expect(comp.valores).toMatchObject({ servico: 10, solicitacoes: '12,13' });
		const liga = escritas.find((e) => /UPDATE dp_principal\.solic_servico SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN/.test(e.sql));
		expect(liga.valores).toMatchObject({ codigo: 30, ligadas: [12, 13] });
	});

	test('a cotação só de serviços é aceita; serviço repetido e solicitação não associada são recusados', async () => {
		bancoFalso();
		db.query.mockImplementation(async (sql, opcoes = {}) => {
			const rep = opcoes.replacements || {};
			if (/FROM dp_principal\.empresas WHERE FILIAL IN/.test(sql)) return [{ codigo: 1, nome: 'Empresa' }];
			if (/FROM dp_publico\.cad_vend v WHERE CODIGO IN/.test(sql)) return [{ codigo: 1, nome: 'Comprador' }];
			if (/FROM dp_principal\.setores WHERE CODIGO IN/.test(sql)) return [{ codigo: 1, nome: 'Loja', ativo: 'S' }];
			if (/FROM dp_publico\.cad_serv WHERE CODIGO IN/.test(sql)) return (rep.codigos || []).map((c) => ({ codigo: c, nome: `Serviço ${c}`, ativo: 'S' }));
			if (/FROM dp_principal\.solic_servico ss WHERE ss\.CODIGO IN/.test(sql)) return [{ codigo: 12, servico: 0, filial: 1, situacao: 'W', cotacao: 0, em_cotacao: 0 }];
			if (/FROM dp_publico\.cad_forn f WHERE CODIGO IN/.test(sql)) return [{ codigo: 4, nome: 'F', ativo: 'S' }];
			return [];
		});
		jest.spyOn(require('../../utils/fornecedor_colaborador'), 'liberado').mockResolvedValue(true);
		const req = { userId: 1 };
		const base = { filial: 1, comprador: 1, setor: 1, prazo_resposta: `${new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10)} 17:00`, itens: [], fornecedores: [4] };
		const montar = (corpo) => cotacoesMontar(req, corpo);
		expect(await montar({ ...base, servicos: [{ servico: 10, quantidade: 1 }] })).toEqual({ status: 201, erros: [] });
		expect((await montar({ ...base, servicos: [{ servico: 10, quantidade: 1 }, { servico: 10, quantidade: 2 }] })).erros.join(' ')).toMatch(/repetido/);
		expect((await montar({ ...base, servicos: [{ servico: 10, quantidade: 1, solicitacoes: [12] }] })).erros.join(' ')).toMatch(/não foi associada/);
		expect((await montar({ ...base, servicos: [] })).erros).toContain('Inclua ao menos um produto ou um serviço.');
	});
});

// montarCotacao não é exportada: passa pelo POST com a gravação desligada (422 devolve os erros)
async function cotacoesMontar(req, corpo) {
	const res = { statusCode: 200, corpo: null, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	db.transaction.mockImplementation(async () => 1);
	await cotacoes.criar({ ...req, body: corpo }, res);
	return { status: res.statusCode, erros: res.statusCode === 422 ? res.corpo.erros : [] };
}
