// PPCP > Previsão de carregamento (1028): consulta base, filtros rápidos, filtro avançado, catálogo e validações do
// checklist. As consultas ao banco são simuladas (o SQL real foi conferido na base de testes).
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND o.FILIAL IN (1)') }));
jest.mock('../../controllers/geral/projeto_filtros', () => ({ temDatasImplantacao: jest.fn(async () => true) }));
jest.mock('../../controllers/geral/rede_grupo_filtros', () => ({ temCores: jest.fn(async () => true), temLogo: jest.fn(async () => true) }));
// Log das datas alteradas (ícone de histórico): sem alterações registradas
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
const db = require('../../databases/sq_producao');
const projetoFiltros = require('../../controllers/geral/projeto_filtros');
const filtros = require('../../controllers/ppcp/previsao_carregamento_filtros');
const previsao = require('../../controllers/ppcp/previsao_carregamento');

function resposta() {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
}
const item = (pedido, sequencia, situacao, extra = {}) => ({
	pedido, pedido_numero: `P-${pedido}`, filial: 1, situacao_pedido: 'AI', data_pedido: '2026-10-01', cliente_id: 9, cliente_nome: 'Cliente Exemplo',
	cliente_apelido: null, cidade: 'Campinas', uf: 'SP', regiao: 'Sudeste', dealer_id: 3, dealer: 'Rede Exemplo', projeto_id: 5, projeto: 'Obra',
	data_vt: '2026-09-01', data_survey: '2026-09-05', data_projeto: '2026-09-10', sequencia, produto: 100 + sequencia, descricao: 'Fachada',
	quantidade: '2.000', ops: '1', etapas: '4', etapas_finalizadas: '4', etapas_carregamento: '1', carregamento_finalizadas: '0', situacao,
	data_programada: '2026-11-12', atrasado: 'N', ...extra,
});

describe('Previsão de carregamento: consulta base', () => {
	test('situação na ordem: carregado, concluído, aguardando, pendente', () => {
		const sql = filtros.base({ comDatas: true });
		const pos = ['THEN \'carregado\'', 'THEN \'concluido\'', 'THEN \'aguardando\'', 'ELSE \'pendente\''].map((t) => sql.indexOf(t));
		pos.forEach((p) => expect(p).toBeGreaterThan(0));
		expect([...pos].sort((a, b) => a - b)).toEqual(pos);
		expect(sql).toContain("UPPER(TRIM(DESCRICAO)) = 'CARREGAMENTO'");
		expect(sql).toContain('op.PEDIDO = o.CODIGO AND op.PRODUTO = i.PRODUTO');
	});

	test('sem as colunas do projeto: VT, survey e projeto ficam nulos (e o item, aguardando)', () => {
		const sql = filtros.base({ comDatas: false });
		expect(sql).toContain('NULL data_vt, NULL data_survey, NULL data_projeto');
		expect(sql).not.toContain('DATA_VISITA_TECNICA');
	});

	test('empresas liberadas entram na consulta', () => {
		expect(filtros.base({ comDatas: true, filial: ' AND o.FILIAL IN (2)' })).toContain('AND o.FILIAL IN (2)');
	});

	test('cores da rede (dealer) só com as colunas do script_redes_cores.sql', () => {
		expect(filtros.base({ comDatas: true, comCores: true })).toContain('rg.COR_FUNDO');
		const sem = filtros.base({ comDatas: true });
		expect(sem).toContain('NULL dealer_cor_fundo, NULL dealer_cor_texto');
		expect(sem).not.toContain('COR_FUNDO');
	});

	test('logo da rede: só "tem logo" e a versão (sem o binário), com as colunas do script_redes_logo.sql', () => {
		const com = filtros.base({ comDatas: true, comLogo: true });
		expect(com).toContain("IF(rg.LOGO IS NULL, 'N', 'S') rede_tem_logo");
		expect(com).toContain('rg.LOGO_ALTERADA_EM');
		expect(com).not.toMatch(/rg\.LOGO[ ,]+rede_logo\b|rg\.LOGO\s*,/);
		const sem = filtros.base({ comDatas: true });
		expect(sem).toContain("'N' rede_tem_logo, NULL rede_logo_versao");
		expect(sem).not.toContain('rg.LOGO');
	});

	test('etapa pendente: primeira não finalizada pela OP e pela sequência do roteiro', () => {
		const sql = filtros.base({ comDatas: true });
		expect(sql).toContain("a.SITUACAO <> 'FINALIZADO'");
		expect(sql).toMatch(/ORDER BY p\.CODIGO, e\.SEQUENCIA, a\.ID_REGISTRO/);
		expect(sql).toContain('op.etapa_pendente');
	});

	test('região pela UF', () => {
		expect(filtros.REGIOES.Sul).toEqual(['PR', 'RS', 'SC']);
		expect(filtros.base({ comDatas: true })).toMatch(/WHEN TRIM\(c\.ESTADO\) IN \('PR', 'RS', 'SC'\) THEN 'Sul'/);
	});
});

describe('Previsão de carregamento: listagem', () => {
	afterEach(() => db.query.mockReset());

	test('agrupa os itens por pedido, com contagem e indicadores', async () => {
		db.query
			.mockResolvedValueOnce([{ pedidos: 2, itens: 3, carregado: 1, concluido: 1, aguardando: 0, pendente: 1, atrasados: 1 }])
			.mockResolvedValueOnce([{ pedido: 20 }, { pedido: 10 }])
			.mockResolvedValueOnce([item(10, 1, 'carregado'), item(20, 1, 'concluido'), item(20, 2, 'pendente', { atrasado: 'S', data_programada: '2026-11-01' })]);
		const res = resposta();
		await previsao.lista({ query: { situacao: 'invalida', dealer: '3', data_de: '2026-11-01' } }, res);
		const corpo = res.json.mock.calls[0][0];
		expect(corpo.total).toBe(2);
		expect(corpo.indicadores).toMatchObject({ itens: 3, atrasados: 1 });
		expect(corpo.data.map((p) => p.pedido)).toEqual([20, 10]);
		expect(corpo.data[0]).toMatchObject({ qtd_itens: 2, atrasados: 1, proxima_data: '2026-11-01', contagem: { concluido: 1, pendente: 1, carregado: 0, aguardando: 0 } });
		expect(corpo.data[0].itens[0].quantidade).toBe(2);
		// filtros rápidos: dealer, data e só pedidos em aberto; situação inválida ignorada
		const [sql, opcoes] = db.query.mock.calls[0];
		expect(sql).toContain('b.dealer_id = :dealer');
		expect(sql).toContain('b.data_programada >= :data_de');
		expect(sql).toContain("b.situacao_pedido IN ('AI', 'AP', 'FP')");
		expect(sql).not.toContain('b.situacao = :situacao');
		expect(opcoes.replacements).toMatchObject({ dealer: 3, data_de: '2026-11-01' });
	});

	test('somente_total devolve só os indicadores', async () => {
		db.query.mockResolvedValueOnce([{ pedidos: 4, itens: 9, carregado: 0, concluido: 0, aguardando: 9, pendente: 0, atrasados: 0 }]);
		const res = resposta();
		await previsao.lista({ query: { somente_total: '1', pedidos: 'todos' } }, res);
		expect(res.json).toHaveBeenCalledWith({ total: 4, indicadores: expect.objectContaining({ aguardando: 9 }) });
		expect(db.query.mock.calls[0][0]).not.toContain("b.situacao_pedido IN ('AI', 'AP', 'FP')");
		expect(db.query).toHaveBeenCalledTimes(1);
	});

	test('filtro avançado inválido responde 422', async () => {
		const res = resposta();
		await previsao.lista({ query: { avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'nao_existe', operador: 'igual', valor: 1 }] }) } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(db.query).not.toHaveBeenCalled();
	});

	test('filtro avançado pela situação do item e pela região', async () => {
		db.query.mockResolvedValueOnce([{ pedidos: 0, itens: 0 }]);
		const res = resposta();
		const avancado = { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['concluido'] }, { campo: 'regiao', operador: 'em', valor: ['Sul'] }] };
		await previsao.lista({ query: { somente_total: '1', avancado: JSON.stringify(avancado) } }, res);
		expect(db.query.mock.calls[0][0]).toMatch(/b\.situacao IN/);
		expect(db.query.mock.calls[0][0]).toMatch(/b\.regiao IN/);
	});

	test('modo=itens (exportação) traz os itens sem agrupar', async () => {
		db.query.mockResolvedValueOnce([item(10, 1, 'carregado'), item(10, 2, 'pendente')]);
		const res = resposta();
		await previsao.lista({ query: { modo: 'itens', ids: '10,abc,10' } }, res);
		expect(res.json.mock.calls[0][0].total).toBe(2);
		expect(db.query.mock.calls[0][1].replacements.ids).toEqual([10]);
		expect(res.json.mock.calls[0][0].data[0]).toMatchObject({ etapa_atual: 'Carregado', projeto_planilha: '2026-09-10' });
	});

	test('ordem=carregamento: por data programada, pedido e item', async () => {
		db.query.mockResolvedValueOnce([item(10, 1, 'pendente')]);
		const res = resposta();
		await previsao.lista({ query: { modo: 'itens', ordem: 'carregamento', data_de: '2026-11-01' } }, res);
		expect(db.query.mock.calls[0][0]).toMatch(/ORDER BY b\.data_programada IS NULL, b\.data_programada, b\.pedido, b\.sequencia$/);
		expect(db.query.mock.calls[0][1].replacements.data_de).toBe('2026-11-01');
	});
});

describe('Previsão de carregamento: etapa atual e projeto da planilha', () => {
	const { etapaAtual, projetoPlanilha } = filtros;

	test('etapa atual: carregado, etapa pendente, sem roteiro e finalizado', () => {
		expect(etapaAtual({ situacao: 'carregado', etapa_pendente: 'PINTURA', etapas: 4 })).toBe('Carregado');
		expect(etapaAtual({ situacao: 'pendente', etapa_pendente: 'PINTURA', etapas: 4 })).toBe('PINTURA');
		expect(etapaAtual({ situacao: 'concluido', etapa_pendente: 'CARREGAMENTO', etapas: 4, etapas_carregamento: 1 })).toBe('CARREGAMENTO');
		expect(etapaAtual({ situacao: 'pendente', etapa_pendente: null, etapas: '0', etapas_carregamento: '0' })).toBe('Sem roteiro');
		expect(etapaAtual({ situacao: 'aguardando', etapas: 0, etapas_carregamento: 0 })).toBe('Sem roteiro');
		// OPs encerradas sem apontamento: concluído, não "sem roteiro"
		expect(etapaAtual({ situacao: 'concluido', etapas: 0, etapas_carregamento: 0 })).toBe('Finalizado');
		expect(etapaAtual({ situacao: 'pendente', etapa_pendente: null, etapas: 3, etapas_carregamento: 0 })).toBe('Finalizado');
	});

	test('projeto: a data do projeto, Entregue (carregado ou concluído) ou FALTA PROJETO', () => {
		expect(projetoPlanilha({ situacao: 'pendente', data_projeto: '2026-09-10' })).toBe('2026-09-10');
		expect(projetoPlanilha({ situacao: 'carregado', data_projeto: '2026-09-10T00:00:00.000Z' })).toBe('2026-09-10');
		expect(projetoPlanilha({ situacao: 'carregado', data_projeto: null })).toBe('Entregue');
		expect(projetoPlanilha({ situacao: 'concluido', data_projeto: '' })).toBe('Entregue');
		expect(projetoPlanilha({ situacao: 'aguardando', data_projeto: null })).toBe('FALTA PROJETO');
		expect(projetoPlanilha({ situacao: 'pendente', data_projeto: '0000-00-00' })).toBe('FALTA PROJETO');
	});
});

describe('Previsão de carregamento: coluna "Projeto" em SQL (filtro avançado e ordem)', () => {
	// Avalia o CASE do catálogo como o MySQL faria, para comparar com projetoPlanilha() caso a caso
	const avaliar = (sql, b) => {
		const casos = [...sql.matchAll(/WHEN (.+?) THEN (.+?)(?= WHEN| ELSE)/g)].map((m) => [m[1], m[2]]);
		const senao = /ELSE '(.+?)' END/.exec(sql)[1];
		for (const [cond, valor] of casos) {
			const ok = cond === 'b.data_projeto IS NOT NULL' ? b.data_projeto !== null : ['carregado', 'concluido'].includes(b.situacao);
			if (ok) return valor.startsWith('DATE_FORMAT') ? b.data_projeto : valor.replace(/'/g, '');
		}
		return senao;
	};
	// A consulta base já entrega data_projeto nula para data vazia ou de preenchimento (IF(> '1900-01-01'))
	const casos = [
		{ situacao: 'pendente', data_projeto: '2026-09-10' }, { situacao: 'carregado', data_projeto: '2026-09-10' },
		{ situacao: 'carregado', data_projeto: null }, { situacao: 'concluido', data_projeto: null },
		{ situacao: 'aguardando', data_projeto: null }, { situacao: 'pendente', data_projeto: null },
	];

	test('o CASE da coluna dá o mesmo valor de projetoPlanilha()', () => {
		for (const b of casos) expect(avaliar(filtros.PROJETO_PLANILHA_SQL, b)).toBe(filtros.projetoPlanilha(b));
	});

	test('o campo do filtro avançado separa data, Entregue e FALTA PROJETO como a coluna', () => {
		const grupo = { data: /^\d{4}-/, entregue: /^Entregue$/, falta: /^FALTA PROJETO$/ };
		for (const b of casos) expect(filtros.projetoPlanilha(b)).toMatch(grupo[avaliar(filtros.PROJETO_PLANILHA_SITUACAO, b)]);
		expect(filtros.campos().projeto_planilha).toMatchObject({ tipo: 'lista', valorTexto: true, sql: filtros.PROJETO_PLANILHA_SITUACAO });
	});

	test('filtro avançado pelo projeto entra no WHERE com o CASE', async () => {
		db.query.mockResolvedValueOnce([{ pedidos: 0, itens: 0 }]);
		const res = resposta();
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'projeto_planilha', operador: 'em', valor: ['falta'] }] });
		await previsao.lista({ query: { avancado, somente_total: '1' } }, res);
		const sql = db.query.mock.calls[0][0];
		expect(sql).toContain("WHEN b.situacao IN ('carregado', 'concluido') THEN 'entregue' ELSE 'falta' END");
		db.query.mockReset();
	});
});

describe('Previsão de carregamento: checklist', () => {
	afterEach(() => db.query.mockReset());

	test('sem pedido ou com mais de 10: 422', async () => {
		let res = resposta();
		await previsao.checklist({ query: { pedidos: '' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		res = resposta();
		await previsao.checklist({ query: { pedidos: '1,2,3,4,5,6,7,8,9,10,11' } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(db.query).not.toHaveBeenCalled();
	});

	test('pedido fora das empresas liberadas (ou sem OP): 404', async () => {
		db.query.mockResolvedValueOnce([]);
		const res = resposta();
		await previsao.checklist({ query: { pedidos: '7' } }, res);
		expect(res.status).toHaveBeenCalledWith(404);
	});

	test('monta cabeçalho, itens e insumos por pedido', async () => {
		db.query
			.mockResolvedValueOnce([item(7, 1, 'concluido'), item(7, 2, 'pendente')])
			.mockResolvedValueOnce([{ pedido: 7, produto: 30, descricao: 'Bucha', unidade: 'PCT', quantidade: '21.000' }])
			.mockResolvedValueOnce([{ filial: 1, nome: 'Empresa Exemplo' }]);
		const res = resposta();
		await previsao.checklist({ query: { pedidos: '7,8' } }, res);
		const corpo = res.json.mock.calls[0][0];
		expect(corpo.nao_encontrados).toEqual([8]);
		expect(corpo.data[0]).toMatchObject({ pedido: 7, empresa: 'Empresa Exemplo', qtd_itens: 2 });
		expect(corpo.data[0].insumos[0].quantidade).toBe(21);
	});
});

describe('Previsão de carregamento: catálogo', () => {
	test('campos e colunas com a situação, as listas e os filtros prontos', async () => {
		db.query.mockResolvedValueOnce([{ valor: 1, texto: '1 - Matriz' }]).mockResolvedValueOnce([{ valor: 3, texto: 'Rede Exemplo' }]);
		const res = resposta();
		await filtros.catalogo({}, res);
		const corpo = res.json.mock.calls[0][0];
		const situacao = corpo.campos.find((c) => c.campo === 'situacao');
		expect(situacao.opcoes.map((o) => o.valor)).toEqual(['carregado', 'concluido', 'aguardando', 'pendente']);
		expect(corpo.dealers).toEqual([{ valor: 3, texto: 'Rede Exemplo' }]);
		expect(corpo.datas_projeto).toBe(true);
		expect(corpo.atalhos.length).toBeGreaterThan(2);
		const colunas = filtros.colunas();
		expect(colunas.situacao.fixa).toBe(true);
		expect(colunas.descricao.fixa).toBe(true);
		expect(Object.values(colunas).every((c) => c.dado && c.ordem.includes('b.'))).toBe(true);
		// Colunas padrão na ordem da planilha de carregamento (o código do produto continua padrão)
		expect(Object.entries(colunas).filter(([, c]) => c.padrao).map(([k]) => k)).toEqual(['sequencia', 'produto', 'ops_lista', 'projeto_planilha', 'tipo', 'descricao',
			'unidade', 'quantidade', 'etapa_atual', 'data_programada', 'data_finalizada', 'situacao', 'observacoes']);
		const projeto = corpo.campos.find((c) => c.campo === 'projeto_planilha');
		expect(projeto.opcoes.map((o) => o.valor)).toEqual(['data', 'entregue', 'falta']);
		expect(projetoFiltros.temDatasImplantacao).toHaveBeenCalled();
	});
});
