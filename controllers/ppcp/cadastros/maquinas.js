const { PRODUCAO, PUBLICO, comNome, simNao, contar, qtd, ativoSql, filtroAtivo, tem } = require('./util');

/*
 * PPCP > Cadastros > Máquinas (maquinas, com maquinas_ferramentas e maquinas_conjunto). Regras do desktop
 * (CadMaquina.pas): descrição obrigatória e sem repetir; célula de trabalho, nº da operação e nº de operadores
 * obrigatórios; "exige ferramenta"; listas de ferramentas e de conjuntos com prioridade (a ordem da lista).
 * As listas são parte da máquina: gravadas junto e apagadas com ela. Em uso (não exclui): recursos do tipo
 * máquina e paradas de máquina (parada_maquina tem chave estrangeira com exclusão em cascata).
 */

const QTD_FERRAMENTAS = () => qtd(`${PRODUCAO}.maquinas_ferramentas mf`, 'mf.ID_MAQUINA = m.CODIGO');
const QTD_CONJUNTOS = () => qtd(`${PRODUCAO}.maquinas_conjunto mc`, 'mc.ID_MAQUINA = m.CODIGO');
const QTD_RECURSOS = () => qtd(`${PRODUCAO}.recursos r`, "r.TIPO = 'M' AND r.COD_TIPO = m.CODIGO");
const celulas = ({ consultar }) => consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME)) texto FROM ${PRODUCAO}.celulas_trab ORDER BY NOME`).catch(() => []);

module.exports = {
	chave: 'maquinas',
	tela: 'ppcp_maquinas',
	item: '427',
	tabela: 'maquinas',
	alias: 'm',
	colunasOpcionais: [['maquinas', 'ATIVO']],
	nome: { singular: 'máquina', plural: 'máquinas', artigo: 'a' },
	semUso: 'desmarque-a e exclua as demais, ou inative o cadastro',

	select: () => `m.CODIGO codigo, m.DESCRICAO descricao, m.CELULA_TRAB celula_trab, TRIM(c.NOME) nome_celula,
		m.N_OPERACAO n_operacao, m.N_OPERADORES n_operadores, IF(m.EXIGE_FERRAMENTA = 'N', 'N', 'S') exige_ferramenta,
		${QTD_FERRAMENTAS()} qtd_ferramentas, ${QTD_CONJUNTOS()} qtd_conjuntos, ${QTD_RECURSOS()} qtd_recursos, ${ativoSql('m', 'maquinas')} ativo`,
	joins: () => `LEFT JOIN ${PRODUCAO}.celulas_trab c ON c.CODIGO = m.CELULA_TRAB`,
	busca: { textos: ['m.DESCRICAO', 'c.NOME'], codigos: ['m.CODIGO'] },
	filtros: {
		ativo: filtroAtivo('m', 'maquinas'),
		celula: (v) => (/^\d+$/.test(v) ? ['m.CELULA_TRAB = :celula', { celula: Number(v) }] : null),
		exige_ferramenta: (v) => (['S', 'N'].includes(v) ? ["IF(m.EXIGE_FERRAMENTA = 'N', 'N', 'S') = :exige", { exige: v }] : null),
	},
	ordenacoes: {
		ativo: 'ativo',
		codigo: 'm.CODIGO', descricao: 'm.DESCRICAO', nome_celula: 'c.NOME', n_operacao: 'm.N_OPERACAO', n_operadores: 'm.N_OPERADORES',
		qtd_ferramentas: 'qtd_ferramentas', qtd_conjuntos: 'qtd_conjuntos', qtd_recursos: 'qtd_recursos',
	},
	ordemPadrao: 'descricao',

	campos: () => ({
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'm.CODIGO' },
		get ativo() { return { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: ativoSql('m', 'maquinas') }; },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'm.DESCRICAO' },
		celula: { rotulo: 'Célula de trabalho', grupo: 'Identificação', tipo: 'lista', sql: 'm.CELULA_TRAB', semValor: '(COALESCE(m.CELULA_TRAB, 0) = 0)' },
		n_operacao: { rotulo: 'Nº da operação', grupo: 'Operação', tipo: 'numero', sql: 'm.N_OPERACAO' },
		n_operadores: { rotulo: 'Nº de operadores', grupo: 'Operação', tipo: 'numero', sql: 'm.N_OPERADORES' },
		exige_ferramenta: { rotulo: 'Exige ferramenta', grupo: 'Ferramentas e conjuntos', tipo: 'sn', sql: "IF(m.EXIGE_FERRAMENTA = 'N', 'N', 'S')" },
		get qtd_ferramentas() { return { rotulo: 'Quantidade de ferramentas', grupo: 'Ferramentas e conjuntos', tipo: 'numero', sql: QTD_FERRAMENTAS() }; },
		get qtd_conjuntos() { return { rotulo: 'Quantidade de conjuntos', grupo: 'Ferramentas e conjuntos', tipo: 'numero', sql: QTD_CONJUNTOS() }; },
		get qtd_recursos() { return { rotulo: 'Recursos que usam a máquina', grupo: 'Uso', tipo: 'numero', sql: QTD_RECURSOS() }; },
	}),
	colunas: () => ({
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Máquina', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		celula: { rotulo: 'Célula de trabalho', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'nome_celula', ordem: 'nome_celula' },
		n_operacao: { rotulo: 'Nº da operação', grupo: 'Operação', tipo: 'numero', dado: 'n_operacao', ordem: 'n_operacao' },
		n_operadores: { rotulo: 'Operadores', grupo: 'Operação', tipo: 'numero', padrao: true, dado: 'n_operadores', ordem: 'n_operadores' },
		exige_ferramenta: { rotulo: 'Exige ferramenta', grupo: 'Ferramentas e conjuntos', tipo: 'sn', padrao: true, dado: 'exige_ferramenta', ordem: false },
		qtd_ferramentas: { rotulo: 'Ferramentas', grupo: 'Ferramentas e conjuntos', tipo: 'numero', padrao: true, dado: 'qtd_ferramentas', ordem: 'qtd_ferramentas' },
		qtd_conjuntos: { rotulo: 'Conjuntos', grupo: 'Ferramentas e conjuntos', tipo: 'numero', dado: 'qtd_conjuntos', ordem: 'qtd_conjuntos' },
		qtd_recursos: { rotulo: 'Recursos', grupo: 'Uso', tipo: 'numero', padrao: true, dado: 'qtd_recursos', ordem: 'qtd_recursos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	atalhos: [
		{ nome: 'Exigem ferramenta e estão sem ferramentas', definicao: { op: 'E', itens: [{ campo: 'exige_ferramenta', operador: 'sim' }, { campo: 'qtd_ferramentas', operador: 'igual', valor: 0 }] } },
		{ nome: 'Sem recurso', definicao: { op: 'E', itens: [{ campo: 'qtd_recursos', operador: 'igual', valor: 0 }] } },
	],
	opcoes: async (ctx) => ({ celulas: await celulas(ctx) }),
	opcoesFiltro: async (ctx) => ({ celula: await celulas(ctx) }),

	async montar(body, { v, consultar }) {
		const dados = {
			DESCRICAO: v.texto('descricao', 'a descrição', { max: 50, obrigatorio: true }),
			CELULA_TRAB: await v.vinculo('celula_trab', 'a célula de trabalho', `SELECT CODIGO FROM ${PRODUCAO}.celulas_trab WHERE CODIGO = :codigo`, { obrigatorio: true }),
			N_OPERACAO: v.inteiro('n_operacao', 'o nº da operação', { min: 1, max: 99999, obrigatorio: true }),
			N_OPERADORES: v.inteiro('n_operadores', 'o nº de operadores', { min: 1, max: 999, obrigatorio: true }),
			EXIGE_FERRAMENTA: v.sn('exige_ferramenta', 'S'),
		};
		// Listas: [{ ferramenta }] e [{ conjunto }] na ordem de prioridade
		const codigosDa = (campo, chave) => v.lista(campo).map((i) => parseInt(i && i[chave], 10) || 0).filter(Boolean);
		const ferramentas = [...new Set(codigosDa('ferramentas', 'ferramenta'))];
		const conjuntos = [...new Set(codigosDa('conjuntos', 'conjunto'))];
		if (ferramentas.length) {
			const achadas = (await consultar(`SELECT CODIGO c FROM ${PRODUCAO}.ferramentas WHERE CODIGO IN (:lista)`, { lista: ferramentas })).map((r) => Number(r.c));
			const faltam = ferramentas.filter((f) => !achadas.includes(f));
			if (faltam.length) v.problema(`Ferramenta(s) não encontrada(s): ${faltam.join(', ')}`);
		}
		if (conjuntos.length) {
			const achados = (await consultar(`SELECT CODIGO c FROM ${PRODUCAO}.conjunto WHERE CODIGO IN (:lista)`, { lista: conjuntos })).map((r) => Number(r.c));
			const faltam = conjuntos.filter((f) => !achados.includes(f));
			if (faltam.length) v.problema(`Conjunto(s) não encontrado(s): ${faltam.join(', ')}`);
		}
		return { dados, listas: { ferramentas, conjuntos } };
	},
	unico: { coluna: 'DESCRICAO', mensagem: 'Já existe uma máquina com esta descrição' },

	// Regrava as listas na ordem (prioridade 1, 2, 3...), como o desktop
	async gravarListas(codigo, { ferramentas = [], conjuntos = [] }, { executar }) {
		await executar(`DELETE FROM ${PRODUCAO}.maquinas_ferramentas WHERE ID_MAQUINA = :codigo`, { codigo });
		await executar(`DELETE FROM ${PRODUCAO}.maquinas_conjunto WHERE ID_MAQUINA = :codigo`, { codigo });
		for (const [i, ferramenta] of ferramentas.entries()) {
			await executar(`INSERT INTO ${PRODUCAO}.maquinas_ferramentas (ID_MAQUINA, ID_FERRAMENTA, PRIORIDADE) VALUES (:codigo, :ferramenta, :prioridade)`, { codigo, ferramenta, prioridade: i + 1 });
		}
		for (const [i, conjunto] of conjuntos.entries()) {
			await executar(`INSERT INTO ${PRODUCAO}.maquinas_conjunto (ID_MAQUINA, ID_CONJUNTO, PRIORIDADE) VALUES (:codigo, :conjunto, :prioridade)`, { codigo, conjunto, prioridade: i + 1 });
		}
	},
	async excluirFilhos(lista, { executar }) {
		await executar(`DELETE FROM ${PRODUCAO}.maquinas_ferramentas WHERE ID_MAQUINA IN (:lista)`, { lista });
		await executar(`DELETE FROM ${PRODUCAO}.maquinas_conjunto WHERE ID_MAQUINA IN (:lista)`, { lista });
	},
	async detalhar(r, { consultar }) {
		r.ferramentas = await consultar(`
			SELECT mf.ID_FERRAMENTA ferramenta, mf.PRIORIDADE prioridade, f.PRODUTO produto, TRIM(p.DESCRICAO) descricao_produto, f.REFERENCIA referencia
			  FROM ${PRODUCAO}.maquinas_ferramentas mf
			  LEFT JOIN ${PRODUCAO}.ferramentas f ON f.CODIGO = mf.ID_FERRAMENTA
			  LEFT JOIN ${PUBLICO}.cad_prod p ON p.CODIGO = f.PRODUTO
			 WHERE mf.ID_MAQUINA = :codigo ORDER BY mf.PRIORIDADE, mf.ID_MAQUINA_FERRAMENTA`, { codigo: r.codigo });
		r.conjuntos = await consultar(`
			SELECT mc.ID_CONJUNTO conjunto, mc.PRIORIDADE prioridade, TRIM(cj.DESCRICAO) descricao, cj.REF_CONJUNTO ref_conjunto
			  FROM ${PRODUCAO}.maquinas_conjunto mc
			  LEFT JOIN ${PRODUCAO}.conjunto cj ON cj.CODIGO = mc.ID_CONJUNTO
			 WHERE mc.ID_MAQUINA = :codigo ORDER BY mc.PRIORIDADE, mc.ID_MAQUINA_CONJUNTO`, { codigo: r.codigo });
	},

	usos: () => [
		{ nome: 'recurso(s) do tipo máquina', sql: contar(`${PRODUCAO}.recursos`, "TIPO = 'M' AND COD_TIPO = :codigo") },
		{ nome: 'parada(s) de máquina', sql: contar(`${PRODUCAO}.parada_maquina`, 'MAQUINAPAR = :codigo') },
	],
	rotulos: {
		ativo: 'Situação',
		descricao: 'Descrição', celula_trab: 'Célula de trabalho', n_operacao: 'Nº da operação', n_operadores: 'Nº de operadores',
		exige_ferramenta: 'Exige ferramenta', ferramentas: 'Ferramentas (em ordem de prioridade)', conjuntos: 'Conjuntos (em ordem de prioridade)',
	},
	paraLog: (r) => ({
		ativo: r.ativo === 'N' ? 'Inativo' : 'Ativo',
		descricao: r.descricao, celula_trab: comNome(r.celula_trab, r.nome_celula), n_operacao: r.n_operacao, n_operadores: r.n_operadores,
		exige_ferramenta: simNao(r.exige_ferramenta),
		ferramentas: (r.ferramentas || []).map((f) => comNome(f.ferramenta, f.descricao_produto)).join('; '),
		conjuntos: (r.conjuntos || []).map((c) => comNome(c.conjunto, c.descricao)).join('; '),
	}),
	descricao: (r) => r.descricao,
};
